import { afterEach, describe, expect, test, vi } from 'vitest'

import type { ProprietesDocumentaires } from '@/lib/coffre/reponse-document'
import {
  TOLERANCE_MS,
  jugerProprietes,
  lireSignatures,
  signaturesReconnues,
  type SignatureDePaie,
} from '@/lib/indices/proprietes'
import { CONSTATS, indicePdf } from '@/lib/indices/resultat'

/**
 * La regle qui tire « PDF d'origine » ou « non verifiable » des proprietes
 * d'un fichier.
 *
 * Le sens des erreurs n'est pas symetrique : un « non verifiable » de trop ne
 * coute rien, un « PDF d'origine » de trop rassure a tort. Chaque essai part
 * donc d'un fichier ou tout concorde, et montre qu'un seul ecart suffit.
 */

const PAIE: SignatureDePaie = {
  libelle: 'Paie fictive',
  createur: 'Paie fictive',
  producteur: 'Moteur PDF fictif',
}

const ORIGINE: ProprietesDocumentaires = {
  producteur: 'Moteur PDF fictif 3.2',
  createur: 'Paie fictive 12',
  creeLe: '2026-11-28T09:30:00Z',
  modifieLe: '2026-11-28T09:30:00Z',
  xmpProducteur: null,
  xmpOutil: null,
  xmpCreeLe: null,
  xmpModifieLe: null,
  enregistrements: 1,
  signe: false,
}

const juger = (surcharge: Partial<ProprietesDocumentaires> = {}, signatures = [PAIE]) => {
  const indice = jugerProprietes({ ...ORIGINE, ...surcharge }, signatures)
  // Tout ce que la regle rend doit passer le schema que le navigateur relit.
  expect(indicePdf.parse(indice)).toEqual(indice)
  return indice
}

const constats = (surcharge: Partial<ProprietesDocumentaires>, signatures = [PAIE]) => {
  const indice = juger(surcharge, signatures)
  return indice.etat === 'non_verifiable' ? indice.constats : 'origine'
}

afterEach(() => vi.unstubAllEnvs())

describe('PDF d origine', () => {
  test('tout concorde : logiciel reconnu, un enregistrement, aucune modification', () => {
    expect(juger()).toEqual({
      etat: 'origine',
      reconnu: 'Paie fictive',
      logiciel: 'Paie fictive 12 · Moteur PDF fictif 3.2',
      creeLe: '2026-11-28T09:30:00Z',
    })
  })

  test('sans date de modification, ou avec un paquet XMP qui dit la meme chose', () => {
    expect(juger({ modifieLe: null }).etat).toBe('origine')
    expect(
      juger({
        xmpOutil: 'PAIE-FICTIVE 12',
        xmpProducteur: 'Moteur PDF fictif',
        xmpCreeLe: '2026-11-28T10:30:00Z',
        xmpModifieLe: '2026-11-28T10:30:00Z',
      }).etat,
    ).toBe('origine')
  })

  test('la modification peut suivre la creation de deux minutes, pas davantage', () => {
    expect(TOLERANCE_MS).toBe(120_000)
    const apres = (ms: number) => new Date(Date.parse(ORIGINE.creeLe!) + ms).toISOString()
    const instant = (ms: number) => apres(ms).slice(0, 19) + 'Z'
    expect(juger({ modifieLe: instant(TOLERANCE_MS) }).etat).toBe('origine')
    expect(juger({ modifieLe: instant(-TOLERANCE_MS) }).etat).toBe('origine')
    expect(constats({ modifieLe: instant(TOLERANCE_MS + 1000) })).toEqual(['modifie'])
    expect(constats({ modifieLe: instant(-TOLERANCE_MS - 1000) })).toEqual(['modifie'])
  })

  test('le paquet XMP supplee un dictionnaire d informations muet', () => {
    expect(
      juger({
        producteur: null,
        createur: null,
        creeLe: null,
        modifieLe: null,
        xmpOutil: 'Paie fictive 12',
        xmpProducteur: 'Moteur PDF fictif 3.2',
        xmpCreeLe: '2026-11-28T09:30:00Z',
        xmpModifieLe: '2026-11-28T09:30:00Z',
      }),
    ).toEqual({
      etat: 'origine',
      reconnu: 'Paie fictive',
      logiciel: 'Paie fictive 12 · Moteur PDF fictif 3.2',
      creeLe: '2026-11-28T09:30:00Z',
    })
  })

  test('un logiciel qui se nomme des deux cotes n est affiche qu une fois', () => {
    const indice = juger({ producteur: 'Paie fictive 12', createur: 'Paie fictive 12' }, [
      { libelle: 'Paie fictive', createur: 'Paie fictive', producteur: 'Paie fictive' },
    ])
    expect(indice).toMatchObject({ etat: 'origine', logiciel: 'Paie fictive 12' })
  })
})

