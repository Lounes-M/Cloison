import { jourDeParis } from '@/lib/exploitation/jours-feries.mjs'

/**
 * Le nombre de jours entre aujourd'hui et une echeance du registre des
 * cautionnements (migration 0111).
 *
 * Une echeance est un jour, pas un instant : la base la compare au jour de
 * Paris, et ce calcul fait de meme. Sans dependance au serveur, il sert aussi
 * aux resultats de recherche, rendus dans le navigateur.
 */
export function joursAvant(jourCible: string, maintenant = new Date()): number {
  return Math.round(
    (Date.parse(`${jourCible}T00:00:00Z`) - Date.parse(`${jourDeParis(maintenant)}T00:00:00Z`)) /
      86400000,
  )
}
