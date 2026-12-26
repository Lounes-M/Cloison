/**
 * Les deux indices sur un bulletin de paie s'activent a part, et
 * explicitement.
 *
 * Le controle de l'employeur ne lit aucune piece : il interroge l'annuaire
 * public des entreprises avec le numero que l'agent a saisi, et peut s'ouvrir
 * des le deploiement. La lecture des proprietes du fichier ouvre l'original
 * dans le moteur documentaire : comme toute lecture d'une piece par une
 * machine, elle attend que le moteur deploye la connaisse et que sa regle ait
 * ete reglee sur de vrais bulletins.
 */
export function controleEmployeurActif() {
  return process.env.CONTROLE_EMPLOYEUR_ACTIF === 'true'
}

export function lectureProprietesPdfActive() {
  return process.env.LECTURE_PROPRIETES_PDF_ACTIVE === 'true'
}
