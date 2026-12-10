import 'server-only'
import { createHash, randomInt } from 'node:crypto'
import { z } from 'zod'
import { clientAgence, utilisateurCourant } from '@/lib/acces/agence'

/**
 * Les codes de recuperation du second facteur (migration 0105).
 *
 * Supabase Auth ne les ouvre pas aux projets heberges : Cloison tient donc
 * les siens. Les codes sont tires ici, montres une seule fois, et seule leur
 * empreinte SHA-256 part vers la base. Un code presente apres le lien de
 * connexion retire les applications perdues ; il ne donne pas l'acces a lui
 * seul, la personne enregistre ensuite une nouvelle application.
 */

export const NOMBRE_CODES = 10
export const LONGUEUR_CODE = 16
// Ni 0 ni o, ni 1 ni l ni i : un code se recopie a la main depuis un papier.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const FORME = /^[a-hjkmnp-z2-9]{16}$/

/** Dix codes distincts, pres de 80 bits chacun. */
export function tirerCodes(): string[] {
  const codes = new Set<string>()
  while (codes.size < NOMBRE_CODES) {
    let code = ''
    for (let i = 0; i < LONGUEUR_CODE; i++) code += ALPHABET[randomInt(ALPHABET.length)]
    codes.add(code)
  }
  return [...codes]
}

/** Retire espaces et tirets, passe en minuscules ; null si la forme est fausse. */
export function normaliserCode(brut: unknown): string | null {
  if (typeof brut !== 'string' || brut.length > 64) return null
  const code = brut.replace(/[\s-]/g, '').toLowerCase()
  return FORME.test(code) ? code : null
}

export function empreinteCode(code: string): string {
  return createHash('sha256').update(`cloison:recuperation-mfa:${code}`, 'utf8').digest('hex')
}

/** L'affichage par groupes de quatre, tel qu'il est remis a la personne. */
export function presenterCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code
}

const etatCodes = z
  .object({
    total: z.number().int().min(0).max(NOMBRE_CODES),
    restant: z.number().int().min(0).max(NOMBRE_CODES),
    cree_le: z.string().nullable(),
  })
  .refine((v) => v.restant <= v.total)

export type CodesRecuperation =
  | { etat: 'indisponible' }
  | { etat: 'absent' }
  | { etat: 'pret'; restant: number; creeLe: string | null }

/**
 * Ce que la page des reglages affiche. « indisponible » couvre aussi une base
 * ou la migration n'est pas encore passee : la page reste lisible sans codes.
 */
export async function lireCodesRecuperation(): Promise<CodesRecuperation> {
  if (!(await utilisateurCourant())) return { etat: 'indisponible' }
  const db = await clientAgence()
  const { data, error } = await db.rpc('etat_codes_recuperation')
  const lecture = etatCodes.safeParse(data)
  if (error || !lecture.success) return { etat: 'indisponible' }
  if (lecture.data.total === 0) return { etat: 'absent' }
  return { etat: 'pret', restant: lecture.data.restant, creeLe: lecture.data.cree_le }
}
