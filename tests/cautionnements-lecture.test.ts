import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as Parcours from '@/lib/signature/parcours'

// Le vrai module, observe : chaque cle d'acte ouverte est gardee ici, pour
// verifier qu'elle est effacee sitot le contexte lu.
const h = vi.hoisted(() => ({ cles: [] as Buffer[] }))
vi.mock('@/lib/signature/parcours', async (importOriginal) => {
  const reel = await importOriginal<typeof Parcours>()
  const garder = <T extends { cle: Buffer }>(ouvert: T) => {
    h.cles.push(ouvert.cle)
    return ouvert
  }
  return {
    ...reel,
    ouvrirContexteScelle: (...args: Parameters<typeof reel.ouvrirContexteScelle>) =>
      garder(reel.ouvrirContexteScelle(...args)),
    ouvrirContexteActe: (...args: Parameters<typeof reel.ouvrirContexteActe>) =>
      garder(reel.ouvrirContexteActe(...args)),
  }
})

import {
  chercherRegistre,
  correspond,
  fonctionAbsente,
  lireCautionnement,
  lireExport,
  lirePrecedent,
  lireRegistre,
  normaliser,
  presenter,
  RegistreTropGrand,
  type Cautionnement,
  type LigneRegistre,
} from '@/lib/agences/cautionnements'
import { joursAvant } from '@/lib/agences/cautionnements-jours'
import { MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { dossierActe, type ContexteActe, type RegistreActe } from '@/lib/signature/parcours-types'

// Le registre des cautionnements (0111), cote serveur : ce que la base rend,
// ce que le contexte scelle de chaque acte y ajoute, et ce qui se passe quand
// l'un des deux manque.
const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const DOSSIER = '22222222-2222-4222-8222-222222222222'

const REGISTRE: RegistreActe = {
  source: 'modele',
  locataire: 'Alex Fictif',
  logement: '3 allée des Modèles, 75011 Paris',
  solidaire: true,
  couvre: 'loyer_charges',
  plafond_cents: 1200000,
  jusqu_au: '2029-08-31',
}

function contexteDe(id: string, o: Record<string, unknown> = {}) {
  return {
    version: 4,
    id,
    dossier: DOSSIER,
    prenom: 'Dominique',
    nom: 'Martin',
    email: 'garant@example.invalid',
    telephone: '+33600000000',
    page: 1,
    x: 40,
    y: 40,
    validite: { bailleur: 'physique', couverture: 'aucune', locataire: 'autre' },
    declare_le: '2026-12-15T09:30:00.000Z',
    engagement: { jusqu_au: '2029-08-31' },
    registre: REGISTRE,
    ...o,
  }
}

/** La cle scellee et le contexte chiffre d'un acte, tels que la base les rend. */
function scelles(contexte: unknown) {
  const cle = randomBytes(32)
  try {
    return {
      cle_scellee: hex(scellerMaitresse(cle)),
      contexte_chiffre: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
    }
  } finally {
    cle.fill(0)
  }
}

function ligne(o: Partial<LigneRegistre> & { contexte?: unknown } = {}): LigneRegistre {
  const id = o.id ?? randomUUID()
  const { contexte, ...reste } = o
  return {
    id,
    modele: MODELE_CAUTIONNEMENT,
    archive_le: '2026-12-15T13:00:00+00:00',
    conserver_jusqu_au: '2036-12-15T13:00:00+00:00',
    environnement: 'production',
    ...(contexte === null
      ? { cle_scellee: null, contexte_chiffre: null }
      : scelles(contexte ?? contexteDe(id))),
    duree: 'determinee',
    jusqu_au: '2029-08-31',
    fin_le: '2029-08-31',
    motif: 'echeance',
    etat: 'en_cours',
    logement_id: null,
    logement: null,
    colocation_id: null,
    renouvelle: null,
    renouvele_par: null,
    dossier_renouvellement: null,
    evenements: [],
    ...reste,
  }
}

/** Un evenement en vigueur, tel que la base le rend avec sa ligne. */
function evenement(
  nature: LigneRegistre['evenements'][number]['nature'],
): LigneRegistre['evenements'][number] {
  return {
    id: randomUUID(),
    nature,
    effet_le: '2027-03-31',
    recu_le: nature === 'resiliation' ? '2027-01-10' : null,
    saisi_le: '2027-01-11T09:00:00+00:00',
  }
}

type Reponse = { data: unknown; error: unknown }
function base(repondre: (nom: string, args: Record<string, unknown>) => Reponse) {
  const rpc = vi.fn(async (nom: string, args: Record<string, unknown>) => repondre(nom, args))
  return { rpc } as unknown as { rpc: typeof rpc } & Parameters<typeof lireRegistre>[0]
}
const ABSENTE = { code: 'PGRST202', message: 'Could not find the function' }

beforeEach(() => {
  h.cles.length = 0
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('une ligne, telle que la page la montre', () => {
  test('le contexte version 4 donne le garant, le locataire, le logement et l engagement', () => {
    const l = ligne({ logement: 'T2 Gerland', logement_id: randomUUID() })
    expect(presenter(l)).toEqual({
      id: l.id,
      modele: MODELE_CAUTIONNEMENT,
      environnement: 'production',
      archiveLe: l.archive_le,
      conserverJusquAu: l.conserver_jusqu_au,
      lisible: true,
      garant: 'Dominique Martin',
      registre: REGISTRE,
      bien: 'T2 Gerland',
      logementId: l.logement_id,
      duree: 'determinee',
      jusquAu: '2029-08-31',
      selon: 'acte',
      finLe: '2029-08-31',
      motif: 'echeance',
      etat: 'en_cours',
      evenements: [],
      colocationId: null,
      renouvelle: null,
      renouvelePar: null,
      dossierRenouvellement: null,
    } satisfies Cautionnement)
  })

  test('le depart d un colocataire se lit : ses deux natures, son motif, et sa colocation', () => {
    const colocation = randomUUID()
    const evenements = (['resiliation', 'fin_bail', 'conge', 'remplacement'] as const).map(
      (nature) => evenement(nature),
    )
    const c = presenter(
      ligne({
        colocation_id: colocation,
        motif: 'fin_solidarite',
        fin_le: '2027-04-02',
        etat: 'fin_proche',
        evenements,
      }),
    )
    expect(c).toMatchObject({
      colocationId: colocation,
      motif: 'fin_solidarite',
      finLe: '2027-04-02',
      etat: 'fin_proche',
    })
    expect(c.evenements.map((e) => e.nature)).toEqual([
      'resiliation',
      'fin_bail',
      'conge',
      'remplacement',
    ])
  })

  test('un acte d avant la version 4 garde son garant, sans locataire ni logement', () => {
    const id = randomUUID()
    const { registre: _registre, ...v3 } = contexteDe(id, { version: 3 })
    const c = presenter(ligne({ id, contexte: v3 }))
    expect(c).toMatchObject({ lisible: true, garant: 'Dominique Martin', registre: null })
    // La duree, elle, est enoncee depuis la version 3.
    expect(c).toMatchObject({ duree: 'determinee', jusquAu: '2029-08-31', selon: 'acte' })
  })

  test('pour le modele Cloison, la duree que l acte enonce prime sur celle du dossier', () => {
    const id = randomUUID()
    const c = presenter(
      ligne({
        id,
        contexte: contexteDe(id, { engagement: { jusqu_au: null } }),
        duree: 'determinee',
        jusqu_au: '2031-01-01',
      }),
    )
    expect(c).toMatchObject({ duree: 'indeterminee', jusquAu: null, selon: 'acte' })
  })

  test('pour un PDF de l agence, la duree est celle du dossier, et le dit', () => {
    const id = randomUUID()
    const contexte = contexteDe(id, { engagement: null })
    expect(presenter(ligne({ id, modele: 'recette-v1', contexte }))).toMatchObject({
      duree: 'determinee',
      jusquAu: '2029-08-31',
      selon: 'dossier',
    })
    // Un autre modele que celui de Cloison n'enonce rien, meme si le contexte porte une duree.
    expect(
      presenter(
        ligne({
          id,
          modele: 'recette-v1',
          contexte: contexteDe(id, { engagement: { jusqu_au: null } }),
          duree: 'indeterminee',
          jusqu_au: null,
        }),
      ),
    ).toMatchObject({ duree: 'indeterminee', jusquAu: null, selon: 'dossier' })
    // Sans engagement au dossier le jour de la signature, rien n'est affirme.
    expect(
      presenter(ligne({ id, modele: 'recette-v1', contexte, duree: 'inconnue', jusqu_au: null })),
    ).toMatchObject({ duree: 'inconnue', jusquAu: null, selon: null })
  })

  test.each([
    ['une cle et un contexte absents', (l: LigneRegistre) => ({ ...l, cle_scellee: null })],
    [
      'un contexte abime',
      (l: LigneRegistre) => ({ ...l, contexte_chiffre: `${l.contexte_chiffre!.slice(0, -2)}00` }),
    ],
    [
      'le contexte d un autre acte',
      (l: LigneRegistre) => ({ ...l, ...scelles(contexteDe(randomUUID())) }),
    ],
    [
      'une cle scellee sous une autre cle maitresse',
      (l: LigneRegistre) => {
        vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 9).toString('base64'))
        return l
      },
    ],
  ])('%s : la ligne reste, sans noms, et rien ne leve', (_, abimer) => {
    const c = presenter(abimer(ligne()))
    expect(c).toMatchObject({ lisible: false, garant: null, registre: null })
    // Ce que la base sait sans le contexte reste affiche.
    expect(c).toMatchObject({ duree: 'determinee', jusquAu: '2029-08-31', etat: 'en_cours' })
  })

  test('la cle de chaque acte est effacee sitot son contexte lu', () => {
    const lues = [ligne(), ligne(), ligne()].map((l) => presenter(l))
    expect(lues.every((c) => c.lisible)).toBe(true)
    expect(h.cles).toHaveLength(3)
    for (const cle of h.cles) expect(cle.every((octet) => octet === 0)).toBe(true)
  })

  test('le contexte deja ouvert par la page d un acte sert tel quel', () => {
    const id = randomUUID()
    const ouvert = contexteDe(id, { prenom: 'Camille' }) as ContexteActe
    // La ligne d'un acte ne porte ni cle ni chiffre : la page les a deja lus.
    const c = presenter(ligne({ id, contexte: null }), ouvert)
    expect(c).toMatchObject({ lisible: true, garant: 'Camille Martin' })
    expect(c.registre?.locataire).toBe('Alex Fictif')
  })
})

describe('la lecture du registre', () => {
  test('une page pleine annonce la suite, une page incomplete non', async () => {
    const pleine = Array.from({ length: 20 }, () => ligne())
    const db = base(() => ({ data: pleine, error: null }))
    const lu = await lireRegistre(db, 'fin_proche', null)
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('cautionnements_de_mon_agence', {
      le_filtre: 'fin_proche',
      avant: null,
      la_limite: 20,
    })
    expect(lu).toMatchObject({ etat: 'lu', suite: pleine.at(-1)!.id })
    expect(lu.etat === 'lu' && lu.lignes.map((c) => c.id)).toEqual(pleine.map((l) => l.id))

    const courte = base(() => ({ data: pleine.slice(0, 19), error: null }))
    expect(await lireRegistre(courte, 'tous', pleine[0]!.id)).toMatchObject({ suite: null })
    expect(courte.rpc.mock.calls[0]![1]).toMatchObject({ avant: pleine[0]!.id })
  })

  test('une base d avant la 0111 n est pas une panne', async () => {
    expect(fonctionAbsente(ABSENTE)).toBe(true)
    expect(fonctionAbsente({ code: '42501' })).toBe(false)
    expect(fonctionAbsente(null)).toBe(false)
    expect(
      await lireRegistre(
        base(() => ({ data: null, error: ABSENTE })),
        'tous',
        null,
      ),
    ).toEqual({
      etat: 'absent',
    })
  })

  // Des fonctions : les lignes se scellent sous la cle de l'essai, pas a la collecte.
  test.each([
    ['une erreur de la base', () => ({ data: null, error: { code: '42501' } })],
    ['une reponse qui n est pas une liste', () => ({ data: { id: 'x' }, error: null })],
    ['une ligne sans etat', () => ({ data: [{ ...ligne(), etat: undefined }], error: null })],
    ['un etat inconnu', () => ({ data: [{ ...ligne(), etat: 'suspendu' }], error: null })],
    [
      'plus de lignes que la page',
      () => ({ data: Array.from({ length: 21 }, () => ligne()), error: null }),
    ],
    [
      // Un evenement en vigueur par nature, et quatre natures (0113).
      'cinq evenements en vigueur',
      () => ({
        data: [
          {
            ...ligne(),
            evenements: [
              evenement('resiliation'),
              evenement('fin_bail'),
              evenement('conge'),
              evenement('remplacement'),
              evenement('conge'),
            ],
          },
        ],
        error: null,
      }),
    ],
    [
      'une nature d evenement inconnue',
      () => ({
        data: [{ ...ligne(), evenements: [{ ...evenement('conge'), nature: 'demenagement' }] }],
        error: null,
      }),
    ],
    [
      'un motif de fin inconnu',
      () => ({ data: [{ ...ligne(), motif: 'demenagement' }], error: null }),
    ],
  ])('%s arrete la page', async (_, reponse) => {
    await expect(lireRegistre(base(reponse), 'tous', null)).rejects.toThrow()
  })

  test('une ligne aux quatre evenements, terminee par la fin de la solidarite, passe', async () => {
    const pleine = ligne({
      motif: 'fin_solidarite',
      evenements: [
        evenement('resiliation'),
        evenement('fin_bail'),
        evenement('conge'),
        evenement('remplacement'),
      ],
    })
    const lu = await lireRegistre(
      base(() => ({ data: [pleine], error: null })),
      'tous',
      null,
    )
    expect(lu.etat === 'lu' && lu.lignes[0]).toMatchObject({ motif: 'fin_solidarite' })
    expect(lu.etat === 'lu' && lu.lignes[0]!.evenements).toHaveLength(4)
  })

  test('la ligne d un acte : la sienne, ou rien', async () => {
    const id = randomUUID()
    const contexte = contexteDe(id) as ContexteActe
    const l = ligne({ id, contexte: null, evenements: [] })
    const db = base(() => ({ data: l, error: null }))
    expect(await lireCautionnement(db, id, contexte)).toMatchObject({
      id,
      garant: 'Dominique Martin',
      lisible: true,
    })
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('cautionnement_de_l_acte', { le_id: id })
    // Rien : acte d'une autre agence, non archive, ou base d'avant la 0111.
    expect(
      await lireCautionnement(
        base(() => ({ data: null, error: null })),
        id,
        contexte,
      ),
    ).toBeNull()
    expect(
      await lireCautionnement(
        base(() => ({ data: null, error: ABSENTE })),
        id,
        contexte,
      ),
    ).toBeNull()
    // Une panne, ou la ligne d'un autre acte, ne passent pas pour « rien ».
    await expect(
      lireCautionnement(
        base(() => ({ data: null, error: { code: '57014' } })),
        id,
        contexte,
      ),
    ).rejects.toThrow('Registre indisponible')
    await expect(
      lireCautionnement(
        base(() => ({ data: ligne({ contexte: null }), error: null })),
        id,
        contexte,
      ),
    ).rejects.toThrow('Registre indisponible')
  })
})

describe('la recherche', () => {
  test('la comparaison ignore la casse, les accents et la ponctuation', () => {
    expect(normaliser('  Éléonore D’Hérouville-Saint-Clair ')).toBe(
      'eleonore d herouville saint clair',
    )
    const c = presenter(ligne({ logement: 'T2 « Gerland »' }))
    for (const q of [
      'martin',
      'MARTIN dominique',
      'alex',
      'modeles 75011',
      'gerland',
      'fictif mart',
    ])
      expect([q, correspond(c, q)]).toEqual([q, true])
    for (const q of ['durand', 'martin durand', '', '   ', '\u2014'])
      expect([q, correspond(c, q)]).toEqual([q, false])
  })

  test('une ligne illisible ne correspond a aucun nom', () => {
    const c = presenter(ligne({ contexte: null, logement: 'T2 Gerland' }))
    expect(correspond(c, 'martin')).toBe(false)
    // Le libelle du bien, lui, vient de la base.
    expect(correspond(c, 'gerland')).toBe(true)
  })

  test('toutes les pages sont lues, cent lignes a la fois, puis filtrees', async () => {
    const id = randomUUID()
    const cible = ligne({ id, contexte: contexteDe(id, { nom: 'Lefèvre' }) })
    const pages = [
      Array.from({ length: 100 }, () => ligne()),
      [...Array.from({ length: 99 }, () => ligne()), cible],
      Array.from({ length: 3 }, () => ligne()),
    ]
    const db = base((_, args) => {
      const rang = args.avant === null ? 0 : pages.findIndex((p) => p.at(-1)!.id === args.avant) + 1
      return { data: pages[rang] ?? [], error: null }
    })
    const lu = await chercherRegistre(db, 'en_cours', 'lefevre')
    expect(lu).toMatchObject({ etat: 'lu', total: 1, complet: true })
    expect(lu.etat === 'lu' && lu.lignes.map((c) => c.id)).toEqual([id])
    expect(db.rpc.mock.calls.map(([nom, a]) => [nom, a.le_filtre, a.avant, a.la_limite])).toEqual([
      ['cautionnements_de_mon_agence', 'en_cours', null, 100],
      ['cautionnements_de_mon_agence', 'en_cours', pages[0]!.at(-1)!.id, 100],
      ['cautionnements_de_mon_agence', 'en_cours', pages[1]!.at(-1)!.id, 100],
    ])
  })

  test('cinquante resultats au plus sont rendus, et le total reste dit', async () => {
    const page = Array.from({ length: 60 }, () => ligne())
    const lu = await chercherRegistre(
      base(() => ({ data: page, error: null })),
      'tous',
      'martin',
    )
    expect(lu).toMatchObject({ etat: 'lu', total: 60, complet: true })
    expect(lu.etat === 'lu' && lu.lignes).toHaveLength(50)
  })

  test('mille actes sont un registre complet ; le mille et unieme le dit incomplet', async () => {
    // Des lignes sans contexte : seule la pagination est eprouvee ici.
    const lignes = Array.from({ length: 1100 }, () => ligne({ contexte: null }))
    const servir = (total: number) =>
      base((_, args) => {
        const depuis = args.avant === null ? 0 : lignes.findIndex((l) => l.id === args.avant) + 1
        return { data: lignes.slice(depuis, Math.min(depuis + 100, total)), error: null }
      })
    const juste = servir(1000)
    expect(await chercherRegistre(juste, 'tous', 'martin')).toMatchObject({ complet: true })
    // La onzieme page, vide, dit que tout a ete lu.
    expect(juste.rpc).toHaveBeenCalledTimes(11)
    const trop = servir(1001)
    expect(await chercherRegistre(trop, 'tous', 'martin')).toMatchObject({ complet: false })
    expect(trop.rpc).toHaveBeenCalledTimes(11)
  })

  test('une base d avant la 0111 rend « absent », une panne leve, un signal arrete', async () => {
    expect(
      await chercherRegistre(
        base(() => ({ data: null, error: ABSENTE })),
        'tous',
        'martin',
      ),
    ).toEqual({ etat: 'absent' })
    await expect(
      chercherRegistre(
        base(() => ({ data: null, error: { code: '57014' } })),
        'tous',
        'martin',
      ),
    ).rejects.toThrow('Registre indisponible')
    const db = base(() => ({ data: [], error: null }))
    await expect(chercherRegistre(db, 'tous', 'martin', AbortSignal.abort())).rejects.toThrow()
    expect(db.rpc).not.toHaveBeenCalled()
  })

  test('une pagination qui rend deux fois le meme acte est arretee', async () => {
    const page = Array.from({ length: 100 }, () => ligne({ contexte: null }))
    await expect(
      chercherRegistre(
        base(() => ({ data: page, error: null })),
        'tous',
        'martin',
      ),
    ).rejects.toThrow('Pagination incoherente')
  })
})

describe('l export', () => {
  test('les lignes viennent de la fonction qui les note au journal', async () => {
    const page = Array.from({ length: 3 }, () => ligne())
    const db = base(() => ({ data: page, error: null }))
    const lu = await lireExport(db, 'termines')
    expect(lu.map((c) => c.id)).toEqual(page.map((l) => l.id))
    expect(lu[0]).toMatchObject({ garant: 'Dominique Martin' })
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('exporter_cautionnements', {
      le_filtre: 'termines',
      avant: null,
    })
  })

  test('la base refuse au-dela de mille lignes : rien n est exporte', async () => {
    await expect(
      lireExport(
        base(() => ({ data: null, error: null })),
        'tous',
      ),
    ).rejects.toBeInstanceOf(RegistreTropGrand)
  })

  test('une base qui laisserait passer plus de mille lignes est arretee ici aussi', async () => {
    const lignes = Array.from({ length: 1001 }, () => ligne({ contexte: null }))
    const db = base((_, args) => {
      const depuis = args.avant === null ? 0 : lignes.findIndex((l) => l.id === args.avant) + 1
      return { data: lignes.slice(depuis, depuis + 100), error: null }
    })
    await expect(lireExport(db, 'tous')).rejects.toBeInstanceOf(RegistreTropGrand)
  })

  test('une panne, ou une base d avant la 0111, n exporte pas un fichier vide', async () => {
    for (const error of [{ code: '57014' }, ABSENTE])
      await expect(
        lireExport(
          base(() => ({ data: null, error })),
          'tous',
        ),
      ).rejects.toThrow('Registre indisponible')
  })
})

describe('le preremplissage d un renouvellement', () => {
  const acte = randomUUID()
  const actePrecedent = (contexte: unknown, o: Record<string, unknown> = {}) => ({
    acte: {
      id: acte,
      agence_id: randomUUID(),
      modele: MODELE_CAUTIONNEMENT,
      version_conditions: 1,
      etape: 'archive',
      document_fournisseur: null,
      signataire_fournisseur: null,
      operation: null,
      operation_jusqu_au: null,
      valide_le: '2026-12-15T12:00:00+00:00',
      archive_le: '2026-12-15T13:00:00+00:00',
      expire_signature: '2026-12-20T13:00:00+00:00',
      conserver_jusqu_au: '2036-12-15T13:00:00+00:00',
      bail_attendu: false,
      ...scelles(contexte),
      ...o,
    },
    demande: {
      id: acte,
      dossier_id: null,
      source_dossier: DOSSIER,
      environnement: 'production',
      etat: 'done',
      empreinte_acte: 'a'.repeat(64),
    },
    fichiers: [],
  })

  test('le locataire et le logement de l acte precedent sont proposes', async () => {
    // Le decor est un acte tel que la base le rend : si son schema change, cet essai le dit.
    expect(dossierActe.safeParse(actePrecedent(contexteDe(acte))).error?.issues).toBeUndefined()
    const db = base((nom) =>
      nom === 'renouvellement_du_dossier'
        ? { data: acte, error: null }
        : { data: actePrecedent(contexteDe(acte)), error: null },
    )
    const lu = await lirePrecedent(db, DOSSIER)
    expect(lu).toEqual({
      acte,
      locataire: 'Alex Fictif',
      logement: '3 allée des Modèles, 75011 Paris',
    })
    expect(db.rpc.mock.calls).toEqual([
      ['renouvellement_du_dossier', { le_dossier: DOSSIER }],
      ['lire_acte_signature', { le_id: acte }],
    ])
  })

  test.each([
    ['le dossier ne renouvelle rien', () => ({ data: null, error: null })],
    ['la base d avant la 0111', () => ({ data: null, error: ABSENTE })],
    ['une panne', () => ({ data: null, error: { code: '57014' } })],
    [
      'un acte precedent illisible',
      (nom: string) =>
        nom === 'renouvellement_du_dossier'
          ? { data: acte, error: null }
          : { data: null, error: { code: '42501' } },
    ],
    [
      'un autre acte que celui designe',
      (nom: string) =>
        nom === 'renouvellement_du_dossier'
          ? { data: acte, error: null }
          : { data: actePrecedent(contexteDe(acte), { id: randomUUID() }), error: null },
    ],
    [
      'un autre acte, entier et coherent, rendu a la place de celui designe',
      (nom: string) => {
        if (nom === 'renouvellement_du_dossier') return { data: acte, error: null }
        const autre = randomUUID()
        const d = actePrecedent(contexteDe(autre), { id: autre })
        return { data: { ...d, demande: { ...d.demande, id: autre } }, error: null }
      },
    ],
    [
      'une erreur de lecture, meme accompagnee d un acte',
      (nom: string) =>
        nom === 'renouvellement_du_dossier'
          ? { data: acte, error: null }
          : { data: actePrecedent(contexteDe(acte)), error: { code: '57014' } },
    ],
    [
      'un acte precedent d avant la version 4',
      (nom: string) => {
        const { registre: _registre, ...v3 } = contexteDe(acte, { version: 3 })
        return nom === 'renouvellement_du_dossier'
          ? { data: acte, error: null }
          : { data: actePrecedent(v3), error: null }
      },
    ],
  ])('%s : rien n est propose, et rien ne leve', async (_, repondre) => {
    expect(await lirePrecedent(base(repondre), DOSSIER)).toBeNull()
  })

  test('la cle de l acte precedent est effacee sitot son contexte lu', async () => {
    const db = base((nom) =>
      nom === 'renouvellement_du_dossier'
        ? { data: acte, error: null }
        : { data: actePrecedent(contexteDe(acte)), error: null },
    )
    expect(await lirePrecedent(db, DOSSIER)).not.toBeNull()
    expect(h.cles).toHaveLength(1)
    expect(h.cles[0]!.every((octet) => octet === 0)).toBe(true)
  })

  test('une base qui leve ne casse pas la preparation de l acte', async () => {
    const db = { rpc: vi.fn().mockRejectedValue(new Error('reseau')) }
    expect(await lirePrecedent(db as never, DOSSIER)).toBeNull()
  })
})

describe('les jours avant une echeance', () => {
  test('se comptent au jour de Paris, pas a l heure du serveur', () => {
    // 23 h 30 en temps universel : deja le 16 a Paris.
    const soir = new Date('2026-12-15T23:30:00.000Z')
    expect(joursAvant('2026-12-16', soir)).toBe(0)
    expect(joursAvant('2026-12-17', soir)).toBe(1)
    expect(joursAvant('2026-12-15', soir)).toBe(-1)
    expect(joursAvant('2027-03-16', soir)).toBe(90)
    // Le changement d'heure ne fait ni gagner ni perdre un jour.
    expect(joursAvant('2027-03-29', new Date('2027-03-27T12:00:00.000Z'))).toBe(2)
  })
})
