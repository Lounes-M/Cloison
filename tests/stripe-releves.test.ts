import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type Stripe from 'stripe'

import {
  creerSessionReleve,
  detacherMoyen,
  motifEchec,
  ouvrirSessionMandat,
  presenterPrelevement,
  rapprocherMandat,
  rapprocherPrelevement,
  rapprocherSessionReleve,
  traiterEvenementReleve,
} from '@/lib/paiement/stripe-releves'

/**
 * La facturation mensuelle cote prestataire (migration 0116), sur des
 * doublures : ce que le serveur demande au prestataire, a quelle cle
 * d'idempotence, et ce qu'il refuse de tenir pour acquis dans ses reponses.
 */

const h = vi.hoisted(() => ({
  clientCree: vi.fn(),
  clientMaj: vi.fn(),
  sessionCree: vi.fn(),
  sessionLue: vi.fn(),
  sessionsListees: vi.fn(),
  paiementCree: vi.fn(),
  paiementLu: vi.fn(),
  moyenLu: vi.fn(),
  moyenDetache: vi.fn(),
  mandatLu: vi.fn(),
  rpc: vi.fn(),
  env: { stripeSecretKey: 'sk_live_fixture' },
}))
vi.mock('stripe', () => ({
  default: class {
    customers = { create: h.clientCree, update: h.clientMaj }
    checkout = {
      sessions: { create: h.sessionCree, retrieve: h.sessionLue, list: h.sessionsListees },
    }
    paymentIntents = { create: h.paiementCree, retrieve: h.paiementLu }
    paymentMethods = { retrieve: h.moyenLu, detach: h.moyenDetache }
    mandates = { retrieve: h.mandatLu }
  },
}))
vi.mock('@/lib/env', () => ({ env: h.env }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({ rpc: h.rpc }) }))

const MANDAT = '11111111-1111-4111-8111-111111111111'
const AGENCE = '22222222-2222-4222-8222-222222222222'
const RELEVE = '33333333-3333-4333-8333-333333333333'
const ESSAI = '44444444-4444-4444-8444-444444444444'
const SITE = 'https://example.invalid'

const appels = (nom: string) => h.rpc.mock.calls.filter((c) => c[0] === nom).map((c) => c[1])

beforeEach(() => {
  vi.resetAllMocks()
  h.env.stripeSecretKey = 'sk_live_fixture'
  h.rpc.mockResolvedValue({ data: true, error: null })
})
afterEach(() => {
  vi.unstubAllEnvs()
})

// ---------------------------------------------------------------------------
// Le mandat
// ---------------------------------------------------------------------------

const demande = () => ({
  id: MANDAT,
  agence: AGENCE,
  client: null as string | null,
  raison_sociale: 'Agence Lyon 3',
  session: null as string | null,
  cree_le: new Date().toISOString(),
})
const sessionMandat = () => ({
  id: 'cs_mandat',
  livemode: true,
  mode: 'setup',
  status: 'open',
  customer: 'cus_agence',
  client_reference_id: MANDAT,
  metadata: { produit: 'cloison_mandat', mandat_id: MANDAT, agence_id: AGENCE },
  url: 'https://checkout.stripe.com/c/setup/fixture',
  setup_intent: null as unknown,
})
const mandatSigne = () => ({
  ...sessionMandat(),
  status: 'complete',
  setup_intent: {
    id: 'seti_fixture',
    livemode: true,
    status: 'succeeded',
    customer: 'cus_agence',
    metadata: { produit: 'cloison_mandat', mandat_id: MANDAT, agence_id: AGENCE },
    payment_method: {
      id: 'pm_compte',
      type: 'sepa_debit',
      livemode: true,
      customer: 'cus_agence',
      sepa_debit: { last4: '2606', country: 'FR' },
    },
    mandate: {
      id: 'mandate_fixture',
      livemode: true,
      status: 'active',
      type: 'multi_use',
      payment_method: 'pm_compte',
      payment_method_details: { sepa_debit: { reference: 'CLOISON-ABC123', url: 'https://x' } },
    },
  },
})

