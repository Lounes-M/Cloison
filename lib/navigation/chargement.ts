/**
 * Le signal « une navigation commence », partage entre le crochet de Next
 * (`instrumentation-client.ts`) et le cadre des espaces, qui s'y abonne.
 *
 * Un evenement de fenetre, comme pour la pause des animations : le crochet
 * vit hors de l'arbre React, et le site public, qui n'ecoute pas, n'y gagne
 * aucun composant.
 */
export const EVENEMENT_NAVIGATION = 'cloison:navigation'

export function signalerNavigation(): void {
  window.dispatchEvent(new Event(EVENEMENT_NAVIGATION))
}

export function suivreNavigation(rappel: () => void): () => void {
  window.addEventListener(EVENEMENT_NAVIGATION, rappel)
  return () => window.removeEventListener(EVENEMENT_NAVIGATION, rappel)
}
