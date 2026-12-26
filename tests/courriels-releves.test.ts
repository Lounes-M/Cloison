import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

/**
 * Les courriels de la facturation mensuelle, sur des doublures : ce qu'ils
 * disent, a qui, sous quelle cle, et ce qui se rejoue quand un envoi ou un
 * acquittement manque.
 */

const h = vi.hoisted(() => ({ envoyer: vi.fn(), langues: vi.fn() }))
vi.mock('@/lib/courriels/envoi', () => ({
  envoyer: h.envoyer,
  adresseDuSite: () => 'https://www.cloison.immo',
}))
vi.mock('@/lib/langue-preferee', () => ({ languesCourriels: h.langues }))

import { annoncerReleves } from '@/lib/courriels/releves'

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const MARIE = 'marie@agence-lyon3.fr'
const JOHN = 'john@agence-lyon3.fr'

const annonce = (n: number, o: Record<string, unknown> = {}) => ({
  id: id(n),
  numero: `F2027-00000${n}`,
  mois: '2027-02-01',
  actes: 3,
  total_cents: 8700,
  net_cents: 8700,
  echeance_le: '2027-03-31',
  prelevement_prevu_le: '2027-03-06',
  reference: 'CLOISON-1',
  iban_fin: '2606',
  contacts: [MARIE],
  ...o,
})
const refus = (n: number, o: Record<string, unknown> = {}) => ({
  id: id(50 + n),
  releve: id(n),
  numero: `F2027-00000${n}`,
  mois: '2027-02-01',
  net_cents: 8700,
  echeance_le: '2027-03-31',
  motif: 'provision',
  contacts: [MARIE],
  ...o,
})

type Reponse = { data: unknown; error: unknown }
function base(suites: Record<string, unknown | (() => Reponse)> = {}) {
  const defaut: Record<string, unknown> = {
    releves_a_annoncer: [],
    echecs_prelevement_a_annoncer: [],
    annoncer_releve: true,
    annoncer_echec_prelevement: true,
  }
  const rpc = vi.fn(async (nom: string): Promise<Reponse> => {
    if (!(nom in defaut)) throw new Error(`Fonction inattendue : ${nom}`)
    const suite = nom in suites ? suites[nom] : defaut[nom]
    if (typeof suite === 'function') return (suite as () => Reponse)()
    return { data: suite, error: null }
  })
  return { rpc, db: { rpc } as unknown as SupabaseClient }
}
const envois = () =>
  h.envoyer.mock.calls.map(([a, sujet, corps, cle, repondre, differer, contexte]) => ({
    a,
    sujet,
    texte: corps.text as string,
    html: corps.html as string,
    cle,
    repondre,
    differer,
    contexte,
  }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-01')
  h.envoyer.mockResolvedValue(true)
  h.langues.mockResolvedValue((adresse: string) => (adresse === JOHN ? 'en' : 'fr'))
})
afterEach(() => vi.unstubAllEnvs())