describe('la page ou l agence signe son mandat', () => {
  beforeEach(() => {
    h.clientCree.mockResolvedValue({ id: 'cus_agence', livemode: true })
    h.clientMaj.mockResolvedValue({ id: 'cus_agence', livemode: true })
    h.sessionCree.mockResolvedValue(sessionMandat())
    h.sessionLue.mockResolvedValue(sessionMandat())
  })

  test('une premiere demande cree le client, puis une session de mandat SEPA seul', async () => {
    expect(await ouvrirSessionMandat(demande(), 'marie@agence-lyon3.fr', SITE)).toBe(
      sessionMandat().url,
    )
    const [client, optionsClient] = h.clientCree.mock.calls[0]!
    expect(client).toEqual({
      name: 'Agence Lyon 3',
      email: 'marie@agence-lyon3.fr',
      metadata: { produit: 'cloison_agence', agence_id: AGENCE },
    })
    expect(optionsClient.idempotencyKey).toMatch(
      new RegExp(`^cloison-client:${AGENCE}:[0-9a-f]{24}$`),
    )
    expect(appels('rattacher_client_facturation')).toEqual([
      { l_agence: AGENCE, le_client: 'cus_agence' },
    ])
    const [session, options] = h.sessionCree.mock.calls[0]!
    expect(session).toEqual({
      mode: 'setup',
      customer: 'cus_agence',
      currency: 'eur',
      allowed_payment_method_types: ['sepa_debit'],
      client_reference_id: MANDAT,
      metadata: { produit: 'cloison_mandat', mandat_id: MANDAT, agence_id: AGENCE },
      setup_intent_data: {
        metadata: { produit: 'cloison_mandat', mandat_id: MANDAT, agence_id: AGENCE },
      },
      payment_method_options: {
        sepa_debit: { mandate_options: { reference_prefix: 'CLOISON-' } },
      },
      success_url: `${SITE}/espace/facturation?mandat=retour`,
      cancel_url: `${SITE}/espace/facturation`,
      locale: 'auto',
    })
    // Le parametre retire en Stripe 23 ne revient pas.
    expect(session).not.toHaveProperty('payment_method_types')
    expect(options).toEqual({ idempotencyKey: `cloison-mandat:${MANDAT}` })
    expect(appels('rattacher_session_mandat')).toEqual([
      { le_mandat: MANDAT, la_session: 'cs_mandat' },
    ])
    expect(h.clientMaj).not.toHaveBeenCalled()
  })

  test('une reponse perdue rejoue la meme cle et les memes parametres', async () => {
    const p = { ...demande(), client: 'cus_agence' }
    h.sessionCree.mockRejectedValueOnce(new Error('Reponse perdue'))
    await expect(ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).rejects.toThrow()
    expect(await ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).toBe(sessionMandat().url)
    expect(h.sessionCree.mock.calls[0]).toEqual(h.sessionCree.mock.calls[1])
  })

  test('la cle du client change avec la raison sociale ou l adresse, pas d un essai a l autre', async () => {
    await ouvrirSessionMandat(demande(), 'marie@agence-lyon3.fr', SITE)
    await ouvrirSessionMandat(demande(), 'marie@agence-lyon3.fr', SITE)
    await ouvrirSessionMandat(demande(), 'paul@agence-lyon3.fr', SITE)
    await ouvrirSessionMandat({ ...demande(), raison_sociale: 'Lyon 3 SAS' }, 'm@a.fr', SITE)
    const cles = h.clientCree.mock.calls.map((c) => c[1].idempotencyKey)
    expect(cles[0]).toBe(cles[1])
    expect(new Set(cles).size).toBe(3)
  })

  test('un client deja connu est mis au nom de celui qui signe, sans second client', async () => {
    await ouvrirSessionMandat({ ...demande(), client: 'cus_agence' }, 'paul@agence-lyon3.fr', SITE)
    expect(h.clientCree).not.toHaveBeenCalled()
    expect(h.clientMaj).toHaveBeenCalledWith('cus_agence', {
      name: 'Agence Lyon 3',
      email: 'paul@agence-lyon3.fr',
    })
    expect(appels('rattacher_client_facturation')).toEqual([])
  })

  test('une demande deja portee est relue, sans rien creer ni toucher au client', async () => {
    const p = { ...demande(), client: 'cus_agence', session: 'cs_mandat' }
    expect(await ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).toBe(sessionMandat().url)
    expect(h.sessionCree).not.toHaveBeenCalled()
    expect(h.clientCree).not.toHaveBeenCalled()
    expect(h.clientMaj).not.toHaveBeenCalled()
    expect(h.sessionLue).toHaveBeenCalledWith('cs_mandat')
  })

  test('une demande de plus de vingt-trois heures ne cree plus rien', async () => {
    const p = { ...demande(), cree_le: new Date(Date.now() - 23.5 * 3600000).toISOString() }
    await expect(ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).rejects.toThrow(
      'Mandat a reprendre',
    )
    expect(h.clientCree).not.toHaveBeenCalled()
    expect(h.sessionCree).not.toHaveBeenCalled()
  })

  test('une demande datee de l avenir, ou d une date illisible, ne cree rien non plus', async () => {
    // Cinq minutes d'ecart d'horloge sont tolerees, pas davantage.
    const dans = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString()
    for (const cree_le of [dans(10), 'hier', ''])
      await expect(
        ouvrirSessionMandat({ ...demande(), cree_le }, 'marie@agence-lyon3.fr', SITE),
      ).rejects.toThrow('Mandat a reprendre')
    expect(h.clientCree).not.toHaveBeenCalled()
    expect(h.sessionCree).not.toHaveBeenCalled()
    expect(
      await ouvrirSessionMandat({ ...demande(), cree_le: dans(4) }, 'marie@agence-lyon3.fr', SITE),
    ).toBe(sessionMandat().url)
  })

  test('un client mis a jour dans l autre mode, ou sous un autre identifiant, arrete tout', async () => {
    const p = { ...demande(), client: 'cus_agence' }
    h.clientMaj.mockResolvedValueOnce({ id: 'cus_agence', livemode: false })
    await expect(ouvrirSessionMandat(p, 'm@a.fr', SITE)).rejects.toThrow('Client incoherent')
    h.clientMaj.mockResolvedValueOnce({ id: 'cus_autre', livemode: true })
    await expect(ouvrirSessionMandat(p, 'm@a.fr', SITE)).rejects.toThrow('Client incoherent')
    expect(h.sessionCree).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    { livemode: false },
    { mode: 'payment' },
    { customer: 'cus_autre' },
    { client_reference_id: AGENCE },
    { metadata: { produit: 'cloison_acte', mandat_id: MANDAT, agence_id: AGENCE } },
    { metadata: { produit: 'cloison_mandat', mandat_id: AGENCE, agence_id: AGENCE } },
    { metadata: { produit: 'cloison_mandat', mandat_id: MANDAT, agence_id: MANDAT } },
    { id: 'invalide' },
    { url: 'https://hostile.invalid/c/setup' },
    { url: null },
  ])('une session incoherente est refusee : %j', async (modif) => {
    h.sessionCree.mockResolvedValue({ ...sessionMandat(), ...modif })
    await expect(
      ouvrirSessionMandat({ ...demande(), client: 'cus_agence' }, 'm@a.fr', SITE),
    ).rejects.toThrow()
  })

  test('un client cree dans l autre mode, ou que la base refuse, arrete tout', async () => {
    h.clientCree.mockResolvedValueOnce({ id: 'cus_agence', livemode: false })
    await expect(ouvrirSessionMandat(demande(), 'm@a.fr', SITE)).rejects.toThrow(
      'Client incoherent',
    )
    h.rpc.mockResolvedValueOnce({ data: false, error: null })
    await expect(ouvrirSessionMandat(demande(), 'm@a.fr', SITE)).rejects.toThrow(
      'Client non rattache',
    )
    expect(h.sessionCree).not.toHaveBeenCalled()
  })

  test('une relecture ne substitue pas une autre session a celle de la demande', async () => {
    h.sessionLue.mockResolvedValue({ ...sessionMandat(), id: 'cs_autre' })
    await expect(
      ouvrirSessionMandat(
        { ...demande(), client: 'cus_agence', session: 'cs_mandat' },
        'm@a.fr',
        SITE,
      ),
    ).rejects.toThrow('Mandat incoherent')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('une demande deja conclue est rapprochee au lieu de rouvrir la page', async () => {
    h.sessionLue.mockResolvedValue(mandatSigne())
    const p = { ...demande(), client: 'cus_agence', session: 'cs_mandat' }
    expect(await ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).toBeNull()
    expect(appels('rapprocher_mandat')).toHaveLength(1)
    expect(appels('rattacher_session_mandat')).toEqual([])
  })

  test('une demande que la base a fermee entre-temps est relue, pas rouverte', async () => {
    h.rpc.mockImplementation(async (nom) => ({
      data: nom !== 'rattacher_session_mandat',
      error: null,
    }))
    const p = { ...demande(), client: 'cus_agence' }
    expect(await ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).toBeNull()
    expect(appels('rapprocher_mandat')).toEqual([
      expect.objectContaining({ le_mandat: MANDAT, le_statut: 'ouvert' }),
    ])
  })

  test.each([
    { data: null, error: null },
    { data: 'true', error: null },
    { data: true, error: { message: 'panne' } },
  ])('une base qui repond de travers au rattachement n ouvre pas la page : %j', async (reponse) => {
    h.rpc.mockResolvedValue(reponse)
    const p = { ...demande(), client: 'cus_agence' }
    await expect(ouvrirSessionMandat(p, 'marie@agence-lyon3.fr', SITE)).rejects.toThrow(
      'Mandat non confirme',
    )
    // Ni page rendue, ni relecture : une reponse illisible n'est pas un refus.
    expect(appels('rapprocher_mandat')).toEqual([])
  })
})

describe('la lecture d une demande de mandat', () => {
  test('un mandat signe et actif part a la base avec ses references et quatre caracteres', async () => {
    h.sessionLue.mockResolvedValue(mandatSigne())
    await rapprocherMandat('cs_mandat', MANDAT)
    expect(h.sessionLue).toHaveBeenCalledWith('cs_mandat', {
      expand: ['setup_intent.payment_method', 'setup_intent.mandate'],
    })
    expect(appels('rapprocher_mandat')).toEqual([
      {
        le_mandat: MANDAT,
        la_session: 'cs_mandat',
        le_client: 'cus_agence',
        le_statut: 'actif',
        le_moyen: 'pm_compte',
        la_ref_mandat: 'mandate_fixture',
        la_reference: 'CLOISON-ABC123',
        l_iban_fin: '2606',
        le_pays: 'FR',
      },
    ])
  })

  test.each([
    ['la page encore ouverte', { status: 'open', setup_intent: null }, 'ouvert'],
    ['la page expiree', { status: 'expired', setup_intent: null }, 'expire'],
  ])('%s', async (_nom, modif, statut) => {
    h.sessionLue.mockResolvedValue({ ...sessionMandat(), ...modif })
    await rapprocherMandat('cs_mandat', MANDAT)
    expect(appels('rapprocher_mandat')).toEqual([
      {
        le_mandat: MANDAT,
        la_session: 'cs_mandat',
        le_client: 'cus_agence',
        le_statut: statut,
        le_moyen: null,
        la_ref_mandat: null,
        la_reference: null,
        l_iban_fin: null,
        le_pays: null,
      },
    ])
  })

  test.each([
    ['la banque n a pas repondu', { status: 'processing' }, null, 'ouvert'],
    ['la demande annulee', { status: 'canceled' }, null, 'refuse'],
    ['le compte refuse', { status: 'requires_payment_method' }, null, 'refuse'],
    ['le mandat en attente', {}, { status: 'pending' }, 'ouvert'],
    ['le mandat eteint', {}, { status: 'inactive' }, 'refuse'],
  ])('%s ne donne aucune reference a la base', async (_nom, intention, mandat, statut) => {
    const s = mandatSigne()
    Object.assign(s.setup_intent, intention)
    if (mandat) Object.assign(s.setup_intent.mandate, mandat)
    h.sessionLue.mockResolvedValue(s)
    await rapprocherMandat('cs_mandat', MANDAT)
    expect(appels('rapprocher_mandat')).toEqual([
      expect.objectContaining({ le_statut: statut, le_moyen: null, l_iban_fin: null }),
    ])
  })

  test.each<[string, (s: ReturnType<typeof mandatSigne>) => void]>([
    ['un autre produit', (s) => void (s.metadata.produit = 'cloison_releve')],
    ['une autre demande', (s) => void (s.metadata.mandat_id = AGENCE)],
    ['une reference client differente', (s) => void (s.client_reference_id = AGENCE)],
    ['un mode de paiement', (s) => void (s.mode = 'payment')],
    ['un objet de l autre mode', (s) => void (s.livemode = false)],
    ['aucun client', (s) => void ((s as { customer: unknown }).customer = null)],
    ['une intention sans metadonnees', (s) => void (s.setup_intent.metadata.produit = 'autre')],
    ['une intention d une autre demande', (s) => void (s.setup_intent.metadata.mandat_id = AGENCE)],
    ['une intention d un autre client', (s) => void (s.setup_intent.customer = 'cus_autre')],
    ['une intention de l autre mode', (s) => void (s.setup_intent.livemode = false)],
    ['un moyen d un autre client', (s) => void (s.setup_intent.payment_method.customer = 'cus_x')],
    ['une carte', (s) => void (s.setup_intent.payment_method.type = 'card')],
    ['un moyen de l autre mode', (s) => void (s.setup_intent.payment_method.livemode = false)],
    ['un moyen sans fin d IBAN', (s) => void (s.setup_intent.payment_method.sepa_debit.last4 = '')],
    ['un moyen sans pays', (s) => void (s.setup_intent.payment_method.sepa_debit.country = '')],
    ['un mandat d un autre moyen', (s) => void (s.setup_intent.mandate.payment_method = 'pm_x')],
    ['un mandat a usage unique', (s) => void (s.setup_intent.mandate.type = 'single_use')],
    ['un mandat de l autre mode', (s) => void (s.setup_intent.mandate.livemode = false)],
    [
      'un mandat sans reference',
      (s) => void (s.setup_intent.mandate.payment_method_details.sepa_debit.reference = ''),
    ],
    [
      'un moyen non developpe',
      (s) => void ((s.setup_intent as { payment_method: unknown }).payment_method = 'pm_compte'),
    ],
    [
      'un mandat non developpe',
      (s) => void ((s.setup_intent as { mandate: unknown }).mandate = 'mandate_fixture'),
    ],
  ])('%s est refuse avant toute ecriture', async (_nom, alterer) => {
    const s = mandatSigne()
    alterer(s)
    h.sessionLue.mockResolvedValue(s)
    await expect(rapprocherMandat('cs_mandat', MANDAT)).rejects.toThrow()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('un etat de page inconnu se regarde, il ne s ecrit pas', async () => {
    h.sessionLue.mockResolvedValue({ ...sessionMandat(), status: 'archived' })
    await expect(rapprocherMandat('cs_mandat', MANDAT)).rejects.toThrow('Mandat a revoir')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('la demande attendue n est pas remplacee par celle que la session nomme', async () => {
    h.sessionLue.mockResolvedValue(mandatSigne())
    await expect(rapprocherMandat('cs_mandat', AGENCE)).rejects.toThrow('Mandat incoherent')
    await expect(rapprocherMandat('invalide', MANDAT)).rejects.toThrow('Reference invalide')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([false, null, 'true'])(
    'un refus de la base n est pas une reussite : %j',
    async (data) => {
      h.sessionLue.mockResolvedValue(mandatSigne())
      h.rpc.mockResolvedValue({ data, error: null })
      await expect(rapprocherMandat('cs_mandat', MANDAT)).rejects.toThrow('Mandat non rapproche')
    },
  )

  test('une cle test ne lit que des objets test, et jamais sur le deploiement de production', async () => {
    h.env.stripeSecretKey = 'sk_test_fixture'
    h.sessionLue.mockResolvedValue(mandatSigne())
    await expect(rapprocherMandat('cs_mandat', MANDAT)).rejects.toThrow('Mandat incoherent')
    const s = mandatSigne()
    s.livemode = false
    s.setup_intent.livemode = false
    s.setup_intent.payment_method.livemode = false
    s.setup_intent.mandate.livemode = false
    h.sessionLue.mockResolvedValue(s)
    await rapprocherMandat('cs_mandat', MANDAT)
    expect(appels('rapprocher_mandat')).toEqual([expect.objectContaining({ le_statut: 'actif' })])
    vi.stubEnv('VERCEL_ENV', 'production')
    await expect(rapprocherMandat('cs_mandat', MANDAT)).rejects.toThrow('Mode Stripe refuse')
  })
})

describe('le compte d un mandat eteint', () => {
  test('est detache chez le prestataire, puis la base le note', async () => {
    h.moyenLu.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: 'cus_agence' })
    h.moyenDetache.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: null })
    await detacherMoyen(MANDAT, 'pm_compte')
    expect(h.moyenDetache).toHaveBeenCalledWith('pm_compte')
    expect(appels('mandat_detache')).toEqual([{ le_mandat: MANDAT }])
  })

  test('deja detache, il n est pas detache une seconde fois', async () => {
    h.moyenLu.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: null })
    await detacherMoyen(MANDAT, 'pm_compte')
    expect(h.moyenDetache).not.toHaveBeenCalled()
    expect(appels('mandat_detache')).toEqual([{ le_mandat: MANDAT }])
  })

  test('un detachement qui ne prend pas, ou un objet d un autre mode, ne se note pas', async () => {
    h.moyenLu.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: 'cus_agence' })
    h.moyenDetache.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: 'cus_agence' })
    await expect(detacherMoyen(MANDAT, 'pm_compte')).rejects.toThrow('Moyen non detache')
    h.moyenLu.mockResolvedValue({ id: 'pm_compte', livemode: false, customer: null })
    await expect(detacherMoyen(MANDAT, 'pm_compte')).rejects.toThrow('Moyen incoherent')
    await expect(detacherMoyen(MANDAT, 'card_x')).rejects.toThrow('Reference invalide')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('la base qui a deja note le detachement repond faux, et ce n est pas une panne', async () => {
    h.moyenLu.mockResolvedValue({ id: 'pm_compte', livemode: true, customer: null })
    h.rpc.mockResolvedValueOnce({ data: false, error: null })
    await detacherMoyen(MANDAT, 'pm_compte')
    for (const reponse of [
      { data: null, error: null },
      { data: 'true', error: null },
      { data: true, error: { message: 'panne' } },
    ]) {
      h.rpc.mockResolvedValueOnce(reponse)
      await expect(detacherMoyen(MANDAT, 'pm_compte')).rejects.toThrow('Mandat non confirme')
    }
  })
})

