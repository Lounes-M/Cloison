import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as StripeReleves from '@/lib/paiement/stripe-releves'
import { releveDEssai } from './fixtures/releve'

/**
 * Le passage de la facturation mensuelle, etape par etape, sur des doublures :
 * ce qu'il demande a la base, ce qu'il porte au prestataire, ce qu'il compte,
 * et ce qu'il laisse au journal quand une etape manque.
 *
 * La couture avec la vraie base est eprouvee dans
 * `facturation-mensuelle.test.ts` ; ici, on regarde chaque panne isolement.
 */

const h = vi.hoisted(() => ({
  rapprocherMandat: vi.fn(),
  detacherMoyen: vi.fn(),
  presenterPrelevement: vi.fn(),
  rapprocherPrelevement: vi.fn(),
  rapprocherSessionReleve: vi.fn(),
}))
vi.mock('@/lib/env', () => ({ env: { stripeSecretKey: 'sk_test_fixture' } }))
vi.mock('@/lib/acces/serveur', () => ({
  clientServeur: async () => {
    throw new Error('Aucun client serveur dans cet essai')
  },
}))
vi.mock('@/lib/paiement/stripe-releves', async (original) => ({
  ...(await original<typeof StripeReleves>()),
  ...h,
}))

import { facturationMensuelle } from '@/lib/paiement/activation-mensuelle'
import { traiterReleves } from '@/lib/paiement/releves'
import { vendeurDeFacture } from '@/lib/paiement/vendeur-facture'

type Reponse = { data: unknown; error: unknown }
type Suite = unknown | ((args: Record<string, unknown>) => Reponse | Promise<Reponse>)

/** Ce que la base rend quand il n'y a rien a faire. */
const RIEN: Record<string, unknown> = {
  cloturer_releves: { emis: 0, reportes: 0, incomplets: 0, ecartes: 0 },
  releves_sans_document: [],
  consigner_document_releve: true,
  mandats_a_rapprocher: [],
  prelevements_a_presenter: [],
  reglements_releves_a_rapprocher: [],
  mandats_a_detacher: [],
  releves_a_examiner: 0,
}
const ETAPES = [
  'cloturer_releves',
  'releves_sans_document',
  'mandats_a_rapprocher',
  'prelevements_a_presenter',
  'reglements_releves_a_rapprocher',
  'mandats_a_detacher',
  'releves_a_examiner',
]

