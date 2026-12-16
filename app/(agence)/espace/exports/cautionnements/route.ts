import { z } from 'zod'

import { FILTRES, lireExport, RegistreTropGrand } from '@/lib/agences/cautionnements'
import { contexteAgence } from '@/lib/agences/contexte'
import { csvCautionnements, ExportTropGrand } from '@/lib/agences/export-cautionnements'
import { langueEspace } from '@/lib/langue-espace'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const prive = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

function refus(status: number) {
  return new Response('Export indisponible.', { status, headers: prive })
}

/**
 * Le registre des cautionnements en CSV (migration 0111).
 *
 * Seul export de l'espace qui porte des noms : la base note chaque acte au
 * journal avant d'en rendre la ligne, et ne rend rien au-dela de mille lignes.
 */
export async function GET(req: Request) {
  const filtre = z.enum(FILTRES).safeParse(new URL(req.url).searchParams.get('filtre') ?? 'tous')
  if (!filtre.success) return refus(404)
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(45000)])
  try {
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee') return refus(403)
    const lignes = await lireExport(c.supabase, filtre.data, signal)
    // Revalider la session, la MFA et le rattachement apres la collecte paginee.
    const actuel = await contexteAgence()
    if (
      actuel.etat !== 'rattache' ||
      actuel.agence.statut !== 'verifiee' ||
      actuel.agence.id !== c.agence.id ||
      actuel.utilisateurId !== c.utilisateurId
    )
      return refus(403)
    const csv = csvCautionnements(lignes, await langueEspace())
    signal.throwIfAborted()
    return new Response(csv, {
      headers: {
        ...prive,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cloison-cautionnements.csv"',
      },
    })
  } catch (erreur) {
    return refus(
      erreur instanceof RegistreTropGrand || erreur instanceof ExportTropGrand ? 413 : 503,
    )
  }
}
