import { SignJWT, decodeJwt, decodeProtectedHeader } from 'jose'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Le jeton de l'acces durable (0108), hors base : ce qu'il porte, ce qu'il
// refuse, et la cloison qui le separe du jeton de capacite des dossiers.
const SECRET = 'secret-fictif-de-plus-de-trente-deux-octets'
const ACCES = '11111111-2222-4333-8444-555555555555'
const ACTE = '66666666-7777-4888-8999-aaaaaaaaaaaa'

const h = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  rpc: vi.fn(),
  creer: vi.fn(),
}))
vi.mock('@/lib/env', () => ({
  env: {
    supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets',
    supabaseUrl: 'https://base.example.invalid',
    supabasePublishableKey: 'cle-publiable-fictive',
  },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nom: string) => (h.cookies.has(nom) ? { value: h.cookies.get(nom) } : undefined),
  }),
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    h.creer(...args)
    return { rpc: h.rpc }
  },
}))

import {
  CHEMIN_ESPACE_ACTE,
  DUREE_ACCES_ACTE_SECONDES,
  NOM_COOKIE_ACTE,
  accesActeDepuisCookies,
  actesDeMonAcces,
  clientPorteurActe,
  cookieAccesActe,
  jetonAccesActeDepuisCookies,
  signerAccesActe,
  urlAccesActe,
  verifierAccesActe,
} from '@/lib/acces/acte'
import { signerJeton, verifierSignature } from '@/lib/acces/jeton'
import { NOM_COOKIE_CAPACITE } from '@/lib/acces/session'

const cle = new TextEncoder().encode(SECRET)
const dansSeptJours = () => new Date(Date.now() + DUREE_ACCES_ACTE_SECONDES * 1000)
const acte = (ecart: Record<string, unknown> = {}) => ({
  id: ACTE,
  modele: 'cautionnement-v1',
  agence: 'Agence fictive',
  archive_le: '2026-12-01T10:00:00+00:00',
  conserver_jusqu_au: '2036-12-01T10:00:00+00:00',
  environnement: 'production',
  expire_le: '2026-12-23T10:00:00+00:00',
  ...ecart,
})
/** Un jeton fabrique a la main, pour eprouver ce que la verification refuse. */
const forger = (
  claims: Record<string, unknown>,
  {
    alg = 'HS256',
    secret = cle,
    exp = (Math.floor(Date.now() / 1000) + 3600) as number | null,
  } = {},
) => {
  const jwt = new SignJWT(claims).setProtectedHeader({ alg })
  if (exp !== null) jwt.setExpirationTime(exp)
  return jwt.sign(secret)
}

