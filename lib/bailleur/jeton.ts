import 'server-only'

import { createHash, randomBytes } from 'node:crypto'

import type { Route } from 'next'

/**
 * Le jeton du lien envoye au bailleur (migration 0117).
 *
 * Trente-deux octets tires au hasard, et rien d'autre : il ne porte ni
 * identite ni date, et ne se verifie pas par une signature. La base n'en garde
 * que l'empreinte, et c'est elle qui dit, a chaque lecture, si le lien vaut
 * encore. Qui lirait la table n'y trouverait donc aucun lien a rejouer.
 *
 * Le jeton ne voyage dans une adresse qu'une fois, a l'ouverture du courriel :
 * la route d'echange le deplace dans un cookie `HttpOnly` borne a la page de
 * ce lien. Un bailleur a qui l'agence presente trois candidats tient ainsi
 * trois cookies, un par page, et aucune reponse ne se trompe de candidat.
 */

/** L'espace du bailleur, et le prefixe sous lequel ses cookies voyagent. */
export const CHEMIN_BAILLEUR = '/bailleur' satisfies Route
export const NOM_COOKIE_BAILLEUR = 'cloison_bailleur'

/** Sept jours au plus, comme le lien lui-meme : la base borne aussi au dossier. */
export const DUREE_LIEN_BAILLEUR_SECONDES = 7 * 24 * 60 * 60

/** Quarante-trois caracteres : trente-deux octets en base64 pour adresses. */
const FORME = /^[A-Za-z0-9_-]{43}$/

export function tirerJetonBailleur(): string {
  return randomBytes(32).toString('base64url')
}

export function estJetonBailleur(valeur: unknown): valeur is string {
  return typeof valeur === 'string' && FORME.test(valeur)
}

/** Ce que la base connait du jeton : son empreinte, en hexadecimal. */
export function empreinteJeton(jeton: string): string {
  return createHash('sha256').update(jeton).digest('hex')
}

/** La page d'un lien, et le seul chemin ou son cookie voyage. */
export function cheminAccord(id: string): Route {
  return `${CHEMIN_BAILLEUR}/${id}` as Route
}

/** Le cookie d'un lien : il ne vit pas plus longtemps que lui. */
export function cookieBailleur(
  id: string,
  jeton: string,
  securise: boolean,
  dureeSecondes: number,
) {
  return {
    name: NOM_COOKIE_BAILLEUR,
    value: jeton,
    httpOnly: true,
    secure: securise,
    sameSite: 'lax' as const,
    path: cheminAccord(id),
    maxAge: Math.max(1, Math.min(DUREE_LIEN_BAILLEUR_SECONDES, Math.floor(dureeSecondes))),
  }
}
