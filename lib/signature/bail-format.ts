import { createCipheriv, createDecipheriv, createHash, hkdfSync } from 'node:crypto'
import { z } from 'zod'
import { BAUX_MAX, MORCEAUX_MAX_BAIL, TAILLE_MAX_BAIL, TAILLE_MORCEAU_BAIL } from './bail-limites'

/**
 * Le format du bail remis au garant (migration 0107).
 *
 * Le bail est un PDF de 20 Mio au plus, que l'agence envoie par morceaux de
 * 3 Mio : une action serveur ne recoit pas davantage. Chaque morceau est scelle
 * a part, avec une cle derivee de celle de l'acte et propre a ce bail. Effacer
 * la cle de l'acte efface donc aussi le bail, et aucun nonce n'est partage
 * avec les fichiers de l'acte.
 *
 * Le contexte authentifie de chaque morceau nomme l'acte, le bail entier
 * (empreinte, taille, decoupage) et la place du morceau : un morceau deplace,
 * emprunte a un autre bail ou a un autre rang ne s'ouvre pas. L'empreinte du
 * fichier entier est reverifiee apres assemblage.
 */

export { BAUX_MAX, MORCEAUX_MAX_BAIL, TAILLE_MAX_BAIL, TAILLE_MORCEAU_BAIL }

const empreinte = z.string().regex(/^[a-f0-9]{64}$/)

export const referenceBail = z.object({
  id: z.uuid(),
  acte_id: z.uuid(),
  empreinte,
  taille: z.number().int().min(8).max(TAILLE_MAX_BAIL),
  morceaux: z.number().int().min(1).max(MORCEAUX_MAX_BAIL),
})
export type ReferenceBail = z.infer<typeof referenceBail>

export const referenceMorceauBail = z.object({
  id: z.uuid(),
  bail_id: z.uuid(),
  rang: z
    .number()
    .int()
    .min(0)
    .max(MORCEAUX_MAX_BAIL - 1),
  empreinte,
  taille: z.number().int().min(1).max(TAILLE_MORCEAU_BAIL),
  nonce: z.string().regex(/^\\x[a-f0-9]{24}$/),
  confirme: z.boolean(),
})
export type MorceauBail = z.infer<typeof referenceMorceauBail>

/** Ce que rend `lire_bail_remis` : le bail et ses morceaux, dans l'ordre. */
export const bailRemis = z.object({
  bail: referenceBail.extend({ confirme_le: z.string().nullable() }),
  morceaux: z.array(referenceMorceauBail).max(MORCEAUX_MAX_BAIL),
})
export type BailRemis = z.infer<typeof bailRemis>

/** Un bail tel que le suivi de l'acte l'affiche (`baux_de_l_acte`). */
export const bailSuivi = z.object({
  id: z.uuid(),
  empreinte,
  taille: z.number().int().min(8).max(TAILLE_MAX_BAIL),
  confirme_le: z.string(),
  ouvert_le: z.string().nullable(),
  ouvertures: z.number().int().min(0),
})
export type BailSuivi = z.infer<typeof bailSuivi>
export const bauxSuivis = z.array(bailSuivi).max(BAUX_MAX)

export const empreinteBail = (octets: Uint8Array) =>
  createHash('sha256').update(octets).digest('hex')

/** Le nombre de morceaux d'un fichier : la meme division que la base (0107). */
export const nombreMorceaux = (taille: number) => Math.ceil(taille / TAILLE_MORCEAU_BAIL)

/** La taille attendue d'un morceau : 3 Mio, sauf le dernier, qui porte le reste. */
export function tailleMorceau(bail: Pick<ReferenceBail, 'taille' | 'morceaux'>, rang: number) {
  return rang < bail.morceaux - 1
    ? TAILLE_MORCEAU_BAIL
    : bail.taille - TAILLE_MORCEAU_BAIL * (bail.morceaux - 1)
}

function cleDuBail(cleActe: Buffer, bail: ReferenceBail) {
  if (cleActe.length !== 32) throw new Error('Bail invalide')
  return Buffer.from(hkdfSync('sha256', cleActe, Buffer.from(bail.id), 'cloison-bail-v1', 32))
}

