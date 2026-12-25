import 'server-only'

import { createClient } from '@supabase/supabase-js'
import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'
import { z } from 'zod'

import { instantEmission } from '@/lib/acces/emission-jwt'
import { env } from '@/lib/env'
import { fetchBorne } from '@/lib/http/fetch-borne'
import { estLangue, type Langue } from '@/lib/i18n'

/**
 * L'acces durable du garant a son acte (migration 0108).
 *
 * Un jeton de plus, et un role Postgres a lui : `porteur_acte`. Il n'ouvre
 * ni dossier ni piece, seulement les actes archives que la base a rattaches a
 * cet acces au moment de la demande. Il ne ressemble donc pas au jeton de
 * capacite de `lib/acces/jeton.ts`, et rien de ce qui lit l'un n'accepte
 * l'autre : pas le meme role, pas le meme claim, pas le meme cookie.
 *
 * La signature prouve que le jeton vient de nous. Qu'il vaille encore, c'est
 * la base qui le dit, a chaque lecture : `actes_de_mon_acces` ne rend rien
 * pour un acces ferme, perime, ou dont les actes ne sont plus conserves.
 */

/** Sept jours, comme les liens de dossier. La base borne aussi a la conservation de l'acte. */
export const DUREE_ACCES_ACTE_SECONDES = 7 * 24 * 60 * 60

/** Le role Postgres que le jeton fait endosser. */
const ROLE_POSTGRES = 'porteur_acte'

/** L'espace reduit a l'acte, et le seul chemin ou son cookie voyage. */
export const CHEMIN_ESPACE_ACTE = '/mon-acte'
export const NOM_COOKIE_ACTE = 'cloison_acte'

function cle() {
  return new TextEncoder().encode(env.supabaseJwtSecret)
}

/**
 * Signe le lien d'un acces deja ouvert en base.
 *
 * La langue voyage avec lui : passe la purge du dossier, plus rien ne dit en
 * base dans quelle langue cette personne lit, et le lien arrive dans celle de
 * la page ou elle l'a demande.
 */
export async function signerAccesActe(id: string, expireLe: Date, langue: Langue): Promise<string> {
  return new SignJWT({ role: ROLE_POSTGRES, acces_acte: id, langue })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(instantEmission())
    .setExpirationTime(Math.floor(expireLe.getTime() / 1000))
    .sign(cle())
}

/**
 * Verifie la signature et la forme, sans interroger la base. Rien sur tout
 * echec, sans dire lequel.
 */
export async function verifierAccesActe(
  jeton: string,
): Promise<{ id: string; langue: Langue; expireLe: Date } | null> {
  try {
    const { payload } = await jwtVerify(jeton, cle(), { algorithms: ['HS256'] })
    const id = z.uuid().safeParse(payload.acces_acte)
    if (payload.role !== ROLE_POSTGRES || !id.success || typeof payload.exp !== 'number')
      return null
    return {
      id: id.data,
      langue: estLangue(payload.langue) ? payload.langue : 'fr',
      expireLe: new Date(payload.exp * 1000),
    }
  } catch {
    return null
  }
}

/** Client portant l'acces : Supabase lui fait prendre le role `porteur_acte`. */
export function clientPorteurActe(jeton: string) {
  return createClient(env.supabaseUrl, env.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jeton}` }, fetch: fetchBorne },
  })
}

/** Ce que la base rend d'un acte couvert par l'acces. */
const acteAccessible = z.strictObject({
  id: z.uuid(),
  modele: z.string().min(1).max(120),
  agence: z.string().min(1).max(200),
  archive_le: z.string().min(1),
  conserver_jusqu_au: z.string().min(1),
  environnement: z.enum(['sandbox', 'production']),
  expire_le: z.string().min(1),
})
export type ActeAccessible = z.infer<typeof acteAccessible>

/**
 * Les actes que cet acces ouvre encore, ou rien.
 *
 * Une liste vide vaut refus : acces ferme, perime, ou actes arrives au terme
 * de leur conservation. Une base qui ne repond pas vaut refus aussi.
 */
export async function actesDeMonAcces(jeton: string): Promise<ActeAccessible[] | null> {
  if (!(await verifierAccesActe(jeton))) return null
  try {
    const { data, error } = await clientPorteurActe(jeton).rpc('actes_de_mon_acces')
    if (error) return null
    const actes = z.array(acteAccessible).max(10).parse(data)
    return actes.length > 0 ? actes : null
  } catch {
    return null
  }
}

/**
 * L'acces porte par la requete, verifie a chaque appel : signature, puis
 * actes encore ouverts. Le cookie n'est qu'un vehicule.
 */
export async function accesActeDepuisCookies(): Promise<{
  jeton: string
  actes: ActeAccessible[]
} | null> {
  const jeton = (await cookies()).get(NOM_COOKIE_ACTE)?.value
  if (!jeton) return null
  const actes = await actesDeMonAcces(jeton)
  return actes ? { jeton, actes } : null
}

/**
 * Le jeton d'acces porte par la requete, signature verifiee. Pour un
 * telechargement : la base dira elle-meme si cet acces ouvre encore l'acte.
 */
export async function jetonAccesActeDepuisCookies(): Promise<string | null> {
  const jeton = (await cookies()).get(NOM_COOKIE_ACTE)?.value
  return jeton && (await verifierAccesActe(jeton)) ? jeton : null
}

/** Le cookie de l'acces : il ne voyage que sous `/mon-acte`. */
export function cookieAccesActe(valeur: string, securise: boolean, dureeSecondes: number) {
  return {
    name: NOM_COOKIE_ACTE,
    value: valeur,
    httpOnly: true,
    secure: securise,
    sameSite: 'lax' as const,
    path: CHEMIN_ESPACE_ACTE,
    maxAge: dureeSecondes,
  }
}

/** L'adresse que le courriel porte. */
export function urlAccesActe(jeton: string): string {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
  return `${site}${CHEMIN_ESPACE_ACTE}/lien/${jeton}`
}
