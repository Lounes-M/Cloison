import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { GET } from '@/app/api/maintenance/route'

const doubles = vi.hoisted(() => ({
  client: vi.fn(),
  notifications: vi.fn(),
  courriels: vi.fn(),
  purge: vi.fn(),
  liens: vi.fn(),
  acces: vi.fn(),
  rappels: vi.fn(),
  fins: vi.fn(),
  delais: vi.fn(),
  echeances: vi.fn(),
  releves: vi.fn(),
  veille: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: doubles.client }))
vi.mock('@/lib/courriels/notifications', () => ({ livrerNotifications: doubles.notifications }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ livrerLiens: doubles.liens }))
vi.mock('@/lib/signature/acces-durable', () => ({ livrerAccesActes: doubles.acces }))
vi.mock('@/lib/courriels/rappels', () => ({ preparerRappels: doubles.rappels }))
vi.mock('@/lib/courriels/fin-dossier', () => ({ annoncerFinsDeDossier: doubles.fins }))
vi.mock('@/lib/courriels/delais-agence', () => ({ alerterDelaisAgence: doubles.delais }))
vi.mock('@/lib/courriels/echeances-cautionnement', () => ({
  alerterEcheancesCautionnement: doubles.echeances,
}))
vi.mock('@/lib/courriels/releves', () => ({ annoncerReleves: doubles.releves }))
vi.mock('@/lib/courriels/file', () => ({ distribuerCourriels: doubles.courriels }))
vi.mock('@/lib/exploitation/purge', () => ({ purgerCoffres: doubles.purge }))
vi.mock('@/lib/exploitation/veille-planificateurs', () => ({
  veillerPlanificateurs: doubles.veille,
}))
const requete = () =>
  new Request('https://example.test/api/maintenance', {
    headers: { authorization: 'Bearer secret-fictif' },
  })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', 'secret-fictif')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  doubles.rpc.mockResolvedValue({ data: true, error: null })
  doubles.client.mockResolvedValue({ rpc: doubles.rpc })
  doubles.notifications.mockResolvedValue({ echecs: 0 })
  doubles.courriels.mockResolvedValue({ traites: 2, echecs: 0 })
  doubles.purge.mockResolvedValue({ traites: 3, echecs: 0 })
  doubles.liens.mockResolvedValue({ echecs: 0 })
  doubles.acces.mockResolvedValue({ echecs: 0 })
  doubles.rappels.mockResolvedValue({ echecs: 0 })
  doubles.fins.mockResolvedValue({ echecs: 0 })
  doubles.delais.mockResolvedValue({ echecs: 0 })
  doubles.echeances.mockResolvedValue({ echecs: 0 })
  doubles.releves.mockResolvedValue({ echecs: 0 })
  doubles.veille.mockResolvedValue({ echecs: 0 })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

test('la purge precede notifications puis courriels', async () => {
  const resultat = await GET(requete())
  expect(resultat.status).toBe(200)
  expect(doubles.purge.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.notifications.mock.invocationCallOrder[0]!,
  )
  expect(doubles.notifications.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.rappels.mock.invocationCallOrder[0]!,
  )
  expect(doubles.rappels.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.courriels.mock.invocationCallOrder[0]!,
  )
})

test('une panne de rappels ne bloque ni la purge ni les autres envois', async () => {
  doubles.rappels.mockRejectedValue(new Error('ADRESSE_PRIVEE secret-fictif'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  const bilan = await resultat.json()
  expect(bilan.notifications.echecs).toBe(1)
  expect(doubles.purge).toHaveBeenCalledOnce()
  expect(doubles.notifications).toHaveBeenCalledOnce()
  expect(doubles.courriels).toHaveBeenCalledOnce()
  expect(doubles.rpc).not.toHaveBeenCalled()
  expect(JSON.stringify([bilan, vi.mocked(console.error).mock.calls])).not.toMatch(
    /ADRESSE_PRIVEE|secret-fictif/,
  )
})

test('un budget de purge epuise laisse un budget neuf aux notifications et courriels', async () => {
  const controleurs: AbortController[] = []
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controleur = new AbortController()
    controleurs.push(controleur)
    return controleur.signal
  })
  doubles.client.mockImplementation(async (signal: AbortSignal) => ({ signal }))
  doubles.purge.mockImplementation(async (db: { signal: AbortSignal }) => {
    controleurs[0]!.abort()
    db.signal.throwIfAborted()
  })
  doubles.notifications.mockImplementation(async (db: { signal: AbortSignal }) => {
    expect(db.signal.aborted).toBe(false)
    return { echecs: 0 }
  })
  doubles.courriels.mockImplementation(async (db: { signal: AbortSignal }) => {
    expect(db.signal.aborted).toBe(false)
    return { traites: 1, echecs: 0 }
  })
  const bilan = await (await GET(requete())).json()
  expect(bilan.purge.echecs).toBe(1)
  expect(bilan.notifications.echecs).toBe(0)
  expect(bilan.courriels).toEqual({ traites: 1, echecs: 0 })
  expect(controleurs).toHaveLength(5)
})