// ---------------------------------------------------------------------------
// Le prelevement
// ---------------------------------------------------------------------------

const reservation = () => ({
  id: ESSAI,
  releve: RELEVE,
  numero: 'F2027-000001',
  montant: 8700,
  moyen: 'prelevement' as 'prelevement' | 'carte',
  session: null as string | null,
  paiement: null as string | null,
  client: 'cus_agence' as string | null,
  moyen_ref: 'pm_compte' as string | null,
  mandat_ref: 'mandate_fixture' as string | null,
  cree_le: new Date().toISOString(),
})
const prelevement = (status = 'processing') => ({
  id: 'pi_prelevement',
  livemode: true,
  status,
  amount: 8700,
  amount_received: status === 'succeeded' ? 8700 : 0,
  currency: 'eur',
  metadata: {
    produit: 'cloison_prelevement',
    releve_id: RELEVE,
    tentative: ESSAI,
    numero: 'F2027-000001',
  },
  last_payment_error: null as { code?: string } | null,
  latest_charge: {
    id: 'py_fixture',
    payment_intent: 'pi_prelevement',
    livemode: true,
    status: status === 'succeeded' ? 'succeeded' : 'pending',
    paid: status === 'succeeded',
    amount: 8700,
    currency: 'eur',
    amount_refunded: 0,
    disputed: false,
    failure_code: null as string | null,
    payment_method_details: { type: 'sepa_debit' },
  } as Record<string, unknown> | null,
})

