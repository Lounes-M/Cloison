import 'server-only'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { estUuidCanonique } from '@/lib/validation/uuid'

/**
 * Ce que l'agence relit des liens envoyes au bailleur (migration 0117) : a
 * qui, quand, ce qu'il en a fait, et ce qu'elle peut encore envoyer. Jamais le
 * lien, ni l'adresse entiere : la base ne les a pas.
 *
 * Une information d'appoint, lue a part des requetes qui font la fiche : une
 * panne, ou une base qui ne connait pas encore la fonction, et le dossier
 * s'affiche comme avant.
 */

const instant = z.string().min(10).max(40)

const lien = z.strictObject({
  id: z.string().refine(estUuidCanonique),
  destinataire: z.string().min(5).max(260),
  langue: z.enum(['fr', 'en']),
  /** L'adresse professionnelle de qui a demande l'envoi, tant qu'il est de l'agence. */
  par: z.string().min(3).max(320).nullable(),
  envoye_le: instant,
  expire_le: instant,
  etat: z.enum(['ouvert', 'expire', 'ferme', 'retire']),
  ouvert_le: instant.nullable(),
  ouvertures: z.number().int().min(0).max(50),
  discussion_le: instant.nullable(),
  accepte_le: instant.nullable(),
  /** Le dossier est-il reste tel que le bailleur l'a accepte ? Rien sans accord. */
  a_jour: z.boolean().nullable(),
  retire_le: instant.nullable(),
})

const reponse = z.strictObject({
  envoi: z.enum(['ouvert', 'plafond', 'ferme']),
  liens: z.array(lien).max(10),
})

export type LienBailleur = z.infer<typeof lien>
export type AccordsBailleur = z.infer<typeof reponse>

/** Les stades ou l'avis du bailleur se demande : ceux que la base accepte. */
const STADES = ['complet', 'garant_insuffisant', 'transmis']

/**
 * La rubrique a-t-elle quelque chose a dire sur cette fiche ? Oui la ou un
 * lien peut partir, et partout ou il en est deja parti un : un dossier signe
 * garde la trace de l'accord qui l'a precede.
 */
export function rubriqueBailleurVisible(
  statut: string,
  agenceVerifiee: boolean,
  accords: AccordsBailleur | null,
): boolean {
  return (agenceVerifiee && STADES.includes(statut)) || (accords?.liens.length ?? 0) > 0
}

/**
 * Les liens d'un dossier, ou rien : `panne` distingue une lecture impossible
 * d'un dossier que la base ne montre pas.
 */
export async function lireAccordsBailleur(
  supabase: SupabaseClient,
  dossierId: string,
): Promise<{ panne: boolean; accords: AccordsBailleur | null }> {
  try {
    const { data, error } = await supabase.rpc('accords_bailleur_du_dossier', {
      le_dossier: dossierId,
    })
    if (error) {
      // Entre le deploiement et la migration, la fonction n'existe pas encore.
      if (error.code !== 'PGRST202') console.error('[agence] liens du bailleur illisibles')
      return { panne: true, accords: null }
    }
    if (data === null) return { panne: false, accords: null }
    const lue = reponse.safeParse(data)
    if (!lue.success) {
      console.error('[agence] liens du bailleur inattendus')
      return { panne: true, accords: null }
    }
    return { panne: false, accords: lue.data }
  } catch {
    console.error('[agence] liens du bailleur illisibles')
    return { panne: true, accords: null }
  }
}
