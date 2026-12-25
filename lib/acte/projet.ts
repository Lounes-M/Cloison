import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { RegistreActe } from '@/lib/signature/parcours-types'
import type { PositionSignature } from '@/lib/signature/position'
import { donneesDepuisDossier } from './donnees-dossier'
import { ActeIncomplet, type RefusActe } from './modele-cautionnement'
import { genererActePdf, TexteNonImprimable } from './pdf-cautionnement'

export type MotifRefusProjet =
  'saisie' | 'dossier' | 'mention' | 'colocation' | 'garantis' | 'caracteres' | RefusActe

export type ProjetDossier =
  // `jusquAu` : la fin de l'engagement que l'acte enonce, ou `null` pour une
  // duree indeterminee. Elle est scellee avec l'acte, pour la rappeler au
  // garant quand le dossier n'existe plus. `registre` : ce que l'acte dit du
  // locataire, du logement et de l'engagement, scelle de meme pour le
  // registre de l'agence (0111).
  | {
      ok: true
      pdf: Uint8Array
      signature: PositionSignature
      jusquAu: string | null
      registre: RegistreActe
    }
  | { ok: false; motif: MotifRefusProjet }

/** Du dossier et du complement de l'agence jusqu'au PDF, avec un motif lisible en cas de refus. */
export async function projetDepuisDossier(
  supabase: SupabaseClient,
  dossier: string,
  form: FormData,
  agence: string,
): Promise<ProjetDossier> {
  const lecture = await donneesDepuisDossier(supabase, dossier, form, agence)
  if (!lecture.ok) return lecture
  try {
    const { pdf, signature } = await genererActePdf(lecture.donnees)
    const { locataire, logement, engagement } = lecture.donnees
    return {
      ok: true,
      pdf,
      signature,
      jusquAu: engagement.jusquAu,
      registre: {
        source: 'modele',
        locataire,
        logement,
        solidaire: engagement.solidaire,
        couvre: engagement.couvre,
        plafond_cents: engagement.plafondCents,
        jusqu_au: engagement.jusquAu,
      },
    }
  } catch (e) {
    if (e instanceof ActeIncomplet) return { ok: false, motif: e.motif }
    if (e instanceof TexteNonImprimable) return { ok: false, motif: 'caracteres' }
    throw e
  }
}
