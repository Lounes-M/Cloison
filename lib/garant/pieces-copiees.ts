import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Les pieces de ce dossier qui sont des copies d'un autre dossier du garant :
 * une reprise volontaire (0056) ou la presentation de son dossier a une autre
 * agence (0115). La base inscrit la provenance a la copie, et l'efface avec
 * la piece.
 *
 * Une lecture d'appoint, sous l'identite du garant : une panne rend un
 * ensemble vide, et l'espace s'affiche sans l'avis qui en depend.
 */
export async function piecesCopiees(
  supabase: Pick<SupabaseClient, 'from'>,
  dossierId: string,
): Promise<Set<string>> {
  try {
    const { data, error } = await supabase
      .from('provenances_pieces')
      .select('piece_id')
      .eq('dossier_id', dossierId)
    if (error || !Array.isArray(data)) {
      console.error('[garant] provenance des pieces illisible')
      return new Set()
    }
    return new Set(
      data.map((ligne) => ligne.piece_id).filter((id): id is string => typeof id === 'string'),
    )
  } catch {
    console.error('[garant] provenance des pieces illisible')
    return new Set()
  }
}