describe('l annonce d une facture', () => {
  test('avec un prelevement prevu : le montant, la date, le compte et la reference du mandat', async () => {
    const { rpc, db } = base({ releves_a_annoncer: [annonce(1)] })
    const signal = new AbortController().signal
    expect(await annoncerReleves(db, signal)).toEqual({ echecs: 0 })
    const [e] = envois()
    expect(e!.a).toEqual([MARIE])
    expect(e!.sujet).toBe('Votre facture Cloison de février 2027')
    expect(e!.texte).toContain(
      'Votre facture n° F2027-000001 regroupe les 3 actes signés en février 2027, pour un total de 87,00\u00a0€.',
    )
    expect(e!.texte).toContain(
      '87,00\u00a0€ seront présentés au prélèvement à partir du 6 mars 2027, sur le compte se terminant par 2606, au titre du mandat CLOISON-1.',
    )
    expect(e!.texte).toContain('https://www.cloison.immo/espace/facturation')
    expect(e!.texte).toContain('quels que soient leurs réglages de notification')
    expect(e!.html).toContain('Voir la facture')
    // Mis en file, differe, dans la transaction du client recu, sous le signal du passage.
    expect(e!.repondre).toBeUndefined()
    expect(e!.differer).toBe(true)
    expect(e!.contexte).toEqual({ db, signal })
    expect(rpc.mock.calls).toEqual([
      ['releves_a_annoncer'],
      ['annoncer_releve', { le_releve: id(1) }],
      ['echecs_prelevement_a_annoncer'],
    ])
    // La langue se lit pour les destinataires retenus, sans dossier.
    expect(h.langues).toHaveBeenCalledWith(db, null, [MARIE])
  })

  test.each<[string, Record<string, unknown>, string]>([
    [
      'sans mandat',
      { prelevement_prevu_le: null, reference: null, iban_fin: null },
      'Il reste 87,00\u00a0€ à régler avant le 31 mars 2027, par carte ou par prélèvement, depuis votre espace.',
    ],
    [
      'avec une date mais sans mandat lisible',
      { reference: null },
      'Il reste 87,00\u00a0€ à régler avant le 31 mars 2027',
    ],
    [
      'deja reglee par carte',
      { net_cents: 0 },
      'Ces actes ont déjà été réglés par carte : il ne reste rien à payer.',
    ],
    [
      'en partie reglee',
      { net_cents: 5800 },
      '58,00\u00a0€ seront présentés au prélèvement à partir du 6 mars 2027',
    ],
  ])('%s, la suite du message change', async (_, champs, attendu) => {
    const { db } = base({ releves_a_annoncer: [annonce(1, champs)] })
    await annoncerReleves(db)
    expect(envois()[0]!.texte).toContain(attendu)
    if (champs.net_cents === 0 || champs.reference === null)
      expect(envois()[0]!.texte).not.toContain('seront présentés au prélèvement')
  })

  test('un seul acte se dit au singulier', async () => {
    const { db } = base({ releves_a_annoncer: [annonce(1, { actes: 1, total_cents: 2900 })] })
    await annoncerReleves(db)
    expect(envois()[0]!.texte).toContain(
      'Votre facture n° F2027-000001 porte sur l’acte signé en février 2027, pour un total de 29,00\u00a0€.',
    )
  })

  test('chaque administrateur lit sa langue, sous une cle propre a la facture et a la langue', async () => {
    const { db } = base({
      releves_a_annoncer: [annonce(1, { contacts: [MARIE, JOHN] }), annonce(2)],
    })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
    const tous = envois()
    expect(tous.map((e) => e.a)).toEqual([[MARIE], [JOHN], [MARIE]])
    expect(tous[1]!.sujet).toBe('Your Cloison invoice for February 2027')
    expect(tous[1]!.texte).toContain(
      'Your invoice no. F2027-000001 groups the 3 deeds signed in February 2027, for a total of €87.00.',
    )
    expect(tous[1]!.texte).toContain(
      '€87.00 will be submitted for direct debit from 6 March 2027, on the account ending in 2606, under mandate CLOISON-1.',
    )
    expect(new Set(tous.map((e) => e.cle)).size).toBe(3)
    for (const e of tous)
      expect(e.cle).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  test('un passage rejoue reprend les memes cles : la file n envoie pas deux fois', async () => {
    const cles: unknown[][] = []
    for (let i = 0; i < 2; i++) {
      h.envoyer.mockClear()
      const { db } = base({
        releves_a_annoncer: [annonce(1, { contacts: [MARIE, JOHN] })],
        echecs_prelevement_a_annoncer: [refus(1)],
      })
      await annoncerReleves(db)
      cles.push(envois().map((e) => e.cle))
    }
    expect(cles[0]).toEqual(cles[1])
    expect(new Set(cles[0]).size).toBe(3)
  })

  test('une adresse illisible est ecartee ; sans aucun destinataire, la facture est acquittee', async () => {
    const { rpc, db } = base({
      releves_a_annoncer: [
        annonce(1, { contacts: ['pas une adresse', MARIE, ''] }),
        annonce(2, { contacts: [] }),
        annonce(3, { contacts: ['@'] }),
      ],
    })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
    expect(envois().map((e) => e.a)).toEqual([[MARIE]])
    expect(rpc.mock.calls.filter(([nom]) => nom === 'annoncer_releve')).toHaveLength(3)
  })

  test('un envoi refuse n acquitte rien : la facture se reannoncera', async () => {
    h.envoyer.mockResolvedValueOnce(false)
    const { rpc, db } = base({ releves_a_annoncer: [annonce(1), annonce(2)] })
    expect(await annoncerReleves(db)).toEqual({ echecs: 1 })
    expect(rpc.mock.calls.filter(([nom]) => nom === 'annoncer_releve')).toEqual([
      ['annoncer_releve', { le_releve: id(2) }],
    ])
  })

  test('dans deux langues, un seul envoi refuse suffit a ne pas acquitter', async () => {
    h.envoyer.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const { rpc, db } = base({ releves_a_annoncer: [annonce(1, { contacts: [MARIE, JOHN] })] })
    expect(await annoncerReleves(db)).toEqual({ echecs: 1 })
    expect(h.envoyer).toHaveBeenCalledTimes(2)
    expect(rpc.mock.calls.map(([nom]) => nom)).not.toContain('annoncer_releve')
  })

  test.each([
    [{ data: null, error: { message: 'DETAIL_PRIVE' } }],
    [{ data: null, error: null }],
    [{ data: 'true', error: null }],
  ])('un acquittement que la base ne confirme pas (%#) compte comme un echec', async (reponse) => {
    const { db } = base({ releves_a_annoncer: [annonce(1)], annoncer_releve: () => reponse })
    expect(await annoncerReleves(db)).toEqual({ echecs: 1 })
  })

  test('une facture deja acquittee par un autre passage (faux) n est pas un echec', async () => {
    const { db } = base({ releves_a_annoncer: [annonce(1)], annoncer_releve: false })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
  })
})

describe('l annonce d un prelevement refuse', () => {
  test.each([
    ['provision', 'Le prélèvement a été refusé : provision insuffisante.'],
    ['mandat', 'Le prélèvement n’a pas abouti : le mandat n’est plus actif.'],
    ['compte', 'Le prélèvement a été refusé : le compte est clos ou bloqué.'],
    ['conteste', 'Le prélèvement a été contesté auprès de votre banque.'],
    ['autre', 'Le prélèvement a été refusé par votre banque.'],
  ])('le motif « %s » se lit en clair, avec la marche a suivre', async (motif, phrase) => {
    const { rpc, db } = base({ echecs_prelevement_a_annoncer: [refus(1, { motif })] })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
    const [e] = envois()
    expect(e!.a).toEqual([MARIE])
    expect(e!.sujet).toBe('Le prélèvement de la facture F2027-000001 n’a pas abouti')
    expect(e!.texte).toContain(
      'Le prélèvement de 87,00\u00a0€ pour la facture n° F2027-000001 n’a pas abouti.',
    )
    expect(e!.texte).toContain(phrase)
    expect(e!.texte).toContain(
      'Vous pouvez la régler par carte depuis votre espace, avant le 31 mars 2027.',
    )
    expect(e!.html).toContain('Régler la facture')
    expect(rpc.mock.calls.at(-1)).toEqual(['annoncer_echec_prelevement', { le_id: id(51) }])
  })

  test('en anglais pour qui lit l anglais', async () => {
    const { db } = base({
      echecs_prelevement_a_annoncer: [refus(1, { contacts: [JOHN], motif: 'compte' })],
    })
    await annoncerReleves(db)
    const [e] = envois()
    expect(e!.sujet).toBe('The direct debit for invoice F2027-000001 did not go through')
    expect(e!.texte).toContain('The direct debit was refused: the account is closed or blocked.')
    expect(e!.texte).toContain('You can pay it by card from your space, before 31 March 2027.')
  })

  test('la cle d un refus n est pas celle de la facture du meme identifiant', async () => {
    const { db } = base({
      releves_a_annoncer: [annonce(1)],
      echecs_prelevement_a_annoncer: [refus(1, { id: id(1) })],
    })
    await annoncerReleves(db)
    const [facture, echec] = envois()
    expect(facture!.cle).not.toBe(echec!.cle)
  })

  test('un envoi refuse ou un acquittement manque se rejoueront', async () => {
    h.envoyer.mockResolvedValueOnce(false)
    const { rpc, db } = base({
      echecs_prelevement_a_annoncer: [refus(1), refus(2)],
      annoncer_echec_prelevement: () => ({ data: null, error: { message: 'x' } }),
    })
    expect(await annoncerReleves(db)).toEqual({ echecs: 2 })
    expect(rpc.mock.calls.filter(([nom]) => nom === 'annoncer_echec_prelevement')).toEqual([
      ['annoncer_echec_prelevement', { le_id: id(52) }],
    ])
  })
})

describe('ce qui arrete tout', () => {
  test.each([
    ['false', '2027-01'],
    ['true', ''],
  ])('drapeau %j, premier mois %j : rien ne se lit, rien ne part', async (drapeau, mois) => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', drapeau)
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', mois)
    const { rpc, db } = base({ releves_a_annoncer: [annonce(1)] })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
    expect(rpc).not.toHaveBeenCalled()
    expect(h.envoyer).not.toHaveBeenCalled()
  })

  test('une base d avant la migration : rien a annoncer, et ce n est pas une panne', async () => {
    const { rpc, db } = base({
      releves_a_annoncer: () => ({ data: null, error: { code: 'PGRST202' } }),
    })
    expect(await annoncerReleves(db)).toEqual({ echecs: 0 })
    expect(rpc.mock.calls).toEqual([['releves_a_annoncer']])
  })

  test.each([
    ['une panne', () => ({ data: null, error: { message: 'DETAIL_PRIVE' } })],
    [
      'une panne jointe a une liste lisible',
      () => ({ data: [annonce(1)], error: { message: 'DETAIL_PRIVE' } }),
    ],
    ['une liste absente', null],
    ['une liste trop longue', Array(4).fill(annonce(1))],
    ['une cle de trop', [annonce(1, { iban: 'FR76' })]],
    ['un numero mal forme', [annonce(1, { numero: 'F27-1' })]],
    ['une date illisible', [annonce(1, { echeance_le: '31/03/2027' })]],
    ['un total nul', [annonce(1, { total_cents: 0 })]],
    ['trop de destinataires', [annonce(1, { contacts: Array(21).fill(MARIE) })]],
  ])('%s sur les factures arrete l annonce, sans son detail', async (_, suite) => {
    const { db } = base({ releves_a_annoncer: suite })
    await expect(annoncerReleves(db)).rejects.toThrow(/^Annonces de factures indisponibles$/)
    expect(h.envoyer).not.toHaveBeenCalled()
  })

  test.each([
    ['une panne', () => ({ data: null, error: { message: 'DETAIL_PRIVE' } })],
    [
      'une panne jointe a une liste lisible',
      () => ({ data: [refus(1)], error: { message: 'DETAIL_PRIVE' } }),
    ],
    ['une liste trop longue', Array(4).fill(refus(1))],
    ['un motif inconnu', [refus(1, { motif: 'fraude' })]],
    ['un montant nul', [refus(1, { net_cents: 0 })]],
    ['une cle de trop', [refus(1, { paiement_ref: 'pi_x' })]],
  ])('%s sur les refus arrete leur annonce, apres celle des factures', async (_, suite) => {
    const { db } = base({
      releves_a_annoncer: [annonce(1)],
      echecs_prelevement_a_annoncer: suite,
    })
    await expect(annoncerReleves(db)).rejects.toThrow(/^Annonces de refus indisponibles$/)
    expect(h.envoyer).toHaveBeenCalledTimes(1)
  })

  test('une coupure arrete les envois suivants', async () => {
    const coupe = new AbortController()
    h.envoyer.mockImplementationOnce(async () => {
      coupe.abort()
      return true
    })
    const { db } = base({ releves_a_annoncer: [annonce(1), annonce(2)] })
    await expect(annoncerReleves(db, coupe.signal)).rejects.toThrow()
    expect(h.envoyer).toHaveBeenCalledTimes(1)
  })

  test('une coupure n acquitte rien, meme quand personne n est a prevenir', async () => {
    // Sans destinataire, rien ne s'envoie : l'acquittement ne doit pas passer pour autant.
    const factures = base({ releves_a_annoncer: [annonce(1, { contacts: [] })] })
    await expect(annoncerReleves(factures.db, AbortSignal.abort())).rejects.toThrow()
    expect(factures.rpc.mock.calls).toEqual([['releves_a_annoncer']])
    const refuses = base({ echecs_prelevement_a_annoncer: [refus(1, { contacts: [] })] })
    await expect(annoncerReleves(refuses.db, AbortSignal.abort())).rejects.toThrow()
    expect(refuses.rpc.mock.calls).toEqual([
      ['releves_a_annoncer'],
      ['echecs_prelevement_a_annoncer'],
    ])
  })
})
