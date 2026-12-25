import 'server-only'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { SORTES_LIEN } from './dossierfacile'
import { ORGANISMES } from './garantie-declaree'

/**
 * Ce que le locataire lit de sa candidature (migration 0112) : le lien
 * DossierFacile qu'il a partage, la garantie d'organisme qu'il a declaree, et
 * ce qu'il peut encore faire. Jamais le lien lui-meme : il reste scelle.
 */

const instant = z.string().min(10).max(40)

const forme = z.object({
  partageable: z.boolean(),
  declarable: z.boolean(),
  dossierfacile: z
    .object({
      sorte: z.enum(SORTES_LIEN),
      partage_le: instant,
      ouvertures: z.number().int().min(0).max(100000),
      ouvert_le: instant.nullable(),
    })
    .nullable(),
  garantie: z
    .object({
      organisme: z.enum(ORGANISMES),
      nom: z.string().min(2).max(60).nullable(),
      declaree_le: instant,
    })
    .nullable(),
})
export type MaCandidature = z.infer<typeof forme>

/**
 * Une information d'appoint : une panne, ou une base qui ne connait pas encore
 * la fonction, et l'espace du locataire s'affiche comme avant, sans elle.
 */
export async function lireMaCandidature(supabase: SupabaseClient): Promise<MaCandidature | null> {
  try {
    const { data, error } = await supabase.rpc('ma_candidature')
    if (error) {
      if (error.code !== 'PGRST202') console.error('[locataire] candidature illisible')
      return null
    }
    const lu = forme.safeParse(data)
    return lu.success ? lu.data : null
  } catch {
    console.error('[locataire] candidature illisible')
    return null
  }
}
