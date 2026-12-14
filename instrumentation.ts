import type { Instrumentation } from 'next'

/**
 * Chaque erreur que le serveur Next capture (page, route, action serveur,
 * proxy) incremente un compteur anonyme en base, que la supervision horaire
 * lit pour alerter. Avant, elle ne laissait qu'une ligne dans les journaux de
 * l'hebergeur, que personne ne regardait.
 *
 * Seul le type de route sort d'ici. L'erreur et la requete ne sont pas lues :
 * le chemin porte des liens de capacite, le message peut citer une donnee de
 * dossier. Next journalise deja l'erreur avec son `digest`, celui que l'ecran
 * d'erreur affiche comme reference : c'est par lui qu'on la retrouve.
 *
 * Le module est charge a la demande : il depend du client Supabase, qui n'a
 * rien a faire dans un environnement d'execution autre que Node.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  _erreur,
  _requete,
  contexte,
) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  try {
    const { noterErreurApplicative } = await import('@/lib/exploitation/erreurs')
    await noterErreurApplicative(contexte.routeType)
  } catch {
    console.error('[erreurs] compteur indisponible')
  }
}
