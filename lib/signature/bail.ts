import 'server-only'
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  assemblerBail,
  bailRemis,
  bauxSuivis,
  empreinteBail,
  ouvrirMorceauBail,
  referenceBail,
  referenceMorceauBail,
  scellerMorceauBail,
  tailleMorceau,
  type BailRemis,
  type BailSuivi,
  type MorceauBail,
  type ReferenceBail,
} from './bail-format'
import { stockageMorceauBail } from './stockage-actes'

/**
 * La remise du bail, cote serveur (migration 0107).
 *
 * Trois gestes, chacun reprenable : deposer un morceau, verifier le fichier
 * entier puis le confirmer, relire le bail pour le rendre. La base decide de
 * qui a le droit ; ce module ne fait que chiffrer, relire et comparer.
 */

type Base = Pick<SupabaseClient, 'rpc'>
type Stockage = typeof stockageMorceauBail
const bytea = (b: Buffer) => `\\x${b.toString('hex')}`

/** Ce que rend `reserver_bail` : la reservation et les rangs deja confirmes. */
export const reservationBail = referenceBail.extend({
  confirmes: z.array(z.number().int().min(0).max(6)).max(7),
})

/**
 * Les baux remis d'un acte, pour le suivi.
 *
 * `null` quand la base ne sait pas repondre : entre le deploiement et
 * l'application de la 0107, la fonction n'existe pas encore, et le suivi de
 * l'acte doit continuer de s'afficher sans la remise du bail.
 */
export async function bauxDeLActe(db: Base, acte: string): Promise<BailSuivi[] | null> {
  const r = await db.rpc('baux_de_l_acte', { le_id: acte })
  if (r.error) return null
  const lu = bauxSuivis.safeParse(r.data)
  return lu.success ? lu.data : null
}

/** Le bail et ses morceaux, tels que la personne connectee a le droit de les lire. */
export async function lireBailRemis(db: Base, bail: string): Promise<BailRemis> {
  const r = await db.rpc('lire_bail_remis', { le_bail: bail })
  if (r.error || !r.data) throw new Error('Bail indisponible')
  const lu = bailRemis.parse(r.data)
  if (lu.bail.id !== bail || lu.morceaux.some((m, rang) => m.bail_id !== bail || m.rang !== rang))
    throw new Error('Bail indisponible')
  return lu
}

/**
 * Depose un morceau : reserve, chiffre, ecrit, relit, confirme.
 *
 * La reservation rend le nonce et l'empreinte du morceau immuables. Un depot
 * repris apres une reponse perdue retrouve donc la meme ligne et le meme
 * chiffre, et ce qui est confirme est toujours ce qui a ete relu au stockage.
 */
export async function deposerMorceau(
  db: Base,
  bail: ReferenceBail,
  rang: number,
  octets: Buffer,
  cleActe: Buffer,
  signal: AbortSignal,
  stockage: Stockage = stockageMorceauBail,
): Promise<MorceauBail> {
  signal.throwIfAborted()
  if (octets.length !== tailleMorceau(bail, rang)) throw new Error('Bail invalide')
  const empreinte = empreinteBail(octets)
  const r = await db.rpc('reserver_morceau_bail', {
    le_bail: bail.id,
    le_rang: rang,
    l_empreinte: empreinte,
    la_taille: octets.length,
    le_nonce: bytea(randomBytes(12)),
  })
  if (r.error || !r.data) throw new Error('Bail indisponible')
  const m = referenceMorceauBail.parse(r.data)
  if (
    m.bail_id !== bail.id ||
    m.rang !== rang ||
    m.empreinte !== empreinte ||
    m.taille !== octets.length
  )
    throw new Error('Bail incoherent')
  if (m.confirme) return m
  const acces = await stockage(bail.acte_id, m, signal)
  await acces.deposer(scellerMorceauBail(octets, cleActe, bail, m))
  // Confirmer les octets relus, y compris apres une reponse d'ecriture perdue.
  const relu = ouvrirMorceauBail(await acces.lire(), cleActe, bail, m)
  try {
    if (!relu.equals(octets)) throw new Error('Bail incoherent')
  } finally {
    relu.fill(0)
  }
  signal.throwIfAborted()
  const confirmation = await db.rpc('confirmer_morceau_bail', { le_morceau: m.id })
  if (confirmation.error || confirmation.data !== true) throw new Error('Bail non confirme')
  return { ...m, confirme: true }
}

/**
 * Le bail entier, en clair, relu au stockage morceau par morceau.
 *
 * Chaque morceau est authentifie a sa place, puis l'empreinte du fichier
 * entier est comparee a celle reservee : rien n'est rendu avant.
 */
export async function ouvrirBailEntier(
  lu: BailRemis,
  cleActe: Buffer,
  signal: AbortSignal,
  stockage: Stockage = stockageMorceauBail,
): Promise<Buffer> {
  if (lu.morceaux.length !== lu.bail.morceaux || lu.morceaux.some((m) => !m.confirme))
    throw new Error('Bail incomplet')
  const clairs: Buffer[] = []
  try {
    for (const m of lu.morceaux) {
      signal.throwIfAborted()
      const acces = await stockage(lu.bail.acte_id, m, signal)
      clairs.push(ouvrirMorceauBail(await acces.lire(), cleActe, lu.bail, m))
    }
  } catch (erreur) {
    for (const clair of clairs) clair.fill(0)
    throw erreur
  }
  return assemblerBail(clairs, lu.bail)
}

/**
 * Verifie le fichier entier, puis le fait confirmer par le serveur.
 *
 * `agence` lit le depot sous la session du membre : c'est la base qui dit s'il
 * y a droit. `serveur` confirme, et lui seul le peut : un bail n'est jamais
 * declare remis sans que son empreinte entiere ait ete recalculee ici, avec la
 * cle de l'acte nomme par l'appelant.
 */
export async function confirmerBail(
  agence: Base,
  serveur: Base,
  acte: string,
  bail: string,
  cleActe: Buffer,
  signal: AbortSignal,
  stockage: Stockage = stockageMorceauBail,
): Promise<BailRemis & { deja: boolean }> {
  const lu = await lireBailRemis(agence, bail)
  if (lu.bail.acte_id !== acte) throw new Error('Bail indisponible')
  if (lu.bail.confirme_le) return { ...lu, deja: true }
  const entier = await ouvrirBailEntier(lu, cleActe, signal, stockage)
  entier.fill(0)
  signal.throwIfAborted()
  const r = await serveur.rpc('confirmer_bail', { le_bail: bail })
  if (r.error || r.data !== true) throw new Error('Bail non confirme')
  return { ...lu, deja: false }
}