function contexte(bail: ReferenceBail, m: MorceauBail) {
  return Buffer.from(
    JSON.stringify([
      'cloison-bail-v1',
      bail.acte_id,
      bail.id,
      bail.empreinte,
      bail.taille,
      bail.morceaux,
      m.id,
      m.rang,
      m.empreinte,
      m.taille,
    ]),
  )
}

function coherents(reference: ReferenceBail, morceau: MorceauBail) {
  const bail = referenceBail.parse(reference)
  const m = referenceMorceauBail.parse(morceau)
  if (
    m.bail_id !== bail.id ||
    bail.morceaux !== nombreMorceaux(bail.taille) ||
    m.rang >= bail.morceaux ||
    m.taille !== tailleMorceau(bail, m.rang)
  )
    throw new Error('Bail invalide')
  return { bail, m }
}

export function scellerMorceauBail(
  octets: Buffer,
  cleActe: Buffer,
  reference: ReferenceBail,
  morceau: MorceauBail,
) {
  const { bail, m } = coherents(reference, morceau)
  if (octets.length !== m.taille || empreinteBail(octets) !== m.empreinte)
    throw new Error('Bail invalide')
  const cle = cleDuBail(cleActe, bail)
  try {
    // La reservation SQL rend immuables le nonce, l'empreinte et la place du
    // morceau : un contenu different est refuse avant de reutiliser ce nonce.
    const chiffre = createCipheriv('aes-256-gcm', cle, Buffer.from(m.nonce.slice(2), 'hex'))
    chiffre.setAAD(contexte(bail, m))
    return Buffer.concat([chiffre.update(octets), chiffre.final(), chiffre.getAuthTag()])
  } finally {
    cle.fill(0)
  }
}

export function ouvrirMorceauBail(
  chiffre: Buffer,
  cleActe: Buffer,
  reference: ReferenceBail,
  morceau: MorceauBail,
) {
  const { bail, m } = coherents(reference, morceau)
  if (chiffre.length !== m.taille + 16) throw new Error('Bail invalide')
  const cle = cleDuBail(cleActe, bail)
  const blocs: Buffer[] = []
  let clair: Buffer | undefined
  let valide = false
  try {
    const dechiffre = createDecipheriv('aes-256-gcm', cle, Buffer.from(m.nonce.slice(2), 'hex'))
    dechiffre.setAAD(contexte(bail, m))
    dechiffre.setAuthTag(chiffre.subarray(-16))
    blocs.push(dechiffre.update(chiffre.subarray(0, -16)))
    blocs.push(dechiffre.final())
    clair = Buffer.concat(blocs)
    if (empreinteBail(clair) !== m.empreinte) throw new Error('Bail invalide')
    valide = true
    return clair
  } catch {
    throw new Error('Bail invalide')
  } finally {
    cle.fill(0)
    // GCM peut produire des octets provisoires avant de refuser le tag final.
    for (const bloc of blocs) bloc.fill(0)
    if (!valide) clair?.fill(0)
  }
}

/**
 * Le fichier entier, a partir de ses morceaux en clair et dans l'ordre.
 *
 * Les morceaux sont effaces une fois recopies. Le resultat n'est rendu que si
 * sa taille et son empreinte sont celles reservees, et s'il s'annonce comme un
 * PDF : c'est ce que l'attestation de remise designe par son empreinte.
 */
export function assemblerBail(morceaux: Buffer[], reference: ReferenceBail) {
  const bail = referenceBail.parse(reference)
  let entier: Buffer | undefined
  let valide = false
  try {
    if (morceaux.length !== bail.morceaux) throw new Error('Bail invalide')
    entier = Buffer.concat(morceaux)
    if (
      entier.length !== bail.taille ||
      empreinteBail(entier) !== bail.empreinte ||
      entier.subarray(0, 5).toString() !== '%PDF-'
    )
      throw new Error('Bail invalide')
    valide = true
    return entier
  } finally {
    for (const morceau of morceaux) morceau.fill(0)
    if (!valide) entier?.fill(0)
  }
}
