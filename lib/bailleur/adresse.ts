import { createHash } from 'node:crypto'
import { z } from 'zod'

/**
 * L'adresse du bailleur, que l'agence saisit pour un envoi (migration 0117).
 *
 * Elle ne va en base sous aucune forme lisible. La base en recoit deux
 * choses : une empreinte, qu'elle compare a celles du locataire, du garant et
 * de l'agence pour refuser l'envoi, et une forme masquee que l'agence relit
 * dans son dossier. L'adresse entiere ne vit que scellee, dans la file des
 * courriels, le temps de partir.
 */

/**
 * Le domaine que la base accepte dans une forme masquee : des lettres sans
 * accent, des chiffres, des points et des traits d'union. Un domaine
 * internationalise s'ecrit sous sa forme `xn--`.
 */
const DOMAINE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/

const adresse = z.string().trim().toLowerCase().min(5).max(180).pipe(z.email())

/** L'adresse en minuscules et sans espaces autour, ou rien si elle n'en est pas une. */
export function normaliserAdresseBailleur(saisie: unknown): string | null {
  const lue = adresse.safeParse(saisie)
  if (!lue.success) return null
  // Le contrat de la base, redit ici : la validation d'adresse peut changer
  // avec sa bibliotheque, pas ce que la colonne `destinataire` accepte.
  return DOMAINE.test(lue.data.slice(lue.data.lastIndexOf('@') + 1)) ? lue.data : null
}

/** `p***@exemple.fr` : la premiere lettre et le domaine, comme en 0114. */
export function masquerAdresse(normalisee: string): string {
  const arobase = normalisee.lastIndexOf('@')
  return `${[...normalisee][0]}***@${normalisee.slice(arobase + 1)}`
}

/** L'empreinte que la base sait recalculer sur les adresses qu'elle tient (`empreinte_adresse`). */
export function empreinteAdresse(normalisee: string): string {
  return createHash('sha256').update(normalisee.trim().toLowerCase()).digest('hex')
}
