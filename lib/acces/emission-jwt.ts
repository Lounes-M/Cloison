/**
 * PostgREST refuse PGRST303 des qu'un claim `iat` est dans le futur, meme
 * d'une seconde : son horloge peut retarder. L'emission est donc antidatee.
 * L'expiration reste calculee sur l'instant reel : le jeton ne vit pas plus
 * longtemps.
 */
export const MARGE_HORLOGE_JWT = 30

export function instantEmission(maintenant = Date.now()) {
  return Math.floor(maintenant / 1000) - MARGE_HORLOGE_JWT
}
