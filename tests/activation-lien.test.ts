import { beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  set: vi.fn(),
  langue: vi.fn(),
}))
vi.mock('@/lib/env', () => ({
  env: { supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets' },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nom: string) => (h.cookies.has(nom) ? { value: h.cookies.get(nom) } : undefined),
    set: h.set,
  }),
}))
vi.mock('@/lib/langue-espace', () => ({
  optionsCookieLangue: (langue: string) => ({ name: 'langue', value: langue }),
}))
vi.mock('@/lib/langue-preferee', () => ({ langueDossier: h.langue }))
vi.mock('@/lib/acces/session', () => ({ NOM_COOKIE_CAPACITE: 'cloison_capacite' }))

import { lireEmission, preparerActivation } from '@/lib/acces/activation'
import { DUREE_JETON_SECONDES, signerJeton, verifierSignature } from '@/lib/acces/jeton'

/**
 * Passer d'un dossier a l'autre sans repasser par le courriel (migration
 * 0115) : la base tire le `jti`, l'application signe et pose les cookies.
 */

const JTI = '0f0e0d0c-0b0a-4908-8706-050403020100'
const ORIGINE = '11111111-1111-4111-8111-111111111111'
const NOUVEAU = '22222222-2222-4222-8222-222222222222'
const demain = () => new Date(Date.now() + 86_400_000)
const poses = () => Object.fromEntries(h.set.mock.calls.map(([cookie]) => [cookie.name, cookie]))

beforeEach(() => {
  vi.clearAllMocks()
  h.cookies.clear()
  h.langue.mockResolvedValue(null)
})

describe('ce que la base rend d un lien', () => {
  const expire_le = demain().toISOString()

  test('une ligne, ou un tableau d une ligne', () => {
    const attendu = { jti: JTI, expireLe: new Date(expire_le) }
    expect(lireEmission({ jti: JTI, expire_le })).toEqual(attendu)
    expect(lireEmission([{ jti: JTI, expire_le }])).toEqual(attendu)
    // Les autres cles d'une reponse plus large ne genent pas.
    expect(lireEmission({ dossier: NOUVEAU, jti: JTI, expire_le, demande: true })).toEqual(attendu)
  })

  test.each([
    ['rien', null],
    ['un tableau vide', []],
    ['un texte', JTI],
    ['un jti absent', { expire_le }],
    ['un jti qui n en est pas un', { jti: 'x', expire_le }],
    ['une echeance absente', { jti: JTI }],
    ['une echeance illisible', { jti: JTI, expire_le: 'demain' }],
    ['un lien deja echu', { jti: JTI, expire_le: new Date(Date.now() - 1000).toISOString() }],
  ])('%s ne donne aucun lien', (_cas, donnees) => {
    expect(lireEmission(donnees)).toBeNull()
  })
})

describe('la bascule de ce navigateur', () => {
  const emission = () => ({ jti: JTI, expireLe: demain() })

  test('rien n est pose avant que l appelant ne le decide', async () => {
    const basculer = await preparerActivation(NOUVEAU, 'locataire', emission(), false)
    expect(h.set).not.toHaveBeenCalled()
    basculer()
    expect(h.set).toHaveBeenCalled()
  })

  test('le cookie de capacite porte le lien signe du nouveau dossier', async () => {
    const e = emission()
    ;(await preparerActivation(NOUVEAU, 'locataire', e, false))()
    const pose = poses().cloison_capacite
    expect(pose).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: DUREE_JETON_SECONDES,
    })
    expect(await verifierSignature(pose.value)).toEqual({
      dossierId: NOUVEAU,
      partie: 'locataire',
      jti: JTI,
    })
  })

  test('le locataire qui change de candidature ne garde pas l ancienne au trousseau', async () => {
    h.cookies.set('cloison_capacite', await signerJeton(ORIGINE, 'locataire', 'a', demain()))
    ;(await preparerActivation(NOUVEAU, 'locataire', emission(), false))()
    expect(poses()).toMatchObject({
      cloison_autre_1: { value: '', maxAge: 0 },
      cloison_autre_2: { value: '', maxAge: 0 },
      cloison_autre_3: { value: '', maxAge: 0 },
    })
  })

  test('le garant qui vient de presenter son dossier garde sa candidature d origine', async () => {
    const origine = await signerJeton(ORIGINE, 'garant', 'a', demain())
    h.cookies.set('cloison_capacite', origine)
    ;(await preparerActivation(NOUVEAU, 'garant', emission(), true))()
    expect(poses()).toMatchObject({
      cloison_autre_1: { value: origine, httpOnly: true },
      cloison_autre_2: { value: '', maxAge: 0 },
    })
  })

  test('les autres dossiers du trousseau restent, sans doublon du dossier ouvert', async () => {
    const tiers = await signerJeton('33333333-3333-4333-8333-333333333333', 'garant', 'b', demain())
    // Un ancien lien du dossier qu'on ouvre : il ne doit pas occuper de place.
    const doublon = await signerJeton(NOUVEAU, 'locataire', 'ancien', demain())
    h.cookies.set('cloison_autre_1', doublon).set('cloison_autre_2', tiers)
    ;(await preparerActivation(NOUVEAU, 'locataire', emission(), false))()
    expect(poses()).toMatchObject({
      cloison_autre_1: { value: tiers },
      cloison_autre_2: { value: '', maxAge: 0 },
    })
  })

  test('la langue du nouveau dossier suit, quand il en a une', async () => {
    h.langue.mockResolvedValue('en')
    ;(await preparerActivation(NOUVEAU, 'garant', emission(), true))()
    expect(h.langue).toHaveBeenCalledExactlyOnceWith(NOUVEAU, 'garant')
    expect(poses().langue).toEqual({ name: 'langue', value: 'en' })
  })

  test('sans langue connue, celle du navigateur ne change pas', async () => {
    ;(await preparerActivation(NOUVEAU, 'garant', emission(), true))()
    expect(poses().langue).toBeUndefined()
  })
})
