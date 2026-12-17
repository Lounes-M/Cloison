import 'server-only'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Les departs d'une colocation signee (migration 0113).
 *
 * La base rend, pour chaque colocataire signe, ses actes, le conge note,
 * l'arrivee du remplacant au bail, la fin de la solidarite qui en decoule, les
 * places qu'il laisse et les dossiers ouverts a sa suite : des identifiants et
 * des dates, aucun nom. Ce module lit cette structure, et dit ce que les pages
 * en tirent.
 *
 * La lecture ne leve jamais : une fiche de colocation ou un acte ne doivent
 * pas tomber parce que les departs ne se lisent pas. L'appelant choisit ce
 * qu'il fait d'une panne.
 */

const jour = z.iso.date()

const membre = z.object({
  dossier: z.uuid(),
  garantis: z.number().int().min(1).max(8),
  /** Les actes archives et lisibles de ce colocataire : zero, il n'y a rien ou noter son depart. */
  actes: z.number().int().min(0).max(50),
  signe_le: jour.nullable(),
  conge_le: jour.nullable(),
  remplace_le: jour.nullable(),
  /** La fin de la solidarite : six mois apres le conge au plus tard, plus tot avec un remplacant. */
  fin_le: jour.nullable(),
  au_plus_tard: jour.nullable(),
  /** Combien de colocataires peuvent encore entrer a la suite de ce depart. */
  places: z.number().int().min(0).max(8),
  remplacants: z.array(z.uuid()).max(50),
})
export type Depart = z.infer<typeof membre>

export const departs = z.object({
  colocataires: z.number().int().min(0).max(500),
  membres: z.array(membre).max(50),
})
export type Departs = z.infer<typeof departs>

export type LectureDeparts =
  // La base d'avant la 0113 : ce n'est pas une panne, il n'y a pas de departs.
  | { etat: 'absent' }
  // Rien pour cette session : agence non verifiee, colocation d'une autre.
  | { etat: 'ferme' }
  | { etat: 'panne' }
  | { etat: 'lu'; departs: Departs }

/** Les departs d'une colocation, lus avec les droits de l'agence connectee. */
export async function lireDeparts(
  db: Pick<SupabaseClient, 'rpc'>,
  colocation: string,
): Promise<LectureDeparts> {
  try {
    const r = await db.rpc('departs_de_la_colocation', { la_colocation: colocation })
    if (r.error) return { etat: r.error.code === 'PGRST202' ? 'absent' : 'panne' }
    if (r.data === null) return { etat: 'ferme' }
    const lu = departs.safeParse(r.data)
    return lu.success ? { etat: 'lu', departs: lu.data } : { etat: 'panne' }
  } catch {
    return { etat: 'panne' }
  }
}

/** Les dossiers des colocataires dont le depart est note. */
export function dossiersSortis(d: Departs): Set<string> {
  return new Set(d.membres.filter((m) => m.conge_le !== null).map((m) => m.dossier))
}

/** Le dossier du colocataire que remplace chaque dossier ouvert a la suite d'un depart. */
export function sortantsParRemplacant(d: Departs): Map<string, string> {
  const paires = new Map<string, string>()
  for (const m of d.membres) for (const r of m.remplacants) paires.set(r, m.dossier)
  return paires
}

/**
 * La part de loyer proposee au remplacant, en engagement sur la part : celle
 * du sortant, divisee par le nombre de colocataires que couvrait son dossier.
 * Rien quand le sortant n'a pas de loyer : l'agence saisira la part.
 */
export function partDuRemplacant(loyerCents: number | null, garantis: number): number | null {
  if (loyerCents === null || !Number.isSafeInteger(loyerCents) || loyerCents <= 0) return null
  const part = Math.round(loyerCents / Math.max(1, garantis))
  return part > 0 ? part : null
}
