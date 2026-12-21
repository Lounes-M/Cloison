import { afterEach, expect, test, vi } from 'vitest'
vi.mock('@/lib/env', () => ({
  env: {
    supabaseUrl: 'https://fixture.supabase.co',
    supabasePublishableKey: 'fixture',
    supabaseJwtSecret: 'fixture-secret-for-tests-only',
  },
}))
import { jwtVerify } from 'jose'
import { MARGE_HORLOGE_JWT, instantEmission } from '@/lib/acces/emission-jwt'
import { clientServeur } from '@/lib/acces/serveur'
afterEach(() => vi.unstubAllGlobals())
test('l emission est antidatee d une marge fixe', () => {
  const maintenant = 1_700_000_000_500
  expect(instantEmission(maintenant)).toBe(1_700_000_000 - MARGE_HORLOGE_JWT)
})
test('le jeton du serveur reste valable cinq minutes malgre l horloge de PostgREST', async () => {
  const appel = vi.fn<typeof fetch>(
    async () => new Response('true', { headers: { 'content-type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', appel)
  const db = await clientServeur()
  await db.rpc('fixture')
  const entetes = new Headers((appel.mock.calls[0]?.[1] as RequestInit | undefined)?.headers)
  const { payload } = await jwtVerify(
    entetes.get('authorization')!.slice('Bearer '.length),
    new TextEncoder().encode('fixture-secret-for-tests-only'),
  )
  const maintenant = Math.floor(Date.now() / 1000)
  expect(payload.role).toBe('serveur')
  expect(maintenant - payload.iat!).toBeGreaterThanOrEqual(MARGE_HORLOGE_JWT)
  expect(maintenant - payload.iat!).toBeLessThanOrEqual(MARGE_HORLOGE_JWT + 1)
  expect(payload.exp! - maintenant).toBeGreaterThanOrEqual(299)
  expect(payload.exp! - maintenant).toBeLessThanOrEqual(300)
})
test('la marge couvre un retard d horloge superieur a trente secondes', () => {
  expect(MARGE_HORLOGE_JWT).toBeGreaterThanOrEqual(120)
})
test('PostgREST en retard de quatre-vingt-dix secondes accepte encore le jeton serveur', async () => {
  const appel = vi.fn<typeof fetch>(
    async () => new Response('true', { headers: { 'content-type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', appel)
  const db = await clientServeur()
  await db.rpc('fixture')
  const entetes = new Headers((appel.mock.calls[0]?.[1] as RequestInit | undefined)?.headers)
  const { payload } = await jwtVerify(
    entetes.get('authorization')!.slice('Bearer '.length),
    new TextEncoder().encode('fixture-secret-for-tests-only'),
    { currentDate: new Date(Date.now() - 90_000) },
  )
  expect(payload.role).toBe('serveur')
  expect(payload.iat!).toBeLessThanOrEqual(Math.floor((Date.now() - 90_000) / 1000))
})
