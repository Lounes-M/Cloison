import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  langue: { valeur: 'fr' as 'fr' | 'en' },
  accord: vi.fn(),
}))
vi.mock('@/lib/langue-espace', () => ({
  langueEspace: async () => h.langue.valeur,
  titreEspace: async (fr: string, en: string) => ({
    title: h.langue.valeur === 'en' ? en : fr,
    robots: { index: false, follow: false },
  }),
}))
vi.mock('@/lib/bailleur/accord', () => ({ accordDeLaPage: h.accord }))
vi.mock('@/lib/bailleur/action-accord', () => ({
  afficherSyntheseBailleur: vi.fn(),
  repondreAuDossier: vi.fn(),
}))
vi.mock('@/lib/agences/action-accord-bailleur', () => ({
  envoyerLienBailleur: vi.fn(),
  retirerLienBailleur: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import PageLienBailleur, { generateMetadata as titreLien } from '@/app/(porteur)/bailleur/[id]/page'
import PageLienBailleurInvalide, {
  generateMetadata as titreInvalide,
} from '@/app/(porteur)/bailleur/page'
import { SyntheseBailleur } from '@/components/bailleur/SyntheseBailleur'
import { AccordBailleur } from '@/components/dossiers/AccordBailleur'
import type { AccordsBailleur, LienBailleur } from '@/lib/agences/accords-bailleur'
import type { AccordLu } from '@/lib/bailleur/accord'
import { accordBailleur as fr } from '@/lib/content/accord-bailleur'
import * as courrielsFr from '@/lib/content/courriels'
import { accordBailleur as en } from '@/lib/content/en/accord-bailleur'
import * as courrielsEn from '@/lib/content/en/courriels'
import { natures as naturesEn } from '@/lib/content/en/espace'
import { synthese as syntheseEn } from '@/lib/content/en/synthese'
import { natures as naturesFr } from '@/lib/content/espace'
import { synthese as syntheseFr } from '@/lib/content/synthese'
import { courrielsPour } from '@/lib/courriels/notifications'
import type { DonneesSynthese } from '@/lib/dossiers/synthese-donnees'
import { ligneAccesGarant } from '@/lib/journal/ligne-garant'

/**
 * L'accord du bailleur par lien (migration 0117) : ce que les pages ecrivent,
 * pour le bailleur et pour l'agence, dans les deux langues, et ce que disent
 * l'historique du garant et les courriels d'annonce.
 */

const ACCORD = '22222222-2222-4222-8222-222222222222'
const DOSSIER = '11111111-1111-4111-8111-111111111111'
const VUE = 'c'.repeat(64)
const b = fr.bailleur
const a = fr.agence
const pdf = syntheseFr.pdf

const texte = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s+/g, ' ')

const synthese: DonneesSynthese = {
  reference: 'CL-7K2M',
  statut: 'complet',
  demonstration: false,
  locataire: 'Camille Martin',
  loyer_cents: 95000,
  logement: 'T2 rue des Lilas',
  agence: 'Agence des Lilas',
  seuil: 3,
  engagement: {
    garant: 'Dominique Martin',
    couvre: 'loyer_charges',
    plafond_cents: 3420050,
    jusqu_au: '2029-12-31',
    solidaire: true,
    mention_le: '2026-12-20T09:00:00+00:00',
    ratio: 3.42,
    calcule_le: '2026-12-20T23:30:00+00:00',
  },
  groupe: null,
  pieces: [
    {
      type: 'bulletin_paie',
      documents: 3,
      depose_le: '2026-12-18T09:00:00+00:00',
      examen: 'examine',
      examine_le: '2026-12-21T09:00:00+00:00',
    },
    {
      type: 'avis_imposition',
      documents: 1,
      depose_le: '2026-12-18T09:05:00+00:00',
      examen: 'a_revoir',
      examine_le: '2026-12-21T09:05:00+00:00',
    },
    {
      type: 'piece_identite',
      documents: 1,
      depose_le: '2026-12-18T09:10:00+00:00',
      examen: null,
      examine_le: null,
    },
  ],
  acte: null,
}
const porte: AccordLu = {
  id: ACCORD,
  langue: 'fr',
  expire_le: '2026-12-30T11:30:00+00:00',
  reference: 'CL-7K2M',
  agence: 'Agence des Lilas',
  logement: 'T2 rue des Lilas',
  consultable: false,
  epuise: false,
  discussion_le: null,
  accepte_le: null,
  synthese: null,
  empreinte: null,
}
const affichee: AccordLu = { ...porte, consultable: true, synthese, empreinte: VUE }

beforeEach(() => {
  h.langue.valeur = 'fr'
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('la page d un lien refuse', () => {
  const page = async (etat?: string | string[]) =>
    renderToStaticMarkup(
      await PageLienBailleurInvalide({ searchParams: Promise.resolve(etat ? { etat } : {}) }),
    )

  test('elle dit que le lien ne s ouvre plus, sans dire pourquoi, et quoi faire', async () => {
    const html = await page()
    expect(html.match(/<h1/g)).toHaveLength(1)
    const lu = texte(html)
    expect(lu).toContain(b.invalide.titre)
    expect(lu).toContain(b.invalide.texte)
    expect(lu).toContain(b.etiquette)
    expect(lu).toContain('demandez un nouveau lien à votre agence')
  })

  test('une panne ne se dit pas comme un lien mort', async () => {
    const lu = texte(await page('indisponible'))
    expect(lu).toContain(b.indisponible.titre)
    expect(lu).toContain('Votre lien reste valable')
    expect(lu).not.toContain(b.invalide.titre)
  })

  test('tout autre parametre rend la page ordinaire', async () => {
    for (const etat of ['relire', 'invalide', ['indisponible', 'x']])
      expect(texte(await page(etat as string)), String(etat)).toContain(b.invalide.titre)
  })

  test('elle ne propose aucun formulaire : rien ne se devine ni ne se retrouve ici', async () => {
    const html = await page()
    expect(html).not.toContain('<form')
    expect(html).not.toContain('<input')
  })

  test('en anglais, la page suit, titre compris', async () => {
    h.langue.valeur = 'en'
    expect(texte(await page())).toContain(en.bailleur.invalide.titre)
    expect(await titreInvalide()).toMatchObject({
      title: 'Link expired',
      robots: { index: false, follow: false },
    })
    h.langue.valeur = 'fr'
    expect(await titreInvalide()).toMatchObject({ title: 'Lien expiré' })
  })
})

describe('la page du lien', () => {
  const page = async (etat?: string) =>
    renderToStaticMarkup(
      await PageLienBailleur({
        params: Promise.resolve({ id: ACCORD }),
        searchParams: Promise.resolve(etat ? { etat } : {}),
      }),
    )

  test('un lien qui ne s ouvre plus renvoie a la page qui le dit', async () => {
    h.accord.mockResolvedValue({ etat: 'absent' })
    await expect(page()).rejects.toThrow(/^REDIRECTION:\/bailleur$/)
    expect(h.accord).toHaveBeenCalledWith(ACCORD)
  })

  test('une panne se dit sur place : recharger suffit', async () => {
    h.accord.mockResolvedValue({ etat: 'panne' })
    const lu = texte(await page())
    expect(lu).toContain(b.indisponible.titre)
    expect(lu).toContain(b.indisponible.texte)
    expect(lu).not.toContain(b.invalide.titre)
  })

  test('le titre de l onglet ne dit rien du candidat', async () => {
    expect(await titreLien()).toMatchObject({
      title: 'Candidature présentée par votre agence',
      robots: { index: false, follow: false },
    })
  })

  describe('la porte', () => {
    beforeEach(() => h.accord.mockResolvedValue({ etat: 'lu', accord: porte }))

    test('elle nomme l agence et le logement, et rien du candidat', async () => {
      const html = await page()
      expect(html.match(/<h1/g)).toHaveLength(1)
      const lu = texte(html)
      expect(lu).toContain(b.porte.titre('Agence des Lilas'))
      expect(lu).toContain(b.porte.texte('T2 rue des Lilas'))
      expect(lu).toContain(b.porte.contenu)
      expect(lu).toContain('CL-7K2M')
      for (const interdit of ['Camille', 'Dominique', '950', '3,42', pdf.locataire, pdf.garant])
        expect(lu, interdit).not.toContain(interdit)
    })

    test('elle previent que chaque affichage est inscrit a l historique que le garant lit', async () => {
      const lu = texte(await page())
      expect(lu).toContain(b.porte.trace)
      expect(lu).toContain('que le garant peut consulter')
      expect(lu).toContain('trente minutes')
    })

    test('le seul geste propose est d afficher la synthese, par un formulaire', async () => {
      const html = await page()
      expect(html.match(/<form/g)).toHaveLength(1)
      expect(html).toContain(`<input type="hidden" name="accord" value="${ACCORD}"/>`)
      expect(html).toMatch(new RegExp(`<button type="submit"[^>]*>${b.porte.bouton}</button>`))
      // Aucun lien ne montre la synthese : un robot qui suit les liens ne la voit pas.
      expect(html.match(/<a /g)).toHaveLength(1)
      expect(html).toContain('href="/confidentialite"')
      // Le jeton n'est ecrit nulle part dans la page.
      expect(html).not.toMatch(/[A-Za-z0-9_-]{43}/)
    })

    test('l echeance du lien est dite a l heure de Paris', async () => {
      // 11 h 30 UTC en decembre : 12 h 30 a Paris.
      expect(texte(await page())).toContain('Ce lien vaut jusqu’au 30 décembre 2026 à 12:30.')
    })

    test('sans logement designe, la page parle de « votre logement »', async () => {
      h.accord.mockResolvedValue({ etat: 'lu', accord: { ...porte, logement: null } })
      expect(texte(await page())).toContain(b.porte.texte(null))
    })

    test('un lien trop ouvert le dit, et ne propose plus le geste', async () => {
      h.accord.mockResolvedValue({ etat: 'lu', accord: { ...porte, epuise: true } })
      const html = await page()
      expect(texte(html)).toContain(b.porte.epuise)
      expect(html).not.toContain('<form')
    })

    test('revenu apres trente minutes, le bailleur lit pourquoi le geste est redemande', async () => {
      expect(texte(await page())).not.toContain(b.reponse.erreurs.relire)
      expect(texte(await page('relire'))).toContain(b.reponse.erreurs.relire)
      expect(texte(await page('autre'))).not.toContain(b.reponse.erreurs.relire)
    })

    test('une reponse deja donnee se relit des la porte', async () => {
      h.accord.mockResolvedValue({
        etat: 'lu',
        accord: { ...porte, discussion_le: '2026-12-22T23:30:00+00:00' },
      })
      // 23 h 30 UTC le 22 : deja le 23 a Paris.
      expect(texte(await page())).toContain(b.porte.dejaDiscussion('23 décembre 2026'))
      h.accord.mockResolvedValue({
        etat: 'lu',
        accord: {
          ...porte,
          discussion_le: '2026-12-22T23:30:00+00:00',
          accepte_le: '2026-12-23T08:00:00+00:00',
        },
      })
      const lu = texte(await page())
      expect(lu).toContain(b.porte.dejaAccepte('23 décembre 2026'))
      // L'accord l'emporte : la demande d'en parler ne se redit pas.
      expect(lu).not.toContain('Vous avez demandé à en parler')
    })

    test('la note de confidentialite dit ce qui est traite du bailleur, et mene a la politique', async () => {
      const html = await page()
      expect(texte(html)).toContain(b.confidentialite.texte)
      expect(html).toContain(`href="/confidentialite"`)
      h.langue.valeur = 'en'
      expect(await page()).toContain(`href="/en/confidentialite"`)
    })
  })

  describe('la synthese affichee', () => {
    beforeEach(() => h.accord.mockResolvedValue({ etat: 'lu', accord: affichee }))

    test('elle dit qui candidate, pour quel loyer, avec quel garant et quel engagement', async () => {
      const html = await page()
      expect(html.match(/<h1/g)).toHaveLength(1)
      const lu = texte(html)
      expect(lu).toContain(pdf.titre)
      expect(lu).toContain(b.synthese.sousTitre('Agence des Lilas', '23 décembre 2026'))
      for (const attendu of [
        'CL-7K2M',
        'Camille Martin',
        'T2 rue des Lilas',
        '950 €',
        'Dominique Martin',
        pdf.statuts.complet,
        pdf.ratio('3,42'),
        pdf.atteint,
        pdf.seuil('3,00'),
        // 23 h 30 UTC le 20 : le 21 a Paris.
        pdf.calcule('21 décembre 2026'),
        pdf.solidaire,
        pdf.couvertures.loyer_charges,
        '34 200,50 €',
        pdf.jusquAu('31 décembre 2029'),
        pdf.mentionEcrite('20 décembre 2026'),
        pdf.actes.aucun,
        b.synthese.pied,
      ])
        expect(lu, attendu).toContain(attendu)
    })

    test('elle dit ce qui a ete examine, nature par nature, et ce que l examen ne certifie pas', async () => {
      const lu = texte(await page())
      expect(lu).toContain(naturesFr.bulletin_paie)
      expect(lu).toContain(pdf.documents(3))
      expect(lu).toContain(pdf.examineLe('21 décembre 2026'))
      expect(lu).toContain(pdf.examens.a_revoir)
      expect(lu).toContain(pdf.examens.a_examiner)
      expect(lu).toContain(pdf.bilan(1, 3))
      expect(lu).toContain(pdf.piecesNote)
    })

    test('elle ne montre aucun revenu, et le dit', async () => {
      const lu = texte(await page())
      expect(lu).toContain(pdf.ratioNote)
      expect(lu).not.toMatch(/revenu[^.]*\d/i)
    })

    test('la reponse porte l empreinte de ce qui est affiche', async () => {
      const html = await page()
      expect(html.match(/<form/g)).toHaveLength(2)
      expect(html.match(new RegExp(`name="empreinte" value="${VUE}"`, 'g'))).toHaveLength(2)
      expect(html.match(new RegExp(`name="accord" value="${ACCORD}"`, 'g'))).toHaveLength(2)
      expect(html).toContain('name="reponse" value="accepte"')
      expect(html).toContain('name="reponse" value="discussion"')
      const lu = texte(html)
      expect(lu).toContain(b.reponse.accepter)
      expect(lu).toContain(b.reponse.discuter)
    })

    test('ni refus ni texte libre : rien de ce que le bailleur ecrirait ne part a l agence', async () => {
      const html = await page()
      expect(html).not.toContain('<textarea')
      expect(html).not.toMatch(/<input[^>]*type="text"/)
      expect(html).not.toMatch(/refus/i)
    })

    test('il lit ce que sa reponse vaut, et le rappel de la loi', async () => {
      const lu = texte(await page())
      expect(lu).toContain(b.reponse.aide)
      expect(lu).toContain('Ce n’est ni une signature ni un bail')
      expect(lu).toContain(b.reponse.definitif)
      expect(lu).toContain('article 1er de la loi du 6 juillet 1989')
      expect(lu).toContain(b.reponse.lu)
    })

    test('apres une demande d en parler, l accord reste possible et la demande ne se refait pas', async () => {
      h.accord.mockResolvedValue({
        etat: 'lu',
        accord: { ...affichee, discussion_le: '2026-12-22T10:00:00+00:00' },
      })
      const html = await page()
      expect(texte(html)).toContain(b.reponse.discussion('22 décembre 2026'))
      expect(html.match(/<form/g)).toHaveLength(1)
      expect(html).toContain('name="reponse" value="accepte"')
      expect(html).not.toContain('name="reponse" value="discussion"')
    })

    test('un accord donne se relit, tel qu il a ete accepte, sans rien a refaire', async () => {
      h.accord.mockResolvedValue({
        etat: 'lu',
        accord: { ...affichee, accepte_le: '2026-12-22T10:00:00+00:00' },
      })
      const html = await page()
      const lu = texte(html)
      expect(lu).toContain(b.reponse.accepte('22 décembre 2026'))
      expect(lu).toContain(b.synthese.sousTitreAcceptee('Agence des Lilas'))
      expect(lu).not.toContain('Dossier tel qu’il est le')
      expect(lu).toContain('Camille Martin')
      expect(html).not.toContain('<form')
    })
  })
})

describe('la synthese, a l ecran', () => {
  const rendre = (d: Partial<DonneesSynthese> = {}, langue: 'fr' | 'en' = 'fr') =>
    texte(
      renderToStaticMarkup(
        SyntheseBailleur({
          donnees: { ...synthese, ...d },
          langue,
          textes: langue === 'en' ? syntheseEn.pdf : pdf,
          natures: langue === 'en' ? naturesEn : naturesFr,
        }),
      ),
    )

  test('un ratio sous le seuil se dit sans detour', () => {
    const lu = rendre({ engagement: { ...synthese.engagement!, ratio: 2.99 } })
    expect(lu).toContain(pdf.ratio('2,99'))
    expect(lu).toContain(pdf.nonAtteint)
    expect(lu).not.toContain(pdf.atteint)
  })

  test('un ratio egal au seuil l atteint', () => {
    const lu = rendre({ engagement: { ...synthese.engagement!, ratio: 3 } })
    expect(lu).toContain(pdf.atteint)
    expect(lu).not.toContain(pdf.nonAtteint)
  })

  test('sans ratio calcule, ni verdict ni chiffre', () => {
    const lu = rendre({ engagement: { ...synthese.engagement!, ratio: null, calcule_le: null } })
    expect(lu).toContain(pdf.ratioAttente)
    expect(lu).not.toContain(pdf.atteint)
    expect(lu).not.toContain(pdf.nonAtteint)
    expect(lu).not.toContain('Calculé le')
  })

  test('sans engagement, la synthese le dit au lieu de laisser des cases vides', () => {
    const lu = rendre({ engagement: null })
    expect(lu).toContain(pdf.engagementAucun)
    expect(lu).toContain(pdf.ratioAttente)
    expect(lu).toContain(`${pdf.garant} ${pdf.nonRenseigne}`)
    expect(lu).not.toContain(pdf.nature)
  })

  test('ce qui manque au dossier se lit « non renseigne », jamais vide', () => {
    const lu = rendre({ locataire: null, loyer_cents: null, logement: null })
    expect(lu).toContain(`${pdf.locataire} ${pdf.nonRenseigne}`)
    expect(lu).toContain(`${pdf.loyer} ${pdf.nonRenseigne}`)
    expect(lu).not.toContain(pdf.logement)
  })

  test('un engagement sans plafond ni terme le dit', () => {
    const lu = rendre({
      engagement: {
        ...synthese.engagement!,
        plafond_cents: null,
        jusqu_au: null,
        solidaire: false,
        couvre: 'loyer',
        mention_le: null,
      },
    })
    for (const attendu of [
      pdf.sansPlafond,
      pdf.dureeDuBail,
      pdf.simple,
      pdf.couvertures.loyer,
      pdf.mentionAbsente,
    ])
      expect(lu, attendu).toContain(attendu)
  })

  test('deux garants : la solvabilite commune se lit, ou son attente', () => {
    expect(rendre({ groupe: { reference: 'CL-9P4Q', ratio: 4.5 } })).toContain(
      pdf.groupe('4,50', 'CL-9P4Q'),
    )
    expect(rendre({ groupe: { reference: 'CL-9P4Q', ratio: null } })).toContain(
      pdf.groupeAttente('CL-9P4Q'),
    )
    expect(rendre()).not.toContain('Deux garants')
  })

  test('sans piece, la synthese le dit, sans bilan', () => {
    const lu = rendre({ pieces: [] })
    expect(lu).toContain(pdf.piecesAucune)
    expect(lu).not.toContain('par un collaborateur de l’agence')
  })

  test('une nature inconnue de l ecran garde son nom plutot que de disparaitre', () => {
    const lu = rendre({ pieces: [{ ...synthese.pieces[0]!, type: 'nature_future' }] })
    expect(lu).toContain('nature_future')
  })

  test.each([
    [null, 'transmis', 'aucun'],
    ['a_valider', 'transmis', 'preparation'],
    ['en_cours', 'transmis', 'en_cours'],
    ['incertain', 'transmis', 'incertain'],
    ['archive', 'signe', 'archive'],
    [null, 'signe', 'signe'],
  ] as const)('l acte %s d un dossier %s se lit « %s »', (acte, statut, attendu) => {
    expect(rendre({ acte, statut })).toContain(pdf.actes[attendu])
  })

  test('un dossier de demonstration le dit en tete', () => {
    expect(rendre({ demonstration: true })).toContain(pdf.demonstration)
    expect(rendre()).not.toContain(pdf.demonstration)
  })

  test('en anglais, les montants, les dates et les mots suivent', () => {
    const lu = rendre({}, 'en')
    const e = syntheseEn.pdf
    for (const attendu of [
      '€950',
      '€34,200.50',
      e.ratio('3.42'),
      e.atteint,
      e.seuil('3.00'),
      e.jusquAu('31 December 2029'),
      naturesEn.bulletin_paie,
      e.examineLe('21 December 2026'),
    ])
      expect(lu, attendu).toContain(attendu)
    expect(lu).not.toContain(pdf.atteint)
  })

  test('elle ne porte aucun script ni formulaire : c est une page a lire', () => {
    const html = renderToStaticMarkup(
      SyntheseBailleur({ donnees: synthese, langue: 'fr', textes: pdf, natures: naturesFr }),
    )
    expect(html).not.toMatch(/<(script|form|input|button|a) /)
    expect(html.match(/<h2/g)).toHaveLength(5)
  })
})

describe('la rubrique de l agence', () => {
  const lien = (v: Partial<LienBailleur> = {}): LienBailleur => ({
    id: ACCORD,
    destinataire: 'p***@exemple.fr',
    langue: 'fr',
    par: 'agent@agence-lilas.fr',
    envoye_le: '2026-12-22T09:15:00+00:00',
    expire_le: '2026-12-29T09:15:00+00:00',
    etat: 'ouvert',
    ouvert_le: null,
    ouvertures: 0,
    discussion_le: null,
    accepte_le: null,
    a_jour: null,
    retire_le: null,
    ...v,
  })
  const rubrique = async (
    v: Partial<Parameters<typeof AccordBailleur>[0]> & { liens?: LienBailleur[] } = {},
  ) => {
    const { liens, ...reste } = v
    const accords: AccordsBailleur | null =
      'accords' in reste ? reste.accords! : { envoi: 'ouvert', liens: liens ?? [] }
    const rendu = await AccordBailleur({
      dossierId: DOSSIER,
      statut: 'complet',
      demonstration: false,
      agenceVerifiee: true,
      panne: false,
      ...reste,
      accords,
    })
    return rendu ? renderToStaticMarkup(rendu) : null
  }

  test('sur un dossier complet, elle propose l envoi et explique ce que le bailleur verra', async () => {
    const html = (await rubrique())!
    expect(html).toContain('<section id="bailleur"')
    const lu = texte(html)
    expect(lu).toContain(a.titre)
    expect(lu).toContain(a.aide)
    expect(lu).toContain(a.envoi.adresse)
    expect(lu).toContain(a.envoi.adresseAide)
    expect(lu).toContain(a.envoi.bouton)
    expect(html).toContain(`<input type="hidden" name="dossier" value="${DOSSIER}"/>`)
    // Sans lien parti, ni liste ni note sur la nature des reponses.
    expect(lu).not.toContain(a.liste)
    expect(lu).not.toContain(a.nature)
  })

  test('elle s efface la ou elle n a rien a dire', async () => {
    for (const statut of ['ouvert', 'depot_en_cours', 'signe', 'refuse'])
      expect(await rubrique({ statut }), statut).toBeNull()
    expect(await rubrique({ agenceVerifiee: false })).toBeNull()
    expect(await rubrique({ accords: null, statut: 'signe' })).toBeNull()
  })

  test('un dossier de demonstration ne fait partir aucun lien, et dit pourquoi', async () => {
    const html = (await rubrique({ demonstration: true }))!
    expect(texte(html)).toContain(a.demonstration)
    expect(html).not.toContain('<form')
  })

  test('une lecture en panne se dit, sans formulaire qui echouerait', async () => {
    const html = (await rubrique({ panne: true, accords: null }))!
    expect(texte(html)).toContain(a.indisponible)
    expect(html).not.toContain('<form')
  })

  test('un dossier que la base ne montre pas ne propose rien', async () => {
    const html = (await rubrique({ accords: null }))!
    expect(html).not.toContain('<form')
    expect(texte(html)).not.toContain(a.indisponible)
  })

  test.each([
    ['plafond', a.fermes.plafond],
    ['ferme', a.fermes.ferme],
  ] as const)('un envoi %s se dit a la place du formulaire', async (envoi, attendu) => {
    const html = (await rubrique({ accords: { envoi, liens: [lien()] } }))!
    expect(texte(html)).toContain(attendu)
    expect(html).not.toContain('name="adresse"')
  })

  test('un lien parti dit a qui, quand, par qui, et jusqu a quand il vaut', async () => {
    const lu = texte((await rubrique({ liens: [lien()] }))!)
    expect(lu).toContain(a.liste)
    // 9 h 15 UTC en decembre : 10 h 15 a Paris.
    expect(lu).toContain(a.envoye('22 décembre 2026 à 10:15', 'p***@exemple.fr'))
    expect(lu).toContain(a.par('agent@agence-lilas.fr'))
    expect(lu).toContain(a.etats.ouvert('29 décembre 2026 à 10:15'))
    expect(lu).toContain(a.jamaisOuvert)
    expect(lu).toContain(a.nature)
  })

  test('sans auteur connu, la ligne ne laisse pas un « par » orphelin', async () => {
    const lu = texte((await rubrique({ liens: [lien({ par: null })] }))!)
    expect(lu).toContain(a.envoye('22 décembre 2026 à 10:15', 'p***@exemple.fr'))
    expect(lu).not.toMatch(/exemple\.fr par /)
  })

  test('les affichages du bailleur se comptent', async () => {
    const une = texte(
      (await rubrique({
        liens: [lien({ ouvert_le: '2026-12-22T10:00:00+00:00', ouvertures: 1 })],
      }))!,
    )
    expect(une).toContain(a.ouvert('22 décembre 2026 à 11:00', 1))
    expect(une).not.toContain(a.jamaisOuvert)
    const trois = texte(
      (await rubrique({
        liens: [lien({ ouvert_le: '2026-12-22T10:00:00+00:00', ouvertures: 3 })],
      }))!,
    )
    expect(trois).toContain('Synthèse affichée 3 fois par le bailleur')
  })

  test('la reponse du bailleur se lit avec sa date', async () => {
    const parler = texte(
      (await rubrique({ liens: [lien({ discussion_le: '2026-12-22T11:00:00+00:00' })] }))!,
    )
    expect(parler).toContain(a.discussion('22 décembre 2026 à 12:00'))
    const accord = texte(
      (await rubrique({
        liens: [
          lien({
            discussion_le: '2026-12-22T11:00:00+00:00',
            accepte_le: '2026-12-22T15:00:00+00:00',
            a_jour: true,
          }),
        ],
      }))!,
    )
    expect(accord).toContain(a.accepte('22 décembre 2026 à 16:00'))
    // L'accord l'emporte sur la demande d'en parler qui l'a precede.
    expect(accord).not.toContain('souhaite en parler')
    expect(accord).not.toContain(a.change)
  })

  test('un dossier qui a change depuis l accord le dit, et seulement alors', async () => {
    const change = texte(
      (await rubrique({
        liens: [lien({ accepte_le: '2026-12-22T15:00:00+00:00', a_jour: false })],
      }))!,
    )
    expect(change).toContain(a.change)
    // Sans accord, « pas a jour » ne veut rien dire.
    const sans = texte((await rubrique({ liens: [lien({ a_jour: false })] }))!)
    expect(sans).not.toContain(a.change)
  })

  test.each([
    ['expire', {}, a.etats.expire('29 décembre 2026')],
    ['retire', { retire_le: '2026-12-23T08:00:00+00:00' }, a.etats.retire('23 décembre 2026')],
    ['ferme', {}, a.etats.ferme()],
  ] as const)('un lien %s le dit, et ne se retire plus', async (etat, v, attendu) => {
    const html = (await rubrique({ liens: [lien({ etat, ...v })] }))!
    expect(texte(html)).toContain(attendu)
    expect(html).not.toContain('name="accord"')
    expect(texte(html)).not.toContain(a.retirer)
  })

  test('seul un lien ouvert se retire, chacun par son propre formulaire', async () => {
    const autre = '33333333-3333-4333-8333-333333333333'
    const html = (await rubrique({
      liens: [lien(), lien({ id: autre }), lien({ id: DOSSIER, etat: 'expire' })],
    }))!
    expect(html.match(/name="accord"/g)).toHaveLength(2)
    expect(html).toContain(`name="accord" value="${ACCORD}"`)
    expect(html).toContain(`name="accord" value="${autre}"`)
    expect(texte(html).split(a.retirer)).toHaveLength(3)
  })

  test('un dossier signe garde la trace des liens, sans proposer d envoi', async () => {
    const html = (await rubrique({
      statut: 'signe',
      accords: {
        envoi: 'ferme',
        liens: [lien({ etat: 'ferme', accepte_le: '2026-12-22T15:00:00+00:00', a_jour: true })],
      },
    }))!
    const lu = texte(html)
    expect(lu).toContain(a.fermes.ferme)
    expect(lu).toContain(a.accepte('22 décembre 2026 à 16:00'))
    expect(html).not.toContain('name="adresse"')
  })

  test('en anglais, la rubrique suit', async () => {
    h.langue.valeur = 'en'
    const lu = texte((await rubrique({ liens: [lien()] }))!)
    expect(lu).toContain(en.agence.titre)
    expect(lu).toContain(en.agence.envoye('22 December 2026 at 10:15', 'p***@exemple.fr'))
    expect(lu).not.toContain(a.titre)
  })
})

describe('ce que le garant lit dans son historique', () => {
  const ligne = (action: string, acteur: string, identite: string | null = null, langue = 'fr') =>
    ligneAccesGarant(
      { action, acteur, identite, quand: '2026-12-22T09:15:00+00:00' },
      langue as 'fr' | 'en',
      'Agence des Lilas',
    ).texte

  test('l envoi du lien, avec le collaborateur qui l a demande', () => {
    expect(ligne('accord_bailleur_demande', 'agence', 'agent@agence-lilas.fr')).toBe(
      '22/12/2026 10:15 (heure de Paris) : Lien vers la synthèse envoyé au bailleur par l’agence Agence des Lilas (agent@agence-lilas.fr).',
    )
  })

  test('chaque affichage par le bailleur, sans autre identite que ce mot', () => {
    expect(ligne('accord_bailleur_ouvert', 'bailleur')).toBe(
      '22/12/2026 10:15 (heure de Paris) : Synthèse affichée par le bailleur.',
    )
    // Meme si une ligne en portait une, l'identite ne suit que l'agence.
    expect(ligne('accord_bailleur_ouvert', 'bailleur', 'p***@exemple.fr')).not.toContain('@')
  })

  test('en anglais aussi', () => {
    expect(ligne('accord_bailleur_ouvert', 'bailleur', null, 'en')).toContain(
      'Summary displayed by the landlord.',
    )
    expect(ligne('accord_bailleur_demande', 'agence', null, 'en')).toContain(
      'Link to the summary sent to the landlord',
    )
  })
})

describe('l annonce de la reponse', () => {
  const dossier = (statut: string) => ({
    id: DOSSIER,
    reference: 'CL-7K2M',
    statut,
    email_locataire: 'locataire@exemple.fr',
    email_garant: 'garant@exemple.fr',
    demonstration: false,
    secondaire: false,
  })

  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://cloison.test'))
  afterEach(() => vi.unstubAllEnvs())

  test.each(['bailleur_accepte', 'bailleur_discussion'])(
    '%s : seule l agence recoit un courriel, jamais le locataire ni le garant',
    (statut) => {
      const envois = courrielsPour(dossier(statut), ['agent@agence-lilas.fr'])
      expect(envois.map((e) => e.categorie)).toEqual(['agence'])
      expect(envois[0]!.a).toEqual(['agent@agence-lilas.fr'])
      expect(envois[0]!.sujet).toBe(courrielsFr.agence[statut]!.sujet('CL-7K2M'))
      expect(envois[0]!.texte).toContain(courrielsFr.agence[statut]!.texte)
      expect(envois[0]!.texte).toContain(`https://cloison.test/espace/dossiers/${DOSSIER}`)
      // Sans contact a prevenir, rien ne part du tout.
      expect(courrielsPour(dossier(statut), [])).toEqual([])
    },
  )

  test('aucun texte n existe pour ces evenements cote locataire ou garant, dans aucune langue', () => {
    for (const textes of [courrielsFr, courrielsEn])
      for (const cle of ['bailleur_accepte', 'bailleur_discussion']) {
        expect(textes.locataire[cle]).toBeUndefined()
        expect(textes.garant[cle]).toBeUndefined()
        expect(textes.agence[cle]).toBeDefined()
      }
  })

  test('le courriel dit ce que la reponse est, et ce qu elle n est pas', () => {
    expect(courrielsFr.agence.bailleur_accepte!.texte).toContain('pas une signature')
    expect(courrielsEn.agence.bailleur_accepte!.texte).toContain('not a signature')
    expect(courrielsFr.agence.bailleur_discussion!.texte).toContain('en parler avec vous')
    // Rien du candidat dans l'objet : la reference suffit.
    expect(courrielsFr.agence.bailleur_accepte!.sujet('CL-7K2M')).toBe(
      'Dossier CL-7K2M : le bailleur accepte le candidat',
    )
  })

  test('chaque contact lit l annonce dans sa langue', () => {
    const envois = courrielsPour(
      dossier('bailleur_accepte'),
      ['agent@agence-lilas.fr', 'agent.en@agence-lilas.fr'],
      (adresse) => (adresse.startsWith('agent.en') ? 'en' : 'fr'),
    )
    expect(envois.map((e) => [e.categorie, e.a])).toEqual([
      ['agence', ['agent@agence-lilas.fr']],
      ['agence', ['agent.en@agence-lilas.fr']],
    ])
    expect(envois[1]!.sujet).toBe(courrielsEn.agence.bailleur_accepte!.sujet('CL-7K2M'))
  })
})