function base(suites: Record<string, Suite> = {}) {
  const rpc = vi.fn(async (nom: string, args: Record<string, unknown> = {}): Promise<Reponse> => {
    if (!(nom in RIEN)) throw new Error(`Fonction inattendue : ${nom}`)
    const suite = nom in suites ? suites[nom] : RIEN[nom]
    if (typeof suite === 'function') return (suite as (a: typeof args) => Reponse)(args)
    return { data: suite, error: null }
  })
  return { rpc, db: { rpc } as unknown as Pick<SupabaseClient, 'rpc'> }
}
const appels = (rpc: ReturnType<typeof base>['rpc']) => rpc.mock.calls.map(([nom]) => nom)
const journal = () => vi.mocked(console.error).mock.calls
const signal = () => new AbortController().signal

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const reservation = (n: number) => ({
  id: id(n),
  releve: id(100 + n),
  numero: `F2027-00000${n}`,
  montant: 8700,
  moyen: 'prelevement',
  session: null,
  paiement: null,
  client: 'cus_agence',
  moyen_ref: 'pm_compte',
  mandat_ref: 'mandate_signe',
  cree_le: '2027-02-06T08:00:00+00:00',
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-01')
  vi.stubEnv('EDITEUR_TVA', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('l ouverture', () => {
  test('un premier mois lisible ouvre, au premier jour de ce mois', () => {
    expect(facturationMensuelle()).toEqual({ depuis: '2027-01-01' })
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', ' 2026-12 ')
    expect(facturationMensuelle()).toEqual({ depuis: '2026-12-01' })
  })

  test.each([
    ['false', '2027-01'],
    ['TRUE', '2027-01'],
    ['1', '2027-01'],
    ['', '2027-01'],
    ['true', ''],
    ['true', '2027'],
    ['true', '2027-00'],
    ['true', '2027-13'],
    ['true', '2027-1'],
    ['true', '27-01'],
    ['true', '1999-01'],
    ['true', '2027-01-01'],
    ['true', 'janvier 2027'],
  ])('drapeau %j et premier mois %j : ferme, sans un seul appel', async (drapeau, mois) => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', drapeau)
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', mois)
    expect(facturationMensuelle()).toBeNull()
    const { rpc, db } = base()
    expect(await traiterReleves(db, signal())).toEqual({ actif: false, traites: 0, echecs: 0 })
    expect(rpc).not.toHaveBeenCalled()
  })

  test('une variable absente ferme tout autant', () => {
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', undefined)
    expect(facturationMensuelle()).toBeNull()
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-01')
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', undefined)
    expect(facturationMensuelle()).toBeNull()
  })

  test('une base d avant la migration : rien a faire, et ce n est pas une panne', async () => {
    const { rpc, db } = base({
      cloturer_releves: () => ({ data: null, error: { code: 'PGRST202', message: 'absente' } }),
    })
    expect(await traiterReleves(db, signal())).toEqual({ actif: false, traites: 0, echecs: 0 })
    expect(appels(rpc)).toEqual(['cloturer_releves'])
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('le vendeur des factures', () => {
  test('sans numero de TVA : les mentions legales, en franchise', () => {
    expect(vendeurDeFacture()).toEqual({
      vendeur: {
        denomination: 'LM Services',
        forme: 'SASU, société par actions simplifiée unipersonnelle',
        capital: '1 000 €',
        siren: '994493435',
        rcs: '994 493 435 R.C.S. Paris',
        adresse: '231 rue Saint-Honoré, 75001 Paris',
        courriel: 'contact@cloison.immo',
        tva: null,
      },
      taux: null,
    })
  })

  test('avec un numero de TVA : le taux normal, et le numero sans espace', () => {
    vi.stubEnv('EDITEUR_TVA', 'fr 40 994 493 435')
    const { vendeur, taux } = vendeurDeFacture()
    expect(vendeur.tva).toBe('FR40994493435')
    expect(taux).toBe(20)
  })

  test.each(['FR40123456789', 'FR4099449343', 'DE994493435', 'FR40 994493435 bis'])(
    'le numero %j, qui n est pas celui de la societe, est refuse',
    (tva) => {
      vi.stubEnv('EDITEUR_TVA', tva)
      expect(() => vendeurDeFacture()).toThrow()
    },
  )
})

describe('un passage sans rien a faire', () => {
  test('sept lectures, dans l ordre, et aucun appel au prestataire', async () => {
    const { rpc, db } = base()
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 0, echecs: 0 })
    expect(appels(rpc)).toEqual(ETAPES)
    for (const double of Object.values(h)) expect(double).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  })

  test('la cloture porte le vendeur, le regime de TVA, le premier mois et sa borne', async () => {
    const { rpc, db } = base()
    await traiterReleves(db, signal())
    expect(rpc.mock.calls[0]).toEqual([
      'cloturer_releves',
      {
        le_vendeur: vendeurDeFacture().vendeur,
        le_taux: null,
        le_depuis: '2027-01-01',
        le_maximum: 3,
      },
    ])
    vi.stubEnv('EDITEUR_TVA', 'FR40994493435')
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-03')
    const autre = base()
    await traiterReleves(autre.db, signal())
    expect(autre.rpc.mock.calls[0]![1]).toMatchObject({
      le_vendeur: { tva: 'FR40994493435' },
      le_taux: 20,
      le_depuis: '2027-03-01',
    })
  })
})

describe('un passage charge', () => {
  test('chaque etape porte ce que la base a rendu, avec le signal du passage', async () => {
    const releves = [releveDEssai(), { ...releveDEssai({ taux: 20, mandat: true }), id: id(2) }]
    const { rpc, db } = base({
      cloturer_releves: { emis: 2, reportes: 1, incomplets: 1, ecartes: 0 },
      releves_sans_document: releves,
      mandats_a_rapprocher: [{ id: id(3), session_ref: 'cs_mandat' }],
      prelevements_a_presenter: [reservation(4)],
      reglements_releves_a_rapprocher: [
        { id: id(5), moyen: 'carte', session_ref: 'cs_carte', paiement_ref: null },
        { id: id(6), moyen: 'prelevement', session_ref: null, paiement_ref: 'pi_debit' },
        { id: id(7), moyen: 'carte', session_ref: 'cs_autre', paiement_ref: 'pi_carte' },
      ],
      mandats_a_detacher: [
        { id: id(8), moyen_ref: 'pm_ancien' },
        { id: id(9), moyen_ref: 'pm_retire' },
      ],
    })
    const s = signal()
    // Deux emises, deux documents, un mandat, un prelevement, trois reglements, deux detachements.
    expect(await traiterReleves(db, s)).toEqual({ actif: true, traites: 11, echecs: 0 })
    expect(h.rapprocherMandat.mock.calls).toEqual([['cs_mandat', id(3), s]])
    expect(h.presenterPrelevement.mock.calls).toEqual([[reservation(4), s]])
    expect(h.rapprocherSessionReleve.mock.calls).toEqual([
      ['cs_carte', id(5), s],
      ['cs_autre', id(7), s],
    ])
    expect(h.rapprocherPrelevement.mock.calls).toEqual([['pi_debit', id(6), s]])
    expect(h.detacherMoyen.mock.calls).toEqual([
      [id(8), 'pm_ancien', s],
      [id(9), 'pm_retire', s],
    ])
    expect(console.error).not.toHaveBeenCalled()

    // Les deux documents sont de vrais PDF, scelles par leur empreinte.
    const consignes = rpc.mock.calls.filter(([nom]) => nom === 'consigner_document_releve')
    expect(consignes.map(([, args]) => args!.le_releve)).toEqual([releves[0]!.id, id(2)])
    for (const [, args] of consignes) {
      expect(Object.keys(args!).sort()).toEqual(['l_empreinte', 'le_document', 'le_releve'])
      const pdf = Buffer.from(String(args!.le_document), 'base64')
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(String(args!.le_document)).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
      expect(args!.l_empreinte).toBe(createHash('sha256').update(pdf).digest('hex'))
    }
    // Deux releves differents ne donnent pas le meme document.
    expect(consignes[0]![1]!.l_empreinte).not.toBe(consignes[1]![1]!.l_empreinte)
  })

  test('le meme releve donne deux fois le meme document', async () => {
    const empreintes: unknown[] = []
    for (let i = 0; i < 2; i++) {
      const { rpc, db } = base({ releves_sans_document: [releveDEssai({ regles: 1 })] })
      await traiterReleves(db, signal())
      empreintes.push(
        rpc.mock.calls.find(([nom]) => nom === 'consigner_document_releve')![1]!.l_empreinte,
      )
    }
    expect(empreintes[0]).toBe(empreintes[1])
  })
})

describe('une etape qui manque n arrete pas les autres', () => {
  const PRIVE = 'DETAIL_PRIVE agence-lyon3.fr FR7630006000011234567890189'

  test.each([
    ['cloturer_releves', 'cloture en echec'],
    ['releves_sans_document', 'documents indisponibles'],
    ['mandats_a_rapprocher', 'mandats indisponibles'],
    ['prelevements_a_presenter', 'prelevements indisponibles'],
    ['reglements_releves_a_rapprocher', 'reglements indisponibles'],
    ['mandats_a_detacher', 'detachements indisponibles'],
    ['releves_a_examiner', 'releves a examiner'],
  ])('%s en erreur : un echec, son libelle, et les six autres lectures', async (nom, libelle) => {
    for (const panne of ['erreur', 'exception'] as const) {
      vi.mocked(console.error).mockClear()
      const { rpc, db } = base({
        [nom]: () => {
          if (panne === 'exception') throw new Error(PRIVE)
          return { data: null, error: { code: '42501', message: PRIVE } }
        },
      })
      expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 0, echecs: 1 })
      expect(appels(rpc)).toEqual(ETAPES)
      expect(journal()).toEqual([[`[releves] ${libelle}`]])
    }
  })

  test.each([
    ['cloturer_releves', { emis: 1, reportes: 0, incomplets: 0 }, 'cloture en echec'],
    ['cloturer_releves', { emis: 11, reportes: 0, incomplets: 0, ecartes: 0 }, 'cloture en echec'],
    [
      'cloturer_releves',
      { emis: 1, reportes: 0, incomplets: 0, ecartes: 0, prive: 'x' },
      'cloture en echec',
    ],
    ['cloturer_releves', null, 'cloture en echec'],
    ['releves_sans_document', null, 'documents indisponibles'],
    ['releves_sans_document', Array(4).fill(releveDEssai()), 'documents indisponibles'],
    ['mandats_a_rapprocher', [{ id: id(1), session_ref: 'pi_autre' }], 'mandats indisponibles'],
    [
      'mandats_a_rapprocher',
      [{ id: id(1), session_ref: 'cs_a', prive: 'x' }],
      'mandats indisponibles',
    ],
    [
      'mandats_a_rapprocher',
      Array(3).fill({ id: id(1), session_ref: 'cs_a' }),
      'mandats indisponibles',
    ],
    ['prelevements_a_presenter', [{ ...reservation(1), montant: 0 }], 'prelevements indisponibles'],
    [
      'prelevements_a_presenter',
      [{ ...reservation(1), iban: 'FR76' }],
      'prelevements indisponibles',
    ],
    ['prelevements_a_presenter', Array(3).fill(reservation(1)), 'prelevements indisponibles'],
    [
      'reglements_releves_a_rapprocher',
      [{ id: id(1), moyen: 'virement', session_ref: null, paiement_ref: null }],
      'reglements indisponibles',
    ],
    [
      'reglements_releves_a_rapprocher',
      Array(4).fill({ id: id(1), moyen: 'carte', session_ref: 'cs_a', paiement_ref: null }),
      'reglements indisponibles',
    ],
    ['mandats_a_detacher', [{ id: id(1), moyen_ref: 'cus_autre' }], 'detachements indisponibles'],
    [
      'mandats_a_detacher',
      Array(3).fill({ id: id(1), moyen_ref: 'pm_a' }),
      'detachements indisponibles',
    ],
    ['releves_a_examiner', 2, 'releves a examiner'],
    ['releves_a_examiner', null, 'releves a examiner'],
    ['releves_a_examiner', '0', 'releves a examiner'],
  ])('%s rend une forme inattendue (%#) : rien ne part pour elle', async (nom, rendu, libelle) => {
    const { rpc, db } = base({ [nom]: rendu })
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 0, echecs: 1 })
    expect(appels(rpc)).toEqual(ETAPES)
    expect(journal()).toEqual([[`[releves] ${libelle}`]])
    for (const double of Object.values(h)) expect(double).not.toHaveBeenCalled()
  })

  test('un releve illisible ou un document refuse n empeche pas le suivant', async () => {
    const bon = { ...releveDEssai(), id: id(3) }
    const { rpc, db } = base({
      releves_sans_document: [{ ...releveDEssai(), net_cents: 1 }, releveDEssai(), bon],
      consigner_document_releve: (args: Record<string, unknown>) =>
        args.le_releve === bon.id ? { data: true, error: null } : { data: false, error: null },
    })
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 1, echecs: 2 })
    // Le releve incoherent n'est meme pas dessine.
    expect(
      rpc.mock.calls
        .filter(([nom]) => nom === 'consigner_document_releve')
        .map(([, args]) => args!.le_releve),
    ).toEqual([releveDEssai().id, bon.id])
    expect(journal()).toEqual([['[releves] document en echec'], ['[releves] document en echec']])
  })

  test.each([
    [{ data: null, error: { message: PRIVE } }],
    [{ data: null, error: null }],
    [{ data: 'true', error: null }],
  ])('un document que la base ne confirme pas (%#) reste a rendre', async (reponse) => {
    const { db } = base({
      releves_sans_document: [releveDEssai()],
      consigner_document_releve: () => reponse,
    })
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 0, echecs: 1 })
    expect(journal()).toEqual([['[releves] document en echec']])
  })

  test('chaque appel au prestataire echoue seul, sous un libelle constant', async () => {
    const { db } = base({
      mandats_a_rapprocher: [
        { id: id(1), session_ref: 'cs_un' },
        { id: id(2), session_ref: 'cs_deux' },
      ],
      prelevements_a_presenter: [reservation(3), reservation(4)],
      reglements_releves_a_rapprocher: [
        { id: id(5), moyen: 'carte', session_ref: 'cs_carte', paiement_ref: null },
        { id: id(6), moyen: 'prelevement', session_ref: null, paiement_ref: 'pi_debit' },
      ],
      mandats_a_detacher: [
        { id: id(7), moyen_ref: 'pm_un' },
        { id: id(8), moyen_ref: 'pm_deux' },
      ],
    })
    h.rapprocherMandat.mockRejectedValueOnce(new Error(PRIVE))
    h.presenterPrelevement.mockRejectedValueOnce(new Error(PRIVE))
    h.rapprocherSessionReleve.mockRejectedValueOnce(new Error(PRIVE))
    h.detacherMoyen.mockRejectedValueOnce(new Error(PRIVE))
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 4, echecs: 4 })
    // Le second de chaque liste est bien parti.
    expect(h.rapprocherMandat).toHaveBeenCalledTimes(2)
    expect(h.presenterPrelevement).toHaveBeenCalledTimes(2)
    expect(h.rapprocherPrelevement).toHaveBeenCalledTimes(1)
    expect(h.detacherMoyen).toHaveBeenCalledTimes(2)
    expect(journal()).toEqual([
      ['[releves] mandat non rapproche'],
      ['[releves] prelevement non presente'],
      ['[releves] reglement non rapproche'],
      ['[releves] moyen non detache'],
    ])
    expect(JSON.stringify(journal())).not.toMatch(/PRIVE|agence-lyon3|FR76|cs_|pi_|pm_|1111/)
  })

  test.each([
    [{ id: id(1), moyen: 'carte', session_ref: null, paiement_ref: 'pi_seul' }],
    [{ id: id(1), moyen: 'carte', session_ref: null, paiement_ref: null }],
    [{ id: id(1), moyen: 'prelevement', session_ref: 'cs_seule', paiement_ref: null }],
    [{ id: id(1), moyen: 'prelevement', session_ref: null, paiement_ref: null }],
  ])('un reglement sans la reference de son moyen (%#) ne se devine pas', async (ligne) => {
    const { db } = base({ reglements_releves_a_rapprocher: [ligne] })
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 0, echecs: 1 })
    expect(h.rapprocherSessionReleve).not.toHaveBeenCalled()
    expect(h.rapprocherPrelevement).not.toHaveBeenCalled()
    expect(journal()).toEqual([['[releves] reglement non rapproche']])
  })

  test('un numero de TVA mal configure arrete la cloture, pas la suite', async () => {
    vi.stubEnv('EDITEUR_TVA', 'FR40123456789')
    const { rpc, db } = base({ mandats_a_rapprocher: [{ id: id(1), session_ref: 'cs_un' }] })
    expect(await traiterReleves(db, signal())).toEqual({ actif: true, traites: 1, echecs: 1 })
    expect(appels(rpc)).toEqual(ETAPES.slice(1))
    expect(journal()).toEqual([['[releves] cloture en echec']])
  })
})

describe('une coupure', () => {
  test('un signal deja coupe ne lit rien et ne porte rien', async () => {
    const coupe = new AbortController()
    coupe.abort()
    const { rpc, db } = base({ mandats_a_rapprocher: [{ id: id(1), session_ref: 'cs_un' }] })
    expect(await traiterReleves(db, coupe.signal)).toEqual({ actif: true, traites: 0, echecs: 7 })
    expect(rpc).not.toHaveBeenCalled()
    for (const double of Object.values(h)) expect(double).not.toHaveBeenCalled()
  })

  test('une coupure en cours de route arrete les lectures suivantes', async () => {
    const coupe = new AbortController()
    const { rpc, db } = base({
      releves_sans_document: [releveDEssai(), { ...releveDEssai(), id: id(2) }],
      consigner_document_releve: () => {
        coupe.abort()
        return { data: true, error: null }
      },
    })
    const bilan = await traiterReleves(db, coupe.signal)
    // Le premier document est garde ; le second et les cinq etapes suivantes attendent.
    expect(bilan).toEqual({ actif: true, traites: 1, echecs: 6 })
    expect(appels(rpc)).toEqual([
      'cloturer_releves',
      'releves_sans_document',
      'consigner_document_releve',
    ])
  })
})
