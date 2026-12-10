import { signalerNavigation } from '@/lib/navigation/chargement'

/**
 * Next appelle ce crochet au depart de chaque navigation cote client (lien,
 * `router.push`, retour arriere), dans la transition qui la porte. Le cadre
 * des espaces s'en sert pour dire qu'une page charge : voir
 * `components/layout/ContenuEspace.tsx`.
 */
export function onRouterTransitionStart(): void {
  signalerNavigation()
}
