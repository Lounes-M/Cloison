import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { clientServeur } from '@/lib/acces/serveur'

/**
 * Ce que l'application lit d'une invitation d'agence (migration 0114).
 *
 * Le locataire lit la sienne en entier : il l'a ecrite. La page du lien ne
 * lit que la designation de l'agence, masquee quand c'est une adresse, et
 * rien du dossier.
 */

/** La forme d'une cle : un domaine, ou une adresse entiere. Celle de la base. */
const CLE = /^([a-z0-9._%+-]+@)?[a-z0-9.-]+\.[a-z]{2,}$/
/** La cle telle que la page du lien la recoit : l'adresse y est masquee. */
const CLE_PUBLIQUE = /^([a-z0-9._%+-]\*{3}@)?[a-z0-9.-]+\.[a-z]{2,}$/
const instant = z.string().min(10).max(40)

const mienne = z.object({
  cle: z.string().min(4).max(180).regex(CLE),
  code: z.uuid(),
  creee_le: instant,
  courriel_le: instant.nullable(),
})
export type MonInvitation = z.infer<typeof mienne>

/**
 * L'invitation en cours du locataire, ou `null`. Une information d'appoint :
 * une panne, ou une base qui ne connait pas encore la fonction, et l'espace
 * s'affiche comme avant, sans elle.
 */
export async function lireMonInvitation(supabase: SupabaseClient): Promise<MonInvitation | null> {
  try {
    const { data, error } = await supabase.rpc('mon_invitation')
    if (error) {
      if (error.code !== 'PGRST202') console.error('[invitation] lecture impossible')
      return null
    }
    if (data == null) return null
    const lu = mienne.safeParse(data)
    if (!lu.success) console.error('[invitation] reponse inattendue')
    return lu.success ? lu.data : null
  } catch {
    console.error('[invitation] lecture impossible')
    return null
  }
}

const publique = z.object({
  cle: z.string().min(4).max(180).regex(CLE_PUBLIQUE),
  independante: z.boolean(),
})
export type InvitationPublique = z.infer<typeof publique>

export const FORME_CODE_INVITATION =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Ce que la page du lien montre : `null` pour un code inconnu, retire, honore
 * ou echu, sans dire lequel, et pour une panne.
 */
export async function lireInvitationParCode(code: string): Promise<InvitationPublique | null> {
  if (!FORME_CODE_INVITATION.test(code)) return null
  try {
    const { data, error } = await (
      await clientServeur()
    ).rpc('invitation_par_code', {
      le_code: code,
    })
    if (error) {
      if (error.code !== 'PGRST202') console.error('[invitation] page illisible')
      return null
    }
    if (data == null) return null
    const lu = publique.safeParse(data)
    return lu.success && lu.data.independante === lu.data.cle.includes('@') ? lu.data : null
  } catch {
    console.error('[invitation] page illisible')
    return null
  }
}

/**
 * L'adresse a laquelle Cloison peut ecrire pour cette invitation, ou `null`.
 *
 * Une agence independante est designee par son adresse : c'est elle, et la
 * saisie ne compte pas. Une agence a domaine propre recoit le courriel a une
 * adresse de ce domaine exact : ni un sous-domaine, ni un domaine voisin, qui
 * ne pourraient de toute facon pas recevoir le dossier.
 */
export function adresseDeLInvitation(cle: string, saisie: unknown): string | null {
  if (!CLE.test(cle)) return null
  if (cle.includes('@')) return cle
  const adresse = z
    .email()
    .max(180)
    .safeParse(typeof saisie === 'string' ? saisie.trim().toLowerCase() : '')
  if (!adresse.success || !CLE.test(adresse.data)) return null
  const [, domaine] = adresse.data.split('@')
  return domaine === cle ? adresse.data : null
}
