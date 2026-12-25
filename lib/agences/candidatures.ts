import 'server-only'
import { cache } from 'react'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { SORTES_LIEN, type SorteLien } from '@/lib/locataire/dossierfacile'
import { ORGANISMES, type Organisme } from '@/lib/locataire/garantie-declaree'
import { estUuidCanonique } from '@/lib/validation/uuid'

/**
 * Ce que l'agence lit de la candidature d'un locataire (migration 0112) : la
 * garantie d'organisme qu'il a declaree, et le partage de son DossierFacile.
 * Jamais le lien : il reste scelle, et ne s'ouvre que par sa route.
 *
 * Des informations d'appoint, lues a part des requetes qui font la page : une
 * panne, ou une base qui ne connait pas encore ces fonctions, et les ecrans de
 * l'agence s'affichent comme avant.
 */

export type GarantieDeclaree = { organisme: Organisme; nom: string | null; declareeLe: string }
export type PartageDossierFacile = {
  sorte: SorteLien
  partageLe: string
  ouvertures: number
  ouvertLe: string | null
}
export type Candidature = {
  garantie: GarantieDeclaree | null
  dossierfacile: PartageDossierFacile | null
}

const instant = z.string().min(10).max(40)
const ligne = z.object({
  dossier_id: z.string().refine(estUuidCanonique),
  organisme: z.enum(ORGANISMES).nullable(),
  nom: z.string().min(2).max(60).nullable(),
  declaree_le: instant.nullable(),
  sorte: z.enum(SORTES_LIEN).nullable(),
  partage_le: instant.nullable(),
  ouvertures: z.number().int().min(0).max(100000).nullable(),
  ouvert_le: instant.nullable(),
})

const silence = (erreur: { code?: string } | null) => erreur?.code === 'PGRST202'

/**
 * Les dossiers ouverts dont le locataire a declare une garantie, lus une fois
 * par rendu : le tableau de bord en a besoin pour ses filtres, ses cartes et
 * ses pastilles. Cinq cents identifiants au plus, tous de l'agence (0112).
 */
export const lireGarantiesDeclarees = cache(
  async (supabase: SupabaseClient): Promise<{ panne: boolean; ids: string[] }> => {
    try {
      const { data, error } = await supabase.rpc('dossiers_a_garantie_declaree')
      if (error) {
        if (!silence(error)) console.error('[agence] garanties declarees illisibles')
        return { panne: true, ids: [] }
      }
      return {
        panne: false,
        ids: Array.isArray(data) ? data.filter(estUuidCanonique).slice(0, 500) : [],
      }
    } catch {
      console.error('[agence] garanties declarees illisibles')
      return { panne: true, ids: [] }
    }
  },
)

/**
 * Le filtre PostgREST `not.in` qui ecarte ces dossiers d'une requete, ou rien.
 *
 * Trois cents identifiants au plus, les declarations les plus recentes : au-dela,
 * l'adresse de la requete depasserait ce qu'un relais accepte. Les plus anciens
 * resteraient alors comptes « sans garant », ce qu'ils etaient avant la 0112.
 */
export function horsGarantiesDeclarees(ids: readonly string[]): string | null {
  const surs = ids.filter(estUuidCanonique).slice(0, 300)
  return surs.length ? `(${surs.join(',')})` : null
}

/**
 * La candidature de chaque dossier demande qui en a une : deux cents dossiers
 * au plus par lecture, comme la fonction (0112). Les autres n'ont pas d'entree.
 */
export async function lireCandidatures(
  supabase: SupabaseClient,
  dossiers: readonly string[],
): Promise<Map<string, Candidature>> {
  const candidatures = new Map<string, Candidature>()
  const demandes = dossiers.filter(estUuidCanonique).slice(0, 200)
  if (!demandes.length) return candidatures
  try {
    const { data, error } = await supabase.rpc('candidatures_des_dossiers', {
      les_dossiers: demandes,
    })
    if (error) {
      if (!silence(error)) console.error('[agence] candidatures illisibles')
      return candidatures
    }
    for (const brute of Array.isArray(data) ? data : []) {
      const lu = ligne.safeParse(brute)
      if (!lu.success || !demandes.includes(lu.data.dossier_id)) continue
      const l = lu.data
      candidatures.set(l.dossier_id, {
        garantie:
          l.organisme && l.declaree_le
            ? {
                organisme: l.organisme,
                nom: l.organisme === 'autre' ? l.nom : null,
                declareeLe: l.declaree_le,
              }
            : null,
        dossierfacile:
          l.sorte && l.partage_le
            ? {
                sorte: l.sorte,
                partageLe: l.partage_le,
                ouvertures: l.ouvertures ?? 0,
                ouvertLe: l.ouvert_le,
              }
            : null,
      })
    }
  } catch {
    console.error('[agence] candidatures illisibles')
  }
  return candidatures
}
