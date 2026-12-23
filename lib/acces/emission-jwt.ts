/**
 * PostgREST refuse PGRST303 des qu'un claim `iat` est dans le futur, meme
 * d'une seconde : son horloge peut retarder. L'emission est donc antidatee.
 * L'expiration reste calculee sur l'instant reel : le jeton ne vit pas plus
 * longtemps.
 *
 * Trente secondes restent trop justes en production : PostgREST rend encore
 * PGRST303, les traitements d'actes echouent par intermittence, et la
 * supervision horaire voit un echec recent ou une confirmation trop ancienne.
 * Deux minutes couvrent ce retard. La duree utile du jeton ne change pas.
 */
export const MARGE_HORLOGE_JWT = 120

export function instantEmission(maintenant = Date.now()) {
  return Math.floor(maintenant / 1000) - MARGE_HORLOGE_JWT
}