for (const phase of ['notifications', 'courriels', 'purge'] as const) {
  test(`une panne ${phase} ne bloque aucune autre phase ni ne divulgue son erreur`, async () => {
    doubles[phase].mockRejectedValue(new Error('ADRESSE_PRIVEE secret-fictif'))
    const resultat = await GET(requete())
    expect(resultat.status).toBe(503)
    const bilan = await resultat.json()
    expect(bilan[phase].echecs).toBe(1)
    expect(doubles.notifications).toHaveBeenCalledOnce()
    expect(doubles.courriels).toHaveBeenCalledOnce()
    expect(doubles.purge).toHaveBeenCalledOnce()
    expect(JSON.stringify(bilan)).not.toMatch(/ADRESSE_PRIVEE|secret-fictif/)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
      /ADRESSE_PRIVEE|secret-fictif/,
    )
  })
}

test('le bilan ne transmet que les compteurs attendus', async () => {
  doubles.purge.mockResolvedValue({ traites: 3, echecs: 0, detail: 'ADRESSE_PRIVEE' })
  expect(await (await GET(requete())).json()).toEqual({
    notifications: { echecs: 0 },
    courriels: { traites: 2, echecs: 0 },
    purge: { traites: 3, echecs: 0 },
  })
})

test('un compteur invalide ne devient pas un faux succes', async () => {
  doubles.purge.mockResolvedValue({ traites: -1, echecs: 0 })
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).purge).toEqual({ traites: 0, echecs: 1 })
  expect(doubles.courriels).toHaveBeenCalledOnce()
})

test('un appel non autorise ne construit aucun client', async () => {
  expect((await GET(new Request('https://example.test/api/maintenance'))).status).toBe(401)
  expect(doubles.client).not.toHaveBeenCalled()
})

