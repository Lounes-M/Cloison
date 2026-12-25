import { expect, test, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { lirePriorites } from '@/lib/agences/priorites'
import type { ContexteAgence } from '@/lib/agences/contexte'
test('les compteurs restent cloisonnes, bornes et une panne ne devient pas zero', async () => {
  const requetes: {
    select: ReturnType<typeof vi.fn>
    eq: ReturnType<typeof vi.fn>
    gt: ReturnType<typeof vi.fn>
    lte: ReturnType<typeof vi.fn>
    in: ReturnType<typeof vi.fn>
    lt: ReturnType<typeof vi.fn>
    is: ReturnType<typeof vi.fn>
  }[] = []
  const from = vi.fn(() => {
    const n = requetes.length
    const q = {
      select: vi.fn(),
      eq: vi.fn(),
      gt: vi.fn(),
      lte: vi.fn(),
      in: vi.fn(),
      lt: vi.fn(),
      is: vi.fn(),
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(
          n === 1 ? { error: { message: 'prive' }, count: null } : { error: null, count: n },
        ).then(resolve),
    }
    for (const fn of [q.select, q.eq, q.gt, q.lte, q.in, q.lt, q.is]) fn.mockReturnValue(q)
    requetes.push(q)
    return q
  })
  const rpc = vi.fn(async () => ({ data: ['d1', 'd2', 'd3'], error: null }))
  const contexte = { agence: { id: 'agence' }, supabase: { from, rpc } } as unknown as Extract<
    ContexteAgence,
    { etat: 'rattache' }
  >
  const resultats = await lirePriorites(contexte)
  expect(resultats.map((r) => r.cle)).toEqual([
    'complet',
    'garant_insuffisant',
    'transmis',
    'remplacement',
    'sans_nouvelles',
    'sans_garant',
    'relances_epuisees',
    'echeance',
  ])
  // Les relances epuisees passent par la fonction dediee, sans requete directe.
  expect(rpc).toHaveBeenCalledWith('dossiers_relances_epuisees')
  expect(resultats.map((r) => r.nombre)).toEqual([0, null, 2, 3, 4, 5, 3, 6])
  for (const [i, q] of requetes.entries()) {
    expect(q.select).toHaveBeenCalledWith(
      i === 3 ? 'id, complements_documentaires!inner()' : 'id',
      { count: 'exact', head: true },
    )
    expect(q.eq).toHaveBeenCalledWith('agence_id', 'agence')
    expect(q.gt.mock.calls).toEqual(requetes[0]!.gt.mock.calls)
  }
  // Un remplacement propose par le garant attend l'agence, quel que soit le statut.
  expect(requetes[3]!.eq).toHaveBeenCalledWith('complements_documentaires.etat', 'fourni')
  expect(requetes[3]!.eq).not.toHaveBeenCalledWith('statut', expect.anything())
  // Sans nouvelles : en attente d'un porteur, et rien depuis sept jours.
  expect(requetes[4]!.in).toHaveBeenCalledWith('statut', ['ouvert', 'depot_en_cours'])
  expect(
    Date.parse(requetes[0]!.gt.mock.calls[0]![1]) - Date.parse(requetes[4]!.lt.mock.calls[0]![1]),
  ).toBe(7 * 86400000)
  expect(requetes[4]!.lt.mock.calls[0]![0]).toBe('activite_rappel_le')
  // Sans garant : en attente, et aucune adresse de garant encore saisie.
  expect(requetes[5]!.in).toHaveBeenCalledWith('statut', ['ouvert', 'depot_en_cours'])
  expect(requetes[5]!.is).toHaveBeenCalledWith('email_garant', null)
  expect(requetes[5]!.eq).not.toHaveBeenCalledWith('statut', expect.anything())
  expect(
    Date.parse(requetes[6]!.lte.mock.calls[0]![1]) - Date.parse(requetes[0]!.gt.mock.calls[0]![1]),
  ).toBe(7 * 86400000)
})

test('une panne de la fonction des relances epuisees ne devient pas zero', async () => {
  const contexte = {
    agence: { id: 'agence' },
    supabase: {
      from: () => {
        throw new Error('hors sujet')
      },
      rpc: async () => ({ data: null, error: { message: 'prive' } }),
    },
  } as unknown as Extract<ContexteAgence, { etat: 'rattache' }>
  const resultats = await lirePriorites(contexte)
  expect(resultats.find((r) => r.cle === 'relances_epuisees')!.nombre).toBeNull()
})

test('une garantie declaree sort des dossiers sans garant et sans nouvelles, et d eux seuls', async () => {
  const declares = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
  const exclusions: unknown[][][] = []
  const from = vi.fn(() => {
    const not = vi.fn()
    const q: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ error: null, count: 1 }).then(resolve),
    }
    for (const nom of ['select', 'eq', 'gt', 'lte', 'in', 'lt', 'is']) q[nom] = () => q
    q.not = not.mockReturnValue(q)
    exclusions.push(not.mock.calls)
    return q
  })
  const rpc = vi.fn(async (nom: string) =>
    nom === 'dossiers_a_garantie_declaree'
      ? { data: [...declares, 'pas-un-identifiant'], error: null }
      : { data: [], error: null },
  )
  const contexte = { agence: { id: 'agence' }, supabase: { from, rpc } } as unknown as Extract<
    ContexteAgence,
    { etat: 'rattache' }
  >
  const resultats = await lirePriorites(contexte)
  expect(rpc).toHaveBeenCalledWith('dossiers_a_garantie_declaree')
  // Sept requetes directes : les relances epuisees passent par leur fonction.
  const cles = resultats.map((r) => r.cle).filter((cle) => cle !== 'relances_epuisees')
  expect(cles).toHaveLength(exclusions.length)
  for (const [i, cle] of cles.entries())
    expect(exclusions[i], cle).toEqual(
      cle === 'sans_nouvelles' || cle === 'sans_garant'
        ? [['id', 'in', `(${declares.join(',')})`]]
        : [],
    )
})

test.each([
  ['aucune garantie declaree', { data: [], error: null }],
  ['une base qui ne connait pas encore la fonction', { data: null, error: { code: 'PGRST202' } }],
  ['une panne de la lecture', { data: null, error: { code: '57014', message: 'prive' } }],
])('%s : les comptes restent ceux d avant', async (_cas, reponse) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const not = vi.fn()
  const q: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ error: null, count: 2 }).then(resolve),
  }
  for (const nom of ['select', 'eq', 'gt', 'lte', 'in', 'lt', 'is']) q[nom] = () => q
  q.not = not.mockReturnValue(q)
  const contexte = {
    agence: { id: 'agence' },
    supabase: {
      from: () => q,
      rpc: async (nom: string) =>
        nom === 'dossiers_a_garantie_declaree' ? reponse : { data: [], error: null },
    },
  } as unknown as Extract<ContexteAgence, { etat: 'rattache' }>
  const resultats = await lirePriorites(contexte)
  expect(not).not.toHaveBeenCalled()
  expect(resultats.find((r) => r.cle === 'sans_garant')!.nombre).toBe(2)
  expect(resultats.find((r) => r.cle === 'sans_nouvelles')!.nombre).toBe(2)
  vi.restoreAllMocks()
})