describe('le logiciel', () => {
  test('deux declarations aussi longues que le moteur en rend restent une reponse lisible', () => {
    // Quatre-vingts caracteres chacune, la borne du moteur, sur deux unites
    // chacun : la reponse doit rester « non verifiable », pas une panne.
    const createur = '\u{1F4C4}'.repeat(80)
    const producteur = '\u{1F5A8}'.repeat(80)
    const indice = juger({ createur, producteur })
    expect(indice).toMatchObject({
      etat: 'non_verifiable',
      constats: ['logiciel_non_reconnu'],
      logiciel: `${createur} \u00b7 ${producteur}`,
    })
  })

  test('sans signature reglee, aucun fichier n est d origine', () => {
    expect(constats({}, [])).toEqual(['logiciel_non_reconnu'])
  })

  test('un outil de retouche garde l application d origine et remplace le logiciel d ecriture', () => {
    expect(constats({ producteur: 'Outil de retouche fictif' })).toEqual(['logiciel_non_reconnu'])
    expect(constats({ createur: 'Traitement de texte fictif' })).toEqual(['logiciel_non_reconnu'])
    // Un cote reconnu ne suffit pas quand l'autre manque.
    expect(constats({ producteur: null })).toEqual(['logiciel_non_reconnu'])
    expect(constats({ createur: null })).toEqual(['logiciel_non_reconnu'])
  })

  test('les mots se cherchent entiers, sans casse ni accents ni ponctuation', () => {
    const sage: SignatureDePaie = { libelle: 'Paie', createur: 'paie', producteur: 'moteur pdf' }
    expect(juger({ createur: 'PAIE Édition', producteur: 'Moteur-PDF (v3)' }, [sage]).etat).toBe(
      'origine',
    )
    // « paie » n'est pas dans « Paiement », ni « moteur pdf » dans « moteur de pdf ».
    expect(constats({ createur: 'Paiement 12', producteur: 'Moteur PDF' }, [sage])).toEqual([
      'logiciel_non_reconnu',
    ])
    expect(constats({ createur: 'Paie', producteur: 'Moteur de PDF' }, [sage])).toEqual([
      'logiciel_non_reconnu',
    ])
  })

  test('un accent au milieu d un mot ne le coupe pas en deux', () => {
    const sans: SignatureDePaie = { libelle: 'G', createur: 'Paie generale', producteur: 'Moteur' }
    const avec: SignatureDePaie = { libelle: 'G', createur: 'Paie Générale', producteur: 'Moteur' }
    expect(juger({ createur: 'PAIE GÉNÉRALE 12', producteur: 'Moteur 3' }, [sans]).etat).toBe(
      'origine',
    )
    expect(juger({ createur: 'paie generale 12', producteur: 'Moteur 3' }, [avec]).etat).toBe(
      'origine',
    )
  })

  test('un cote vide exige que le fichier n y declare rien', () => {
    const seul: SignatureDePaie = {
      libelle: 'Paie fictive',
      createur: 'Paie fictive',
      producteur: '',
    }
    expect(juger({ producteur: null }, [seul]).etat).toBe('origine')
    expect(constats({}, [seul])).toEqual(['logiciel_non_reconnu'])
    const ecriture: SignatureDePaie = {
      libelle: 'Moteur PDF fictif',
      createur: '',
      producteur: 'Moteur PDF fictif',
    }
    expect(juger({ createur: null }, [ecriture])).toMatchObject({
      etat: 'origine',
      reconnu: 'Moteur PDF fictif',
      logiciel: 'Moteur PDF fictif 3.2',
    })
    expect(constats({}, [ecriture])).toEqual(['logiciel_non_reconnu'])
  })

  test('la premiere signature qui convient donne son nom', () => {
    const autre: SignatureDePaie = { libelle: 'Autre paie', createur: 'Autre', producteur: 'Autre' }
    expect(juger({}, [autre, PAIE])).toMatchObject({ etat: 'origine', reconnu: 'Paie fictive' })
  })

  test('un fichier qui ne declare aucun logiciel le dit, sans autre constat', () => {
    expect(juger({ producteur: null, createur: null })).toEqual({
      etat: 'non_verifiable',
      constats: ['sans_logiciel'],
      logiciel: null,
      creeLe: '2026-11-28T09:30:00Z',
      modifieLe: null,
      enregistrements: 1,
    })
  })

  test('un paquet XMP qui nomme un autre logiciel contredit le dictionnaire', () => {
    expect(constats({ xmpProducteur: 'Outil de retouche fictif' })).toEqual([
      'proprietes_contradictoires',
    ])
    expect(constats({ xmpOutil: 'Traitement de texte fictif' })).toEqual([
      'proprietes_contradictoires',
    ])
    // Plus court ou plus long, le meme nom n'est pas une contradiction.
    expect(juger({ xmpOutil: 'Paie fictive' }).etat).toBe('origine')
    expect(juger({ xmpProducteur: 'Moteur PDF fictif 3.2 (build 7)' }).etat).toBe('origine')
  })
})

