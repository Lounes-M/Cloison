import 'server-only'

import { cookies } from 'next/headers'
import { z } from 'zod'

import { clientServeur } from '@/lib/acces/serveur'
import { donneesSynthese } from '@/lib/dossiers/synthese-donnees'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { NOM_COOKIE_BAILLEUR, empreinteJeton, estJetonBailleur } from './jeton'

/**
 * Ce que la page du bailleur lit de son lien (migration 0117).
 *
 * Le bailleur n'a ni compte ni role en base : le serveur lit pour lui, et ne
 * presente a la base que l'empreinte du jeton. C'est elle qui dit, a chaque
 * lecture, si le lien vaut encore, et ce que la page a le droit d'afficher :
 * rien du candidat tant que le bailleur n'a pas demande a voir la synthese.
 *
 * Trois issues, et la page n'en confond aucune : le lien est lu ; il ne
 * s'ouvre plus, sans que l'on sache pourquoi ; ou la lecture a echoue, et le
 * lien vaut peut-etre encore. Dire « ce lien ne s'ouvre plus » sur une panne
 * enverrait le bailleur en redemander un a son agence pour rien.
 */

const instant = z.iso.datetime({ offset: true })

const accordLu = z.strictObject({
  id: z.string().refine(estUuidCanonique),
  langue: z.enum(['fr', 'en']),
  expire_le: instant,
  reference: z.string().min(1).max(40),
  agence: z.string().min(1).max(240),
  logement: z.string().max(120).nullable(),
  /** La synthese est-elle affichee en ce moment ? Trente minutes par geste. */
  consultable: z.boolean(),
  /** Cinquante affichages : le lien ne montre plus rien. */
  epuise: z.boolean(),
  discussion_le: instant.nullable(),
  accepte_le: instant.nullable(),
  /** Jamais hors de l'affichage ; apres un accord, telle qu'elle a ete acceptee. */
  synthese: donneesSynthese.nullable(),
  /** L'empreinte de ce qui est affiche : la reponse la renvoie telle quelle. */
  empreinte: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
})

export type AccordLu = z.infer<typeof accordLu>

export type LectureAccord =
  { etat: 'lu'; accord: AccordLu } | { etat: 'absent' } | { etat: 'panne' }

/** Le lien que porte ce jeton, tel que la base le rend a cet instant. */
export async function lireAccordBailleur(jeton: unknown): Promise<LectureAccord> {
  if (!estJetonBailleur(jeton)) return { etat: 'absent' }
  try {
    const { data, error } = await (
      await clientServeur()
    ).rpc('lire_accord_bailleur', { l_empreinte: empreinteJeton(jeton) })
    if (error) {
      console.error('[bailleur] lecture du lien impossible')
      return { etat: 'panne' }
    }
    if (data === null) return { etat: 'absent' }
    const lu = accordLu.safeParse(data)
    if (!lu.success) {
      console.error('[bailleur] lien inattendu')
      return { etat: 'panne' }
    }
    // Une synthese sans son empreinte ne permettrait aucune reponse, et une
    // synthese hors de l'affichage n'aurait pas du quitter la base.
    if ((lu.data.synthese === null) !== (lu.data.empreinte === null)) return { etat: 'panne' }
    if ((lu.data.synthese !== null) !== lu.data.consultable) return { etat: 'panne' }
    return { etat: 'lu', accord: lu.data }
  } catch {
    console.error('[bailleur] lecture du lien impossible')
    return { etat: 'panne' }
  }
}

/** Le jeton que la requete porte pour cette page : son cookie ne voyage que la. */
export async function jetonBailleurDepuisCookies(): Promise<string | null> {
  const jeton = (await cookies()).get(NOM_COOKIE_BAILLEUR)?.value
  return estJetonBailleur(jeton) ? jeton : null
}

/**
 * Le lien de cette page, verifie a chaque requete. Le cookie n'est qu'un
 * vehicule : un cookie qui porterait le jeton d'un autre lien ne lit rien ici.
 */
export async function accordDeLaPage(id: string): Promise<LectureAccord> {
  if (!estUuidCanonique(id)) return { etat: 'absent' }
  const jeton = await jetonBailleurDepuisCookies()
  if (!jeton) return { etat: 'absent' }
  const lecture = await lireAccordBailleur(jeton)
  return lecture.etat === 'lu' && lecture.accord.id !== id ? { etat: 'absent' } : lecture
}
