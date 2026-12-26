/**
 * La forme d'un numero SIRET, cote navigateur comme cote serveur.
 *
 * Pur : ni reseau, ni environnement. Une faute de frappe casse la cle neuf
 * fois sur dix ; la dire tout de suite epargne une demande, une ligne au
 * journal et un appel a l'annuaire.
 */

/** Les quatorze chiffres d'une saisie, espaces, points et tirets retires ; rien si ce n'en est pas un. */
export function siretSaisi(saisie: unknown): string | null {
  if (typeof saisie !== 'string' || saisie.length > 40) return null
  const chiffres = saisie.replace(/[\s.\-\u00a0\u202f]/g, '')
  return /^\d{14}$/.test(chiffres) ? chiffres : null
}

function luhn(chiffres: string): boolean {
  let somme = 0
  for (let i = 0; i < chiffres.length; i++) {
    let chiffre = Number(chiffres[chiffres.length - 1 - i])
    if (i % 2 === 1) {
      chiffre *= 2
      if (chiffre > 9) chiffre -= 9
    }
    somme += chiffre
  }
  return somme % 10 === 0
}

/**
 * La cle d'un SIRET : celle de ses neuf premiers chiffres, le SIREN, puis celle
 * des quatorze.
 *
 * Une exception connue : les etablissements de La Poste (SIREN 356 000 000)
 * ne suivent pas cette cle ; la somme de leurs quatorze chiffres est un
 * multiple de cinq.
 */
export function cleSiretValide(siret: string): boolean {
  if (!/^\d{14}$/.test(siret) || !luhn(siret.slice(0, 9))) return false
  if (luhn(siret)) return true
  return (
    siret.startsWith('356000000') &&
    [...siret].reduce((somme, chiffre) => somme + Number(chiffre), 0) % 5 === 0
  )
}
