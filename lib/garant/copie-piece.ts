import 'server-only'

import { createHash } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import type { Capacite } from '@/lib/acces/jeton'
import { clientStockage, type VersionCopie } from '@/lib/acces/stockage'
import { deposer } from '@/lib/coffre/depot'
import { baseSupabase } from '@/lib/coffre/depot-supabase'
import { verifierDocument } from '@/lib/coffre/validation-document'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { lireOriginalGarant } from './original'
import { TAILLE_MAX_DEPOT } from './validation'

/**
 * Copie une piece du garant d'un dossier vers un autre, sous la cle du second.
 *
 * Le chemin de la migration 0056, que la copie volontaire et la presentation
 * d'un dossier (0115) partagent : l'original est lu avec le lien du garant sur
 * le dossier source (sa RLS, son journal, sa cle), reverifie comme un depot
 * neuf, puis depose avec son lien sur le dossier destinataire. La capacite de
 * depot porte la provenance, et c'est la base qui l'inscrit, ou la refuse.
 *
 * Rend `true` quand la copie est confirmee dans le dossier destinataire, y
 * compris quand elle y etait deja : une reponse perdue ne provoque pas de
 * seconde copie. Ne leve pas.
 */
export async function copierPieceDuGarant(copie: {
  source: Capacite
  dbSource: SupabaseClient
  cible: Capacite
  dbCible: SupabaseClient
  piece: string
  version: VersionCopie
}): Promise<boolean> {
  const { source, dbSource, cible, dbCible, piece, version } = copie
  try {
    const original = await lireOriginalGarant(dbSource, source, piece, TAILLE_MAX_DEPOT)
    if (!original) return false
    await verifierDocument(
      original.contenu,
      original.typeReel as 'application/pdf' | 'image/png' | 'image/jpeg',
    )
    const empreinte = createHash('sha256').update(original.contenu).digest('hex')
    const confirmer = async () => {
      const { data, error } = await dbCible
        .from('provenances_pieces')
        .select('piece_id,empreinte_original')
        .eq('dossier_id', cible.dossierId)
        .eq('source_piece_id', piece)
        .maybeSingle()
      return !error && data?.empreinte_original === empreinte && estUuidCanonique(data?.piece_id)
    }
    if (await confirmer()) return true
    await deposer(
      baseSupabase(dbCible, await clientStockage(cible, { source, piece, empreinte, version })),
      cible.dossierId,
      original.nature,
      original.contenu,
      original.nombre,
    )
    // Le depot peut avoir abouti sans que sa reponse revienne : seule la
    // provenance lue dans le dossier destinataire confirme la copie.
    return await confirmer()
  } catch {
    return false
  }
}
