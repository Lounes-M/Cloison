import type { SupabaseClient } from '@supabase/supabase-js'

import type { OrigineCandidature } from '@/lib/validation/candidature'

type Appel =
  | { fonction: 'candidater_dossier_neuf'; arguments: { le_dossier: string; le_code: string } }
  | { fonction: 'candidater_au_logement'; arguments: { le_code: string } }

/**
 * Appelle l'une des deux fonctions de candidature (0070), avec l'origine du
 * lien quand il en porte une (0110).
 *
 * Sans origine, l'appel est celui d'avant, a l'argument pres. Avec une
 * origine, une base qui n'a pas encore la migration 0110 repond qu'elle ne
 * connait pas cette signature (`PGRST202`) : rien n'a ete execute, et l'appel
 * repart sans l'origine. La candidature compte plus que la mesure de son canal.
 */
export async function appelerCandidature(
  db: Pick<SupabaseClient, 'rpc'>,
  appel: Appel,
  origine: OrigineCandidature | null,
) {
  if (!origine) return db.rpc(appel.fonction, appel.arguments)
  const reponse = await db.rpc(appel.fonction, { ...appel.arguments, l_origine: origine })
  if (reponse.error?.code !== 'PGRST202') return reponse
  return db.rpc(appel.fonction, appel.arguments)
}
