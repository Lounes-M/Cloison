import { format } from 'node:util'
import type { Instrumentation } from 'next'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
const { rpc, client } = vi.hoisted(() => ({ rpc: vi.fn(), client: vi.fn() }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: client }))
const prive = 'prive@example.invalid'
const requete = {
  path: `/lien/jeton-prive?courriel=${prive}`,
  method: 'GET',
  headers: { cookie: 'session=privee' },
}
function contexte(routeType: string) {
  return {
    routerKind: 'App Router',
    routePath: '/lien/[jeton]',
    routeType,
    revalidateReason: undefined,
  } as Parameters<Instrumentation.onRequestError>[2]
}
// Le plafond par minute vit dans le module : chaque essai repart d'un module neuf.
async function charger() {
  vi.resetModules()
  return {
    ...(await import('@/instrumentation')),
    ...(await import('@/lib/exploitation/erreurs')),
  }
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  client.mockResolvedValue({ rpc })
  rpc.mockResolvedValue({ data: null, error: null })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
for (const [type, origine] of [
  ['render', 'page'],
  ['route', 'route'],
  ['action', 'action'],
  ['proxy', 'proxy'],
  ['inconnu', 'page'],
] as const)
  test(`une erreur ${type} ne transmet que l origine ${origine}`, async () => {
    const { onRequestError } = await charger()
    await onRequestError(new Error(prive), requete, contexte(type))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('noter_erreur_applicative', { l_origine: origine })
    expect(JSON.stringify([rpc.mock.calls, client.mock.calls.map((a) => a.length)])).not.toContain(
      'prive',
    )
    expect(console.error).not.toHaveBeenCalled()
  })
test('hors de Node, rien n est charge ni ecrit', async () => {
  vi.stubEnv('NEXT_RUNTIME', 'edge')
  const { onRequestError } = await charger()
  await onRequestError(new Error(prive), requete, contexte('proxy'))
  expect(client).not.toHaveBeenCalled()
})
for (const panne of ['sql', 'client', 'rpc'])
  test(`une panne ${panne} du compteur ne leve pas et ne divulgue rien`, async () => {
    if (panne === 'sql') rpc.mockResolvedValue({ data: null, error: { message: prive } })
    if (panne === 'client') client.mockRejectedValue(new Error(prive))
    if (panne === 'rpc') rpc.mockRejectedValue(new Error(prive))
    const { onRequestError } = await charger()
    await expect(
      onRequestError(new Error(prive), requete, contexte('render')),
    ).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalledExactlyOnceWith('[erreurs] compteur indisponible')
    expect(
      vi
        .mocked(console.error)
        .mock.calls.map((a) => format(...a))
        .join('\n'),
    ).not.toContain(prive)
  })
test('une tempete d erreurs ecrit au plus trente fois par minute et par instance', async () => {
  const { noterErreurApplicative } = await charger()
  const minute = 60_000 * 1000
  for (let i = 0; i < 45; i++) await noterErreurApplicative('route', minute + i)
  expect(rpc).toHaveBeenCalledTimes(30)
  await noterErreurApplicative('route', minute + 60_000)
  expect(rpc).toHaveBeenCalledTimes(31)
})
