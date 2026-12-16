import type { Langue } from '@/lib/i18n'

/** Le code de candidature seul, depuis le lien complet ou le code colle tel quel (0070). */
export function codeDeCandidature(saisie: string): string | null {
  const trouve = /(?:^|\/candidater\/)([a-f0-9]{32})(?:[/?#].*)?$/.exec(saisie.trim().toLowerCase())
  return trouve ? trouve[1]! : null
}

/**
 * D'ou vient une candidature, quand le lien le dit : `fiche` pour un QR code
 * (la fiche de visite, l'image du code ou l'ecran de l'agence). Le lien colle
 * dans une annonce ne porte rien. Ce n'est qu'une mesure de canal (0109) : la
 * marque n'ouvre aucun droit, et une valeur inconnue ne compte pas.
 */
export type OrigineCandidature = 'fiche'

export function lireOrigineCandidature(valeur: unknown): OrigineCandidature | null {
  return valeur === 'fiche' ? 'fiche' : null
}

/** La meme marque, lue dans un lien colle tel quel par le locataire. */
export function origineDeCandidature(saisie: string): OrigineCandidature | null {
  const requete = /\/candidater\/[a-f0-9]{32}\/?\?([^#]*)/.exec(saisie.trim().toLowerCase())?.[1]
  return requete ? lireOrigineCandidature(new URLSearchParams(requete).get('via')) : null
}

/** L'adresse de la page d'un lien de candidature, dans une langue, avec ou sans marque d'origine. */
export function adresseCandidature(
  site: string,
  code: string,
  options: { langue?: Langue; origine?: OrigineCandidature | null } = {},
): string {
  return `${site}${options.langue === 'en' ? '/en' : ''}/candidater/${code}${
    options.origine ? `?via=${options.origine}` : ''
  }`
}