test('une connexion impossible rend un bilan controle sans lancer les phases', async () => {
  doubles.client.mockRejectedValue(new Error('ADRESSE_PRIVEE secret-fictif'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect(await resultat.json()).toEqual({
    notifications: { echecs: 1 },
    courriels: { traites: 0, echecs: 1 },
    purge: { traites: 0, echecs: 1 },
  })
  expect(doubles.purge).not.toHaveBeenCalled()
  expect(doubles.notifications).not.toHaveBeenCalled()
  expect(doubles.courriels).not.toHaveBeenCalled()
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
    /ADRESSE_PRIVEE|secret-fictif/,
  )
})

test('une panne de preparation des liens laisse les autres phases fonctionner', async () => {
  doubles.liens.mockRejectedValue(new Error('ADRESSE_PRIVEE'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(1)
  expect(doubles.notifications).toHaveBeenCalledOnce()
  expect(doubles.courriels).toHaveBeenCalledOnce()
  expect(doubles.purge).toHaveBeenCalledOnce()
})

test('les liens d acces a l acte reprennent apres les liens de dossier, dans le meme budget', async () => {
  const resultat = await GET(requete())
  expect(resultat.status).toBe(200)
  expect(doubles.acces).toHaveBeenCalledOnce()
  // Tous les acces en attente, sous le budget que les liens de dossier ont deja entame.
  const [, id, budget] = doubles.acces.mock.calls[0]!
  expect(id).toBeUndefined()
  expect(budget).toBeInstanceOf(AbortSignal)
  expect(budget).toBe(doubles.liens.mock.calls[0]![2])
  expect(doubles.liens.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.acces.mock.invocationCallOrder[0]!,
  )
  expect(doubles.acces.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.courriels.mock.invocationCallOrder[0]!,
  )
})

test.each([
  [
    'une panne',
    () => doubles.acces.mockRejectedValue(new Error('ADRESSE_PRIVEE secret-fictif')),
    1,
  ],
  ['deux liens refuses', () => doubles.acces.mockResolvedValue({ echecs: 2 }), 2],
  ['un compteur invalide', () => doubles.acces.mockResolvedValue({ echecs: -4 }), 1],
])(
  '%s a la reprise des liens d acte se voit sans arreter aucune phase',
  async (_, preparer, attendus) => {
    preparer()
    const resultat = await GET(requete())
    expect(resultat.status).toBe(503)
    const bilan = await resultat.json()
    expect(bilan.notifications.echecs).toBe(attendus)
    expect(doubles.liens).toHaveBeenCalledOnce()
    expect(doubles.notifications).toHaveBeenCalledOnce()
    expect(doubles.courriels).toHaveBeenCalledOnce()
    expect(doubles.purge).toHaveBeenCalledOnce()
    // Une maintenance en echec ne se confirme pas.
    expect(doubles.rpc).not.toHaveBeenCalled()
    expect(JSON.stringify([bilan, vi.mocked(console.error).mock.calls])).not.toMatch(
      /ADRESSE_PRIVEE|secret-fictif/,
    )
  },
)

test('une panne des liens de dossier n empeche pas la reprise des liens d acte', async () => {
  doubles.liens.mockRejectedValue(new Error('ADRESSE_PRIVEE'))
  expect((await GET(requete())).status).toBe(503)
  expect(doubles.acces).toHaveBeenCalledOnce()
})

test('le jeton Supabase dedie peut lancer la maintenance', async () => {
  vi.stubEnv('CRON_SUPABASE_SECRET', 'second-secret-fictif')
  const resultat = await GET(
    new Request('https://example.test/api/maintenance', {
      headers: { authorization: 'Bearer second-secret-fictif' },
    }),
  )
  expect(resultat.status).toBe(200)
  expect(doubles.rpc).toHaveBeenCalledWith('confirmer_maintenance')
})
test('une phase en echec ne confirme pas une execution reussie', async () => {
  doubles.purge.mockResolvedValue({ traites: 0, echecs: 1 })
  expect((await GET(requete())).status).toBe(503)
  expect(doubles.rpc).not.toHaveBeenCalled()
})
test.each([false, null, undefined])(
  'une confirmation SQL %s refuse un faux succes',
  async (data) => {
    doubles.rpc.mockResolvedValue({ data, error: null })
    expect((await GET(requete())).status).toBe(503)
  },
)

test.each(['refus', 'connexion', 'phase', 'succes'])(
  'le bilan %s ne peut pas etre stocke',
  async (cas) => {
    if (cas === 'refus') vi.stubEnv('CRON_SECRET', '')
    if (cas === 'connexion') doubles.client.mockRejectedValue(new Error('indisponible'))
    if (cas === 'phase') doubles.purge.mockRejectedValue(new Error('indisponible'))
    const r = await GET(requete())
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.status).toBe(cas === 'refus' ? 401 : cas === 'succes' ? 200 : 503)
  },
)

test('une panne des annonces de fin de dossier se voit sans arreter les courriels', async () => {
  doubles.fins.mockRejectedValue(new Error('panne'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(1)
  expect(doubles.courriels).toHaveBeenCalledOnce()
})

test('une panne des alertes de délai se voit sans arrêter les courriels', async () => {
  doubles.delais.mockRejectedValue(new Error('ADRESSE_PRIVEE'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(1)
  expect(doubles.courriels).toHaveBeenCalledOnce()
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/ADRESSE_PRIVEE/)
})

test("une panne des alertes d'echeance de cautionnement se voit sans arreter les courriels", async () => {
  doubles.echeances.mockRejectedValue(new Error('ADRESSE_PRIVEE'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(1)
  expect(doubles.delais).toHaveBeenCalledOnce()
  expect(doubles.courriels).toHaveBeenCalledOnce()
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/ADRESSE_PRIVEE/)
})

test("les alertes d'echeance de cautionnement partent apres les alertes de delai, dans le meme budget", async () => {
  const signaux: AbortSignal[] = []
  doubles.client.mockImplementation(async (signal: AbortSignal) => {
    signaux.push(signal)
    return { rpc: doubles.rpc }
  })
  doubles.echeances.mockResolvedValue({ echecs: 2 })
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(2)
  expect(doubles.delais.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.echeances.mock.invocationCallOrder[0]!,
  )
  expect(doubles.echeances.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.courriels.mock.invocationCallOrder[0]!,
  )
  // Le meme signal que les rappels : la phase n'ajoute rien a la duree de la route.
  expect(doubles.echeances.mock.calls[0]![1]).toBe(doubles.rappels.mock.calls[0]![1])
  expect(doubles.echeances.mock.calls[0]![1]).toBe(doubles.delais.mock.calls[0]![1])
  expect(signaux).toContain(doubles.echeances.mock.calls[0]![1])
})

test('une panne des annonces de factures se voit sans arreter les courriels', async () => {
  doubles.releves.mockRejectedValue(new Error('ADRESSE_PRIVEE'))
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(1)
  expect(doubles.echeances).toHaveBeenCalledOnce()
  expect(doubles.courriels).toHaveBeenCalledOnce()
  expect(vi.mocked(console.error).mock.calls).toContainEqual([
    '[maintenance] annonces de factures indisponibles',
  ])
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/ADRESSE_PRIVEE/)
})

test('les annonces de factures partent apres les alertes d echeance, dans le meme budget', async () => {
  const signaux: AbortSignal[] = []
  doubles.client.mockImplementation(async (signal: AbortSignal) => {
    signaux.push(signal)
    return { rpc: doubles.rpc }
  })
  doubles.releves.mockResolvedValue({ echecs: 2 })
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  expect((await resultat.json()).notifications.echecs).toBe(2)
  expect(doubles.echeances.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.releves.mock.invocationCallOrder[0]!,
  )
  // Mises en file avant la distribution : elles partent avec les courriels de ce passage.
  expect(doubles.releves.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.courriels.mock.invocationCallOrder[0]!,
  )
  // Le meme signal que les rappels : la phase n'ajoute rien a la duree de la route.
  const [db, signal] = doubles.releves.mock.calls[0]!
  expect(typeof db.rpc).toBe('function')
  expect(signal).toBe(doubles.rappels.mock.calls[0]![1])
  expect(signaux).toContain(signal)
})

test.each([{ echecs: -1 }, { echecs: 1.5 }, {}, null])(
  'un compteur d annonces invalide (%j) compte comme un echec',
  async (rendu) => {
    doubles.releves.mockResolvedValue(rendu)
    const resultat = await GET(requete())
    expect(resultat.status).toBe(503)
    expect((await resultat.json()).notifications.echecs).toBeGreaterThanOrEqual(1)
    expect(doubles.courriels).toHaveBeenCalledOnce()
  },
)

test('la veille des planificateurs lit avant la purge et ses alertes partent avec les courriels', async () => {
  const resultat = await GET(requete())
  expect(resultat.status).toBe(200)
  expect(doubles.veille).toHaveBeenCalledExactlyOnceWith('github-ou-vercel')
  // Lancee avant la purge : elle lit la reussite precedente, pas celle de ce passage.
  expect(doubles.veille.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.purge.mock.invocationCallOrder[0]!,
  )
  expect(doubles.veille.mock.invocationCallOrder[0]).toBeLessThan(
    doubles.courriels.mock.invocationCallOrder[0]!,
  )
})

test.each([
  ['un echec', () => doubles.veille.mockResolvedValue({ echecs: 1 })],
  ['une exception', () => doubles.veille.mockRejectedValue(new Error('ADRESSE_PRIVEE'))],
  ['un compteur invalide', () => doubles.veille.mockResolvedValue({ echecs: -1 })],
])('%s de la veille rend la maintenance en echec sans bloquer aucune phase', async (_, casser) => {
  casser()
  const resultat = await GET(requete())
  expect(resultat.status).toBe(503)
  const bilan = await resultat.json()
  expect(bilan).toEqual({
    notifications: { echecs: 1 },
    courriels: { traites: 2, echecs: 0 },
    purge: { traites: 3, echecs: 0 },
  })
  expect(doubles.purge).toHaveBeenCalledOnce()
  expect(doubles.courriels).toHaveBeenCalledOnce()
  // Aucune confirmation : la supervision verra le retard.
  expect(doubles.rpc).not.toHaveBeenCalled()
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('ADRESSE_PRIVEE')
})

test('la veille sait quel planificateur lance le passage', async () => {
  vi.stubEnv('CRON_SUPABASE_SECRET', 'second-secret-fictif')
  await GET(
    new Request('https://example.test/api/maintenance', {
      headers: { authorization: 'Bearer second-secret-fictif' },
    }),
  )
  expect(doubles.veille).toHaveBeenCalledExactlyOnceWith('supabase')
  doubles.veille.mockClear()
  await GET(requete())
  expect(doubles.veille).toHaveBeenCalledExactlyOnceWith('github-ou-vercel')
  // Un refus ne lance rien.
  doubles.veille.mockClear()
  await GET(new Request('https://example.test/api/maintenance'))
  expect(doubles.veille).not.toHaveBeenCalled()
})