test.each([
  ['insufficient_funds', 'provision'],
  ['debit_not_authorized', 'mandat'],
  ['authorization_revoked', 'mandat'],
  ['debit_authorization_not_match', 'mandat'],
  ['account_closed', 'compte'],
  ['bank_account_restricted', 'compte'],
  ['debit_disputed', 'conteste'],
  ['refer_to_customer', 'autre'],
  ['invalid_account_number', 'autre'],
  ['generic_could_not_process', 'autre'],
  [undefined, 'autre'],
  [null, 'autre'],
])('le code de refus %j se range sous le motif %s', (code, motif) => {
  expect(motifEchec(code)).toBe(motif)
})

describe('la presentation d un prelevement', () => {
  beforeEach(() => {
    h.paiementCree.mockResolvedValue({ id: 'pi_prelevement' })
    h.paiementLu.mockResolvedValue(prelevement())
  })

  test('part au titre du mandat, hors session, avec la reservation pour cle', async () => {
    await presenterPrelevement(reservation())
    expect(h.paiementCree.mock.calls[0]).toEqual([
      {
        amount: 8700,
        currency: 'eur',
        customer: 'cus_agence',
        payment_method: 'pm_compte',
        mandate: 'mandate_fixture',
        allowed_payment_method_types: ['sepa_debit'],
        confirm: true,
        off_session: true,
        description: 'Cloison, facture F2027-000001',
        metadata: {
          produit: 'cloison_prelevement',
          releve_id: RELEVE,
          tentative: ESSAI,
          numero: 'F2027-000001',
        },
      },
      { idempotencyKey: `cloison-prelevement:${ESSAI}` },
    ])
    // Un prelevement presente n'est pas un paiement : il est rattache, puis note en cours.
    expect(appels('rattacher_reglement_releve')).toEqual([
      { le_id: ESSAI, la_session: null, le_paiement: 'pi_prelevement' },
    ])
    expect(appels('rapprocher_reglement_releve')).toEqual([
      {
        le_id: ESSAI,
        le_releve: RELEVE,
        la_session: null,
        le_paiement: 'pi_prelevement',
        montant: 8700,
        devise: 'eur',
        statut: 'en_cours',
        le_motif: null,
        rembourse: 0,
        conteste: false,
      },
    ])
  })

  test('une reponse perdue rejoue la meme cle et les memes parametres', async () => {
    const r = reservation()
    h.paiementCree.mockRejectedValueOnce(new Error('Reponse perdue'))
    await expect(presenterPrelevement(r)).rejects.toThrow('Prelevement non presente')
    expect(h.rpc).not.toHaveBeenCalled()
    await presenterPrelevement(r)
    expect(h.paiementCree.mock.calls[0]).toEqual(h.paiementCree.mock.calls[1])
  })

  test('un refus immediat rend son paiement : l essai finit en echec, pas en suspens', async () => {
    h.paiementCree.mockRejectedValue(
      Object.assign(new Error('refuse'), { payment_intent: { id: 'pi_prelevement' } }),
    )
    const refuse = prelevement('requires_payment_method')
    refuse.last_payment_error = { code: 'debit_not_authorized' }
    h.paiementLu.mockResolvedValue(refuse)
    await presenterPrelevement(reservation())
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({
        statut: 'echec',
        le_motif: 'mandat',
        le_paiement: 'pi_prelevement',
      }),
    ])
  })

  test('une erreur qui joint une reference malformee ne designe aucun paiement', async () => {
    h.paiementCree.mockRejectedValue(
      Object.assign(new Error('refuse'), { payment_intent: { id: 'autre_chose' } }),
    )
    await expect(presenterPrelevement(reservation())).rejects.toThrow('Prelevement non presente')
    expect(h.paiementLu).not.toHaveBeenCalled()
  })

  test('le paiement rendu doit etre celui de cet essai, pas d un autre', async () => {
    const autre = prelevement()
    autre.metadata.tentative = RELEVE
    h.paiementLu.mockResolvedValue(autre)
    await expect(presenterPrelevement(reservation())).rejects.toThrow('Prelevement incoherent')
    await expect(
      presenterPrelevement({ ...reservation(), paiement: 'pi_prelevement' }),
    ).rejects.toThrow('Prelevement incoherent')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('un essai deja presente est relu, jamais presente deux fois', async () => {
    await presenterPrelevement({ ...reservation(), paiement: 'pi_prelevement' })
    expect(h.paiementCree).not.toHaveBeenCalled()
    expect(h.paiementLu).toHaveBeenCalledWith('pi_prelevement', { expand: ['latest_charge'] })
  })

  test.each<[string, Partial<ReturnType<typeof reservation>>, string]>([
    ['une reservation de carte', { moyen: 'carte' }, 'Prelevement mal reserve'],
    ['aucun client', { client: null }, 'Prelevement mal reserve'],
    ['aucun compte', { moyen_ref: null }, 'Prelevement mal reserve'],
    ['aucun mandat', { mandat_ref: null }, 'Prelevement mal reserve'],
    ['un montant nul', { montant: 0 }, 'Prelevement mal reserve'],
    ['un montant a virgule', { montant: 29.5 }, 'Prelevement mal reserve'],
    [
      'une reservation de la veille',
      { cree_le: new Date(Date.now() - 24 * 3600000).toISOString() },
      'Prelevement a rapprocher',
    ],
  ])('%s ne presente rien', async (_nom, modif, message) => {
    await expect(presenterPrelevement({ ...reservation(), ...modif })).rejects.toThrow(message)
    expect(h.paiementCree).not.toHaveBeenCalled()
  })
})