describe('les dates et la structure', () => {
  test('une date de modification differente se voit, avec les deux dates de sa source', () => {
    expect(juger({ modifieLe: '2026-12-02T17:05:00Z' })).toEqual({
      etat: 'non_verifiable',
      constats: ['modifie'],
      logiciel: 'Paie fictive 12 · Moteur PDF fictif 3.2',
      creeLe: '2026-11-28T09:30:00Z',
      modifieLe: '2026-12-02T17:05:00Z',
      enregistrements: 1,
    })
  })

  test('le paquet XMP peut seul trahir la modification', () => {
    expect(
      juger({ xmpCreeLe: '2026-11-28T10:30:00Z', xmpModifieLe: '2026-12-02T18:05:00Z' }),
    ).toMatchObject({
      constats: ['modifie'],
      creeLe: '2026-11-28T10:30:00Z',
      modifieLe: '2026-12-02T18:05:00Z',
    })
  })

  test('les dates de deux sources ne se comparent jamais entre elles', () => {
    // L'une peut etre en heure locale et l'autre en UTC : dix heures d'ecart ne disent rien.
    expect(
      juger({ xmpCreeLe: '2026-11-28T19:30:00Z', xmpModifieLe: '2026-11-28T19:30:00Z' }).etat,
    ).toBe('origine')
    expect(
      juger({ modifieLe: null, xmpModifieLe: null, xmpCreeLe: '2026-11-28T19:30:00Z' }).etat,
    ).toBe('origine')
  })

  test('une modification sans creation dans la meme source est une modification', () => {
    expect(constats({ creeLe: null })).toEqual(['sans_date', 'modifie'])
    expect(constats({ xmpModifieLe: '2026-11-28T09:30:00Z' })).toEqual(['modifie'])
  })

  test('sans aucune date de creation, rien ne dit quand le fichier a ete produit', () => {
    expect(juger({ creeLe: null, modifieLe: null })).toMatchObject({
      constats: ['sans_date'],
      creeLe: null,
      modifieLe: null,
    })
  })

  test('plus d un enregistrement, ou une structure illisible', () => {
    expect(juger({ enregistrements: 3 })).toMatchObject({
      constats: ['plusieurs_enregistrements'],
      enregistrements: 3,
    })
    expect(constats({ enregistrements: 0 })).toEqual(['structure_illisible'])
  })

  test('une signature electronique n est pas verifiee : elle ne vaut pas origine', () => {
    expect(constats({ signe: true })).toEqual(['signature_non_verifiee'])
  })

  test('les constats se cumulent, dans un ordre stable, et tous sont connus', () => {
    const tous = constats({
      producteur: 'Outil de retouche fictif',
      xmpProducteur: 'Moteur PDF fictif',
      modifieLe: '2026-12-02T17:05:00Z',
      enregistrements: 2,
      signe: true,
    })
    expect(tous).toEqual([
      'logiciel_non_reconnu',
      'proprietes_contradictoires',
      'modifie',
      'plusieurs_enregistrements',
      'signature_non_verifiee',
    ])
    for (const constat of tous) expect(CONSTATS).toContain(constat)
  })
})

