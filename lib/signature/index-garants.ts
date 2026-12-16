import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { empreinteGarant } from '@/lib/acces/empreinte-garant'

/**
 * Inscrit l'empreinte de l'adresse du garant pour un acte archive (0108).
 *
 * C'est ce qui permettra au garant de retrouver cet acte par son adresse,
 * longtemps apres la purge du dossier. Ne leve jamais : une inscription
 * manquee n'annule pas un archivage, et le traitement des actes la rattrape
 * (`rattraperIndexGarants`).
 */
export async function indexerGarantActe(
  db: Pick<SupabaseClient, 'rpc'>,
  id: string,
  adresse: string,
): Promise<boolean> {
  try {
    const r = await db.rpc('indexer_garant_acte', {
      le_id: id,
      l_empreinte: empreinteGarant(adresse),
    })
    return !r.error && r.data === true
  } catch {
    return false
  }
}
