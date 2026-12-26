import 'server-only'

import { createHmac, scrypt, timingSafeEqual } from 'node:crypto'

import { cleMaitresse } from '@/lib/coffre/cle-maitresse'
import { clesDuTrousseau } from '@/lib/coffre/rotation-maitresse'

/**
 * Ce que la base garde de l'adresse d'une agence invitee (migration 0114) :
 * des empreintes, jamais l'adresse.
 *
 * Deux usages, deux constructions.
 *
 * 1. Le registre des envois, garde trente jours pour ne pas ecrire deux fois
 *    a une meme adresse ni plus de trois fois a un meme domaine. Un HMAC sous
 *    une cle derivee de CLE_MAITRESSE, comme les empreintes de debit : qui
 *    lirait la table n'y verifierait aucune adresse devinee sans la cle.
 *    Ajouter une cle active au trousseau ne change donc rien ici. Remplacer
 *    CLE_MAITRESSE elle-meme ferait repartir ces compteurs de zero, ce qui ne
 *    coute qu'un courriel de trop par adresse, une fois.
 *
 * 2. Le refus d'un destinataire, qui doit tenir sans limite de duree et
 *    survivre a toutes les rotations : il ne peut donc dependre d'aucune cle.
 *    Une derivation lente et sans secret (scrypt) : la table ne porte que les
 *    adresses qui ont refuse, et en retrouver une demande de la deviner, puis
 *    de payer le calcul pour chaque essai.
 *
 * Le lien de refus porte l'empreinte du second usage, scellee par un code
 * d'authentification : personne ne peut faire refuser une adresse sans avoir
 * recu le courriel qui lui etait destine.
 */

const DOMAINE_REGISTRE = 'cloison:invitation-registre:v1'
const DOMAINE_JETON = 'cloison:invitation-opposition-jeton:v1'
/** Le sel est public et fixe : c'est le cout du calcul qui protege, pas lui. */
const SEL_OPPOSITION = 'cloison:invitation-opposition:v1'
/** Fixes pour toujours : les changer rendrait introuvables les refus deja inscrits. */
const COUT_OPPOSITION = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const

const TAILLE_EMPREINTE = 32
const TAILLE_CODE = 16

const normaliser = (valeur: string) => valeur.trim().toLowerCase()

function cleDuRegistre(): Buffer {
  return createHmac('sha256', cleMaitresse()).update(DOMAINE_REGISTRE).digest()
}

function marquer(sorte: 'adresse' | 'domaine', valeur: string): string {
  const cle = cleDuRegistre()
  try {
    // La sorte entre dans le calcul : l'empreinte d'un domaine ne peut pas
    // se confondre avec celle d'une adresse.
    return createHmac('sha256', cle)
      .update(`${sorte}:${normaliser(valeur)}`)
      .digest('hex')
  } finally {
    cle.fill(0)
  }
}

/** L'empreinte d'une adresse au registre des envois. */
export function empreinteAdresseInvitee(adresse: string): string {
  return marquer('adresse', adresse)
}

/** L'empreinte d'un domaine propre a une agence, au registre des envois. */
export function empreinteDomaineInvite(domaine: string): string {
  return marquer('domaine', domaine)
}

/** L'empreinte d'une adresse dans la liste des refus : sans cle, et lente. */
export function empreinteOpposition(adresse: string): Promise<string> {
  return new Promise((resoudre, rejeter) => {
    scrypt(normaliser(adresse), SEL_OPPOSITION, TAILLE_EMPREINTE, COUT_OPPOSITION, (erreur, cle) =>
      erreur ? rejeter(erreur) : resoudre(cle.toString('hex')),
    )
  })
}

function codeDuJeton(maitresse: Buffer, empreinte: Buffer): Buffer {
  const cle = createHmac('sha256', maitresse).update(DOMAINE_JETON).digest()
  try {
    return createHmac('sha256', cle).update(empreinte).digest().subarray(0, TAILLE_CODE)
  } finally {
    cle.fill(0)
  }
}

/**
 * Le jeton du lien de refus : l'empreinte de refus et son code, en base64url.
 * Soixante-quatre caracteres, sans rien qui designe l'adresse.
 */
export function jetonOpposition(empreinte: string): string {
  if (!/^[0-9a-f]{64}$/.test(empreinte)) throw new Error('Empreinte de refus invalide')
  const octets = Buffer.from(empreinte, 'hex')
  return Buffer.concat([octets, codeDuJeton(clesDuTrousseau()[0]!, octets)]).toString('base64url')
}

/**
 * L'empreinte de refus que porte un jeton, ou `null` si son code ne vient
 * d'aucune cle du trousseau. Un courriel scelle avant une rotation reste donc
 * valable tant que son ancienne cle est encore lue.
 */
export function lireJetonOpposition(jeton: unknown): string | null {
  if (typeof jeton !== 'string' || !/^[A-Za-z0-9_-]{64}$/.test(jeton)) return null
  const octets = Buffer.from(jeton, 'base64url')
  if (octets.length !== TAILLE_EMPREINTE + TAILLE_CODE) return null
  const empreinte = octets.subarray(0, TAILLE_EMPREINTE)
  const code = octets.subarray(TAILLE_EMPREINTE)
  let valide = false
  // Toutes les cles sont essayees, sans s'arreter a la premiere qui convient.
  for (const cle of clesDuTrousseau())
    if (timingSafeEqual(codeDuJeton(cle, empreinte), code)) valide = true
  return valide ? empreinte.toString('hex') : null
}
