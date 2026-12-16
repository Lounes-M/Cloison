import { candidature as candidatureFr } from '@/lib/content/candidature'
import { candidature as candidatureEn } from '@/lib/content/en/candidature'
import { choisir, type Langue } from '@/lib/i18n'

/** Ce qu'une agence publie d'un logement : la page du lien de candidature et la fiche de visite. */
export type LogementPublie = {
  libelle: string
  loyer_cents: number | null
  agence: string
  ville?: string | null
  surface_m2?: number | null
  pieces?: number | null
  meuble?: boolean | null
  disponible_le?: string | null
}

export type FaitLogement = { terme: string; valeur: string }

/** Les faits que l'agence a renseignes (0072), dans l'ordre d'une annonce. */
export function faitsDuLogement(
  l: Pick<LogementPublie, 'ville' | 'surface_m2' | 'pieces' | 'meuble' | 'disponible_le'>,
  langue: Langue,
  maintenant = Date.now(),
): FaitLogement[] {
  const t = choisir(langue, candidatureFr, candidatureEn)
  const lignes: FaitLogement[] = []
  if (l.ville) lignes.push({ terme: t.page.ville, valeur: l.ville })
  if (l.surface_m2 != null) lignes.push({ terme: t.page.surface, valeur: `${l.surface_m2} m²` })
  if (l.pieces != null) lignes.push({ terme: t.page.pieces, valeur: String(l.pieces) })
  if (l.meuble != null)
    lignes.push({ terme: t.page.meuble, valeur: l.meuble ? t.page.meubleOui : t.page.meubleNon })
  if (l.disponible_le) {
    const date = new Date(`${l.disponible_le}T12:00:00Z`)
    lignes.push({
      terme: t.page.disponible,
      valeur:
        date.getTime() <= maintenant
          ? t.page.disponibleDes
          : date
              .toLocaleDateString(langue === 'en' ? 'en-GB' : 'fr-FR', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              })
              // En francais, le premier du mois s'ecrit « 1er ».
              .replace(/^1 /, langue === 'fr' ? '1er ' : '1 '),
    })
  }
  return lignes
}
