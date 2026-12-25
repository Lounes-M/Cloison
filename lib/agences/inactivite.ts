/**
 * Un dossier « sans nouvelles » : encore en attente du locataire ou du garant,
 * et sans activite depuis une semaine.
 *
 * L'activite est celle que tiennent les rappels (0052) : un changement de
 * statut, un depot, un retrait, l'engagement ou un complement la remettent a
 * jour. Une consultation par l'agence n'en est pas une, c'est voulu : ce qu'on
 * cherche, c'est un dossier qui n'avance plus de son cote.
 */
export const STATUTS_EN_ATTENTE = ['ouvert', 'depot_en_cours'] as const
export const JOURS_SANS_NOUVELLES = 7

export function limiteSansNouvelles(maintenant = Date.now()): string {
  return new Date(maintenant - JOURS_SANS_NOUVELLES * 86400000).toISOString()
}

export type PastilleSuivi =
  'remplacement' | 'garantie_declaree' | 'sans_nouvelles' | 'relances_epuisees'

/**
 * Les signaux d'une ligne de la liste, memes regles que les cartes de
 * priorite : un remplacement propose et pas encore examine, ou un dossier en
 * attente qui n'a plus bouge depuis la limite. Les relances epuisees viennent
 * de SQL (0077) : la ligne dit seulement si le dossier en fait partie.
 *
 * Une garantie d'organisme declaree par le locataire (0112) se signale, et
 * retire le dossier des « sans nouvelles » : il n'attend plus ni le locataire
 * ni un garant, c'est l'agence qui a la main.
 */
export function pastillesDuDossier(
  ligne: {
    statut: string
    activite_rappel_le?: string | null
    suivi?: { etat: string }[] | null
    relances_epuisees?: boolean
    garantie_declaree?: boolean
  },
  limite: string,
): PastilleSuivi[] {
  const pastilles: PastilleSuivi[] = []
  if (ligne.suivi?.some((c) => c.etat === 'fourni')) pastilles.push('remplacement')
  if (ligne.garantie_declaree) pastilles.push('garantie_declaree')
  const activite = ligne.activite_rappel_le ? Date.parse(ligne.activite_rappel_le) : NaN
  if (
    !ligne.garantie_declaree &&
    (STATUTS_EN_ATTENTE as readonly string[]).includes(ligne.statut) &&
    Number.isFinite(activite) &&
    activite < Date.parse(limite)
  )
    pastilles.push('sans_nouvelles')
  if (ligne.relances_epuisees) pastilles.push('relances_epuisees')
  return pastilles
}
