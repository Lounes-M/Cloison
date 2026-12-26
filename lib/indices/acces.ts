import 'server-only'
import { z } from 'zod'

import { contexteAgence } from '@/lib/agences/contexte'
import { lireProprietesPourLAgence } from '@/lib/coffre/ouverture'
import { baseOuvertureSupabase } from '@/lib/coffre/ouverture-supabase'
import { lireCorpsWebhook } from '@/lib/http/corps-webhook'

import { controleEmployeurActif, lectureProprietesPdfActive } from './activation'
import { controlerEmployeur } from './employeur'
import { jugerProprietes } from './proprietes'
import { controleEmployeur, indicePdf } from './resultat'
import { cleSiretValide, siretSaisi } from './siret'

/**
 * Les deux indices qu'une agence peut demander sur un bulletin de paie.
 *
 * L'ordre est celui de toute lecture a la demande (voir la verification du
 * 2D-Doc) : demande explicite de meme origine, activation, session rattachee,
 * reservation en base (droits, nature de la piece, quota, journal), puis
 * seulement l'appel a l'annuaire ou le dechiffrement. Aucun resultat n'est
 * ecrit, et aucun ne modifie un statut, un examen ou une decision.
 */

const repondre = (statut: number, valeur: unknown = null) =>
  Response.json(valeur, { status: statut, headers: { 'Cache-Control': 'no-store' } })

const explicite = (requete: Request) =>
  requete.headers.get('origin') === new URL(requete.url).origin &&
  requete.headers.get('x-cloison-indice') === 'demande-explicite'

/** Un SIRET bien forme tient en quatorze chiffres : le corps est lu sous une borne courte. */
const CORPS_MAX = 200
const saisie = z.object({ siret: z.string().max(40) }).strict()

async function numeroDemande(requete: Request): Promise<string | null> {
  // Taille reelle bornee, meme sans longueur annoncee.
  const texte = await lireCorpsWebhook(requete, CORPS_MAX)
  if (!texte) return null
  let lu: unknown
  try {
    lu = JSON.parse(texte)
  } catch {
    return null
  }
  const analyse = saisie.safeParse(lu)
  const siret = analyse.success ? siretSaisi(analyse.data.siret) : null
  return siret !== null && cleSiretValide(siret) ? siret : null
}

/**
 * Le controle de l'employeur : seul le numero saisi part vers l'annuaire.
 *
 * Le numero n'est ni ecrit, ni journalise : la ligne du journal dit qu'un
 * controle a ete demande pour cette piece, pas sur quelle entreprise.
 */
export async function controlerEmployeurPour(requete: Request, id: string) {
  try {
    if (!z.uuid().safeParse(id).success) return repondre(404)
    if (!explicite(requete)) return repondre(403)
    if (!controleEmployeurActif()) return repondre(503)
    const contexte = await contexteAgence()
    if (contexte.etat !== 'rattache') return repondre(401)
    // Une saisie qui n'est pas un SIRET ne reserve rien et n'inscrit rien.
    const siret = await numeroDemande(requete)
    if (!siret) return repondre(400)
    const { data, error } = await contexte.supabase.rpc('reserver_indice_bulletin', {
      la_piece: id,
      l_indice: 'employeur',
    })
    if (error || data !== true) return repondre(404)
    return repondre(200, controleEmployeur.parse(await controlerEmployeur(siret)))
  } catch {
    return repondre(503)
  }
}

/**
 * Les proprietes du fichier : le moteur les lit, la regle en tire l'une de
 * deux reponses. Rien de la piece elle-meme n'est rendu.
 */
export async function lireProprietesPour(requete: Request, id: string) {
  try {
    if (!z.uuid().safeParse(id).success) return repondre(404)
    if (!explicite(requete)) return repondre(403)
    if (!lectureProprietesPdfActive()) return repondre(503)
    const contexte = await contexteAgence()
    if (contexte.etat !== 'rattache') return repondre(401)
    const { data, error } = await contexte.supabase.rpc('reserver_indice_bulletin', {
      la_piece: id,
      l_indice: 'proprietes',
    })
    if (error || data !== true) return repondre(404)
    const base = baseOuvertureSupabase(contexte.supabase)
    const proprietes = await lireProprietesPourLAgence(base, id)
    // La base ne reserve cette lecture que pour un PDF : une image ici est une incoherence.
    if (!proprietes || proprietes === 'image') return repondre(503)
    const resultat = indicePdf.parse(jugerProprietes(proprietes))
    // Ne rien rendre lorsque les droits ont ete retires pendant la lecture.
    if (!(await base.piece(id))) return repondre(404)
    return repondre(200, resultat)
  } catch {
    return repondre(503)
  }
}
