import 'server-only'

import { createHash, createHmac } from 'node:crypto'

import { clesDuTrousseau } from '@/lib/coffre/rotation-maitresse'

/**
 * L'empreinte de l'adresse d'un garant, pour retrouver son acte archive.
 *
 * L'adresse elle-meme reste scellee dans le contexte de l'acte. Ce qui part
 * en base est un HMAC calcule avec un secret qui vit chez Vercel : le meme
 * partage que l'ADR 0003, la donnee d'un cote, la cle de l'autre. Qui
 * obtiendrait la table `empreintes_garants` n'y lirait aucune adresse, et ne
 * pourrait pas verifier une adresse devinee sans la cle.
 *
 * L'empreinte porte l'identifiant de la cle qui l'a produite. Une rotation de
 * la cle maitresse ne rend donc rien introuvable : on cherche avec toutes les
 * cles du trousseau, on marque avec la preferee, et le traitement des actes
 * recalcule ce qui porte encore l'identifiant d'une ancienne cle
 * (`rattraperIndexGarants`). Une cle ne se retire qu'une fois ce rattrapage
 * termine, comme pour les enveloppes.
 */

/** Separe cet usage de tous les autres usages de la cle maitresse. */
const DOMAINE = 'cloison:garant-acte:v1'

/** Seize caracteres pour designer la cle, soixante-quatre pour l'empreinte. */
export const FORME_EMPREINTE_GARANT = /^[0-9a-f]{16}:[0-9a-f]{64}$/

/**
 * La cle de marquage derivee d'une cle maitresse, jamais la cle elle-meme :
 * un meme secret ne sert pas a chiffrer et a marquer.
 */
function cleDeMarquage(maitresse: Buffer): Buffer {
  return createHmac('sha256', maitresse).update(DOMAINE).digest()
}

function identifiant(marquage: Buffer): string {
  return createHash('sha256').update(marquage).digest('hex').slice(0, 16)
}

/**
 * Normalisee comme l'adresse du garant l'est partout ailleurs : sans espace
 * autour et en minuscules. `Marie@Exemple.fr ` et `marie@exemple.fr` designent
 * la meme boite, et donc le meme acte.
 */
function marquer(maitresse: Buffer, adresse: string): string {
  const marquage = cleDeMarquage(maitresse)
  try {
    const empreinte = createHmac('sha256', marquage)
      .update(adresse.trim().toLowerCase())
      .digest('hex')
    return `${identifiant(marquage)}:${empreinte}`
  } finally {
    marquage.fill(0)
  }
}

/** L'identifiant de la cle avec laquelle on marque aujourd'hui. */
export function cleDIndexCourante(): string {
  const marquage = cleDeMarquage(clesDuTrousseau()[0]!)
  try {
    return identifiant(marquage)
  } finally {
    marquage.fill(0)
  }
}

/** L'empreinte a inscrire pour un acte : celle de la cle preferee. */
export function empreinteGarant(adresse: string): string {
  return marquer(clesDuTrousseau()[0]!, adresse)
}

/**
 * Les empreintes a chercher pour une adresse saisie : une par cle du
 * trousseau, la preferee d'abord. Six au plus, comme le trousseau.
 */
export function empreintesGarant(adresse: string): string[] {
  return clesDuTrousseau().map((cle) => marquer(cle, adresse))
}