beforeEach(() => {
  vi.clearAllMocks()
  h.cookies.clear()
  h.rpc.mockResolvedValue({ data: [acte()], error: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('la signature', () => {
  test('un acces signe par nous se relit, avec sa langue et son terme', async () => {
    const terme = dansSeptJours()
    const jeton = await signerAccesActe(ACCES, terme, 'en')
    expect(await verifierAccesActe(jeton)).toEqual({
      id: ACCES,
      langue: 'en',
      expireLe: new Date(Math.floor(terme.getTime() / 1000) * 1000),
    })
  })

  test('le jeton ne porte que le role, l acces, la langue et ses dates', async () => {
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    const claims = decodeJwt(jeton)
    expect(Object.keys(claims).sort()).toEqual(['acces_acte', 'exp', 'iat', 'langue', 'role'])
    expect(claims.role).toBe('porteur_acte')
    expect(claims.acces_acte).toBe(ACCES)
    expect(decodeProtectedHeader(jeton)).toEqual({ alg: 'HS256' })
    // Antidate, comme tous nos jetons : PostgREST refuse un `iat` dans le futur.
    expect(claims.iat!).toBeLessThan(Math.floor(Date.now() / 1000))
    // Ni adresse, ni acte, ni dossier : le lien ne dit rien de ce qu'il ouvre.
    expect(JSON.stringify(claims)).not.toContain(ACTE)
    expect(JSON.stringify(claims)).not.toContain('@')
  })

  test.each([
    [
      'une signature d un autre secret',
      () =>
        forger(
          { role: 'porteur_acte', acces_acte: ACCES },
          { secret: new TextEncoder().encode('un-autre-secret-de-plus-de-trente-deux-octets') },
        ),
    ],
    [
      'un autre algorithme',
      () => forger({ role: 'porteur_acte', acces_acte: ACCES }, { alg: 'HS512' }),
    ],
    [
      'un jeton perime',
      () =>
        forger(
          { role: 'porteur_acte', acces_acte: ACCES },
          { exp: Math.floor(Date.now() / 1000) - 5 },
        ),
    ],
    [
      'un jeton sans terme',
      () => forger({ role: 'porteur_acte', acces_acte: ACCES }, { exp: null }),
    ],
    ['un autre role', () => forger({ role: 'porteur_lien', acces_acte: ACCES })],
    ['le role du serveur', () => forger({ role: 'serveur', acces_acte: ACCES })],
    [
      'un acces qui n est pas un identifiant',
      () => forger({ role: 'porteur_acte', acces_acte: 'tous' }),
    ],
    ['un acces absent', () => forger({ role: 'porteur_acte' })],
    ['un texte qui n est pas un jeton', async () => 'pas.un.jeton'],
    ['un jeton vide', async () => ''],
  ])('%s est refuse', async (_, fabriquer) => {
    expect(await verifierAccesActe(await fabriquer())).toBeNull()
  })

  test('un jeton sans signature est refuse', async () => {
    const entete = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
    const corps = Buffer.from(
      JSON.stringify({
        role: 'porteur_acte',
        acces_acte: ACCES,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url')
    expect(await verifierAccesActe(`${entete}.${corps}.`)).toBeNull()
  })

  test('un jeton altere d un caractere est refuse', async () => {
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    const [entete, corps, signature] = jeton.split('.')
    const autre = Buffer.from(
      JSON.stringify({ ...decodeJwt(jeton), acces_acte: '99999999-2222-4333-8444-555555555555' }),
    ).toString('base64url')
    expect(await verifierAccesActe(`${entete}.${autre}.${signature}`)).toBeNull()
    expect(await verifierAccesActe(`${entete}.${corps}.${signature}`)).not.toBeNull()
  })

  test('une langue inconnue vaut le francais', async () => {
    const jeton = await forger({ role: 'porteur_acte', acces_acte: ACCES, langue: 'de' })
    expect((await verifierAccesActe(jeton))?.langue).toBe('fr')
  })
})

describe('la cloison avec le jeton de dossier', () => {
  test('un jeton de dossier n ouvre pas l espace de l acte', async () => {
    const dossier = await signerJeton(ACTE, 'garant', 'jti-fictif', dansSeptJours())
    expect(await verifierSignature(dossier)).not.toBeNull()
    expect(await verifierAccesActe(dossier)).toBeNull()
    h.cookies.set(NOM_COOKIE_ACTE, dossier)
    expect(await accesActeDepuisCookies()).toBeNull()
    expect(await jetonAccesActeDepuisCookies()).toBeNull()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('un jeton d acces n ouvre aucun dossier', async () => {
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    expect(await verifierSignature(jeton)).toBeNull()
  })

  test('deux cookies distincts, et celui de l acte ne voyage que sous son espace', () => {
    expect(NOM_COOKIE_ACTE).not.toBe(NOM_COOKIE_CAPACITE)
    expect(cookieAccesActe('jeton', true, DUREE_ACCES_ACTE_SECONDES)).toEqual({
      name: 'cloison_acte',
      value: 'jeton',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/mon-acte',
      maxAge: 7 * 24 * 60 * 60,
    })
    expect(CHEMIN_ESPACE_ACTE).toBe('/mon-acte')
    // En local, sans HTTPS, le cookie reste utilisable.
    expect(cookieAccesActe('', false, 0)).toMatchObject({ secure: false, maxAge: 0, value: '' })
  })

  test('le lien du courriel mene a la porte de l espace, sur le site', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://cloison.example.invalid')
    expect(urlAccesActe('abc.def.ghi')).toBe(
      'https://cloison.example.invalid/mon-acte/lien/abc.def.ghi',
    )
  })
})

describe('ce que la base dit de l acces', () => {
  test('le client porte le jeton, et rien d une session', async () => {
    clientPorteurActe('le-jeton')
    expect(h.creer).toHaveBeenCalledWith(
      'https://base.example.invalid',
      'cle-publiable-fictive',
      expect.objectContaining({
        auth: { persistSession: false, autoRefreshToken: false },
        global: expect.objectContaining({ headers: { Authorization: 'Bearer le-jeton' } }),
      }),
    )
  })

  test('un acces vivant rend ses actes', async () => {
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    expect(await actesDeMonAcces(jeton)).toEqual([acte()])
    expect(h.rpc).toHaveBeenCalledWith('actes_de_mon_acces')
    h.cookies.set(NOM_COOKIE_ACTE, jeton)
    expect(await accesActeDepuisCookies()).toEqual({ jeton, actes: [acte()] })
    expect(await jetonAccesActeDepuisCookies()).toBe(jeton)
  })

  test('sans cookie, il n y a pas d acces et la base n est pas interrogee', async () => {
    expect(await accesActeDepuisCookies()).toBeNull()
    expect(await jetonAccesActeDepuisCookies()).toBeNull()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['une liste vide : acces ferme, perime, ou actes au terme', { data: [], error: null }],
    ['une base qui refuse', { data: null, error: { message: 'panne' } }],
    ['une reponse absente', { data: null, error: null }],
    ['un acte d une forme inattendue', { data: [{ ...acte(), cle_scellee: 'x' }], error: null }],
    ['un environnement inconnu', { data: [acte({ environnement: 'recette' })], error: null }],
    ['un identifiant qui n en est pas un', { data: [acte({ id: 'tous' })], error: null }],
    ['plus de dix actes', { data: Array.from({ length: 11 }, () => acte()), error: null }],
  ])('%s vaut refus', async (_, reponse) => {
    h.rpc.mockResolvedValue(reponse)
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    expect(await actesDeMonAcces(jeton)).toBeNull()
    h.cookies.set(NOM_COOKIE_ACTE, jeton)
    expect(await accesActeDepuisCookies()).toBeNull()
  })

  test('une base injoignable vaut refus, sans lever', async () => {
    h.rpc.mockRejectedValue(new Error('reseau'))
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    expect(await actesDeMonAcces(jeton)).toBeNull()
  })

  test('un jeton bien signe suffit au telechargement : la base tranchera', async () => {
    // Le telechargement relit l'acte sous ce jeton : pas besoin de lister
    // d'abord, mais la signature est tout de meme verifiee avant tout appel.
    const jeton = await signerAccesActe(ACCES, dansSeptJours(), 'fr')
    h.cookies.set(NOM_COOKIE_ACTE, jeton)
    expect(await jetonAccesActeDepuisCookies()).toBe(jeton)
    expect(h.rpc).not.toHaveBeenCalled()
    h.cookies.set(NOM_COOKIE_ACTE, `${jeton}x`)
    expect(await jetonAccesActeDepuisCookies()).toBeNull()
  })
})
