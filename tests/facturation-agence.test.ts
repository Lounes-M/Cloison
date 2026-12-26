import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test, vi } from 'vitest'

import {
  etatFacturation,
  lireFacturationMensuelle,
  moisDeParis,
  releveAgence,
  RELEVES_PAR_PAGE,
  situationDuReleve,
  type ReleveAgence,
} from '@/lib/paiement/facturation-agence'

/**
 * Ce que la page de facturation lit de la facturation mensuelle, et ce
 * qu'elle en deduit pour chaque facture : son etat, et les gestes proposes.
 */

const ETAT = {
  admin: true,
  siren: '552100554',
  coordonnees: {
    raison_sociale: 'Agence Lyon 3 SAS',
    adresse: '12 rue de la Charité',
    code_postal: '69002',
    ville: 'Lyon',
    tva: null,
  },
  mandat: {
    reference: 'CLOISON-1',
    iban_fin: '2606',
    pays: 'FR',
    actif_le: '2027-01-12T09:00:00Z',
  },
  mandat_en_cours: false,
  mois: { mois: '2027-02-01', actes: 2, total_cents: 5800, regle_cents: 0 },
  attente: { actes: 0, total_cents: 0 },
}

function releve(o: Partial<ReleveAgence> = {}): ReleveAgence {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    numero: 'F2027-000001',
    mois: '2027-01-01',
    rang: 1,
    emis_le: '2027-02-01T00:20:00+00:00',
    actes: 3,
    total_ttc_cents: 8700,
    deja_regle_cents: 0,
    net_cents: 8700,
    echeance_le: '2027-03-03',
    prelevement_prevu_le: null,
    paye_le: null,
    document: true,
    moyen: null,
    reglement: null,
    anomalie: false,
    dernier_echec: null,
    prelevements: 0,
    ...o,
  }
}

function base(etat: unknown, releves: unknown) {
  const rpc = vi.fn(async (nom: string) => {
    const rendu = nom === 'ma_facturation' ? etat : releves
    return rendu instanceof Error || (rendu && typeof rendu === 'object' && 'code' in rendu)
      ? { data: null, error: rendu }
      : { data: rendu, error: null }
  })
  return { rpc, db: { rpc } as unknown as Pick<SupabaseClient, 'rpc'> }
}
const ABSENTE = { code: 'PGRST202', message: 'fonction absente' }
const PANNE = { code: '57014', message: 'delai depasse' }

describe('la lecture', () => {
  test('les deux fonctions sont appelees avec le premier mois et le curseur', async () => {
    const { rpc, db } = base(ETAT, [releve()])
    const lu = await lireFacturationMensuelle(db, '2027-01-01', null)
    expect(lu).toEqual({ etat: ETAT, releves: [releve()] })
    expect(rpc.mock.calls).toEqual([
      ['ma_facturation', { depuis: '2027-01-01' }],
      ['releves_de_mon_agence', { avant: null }],
    ])
    const curseur = '22222222-2222-4222-8222-222222222222'
    const suite = base(ETAT, [])
    expect((await lireFacturationMensuelle(suite.db, '2027-01-01', curseur))?.releves).toEqual([])
    expect(suite.rpc.mock.calls[1]).toEqual(['releves_de_mon_agence', { avant: curseur }])
  })

  test.each([
    ['l etat', ABSENTE, []],
    ['la liste', ETAT, ABSENTE],
    ['les deux', ABSENTE, ABSENTE],
  ])('une base d avant la migration (%s) : la page garde son visage d avant', async (_, e, r) => {
    expect(await lireFacturationMensuelle(base(e, r).db, '2027-01-01', null)).toBeNull()
  })

  test('une base qui ne rend pas d etat : pas de facturation mensuelle a montrer', async () => {
    expect(await lireFacturationMensuelle(base(null, []).db, '2027-01-01', null)).toBeNull()
  })

  test.each([
    ['l etat', PANNE, []],
    ['la liste', ETAT, PANNE],
  ])('une panne (%s) se dit, sans son detail', async (_, e, r) => {
    await expect(lireFacturationMensuelle(base(e, r).db, '2027-01-01', null)).rejects.toThrow(
      /^Facturation indisponible$/,
    )
  })

  test.each([
    ['une cle de trop dans l etat', { ...ETAT, iban: 'FR76' }, []],
    [
      'un mandat qui porterait le compte',
      { ...ETAT, mandat: { ...ETAT.mandat, iban: 'FR76' } },
      [],
    ],
    ['un SIREN mal forme', { ...ETAT, siren: '5521' }, []],
    ['un montant negatif', { ...ETAT, attente: { actes: 1, total_cents: -1 } }, []],
    ['une cle de trop dans une facture', ETAT, [{ ...releve(), agence_id: 'x' }]],
    ['un numero de facture mal forme', ETAT, [releve({ numero: 'F27-1' })]],
    ['un etat de reglement inconnu', ETAT, [{ ...releve(), reglement: 'annule' }]],
    ['un motif d echec inconnu', ETAT, [{ ...releve(), dernier_echec: 'fraude' }]],
    ['une page trop longue', ETAT, Array(RELEVES_PAR_PAGE + 1).fill(releve())],
    ['une liste absente', ETAT, null],
  ])('une forme inattendue est refusee : %s', async (_, e, r) => {
    await expect(lireFacturationMensuelle(base(e, r).db, '2027-01-01', null)).rejects.toThrow()
  })

  test('une page pleine est acceptee, et les schemas disent leur forme exacte', async () => {
    const pleine = Array(RELEVES_PAR_PAGE).fill(releve())
    const lu = await lireFacturationMensuelle(base(ETAT, pleine).db, '2027-01-01', null)
    expect(lu?.releves).toHaveLength(12)
    expect(etatFacturation.safeParse({ ...ETAT, coordonnees: null, mandat: null }).success).toBe(
      true,
    )
    expect(
      releveAgence.safeParse(releve({ rang: 2, moyen: 'carte', reglement: 'ouvert' })).success,
    ).toBe(true)
  })
})

