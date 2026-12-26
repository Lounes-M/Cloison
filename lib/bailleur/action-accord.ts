'use server'

import type { Route } from 'next'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { clientServeur } from '@/lib/acces/serveur'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { jetonBailleurDepuisCookies } from './accord'
import { CHEMIN_BAILLEUR, cheminAccord, empreinteJeton } from './jeton'

export type EtatPageBailleur =
  { statut: 'inactif' } | { statut: 'erreur'; message: string; champ?: 'lu' }

const REPONSES = ['accepte', 'discussion'] as const
const ISSUES = ['refus', 'absent', 'deja', 'relire', 'change', 'accepte', 'discussion'] as const

/**
 * Les deux gestes du bailleur sur sa page (migration 0117).
 *
 * Ni l'un ni l'autre ne lit quoi que ce soit du formulaire pour savoir de
 * quel lien il s'agit : le jeton vient du cookie de la page, et c'est la base
 * qui dit, sur son empreinte, ce que ce lien permet encore. L'identifiant du
 * formulaire ne sert qu'a rafraichir la bonne page.
 *
 * Un lien qui ne s'ouvre plus renvoie a la page qui le dit, sans raison.
 */

/**
 * « Afficher la synthese ». C'est ce geste, et non l'ouverture du lien, que
 * la base inscrit a l'historique du dossier : un outil de messagerie qui suit
 * les liens d'un courriel n'y laisse aucune ligne.
 */
export async function afficherSyntheseBailleur(
  _p: EtatPageBailleur,
  donnees: FormData,
): Promise<EtatPageBailleur> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).bailleur
  const id = String(donnees.get('accord') ?? '')
  const jeton = await jetonBailleurDepuisCookies()
  if (!estUuidCanonique(id) || !jeton) redirect(CHEMIN_BAILLEUR)

  try {
    const { data, error } = await (
      await clientServeur()
    ).rpc('ouvrir_accord_bailleur', { l_empreinte: empreinteJeton(jeton) })
    if (error || typeof data !== 'boolean') {
      console.error('[bailleur] affichage de la synthese impossible')
      return { statut: 'erreur', message: texte.porte.echec }
    }
  } catch {
    console.error('[bailleur] affichage de la synthese impossible')
    return { statut: 'erreur', message: texte.porte.echec }
  }

  // Ouvert ou non, la page relit son lien : elle affiche la synthese, dit que
  // le lien a ete trop ouvert, ou renvoie a « ce lien ne s'ouvre plus ».
  revalidatePath(cheminAccord(id))
  return { statut: 'inactif' }
}

/**
 * La reponse : « j'accepte ce candidat », ou « je souhaite en parler ».
 *
 * Elle porte l'empreinte de la synthese affichee. La base la compare au
 * dossier tel qu'il est : un loyer corrige entre l'affichage et le clic ne
 * recoit pas un accord donne sur l'ancien.
 */
export async function repondreAuDossier(
  _p: EtatPageBailleur,
  donnees: FormData,
): Promise<EtatPageBailleur> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).bailleur.reponse
  const echec: EtatPageBailleur = { statut: 'erreur', message: texte.erreurs.echec }
  const id = String(donnees.get('accord') ?? '')
  const jeton = await jetonBailleurDepuisCookies()
  if (!estUuidCanonique(id) || !jeton) redirect(CHEMIN_BAILLEUR)

  const reponse = REPONSES.find((r) => r === donnees.get('reponse'))
  const vue = String(donnees.get('empreinte') ?? '')
  if (!reponse || !/^[0-9a-f]{64}$/.test(vue)) return echec
  // Un accord ne se retire pas ici : la case « j'ai lu la synthese » l'accompagne.
  if (reponse === 'accepte' && donnees.get('lu') !== 'on')
    return { statut: 'erreur', message: texte.erreurs.lu, champ: 'lu' }

  let issue: (typeof ISSUES)[number] | undefined
  try {
    const { data, error } = await (
      await clientServeur()
    ).rpc('repondre_accord_bailleur', {
      l_empreinte: empreinteJeton(jeton),
      la_reponse: reponse,
      l_empreinte_vue: vue,
    })
    issue = error ? undefined : ISSUES.find((i) => i === data)
  } catch {
    issue = undefined
  }
  if (!issue || issue === 'refus') {
    console.error('[bailleur] reponse non enregistree')
    return echec
  }

  if (issue === 'absent') redirect(CHEMIN_BAILLEUR)
  // Les trente minutes sont passees : la page redemande le geste, et le dit.
  if (issue === 'relire') redirect(`${cheminAccord(id)}?etat=relire` as Route)
  revalidatePath(cheminAccord(id))
  // Le dossier a change : la page vient de reafficher la synthese a jour.
  if (issue === 'change') return { statut: 'erreur', message: texte.erreurs.change }
  // `accepte`, `discussion`, ou `deja` : la page affiche la reponse retenue.
  return { statut: 'inactif' }
}