describe('le reglage des logiciels de paie reconnus', () => {
  test('des signatures separees par un point-virgule ou une ligne, deux cotes chacune', () => {
    expect(
      lireSignatures(' Paie fictive | Moteur PDF fictif ;Autre paie|\n|Ecriture seule;; '),
    ).toEqual({
      reconnues: [
        { libelle: 'Paie fictive', createur: 'Paie fictive', producteur: 'Moteur PDF fictif' },
        { libelle: 'Autre paie', createur: 'Autre paie', producteur: '' },
        { libelle: 'Ecriture seule', createur: '', producteur: 'Ecriture seule' },
      ],
      ecartees: [],
    })
  })

  test('une signature mal formee est ecartee, jamais devinee', () => {
    const { reconnues, ecartees } = lireSignatures(
      [
        'Paie fictive',
        'a|b|c',
        '|',
        'ab|Moteur PDF',
        'Paie fictive|é!',
        // Trois cotes, meme bien formes : une barre de trop.
        'Paie fictive|Moteur PDF|Autre outil',
        // Trois signes, mais une seule lettre une fois la ponctuation retiree.
        'Paie fictive|-P-',
        '...|Moteur PDF',
        'x'.repeat(61) + '|',
        'Bonne|Signature',
      ].join(';'),
    )
    expect(reconnues).toEqual([{ libelle: 'Bonne', createur: 'Bonne', producteur: 'Signature' }])
    expect(ecartees).toEqual([
      'Paie fictive',
      'a|b|c',
      '|',
      'ab|Moteur PDF',
      'Paie fictive|é!',
      'Paie fictive|Moteur PDF|Autre outil',
      'Paie fictive|-P-',
      '...|Moteur PDF',
      'x'.repeat(61) + '|',
    ])
  })

  test('soixante signatures au plus, et un reglage absent ne reconnait rien', () => {
    const beaucoup = Array.from({ length: 70 }, (_, i) => `Paie ${100 + i}|Moteur`).join(';')
    const { reconnues, ecartees } = lireSignatures(beaucoup)
    expect(reconnues).toHaveLength(60)
    expect(ecartees).toHaveLength(10)
    expect(lireSignatures(undefined)).toEqual({ reconnues: [], ecartees: [] })
    expect(lireSignatures('')).toEqual({ reconnues: [], ecartees: [] })
  })

  test('ce qui est ecarte est rendu borne, pour le script de reglage', () => {
    const { ecartees } = lireSignatures('x'.repeat(500))
    expect(ecartees).toEqual(['x'.repeat(121)])
  })

  test('la regle lit le reglage de l environnement, vide par defaut', () => {
    vi.stubEnv('LOGICIELS_DE_PAIE_RECONNUS', '')
    expect(signaturesReconnues()).toEqual([])
    expect(jugerProprietes(ORIGINE)).toMatchObject({ constats: ['logiciel_non_reconnu'] })
    vi.stubEnv('LOGICIELS_DE_PAIE_RECONNUS', 'Paie fictive|Moteur PDF fictif')
    expect(signaturesReconnues()).toEqual([PAIE])
    expect(jugerProprietes(ORIGINE)).toMatchObject({ etat: 'origine', reconnu: 'Paie fictive' })
  })
})

describe('ce que le navigateur accepte de relire', () => {
  const NON_VERIFIABLE = {
    etat: 'non_verifiable',
    constats: ['logiciel_non_reconnu'],
    logiciel: 'Paie fictive 12',
    creeLe: '2026-11-28T09:30:00Z',
    modifieLe: null,
    enregistrements: 1,
  }

  test('les deux reponses, et elles seules : il n existe pas d etat « faux »', () => {
    expect(indicePdf.safeParse(NON_VERIFIABLE).success).toBe(true)
    expect(
      indicePdf.safeParse({
        etat: 'origine',
        reconnu: 'Paie fictive',
        logiciel: 'Paie fictive 12',
        creeLe: '2026-11-28T09:30:00Z',
      }).success,
    ).toBe(true)
    for (const etat of ['faux', 'falsifie', 'modifie', 'authentique', ''])
      expect(indicePdf.safeParse({ ...NON_VERIFIABLE, etat }).success).toBe(false)
  })

  test.each([
    ['sans aucun constat', { constats: [] }],
    ['avec un constat inconnu', { constats: ['falsifie'] }],
    ['avec plus de constats qu il n en existe', { constats: Array(9).fill('modifie') }],
    ['avec un champ de plus', { titre: 'Bulletin de Mme Dupont' }],
    ['avec un logiciel de 171 caracteres', { logiciel: 'x'.repeat(171) }],
    ['avec un logiciel vide', { logiciel: '' }],
    ['avec une date qui n est pas un instant', { creeLe: '28/11/2026' }],
    ['avec cent enregistrements', { enregistrements: 100 }],
    ['avec un nombre d enregistrements negatif', { enregistrements: -1 }],
  ])('un « non verifiable » %s est refuse', (_nom, surcharge) => {
    expect(indicePdf.safeParse({ ...NON_VERIFIABLE, ...surcharge }).success).toBe(false)
  })
})
