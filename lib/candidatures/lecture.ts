import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

/**
 * Ce que l'application lit d'une recherche de logement (migration 0115).
 *
 * Deux lectures, une par cote de la cloison. Le locataire lit ses
 * candidatures, ce que la base dit du paiement de celle qu'il regarde, et ou
 * en est la demande faite a son garant. Le garant lit les demandes dont sa
 * candidature est la source, et, dans une candidature nee d'une presentation,
 * d'ou viennent ses pieces. Aucune des deux ne dit rien des pieces
 * elles-memes.
 *
 * Deux informations d'appoint : une panne, ou une base qui ne connait pas
 * encore ces fonctions, et chaque espace s'affiche comme avant, sans elles.
 */

const instant = z.string().min(10).max(40)
// Les noms sont bornes par la base sur leur longueur sans les espaces des
// bords : la borne d'ici est plus large, pour ne jamais ecarter une recherche
// entiere a cause d'un nom que la base accepte.
const nom = z.string().min(1).max(400)
const adresse = z.string().min(5).max(180)
const compte = z.number().int().min(0).max(1000)

const ETATS = ['demandee', 'acceptee', 'refusee'] as const
export type EtatPresentation = (typeof ETATS)[number]

const candidatures = z.object({
  a_regler: z.boolean(),
  reglee: z.boolean(),
  ouvrable: z.boolean(),
  candidatures: z
    .array(
      z.object({
        dossier: z.uuid(),
        reference: z.string().min(8).max(32),
        agence: nom.nullable(),
        logement: nom.nullable(),
        statut: z.string().min(1).max(32),
        ouverte_le: instant,
        courante: z.boolean(),
      }),
    )
    .max(500),
  presentation: z
    .object({
      etat: z.enum(ETATS),
      demandee_le: instant,
      repondue_le: instant.nullable(),
      agence: nom.nullable(),
      garant: adresse.nullable(),
    })
    .nullable(),
  proposable: z.boolean(),
  garant_origine: adresse.nullable(),
})
export type MesCandidatures = z.infer<typeof candidatures>
export type CandidatureDeRecherche = MesCandidatures['candidatures'][number]

/**
 * Trois issues, que l'ecran confond mais pas l'action qui encaisse : la
 * recherche est lue ; la base ne la connait pas (avant la 0115, ou hors du
 * role du locataire) ; la lecture a echoue.
 */
type Lecture =
  { issue: 'lue'; recherche: MesCandidatures } | { issue: 'inconnue' } | { issue: 'echec' }

async function lireLaRecherche(supabase: Pick<SupabaseClient, 'rpc'>): Promise<Lecture> {
  try {
    const { data, error } = await supabase.rpc('mes_candidatures')
    if (error) {
      if (error.code === 'PGRST202') return { issue: 'inconnue' }
      console.error('[candidatures] lecture impossible')
      return { issue: 'echec' }
    }
    if (data == null) return { issue: 'inconnue' }
    const lu = candidatures.safeParse(data)
    if (lu.success) return { issue: 'lue', recherche: lu.data }
    console.error('[candidatures] reponse inattendue')
    return { issue: 'echec' }
  } catch {
    console.error('[candidatures] lecture impossible')
    return { issue: 'echec' }
  }
}

/**
 * La recherche du locataire, ou `null`. `a_regler` est le verdict de la base
 * sur le paiement de la candidature affichee : l'ecran le prefere a sa propre
 * regle, qui ne sait rien de la recherche.
 */
export async function lireMesCandidatures(
  supabase: Pick<SupabaseClient, 'rpc'>,
): Promise<MesCandidatures | null> {
  const lecture = await lireLaRecherche(supabase)
  return lecture.issue === 'lue' ? lecture.recherche : null
}

/**
 * Le dossier attend-il le paiement du locataire, pour une action qui s'appuie
 * dessus ? `true` ou `false` quand on le sait : la base a tranche, ou elle ne
 * connait pas encore la recherche et la regle de l'ecran vaut, comme avant.
 * `null` quand la lecture a echoue.
 *
 * L'ecran peut alors retomber sur sa propre regle ; l'action qui encaisse, non.
 * Cette regle ignore la recherche : sur une panne passagere, elle ferait payer
 * une seconde fois une candidature que la recherche couvre deja.
 */
export async function verdictDePaiement(
  supabase: Pick<SupabaseClient, 'rpc'>,
  regleDeLEcran: boolean,
): Promise<boolean | null> {
  const lecture = await lireLaRecherche(supabase)
  if (lecture.issue === 'lue') return lecture.recherche.a_regler
  return lecture.issue === 'inconnue' ? regleDeLEcran : null
}

const presentations = z.object({
  demandes: z
    .array(
      z.object({
        dossier: z.uuid(),
        agence: nom,
        logement: nom.nullable(),
        locataire: adresse,
        etat: z.enum(ETATS),
        demandee_le: instant,
        repondue_le: instant.nullable(),
        terminee_le: instant.nullable(),
        copiees: compte,
        echecs: compte.nullable(),
        a_copier: compte,
      }),
    )
    .max(500),
  recue: z
    .object({
      agence: nom,
      acceptee_le: instant,
      terminee_le: instant.nullable(),
      copiees: compte.nullable(),
      echecs: compte.nullable(),
      origine: z.string().min(8).max(32).nullable(),
    })
    .nullable(),
  /**
   * Dans la nouvelle candidature, tant que le garant n'a pas repondu : l'agence
   * de la demande qui l'attend dans sa candidature d'origine.
   */
  attendue: nom.nullable(),
})
export type MesPresentations = z.infer<typeof presentations>
export type DemandeDePresentation = MesPresentations['demandes'][number]

/** Les demandes faites au garant depuis cette candidature, ou `null`. */
export async function lireMesPresentations(
  supabase: Pick<SupabaseClient, 'rpc'>,
): Promise<MesPresentations | null> {
  try {
    const { data, error } = await supabase.rpc('mes_presentations')
    if (error) {
      if (error.code !== 'PGRST202') console.error('[candidatures] demandes illisibles')
      return null
    }
    if (data == null) return null
    const lu = presentations.safeParse(data)
    if (!lu.success) console.error('[candidatures] reponse inattendue')
    return lu.success ? lu.data : null
  } catch {
    console.error('[candidatures] demandes illisibles')
    return null
  }
}

/**
 * Le dossier attend-il le paiement du locataire ? La base tranche quand elle
 * connait la recherche (0115) ; sinon la regle de l'ecran, celle d'avant.
 */
export function aReglerSelon(recherche: MesCandidatures | null, regleDeLEcran: boolean): boolean {
  return recherche ? recherche.a_regler : regleDeLEcran
}
