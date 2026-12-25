/**
 * Les bornes du bail remis au garant (migration 0107), lisibles aussi par le
 * navigateur : le formulaire de depot decoupe le fichier avec elles.
 */
export const TAILLE_MORCEAU_BAIL = 3 * 1024 * 1024
export const TAILLE_MAX_BAIL = 20 * 1024 * 1024
export const MORCEAUX_MAX_BAIL = 7
/** Un acte recoit trois baux au plus : le projet, le bail signe, un avenant. */
export const BAUX_MAX = 3

/**
 * Ce que l'agence dit du bail en preparant l'acte : elle le joint juste
 * apres, et le garant ne valide qu'une fois le bail ouvert, ou elle le remet
 * plus tard. Le champ du formulaire s'appelle `bail`.
 */
export const CHOIX_BAIL = ['maintenant', 'plus_tard'] as const
export type ChoixBail = (typeof CHOIX_BAIL)[number]