describe('la lecture d un prelevement', () => {
  test('regle : le montant recu, la charge SEPA et ses suites partent a la base', async () => {
    h.paiementLu.mockResolvedValue(prelevement('succeeded'))
    await rapprocherPrelevement('pi_prelevement', ESSAI)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye', montant: 8700, rembourse: 0, conteste: false }),
    ])
  })

  test.each([
    { rembourse: 2900, conteste: false },
    { rembourse: 8700, conteste: false },
    { rembourse: 0, conteste: true },
  ])('un remboursement ou une contestation suit le reglement : %j', async (suite) => {
    const p = prelevement('succeeded')
    Object.assign(p.latest_charge!, {
      amount_refunded: suite.rembourse,
      disputed: suite.conteste,
    })
    h.paiementLu.mockResolvedValue(p)
    await rapprocherPrelevement('pi_prelevement')
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye', ...suite }),
    ])
  })

  test.each([
    [
      'la banque refuse, faute de provision',
      'requires_payment_method',
      'insufficient_funds',
      'provision',
    ],
    ['le compte est clos', 'requires_payment_method', 'account_closed', 'compte'],
    ['le prelevement est annule', 'canceled', undefined, 'autre'],
  ])('%s : un echec et son motif', async (_nom, status, code, motif) => {
    const p = prelevement(status)
    p.last_payment_error = code ? { code } : null
    h.paiementLu.mockResolvedValue(p)
    await rapprocherPrelevement('pi_prelevement', ESSAI)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'echec', le_motif: motif, rembourse: 0, conteste: false }),
    ])
  })

  test('le motif se lit sur la charge quand le paiement ne le porte pas', async () => {
    const p = prelevement('requires_payment_method')
    p.latest_charge!.failure_code = 'insufficient_funds'
    h.paiementLu.mockResolvedValue(p)
    await rapprocherPrelevement('pi_prelevement', ESSAI)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'echec', le_motif: 'provision' }),
    ])
  })

  test.each<[string, (p: ReturnType<typeof prelevement>) => void]>([
    ['un montant recu partiel', (p) => void (p.amount_received = 100)],
    ['aucune charge', (p) => void (p.latest_charge = null)],
    ['une charge d un autre paiement', (p) => void (p.latest_charge!.payment_intent = 'pi_autre')],
    ['une charge de l autre mode', (p) => void (p.latest_charge!.livemode = false)],
    ['une charge non reglee', (p) => void (p.latest_charge!.paid = false)],
    ['une charge en attente', (p) => void (p.latest_charge!.status = 'pending')],
    ['une charge d un autre montant', (p) => void (p.latest_charge!.amount = 1)],
    ['une charge en dollars', (p) => void (p.latest_charge!.currency = 'usd')],
    [
      'une charge par carte',
      (p) => void (p.latest_charge!.payment_method_details = { type: 'card' }),
    ],
    ['un remboursement negatif', (p) => void (p.latest_charge!.amount_refunded = -1)],
    ['un remboursement superieur', (p) => void (p.latest_charge!.amount_refunded = 8701)],
    ['un litige illisible', (p) => void (p.latest_charge!.disputed = null)],
    ['une reference de charge malformee', (p) => void (p.latest_charge!.id = 'invalide')],
  ])('%s ne vaut pas reglement', async (_nom, alterer) => {
    const p = prelevement('succeeded')
    alterer(p)
    h.paiementLu.mockResolvedValue(p)
    await expect(rapprocherPrelevement('pi_prelevement', ESSAI)).rejects.toThrow(
      'Prelevement incomplet',
    )
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each<[string, (p: ReturnType<typeof prelevement>) => void]>([
    ['un autre produit', (p) => void (p.metadata.produit = 'cloison_releve')],
    ['un releve malforme', (p) => void (p.metadata.releve_id = 'x')],
    ['un autre essai', (p) => void (p.metadata.tentative = RELEVE)],
    ['une autre devise', (p) => void (p.currency = 'usd')],
    ['un objet de l autre mode', (p) => void (p.livemode = false)],
    ['une autre reference', (p) => void (p.id = 'pi_autre')],
    ['un montant nul', (p) => void (p.amount = 0)],
  ])('%s est refuse avant toute ecriture', async (_nom, alterer) => {
    const p = prelevement()
    alterer(p)
    h.paiementLu.mockResolvedValue(p)
    await expect(rapprocherPrelevement('pi_prelevement', ESSAI)).rejects.toThrow(
      'Prelevement incoherent',
    )
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each(['requires_action', 'requires_confirmation', 'requires_capture'])(
    'un etat inattendu (%s) se regarde, il ne s ecrit pas',
    async (status) => {
      h.paiementLu.mockResolvedValue(prelevement(status))
      await expect(rapprocherPrelevement('pi_prelevement', ESSAI)).rejects.toThrow(
        'Prelevement a revoir',
      )
      expect(h.rpc).not.toHaveBeenCalled()
    },
  )

  test('une base qui refuse, ou repond de travers, n est pas une reussite', async () => {
    h.paiementLu.mockResolvedValue(prelevement())
    h.rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(rapprocherPrelevement('pi_prelevement', ESSAI)).rejects.toThrow(
      'Reglement indisponible',
    )
    expect(appels('rapprocher_reglement_releve')).toEqual([])
    h.rpc.mockImplementation(async (nom) => ({
      data: nom === 'rattacher_reglement_releve',
      error: null,
    }))
    await expect(rapprocherPrelevement('pi_prelevement', ESSAI)).rejects.toThrow(
      'Reglement non rapproche',
    )
    await expect(rapprocherPrelevement('cs_x', ESSAI)).rejects.toThrow('Reference invalide')
  })

  test('un essai deja termine ne se rattache plus, et se relit quand meme', async () => {
    h.paiementLu.mockResolvedValue(prelevement('succeeded'))
    h.rpc.mockImplementation(async (nom) => ({
      data: nom !== 'rattacher_reglement_releve',
      error: null,
    }))
    await rapprocherPrelevement('pi_prelevement', ESSAI)
    expect(appels('rapprocher_reglement_releve')).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// La carte en repli
// ---------------------------------------------------------------------------

const carte = () => ({
  ...reservation(),
  moyen: 'carte' as const,
  client: null,
  moyen_ref: null,
  mandat_ref: null,
})
const sessionCarte = () => ({
  id: 'cs_carte',
  livemode: true,
  mode: 'payment',
  currency: 'eur',
  amount_total: 8700,
  client_reference_id: RELEVE,
  metadata: {
    produit: 'cloison_releve',
    releve_id: RELEVE,
    tentative: ESSAI,
    numero: 'F2027-000001',
  },
  status: 'open',
  payment_status: 'unpaid',
  url: 'https://checkout.stripe.com/c/pay/fixture',
  payment_intent: null as unknown,
})
const cartePayee = () => ({
  ...sessionCarte(),
  status: 'complete',
  payment_status: 'paid',
  payment_intent: {
    id: 'pi_carte',
    livemode: true,
    status: 'succeeded',
    amount: 8700,
    amount_received: 8700,
    currency: 'eur',
    metadata: { produit: 'cloison_releve', releve_id: RELEVE, tentative: ESSAI },
    latest_charge: {
      id: 'ch_fixture',
      payment_intent: 'pi_carte',
      livemode: true,
      status: 'succeeded',
      paid: true,
      captured: true,
      amount: 8700,
      amount_captured: 8700,
      currency: 'eur',
      amount_refunded: 0,
      disputed: false as boolean | null,
    },
  },
})

describe('la carte en repli', () => {
  beforeEach(() => {
    h.sessionCree.mockResolvedValue(sessionCarte())
    h.sessionLue.mockResolvedValue(sessionCarte())
  })

  test('une session de carte seule, au montant net de la facture, avec la reservation pour cle', async () => {
    expect(await creerSessionReleve(carte(), SITE)).toBe(sessionCarte().url)
    const [session, options] = h.sessionCree.mock.calls[0]!
    expect(session).toEqual({
      mode: 'payment',
      allowed_payment_method_types: ['card'],
      client_reference_id: RELEVE,
      metadata: {
        produit: 'cloison_releve',
        releve_id: RELEVE,
        tentative: ESSAI,
        numero: 'F2027-000001',
      },
      payment_intent_data: {
        metadata: { produit: 'cloison_releve', releve_id: RELEVE, tentative: ESSAI },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'eur',
            unit_amount: 8700,
            product_data: { name: 'Cloison, facture F2027-000001' },
          },
        },
      ],
      success_url: `${SITE}/espace/facturation`,
      cancel_url: `${SITE}/espace/facturation`,
      locale: 'auto',
    })
    expect(session).not.toHaveProperty('payment_method_types')
    expect(options).toEqual({ idempotencyKey: `cloison-releve:${ESSAI}` })
    expect(appels('rattacher_reglement_releve')).toEqual([
      { le_id: ESSAI, la_session: 'cs_carte', le_paiement: null },
    ])
  })

  test('une reservation de prelevement, ou de la veille, n ouvre aucune session', async () => {
    await expect(creerSessionReleve(reservation(), SITE)).rejects.toThrow('Reglement mal reserve')
    await expect(
      creerSessionReleve(
        { ...carte(), cree_le: new Date(Date.now() - 24 * 3600000).toISOString() },
        SITE,
      ),
    ).rejects.toThrow('Reglement a rapprocher')
    expect(h.sessionCree).not.toHaveBeenCalled()
  })

  test.each([
    { amount_total: 2900 },
    { livemode: false },
    { client_reference_id: ESSAI },
    { currency: 'usd' },
    { mode: 'setup' },
    {
      metadata: {
        produit: 'cloison_acte',
        releve_id: RELEVE,
        tentative: ESSAI,
        numero: 'F2027-000001',
      },
    },
    {
      metadata: {
        produit: 'cloison_releve',
        releve_id: ESSAI,
        tentative: ESSAI,
        numero: 'F2027-000001',
      },
    },
    {
      metadata: {
        produit: 'cloison_releve',
        releve_id: RELEVE,
        tentative: RELEVE,
        numero: 'F2027-000001',
      },
    },
    {
      metadata: {
        produit: 'cloison_releve',
        releve_id: RELEVE,
        tentative: ESSAI,
        numero: 'F2027-000002',
      },
    },
    { url: 'https://hostile.invalid' },
  ])('une session incoherente est refusee : %j', async (modif) => {
    h.sessionCree.mockResolvedValue({ ...sessionCarte(), ...modif })
    await expect(creerSessionReleve(carte(), SITE)).rejects.toThrow()
  })

  test('une session reservee est relue sans creation, et jamais remplacee par une autre', async () => {
    expect(await creerSessionReleve({ ...carte(), session: 'cs_carte' }, SITE)).toBe(
      sessionCarte().url,
    )
    expect(h.sessionCree).not.toHaveBeenCalled()
    h.sessionLue.mockResolvedValue({ ...sessionCarte(), id: 'cs_autre' })
    h.rpc.mockClear()
    await expect(creerSessionReleve({ ...carte(), session: 'cs_carte' }, SITE)).rejects.toThrow(
      'Reglement incoherent',
    )
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('une session deja payee est rapprochee au lieu de rouvrir la page', async () => {
    h.sessionLue.mockResolvedValue(cartePayee())
    expect(await creerSessionReleve({ ...carte(), session: 'cs_carte' }, SITE)).toBeNull()
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye', le_paiement: 'pi_carte', la_session: 'cs_carte' }),
    ])
  })

  test('une session ouverte mais deja payee ne rend pas sa page', async () => {
    h.sessionLue.mockResolvedValue({ ...sessionCarte(), payment_status: 'paid' })
    await expect(creerSessionReleve({ ...carte(), session: 'cs_carte' }, SITE)).rejects.toThrow(
      'Paiement incomplet',
    )
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    { data: null, error: null },
    { data: 'true', error: null },
    { data: true, error: { message: 'panne' } },
  ])('une base qui repond de travers au rattachement n ouvre pas la page : %j', async (reponse) => {
    h.rpc.mockResolvedValue(reponse)
    await expect(creerSessionReleve(carte(), SITE)).rejects.toThrow('Reglement non confirme')
    expect(appels('rapprocher_reglement_releve')).toEqual([])
  })

  test.each([
    { rembourse: 2900, conteste: false },
    { rembourse: 8700, conteste: false },
    { rembourse: 0, conteste: true },
  ])('un remboursement ou une contestation de la carte suit le reglement : %j', async (suite) => {
    const s = cartePayee()
    Object.assign(s.payment_intent.latest_charge, {
      amount_refunded: suite.rembourse,
      disputed: suite.conteste,
    })
    h.sessionLue.mockResolvedValue(s)
    await rapprocherSessionReleve('cs_carte')
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye', le_paiement: 'pi_carte', ...suite }),
    ])
  })

  test('une base qui refuse la lecture de la carte, ou repond de travers, n est pas une reussite', async () => {
    h.sessionLue.mockResolvedValue(cartePayee())
    h.rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow(
      'Reglement indisponible',
    )
    expect(appels('rapprocher_reglement_releve')).toEqual([])
    for (const data of [false, null, 'true']) {
      h.rpc.mockImplementation(async (nom) => ({
        data: nom === 'rattacher_reglement_releve' ? true : data,
        error: null,
      }))
      await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow(
        'Reglement non rapproche',
      )
    }
  })

  test.each([
    { livemode: false },
    { mode: 'setup' },
    { client_reference_id: ESSAI },
    { currency: 'usd' },
    { amount_total: 0 },
    { amount_total: 29.5 },
    { id: 'cs_autre' },
  ])('une session lue incoherente est refusee avant toute ecriture : %j', async (modif) => {
    h.sessionLue.mockResolvedValue({ ...cartePayee(), ...modif })
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow('Reglement incoherent')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('le rapprochement exige le paiement et la charge coherents, pas le retour du navigateur', async () => {
    h.sessionLue.mockResolvedValue(cartePayee())
    await rapprocherSessionReleve('cs_carte', ESSAI)
    expect(h.sessionLue).toHaveBeenCalledWith('cs_carte', {
      expand: ['payment_intent.latest_charge'],
    })
    expect(appels('rapprocher_reglement_releve')).toEqual([
      {
        le_id: ESSAI,
        le_releve: RELEVE,
        la_session: 'cs_carte',
        le_paiement: 'pi_carte',
        montant: 8700,
        devise: 'eur',
        statut: 'paye',
        le_motif: null,
        rembourse: 0,
        conteste: false,
      },
    ])
    h.sessionLue.mockResolvedValue({ ...cartePayee(), payment_intent: null })
    h.rpc.mockClear()
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow('Paiement incomplet')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    { status: 'processing' },
    { amount: 1 },
    { amount_received: 1 },
    { currency: 'usd' },
    { livemode: false },
    { id: 'invalide' },
    { metadata: { produit: 'cloison_acte', releve_id: RELEVE, tentative: ESSAI } },
    { metadata: { produit: 'cloison_releve', releve_id: ESSAI, tentative: ESSAI } },
    { metadata: { produit: 'cloison_releve', releve_id: RELEVE, tentative: RELEVE } },
  ])('un paiement incoherent est refuse avant toute ecriture : %j', async (modif) => {
    const s = cartePayee()
    Object.assign(s.payment_intent, modif)
    h.sessionLue.mockResolvedValue(s)
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow('Paiement incomplet')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    { payment_intent: 'pi_autre' },
    { livemode: false },
    { status: 'failed' },
    { paid: false },
    { captured: false },
    { amount: 1 },
    { amount_captured: 1 },
    { currency: 'usd' },
    { amount_refunded: -1 },
    { amount_refunded: 8701 },
    { disputed: null },
  ])('une charge incoherente est refusee avant toute ecriture : %j', async (modif) => {
    const s = cartePayee()
    Object.assign(s.payment_intent.latest_charge, modif)
    h.sessionLue.mockResolvedValue(s)
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow('Paiement incomplet')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    [{ status: 'open', payment_status: 'unpaid' }, 'ouvert'],
    [{ status: 'expired', payment_status: 'unpaid' }, 'expire'],
  ])('une session non payee %j se note %s', async (modif, statut) => {
    h.sessionLue.mockResolvedValue({ ...sessionCarte(), ...modif })
    await rapprocherSessionReleve('cs_carte', ESSAI)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut, le_paiement: null, rembourse: 0, conteste: false }),
    ])
  })

  test.each([
    { status: 'open', payment_status: 'paid' },
    { status: 'open', payment_status: 'no_payment_required' },
    { status: 'complete', payment_status: 'unpaid' },
  ])('un etat ambigu ne modifie aucun reglement : %j', async (modif) => {
    h.sessionLue.mockResolvedValue({ ...cartePayee(), ...modif })
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('la session d un autre produit, ou d un autre essai, est refusee', async () => {
    h.sessionLue.mockResolvedValue({
      ...sessionCarte(),
      metadata: { ...sessionCarte().metadata, produit: 'cloison_acte' },
    })
    await expect(rapprocherSessionReleve('cs_carte', ESSAI)).rejects.toThrow('Reglement incoherent')
    h.sessionLue.mockResolvedValue(sessionCarte())
    await expect(rapprocherSessionReleve('cs_carte', RELEVE)).rejects.toThrow(
      'Reglement incoherent',
    )
    await expect(rapprocherSessionReleve('pi_x', ESSAI)).rejects.toThrow('Reference invalide')
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Les evenements du prestataire
// ---------------------------------------------------------------------------

const evenement = (type: string, objet: unknown) =>
  ({ id: 'evt_fixture', type, data: { object: objet } }) as unknown as Stripe.Event

describe('un evenement n est qu un reveil', () => {
  test('la session d un mandat est relue chez le prestataire, pas crue sur parole', async () => {
    h.sessionLue.mockResolvedValue(mandatSigne())
    // L'evenement pretend que la page est encore ouverte : seule la lecture fraiche compte.
    const recu = { id: 'cs_mandat', status: 'open', metadata: { produit: 'cloison_mandat' } }
    expect(await traiterEvenementReleve(evenement('checkout.session.completed', recu))).toBe(true)
    expect(appels('rapprocher_mandat')).toEqual([expect.objectContaining({ le_statut: 'actif' })])
  })

  test('la session de carte d un releve est relue de meme', async () => {
    h.sessionLue.mockResolvedValue(cartePayee())
    const recu = { id: 'cs_carte', metadata: { produit: 'cloison_releve' } }
    expect(await traiterEvenementReleve(evenement('checkout.session.completed', recu))).toBe(true)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye' }),
    ])
  })

  test.each([
    ['checkout.session.completed', { id: 'cs_x', metadata: { produit: 'cloison_acte' } }],
    ['checkout.session.completed', { id: 'cs_x', metadata: null }],
    ['checkout.session.expired', { id: 'cs_x', metadata: {} }],
    ['payment_intent.succeeded', { id: 'pi_x', metadata: { produit: 'cloison_releve' } }],
    ['payment_intent.payment_failed', { id: 'pi_x', metadata: {} }],
    ['customer.updated', { id: 'cus_agence' }],
    ['invoice.paid', { id: 'in_x' }],
  ])('%s d un autre produit ne la concerne pas : %j', async (type, objet) => {
    expect(await traiterEvenementReleve(evenement(type, objet))).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.sessionLue).not.toHaveBeenCalled()
    expect(h.paiementLu).not.toHaveBeenCalled()
  })

  test.each([
    'payment_intent.processing',
    'payment_intent.succeeded',
    'payment_intent.payment_failed',
  ])('%s d un prelevement declenche sa lecture', async (type) => {
    h.paiementLu.mockResolvedValue(prelevement('succeeded'))
    const recu = { id: 'pi_prelevement', metadata: { produit: 'cloison_prelevement' } }
    expect(await traiterEvenementReleve(evenement(type, recu))).toBe(true)
    expect(appels('rapprocher_reglement_releve')).toEqual([
      expect.objectContaining({ statut: 'paye', le_paiement: 'pi_prelevement' }),
    ])
  })

  test('un mandat que la banque ou l agence revoque est eteint dans la base', async () => {
    h.mandatLu.mockResolvedValue({ id: 'mandate_fixture', livemode: true, status: 'inactive' })
    // L'evenement dit encore « actif » : la lecture fraiche fait foi.
    const recu = { id: 'mandate_fixture', status: 'active' }
    expect(await traiterEvenementReleve(evenement('mandate.updated', recu))).toBe(true)
    expect(appels('desactiver_mandat')).toEqual([{ la_ref_mandat: 'mandate_fixture' }])
  })

  test('un mandat encore actif, ou qui n est pas des notres, ne change rien', async () => {
    h.mandatLu.mockResolvedValue({ id: 'mandate_fixture', livemode: true, status: 'active' })
    const recu = { id: 'mandate_fixture', status: 'inactive' }
    expect(await traiterEvenementReleve(evenement('mandate.updated', recu))).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
    // Inconnu de la base : la fonction rend faux, l'evenement suit son chemin.
    h.mandatLu.mockResolvedValue({ id: 'mandate_fixture', livemode: true, status: 'inactive' })
    h.rpc.mockResolvedValue({ data: false, error: null })
    expect(await traiterEvenementReleve(evenement('mandate.updated', recu))).toBe(false)
    expect(await traiterEvenementReleve(evenement('mandate.updated', { id: 'x' }))).toBe(false)
  })

  test('un mandat de l autre mode, ou une base muette, fait rejouer l evenement', async () => {
    h.mandatLu.mockResolvedValue({ id: 'mandate_fixture', livemode: false, status: 'inactive' })
    const recu = { id: 'mandate_fixture' }
    await expect(traiterEvenementReleve(evenement('mandate.updated', recu))).rejects.toThrow(
      'Mandat incoherent',
    )
    h.mandatLu.mockResolvedValue({ id: 'mandate_fixture', livemode: true, status: 'inactive' })
    for (const reponse of [
      { data: null, error: { message: 'panne' } },
      { data: null, error: null },
      { data: 'true', error: null },
    ]) {
      h.rpc.mockResolvedValue(reponse)
      await expect(traiterEvenementReleve(evenement('mandate.updated', recu))).rejects.toThrow(
        'Mandat non confirme',
      )
    }
  })

  test.each(['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed'])(
    '%s sur un prelevement relit ce prelevement',
    async (type) => {
      const p = prelevement('succeeded')
      p.latest_charge!.disputed = true
      h.paiementLu.mockResolvedValue(p)
      const recu = { id: 'py_fixture', payment_intent: 'pi_prelevement' }
      expect(await traiterEvenementReleve(evenement(type, recu))).toBe(true)
      expect(appels('rapprocher_reglement_releve')).toEqual([
        expect.objectContaining({ statut: 'paye', conteste: true }),
      ])
    },
  )

  test('un remboursement sur la carte d un releve retrouve sa session, et elle seule', async () => {
    h.paiementLu.mockResolvedValue({ id: 'pi_carte', metadata: { produit: 'cloison_releve' } })
    h.sessionsListees.mockResolvedValue({ data: [cartePayee()], has_more: false })
    h.sessionLue.mockResolvedValue(cartePayee())
    const recu = { id: 'ch_fixture', payment_intent: { id: 'pi_carte' } }
    expect(await traiterEvenementReleve(evenement('charge.refunded', recu))).toBe(true)
    expect(h.sessionsListees).toHaveBeenCalledWith({ payment_intent: 'pi_carte', limit: 2 })
    expect(appels('rapprocher_reglement_releve')).toHaveLength(1)

    h.sessionsListees.mockResolvedValue({ data: [cartePayee(), cartePayee()], has_more: false })
    await expect(traiterEvenementReleve(evenement('charge.refunded', recu))).rejects.toThrow(
      'Reglement ambigu',
    )
    h.sessionsListees.mockResolvedValue({ data: [], has_more: false })
    expect(await traiterEvenementReleve(evenement('charge.refunded', recu))).toBe(false)
  })

  test('le remboursement d un paiement de locataire ou d acte ne la concerne pas', async () => {
    h.paiementLu.mockResolvedValue({ id: 'pi_locataire', metadata: {} })
    const recu = { id: 'ch_x', payment_intent: 'pi_locataire' }
    expect(await traiterEvenementReleve(evenement('charge.refunded', recu))).toBe(false)
    expect(await traiterEvenementReleve(evenement('charge.refunded', { id: 'ch_x' }))).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
    // Une reference qui n'a pas la forme d'un paiement n'est meme pas lue.
    h.paiementLu.mockClear()
    const malforme = { id: 'ch_x', payment_intent: 'autre_chose' }
    expect(await traiterEvenementReleve(evenement('charge.refunded', malforme))).toBe(false)
    expect(h.paiementLu).not.toHaveBeenCalled()
  })

  test('un signal deja interrompu ne lit rien', async () => {
    const recu = { id: 'cs_mandat', metadata: { produit: 'cloison_mandat' } }
    await expect(
      traiterEvenementReleve(evenement('checkout.session.completed', recu), AbortSignal.abort()),
    ).rejects.toThrow()
    expect(h.sessionLue).not.toHaveBeenCalled()
  })
})