describe('le mois de Paris', () => {
  test.each([
    // L'hiver, Paris a une heure d'avance sur le temps universel.
    ['2026-12-31T22:59:59Z', '2026-12-01'],
    ['2026-12-31T23:00:00Z', '2027-01-01'],
    ['2027-01-31T22:59:59.999Z', '2027-01-01'],
    // L'ete, deux.
    ['2027-06-30T21:59:59Z', '2027-06-01'],
    ['2027-06-30T22:00:00Z', '2027-07-01'],
    // Une date ecrite avec son decalage, comme la base les rend.
    ['2027-02-01T00:30:00+01:00', '2027-02-01'],
    ['2027-01-31T23:30:00+00:00', '2027-02-01'],
  ])('%s tombe dans le mois %s', (instant, mois) => {
    expect(moisDeParis(instant)).toBe(mois)
  })

  test('une date illisible ne devient pas un mois', () => {
    expect(() => moisDeParis('hier')).toThrow(/^Date illisible$/)
    expect(() => moisDeParis('')).toThrow()
  })
})

describe('la situation d une facture', () => {
  const rien = { carte: false, prelevement: false, epuise: false }

  test.each<[string, Partial<ReleveAgence>, boolean, ReturnType<typeof situationDuReleve>]>([
    [
      'a regler sans mandat : la carte seule',
      {},
      false,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: false, epuise: false },
    ],
    [
      'a regler avec mandat, sans prelevement annonce : les deux moyens',
      {},
      true,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: true, epuise: false },
    ],
    [
      'prelevement annonce, pas encore parti : il partira seul, la carte reste',
      { prelevement_prevu_le: '2027-02-06' },
      true,
      {
        situation: { etat: 'prelevementPrevu', le: '2027-02-06' },
        carte: true,
        prelevement: false,
        epuise: false,
      },
    ],
    [
      'prelevement annonce mais mandat retire depuis : a regler par carte',
      { prelevement_prevu_le: '2027-02-06' },
      false,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: false, epuise: false },
    ],
    [
      'prelevement parti',
      {
        prelevement_prevu_le: '2027-02-06',
        moyen: 'prelevement',
        reglement: 'en_cours',
        prelevements: 1,
      },
      true,
      { situation: { etat: 'prelevementEnCours' }, ...rien },
    ],
    [
      'prelevement reserve, pas encore presente',
      { moyen: 'prelevement', reglement: 'reserve', prelevements: 1 },
      true,
      { situation: { etat: 'prelevementEnCours' }, ...rien },
    ],
    [
      'prelevement refuse une fois : les deux moyens, a la demande',
      { prelevement_prevu_le: '2027-02-06', dernier_echec: 'provision', prelevements: 1 },
      true,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: true, epuise: false },
    ],
    [
      'deux prelevements refuses : un dernier reste possible',
      { dernier_echec: 'provision', prelevements: 2 },
      true,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: true, epuise: false },
    ],
    [
      'trois prelevements refuses : la carte seule, et on le dit',
      { dernier_echec: 'compte', prelevements: 3 },
      true,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: false, epuise: true },
    ],
    [
      'trois prelevements refuses puis mandat retire : rien a dire du prelevement',
      { dernier_echec: 'compte', prelevements: 3 },
      false,
      { situation: { etat: 'aRegler' }, carte: true, prelevement: false, epuise: false },
    ],
    [
      'carte ouverte : la meme page se reprend',
      { moyen: 'carte', reglement: 'ouvert' },
      true,
      { situation: { etat: 'carteEnCours' }, carte: true, prelevement: false, epuise: false },
    ],
    [
      'carte reservee, page pas encore ouverte',
      { moyen: 'carte', reglement: 'reserve' },
      false,
      { situation: { etat: 'carteEnCours' }, carte: true, prelevement: false, epuise: false },
    ],
    [
      'reglee',
      { paye_le: '2027-02-12T08:00:00Z', moyen: 'prelevement', reglement: 'paye', prelevements: 1 },
      true,
      { situation: { etat: 'regle' }, ...rien },
    ],
    [
      'reglee, lue avant que la date de paiement soit ecrite',
      { moyen: 'carte', reglement: 'paye' },
      true,
      { situation: { etat: 'regle' }, ...rien },
    ],
    [
      'acquittee a l emission : rien a regler',
      { paye_le: '2027-02-01T00:20:00Z', deja_regle_cents: 8700, net_cents: 0 },
      false,
      { situation: { etat: 'regle' }, ...rien },
    ],
    [
      'remboursee : l exploitant regarde, aucun geste',
      { paye_le: '2027-02-12T08:00:00Z', moyen: 'carte', reglement: 'rembourse' },
      true,
      { situation: { etat: 'aExaminer' }, ...rien },
    ],
    [
      'contestee : l exploitant regarde, aucun geste',
      {
        paye_le: '2027-02-12T08:00:00Z',
        moyen: 'prelevement',
        reglement: 'litige',
        prelevements: 1,
      },
      true,
      { situation: { etat: 'aExaminer' }, ...rien },
    ],
    [
      'lecture incoherente chez le prestataire : aucun geste, meme a regler',
      { anomalie: true },
      true,
      { situation: { etat: 'aExaminer' }, ...rien },
    ],
    [
      'anomalie sur un prelevement en cours',
      { anomalie: true, moyen: 'prelevement', reglement: 'en_cours', prelevements: 1 },
      true,
      { situation: { etat: 'aExaminer' }, ...rien },
    ],
  ])('%s', (_, champs, mandatActif, attendu) => {
    expect(situationDuReleve(releve(champs), mandatActif)).toEqual(attendu)
  })

  test('aucune situation ne propose le prelevement sans mandat actif', () => {
    const reglements = [
      null,
      'reserve',
      'ouvert',
      'en_cours',
      'paye',
      'rembourse',
      'litige',
    ] as const
    for (const reglement of reglements)
      for (const moyen of [null, 'carte', 'prelevement'] as const)
        for (const prelevements of [0, 1, 3])
          for (const prevu of [null, '2027-02-06'])
            for (const anomalie of [false, true]) {
              const s = situationDuReleve(
                releve({ reglement, moyen, prelevements, prelevement_prevu_le: prevu, anomalie }),
                false,
              )
              expect(s.prelevement).toBe(false)
              expect(s.epuise).toBe(false)
              expect(s.situation.etat).not.toBe('prelevementPrevu')
            }
  })

  test('un geste n est jamais propose sur une facture reglee, en vol ou a examiner', () => {
    for (const mandatActif of [false, true]) {
      for (const champs of [
        { paye_le: '2027-02-12T08:00:00Z' },
        { reglement: 'paye' as const, moyen: 'carte' as const },
        { reglement: 'en_cours' as const, moyen: 'prelevement' as const },
        { reglement: 'litige' as const, moyen: 'prelevement' as const },
        { reglement: 'rembourse' as const, moyen: 'carte' as const },
        { anomalie: true },
      ]) {
        const s = situationDuReleve(releve(champs), mandatActif)
        expect([s.carte, s.prelevement, s.epuise]).toEqual([false, false, false])
      }
    }
  })
})
