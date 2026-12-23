'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { lireEmission, preparerActivation } from '@/lib/acces/activation'
import { consommerDebit } from '@/lib/acces/debit'
import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { clientServeur } from '@/lib/acces/serveur'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { lireCibleDeCandidature } from '@/lib/candidatures/cible'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { sessionPorteur as sessionFr } from '@/lib/content/session-porteur'
import { sessionPorteur as sessionEn } from '@/lib/content/en/session-porteur'
import { reprendreLivraisonLiens } from '@/lib/courriels/livraison-liens'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { estUuidCanonique } from '@/lib/validation/uuid'

/**
 * Candidater ailleurs sans tout refaire, cote locataire (migration 0115).
 *
 * Quatre gestes : ouvrir une autre candidature, passer de l'une a l'autre,
 * demander a son garant d'y presenter son dossier, retirer cette demande.
 * Aucun ne decide de rien : la base verifie le role, la recherche, l'agence,
 * le paiement et l'etat de la demande. Ces actions empruntent le lien du
 * locataire, signent le lien que la base vient de tirer, et font partir les
 * courriels deja programmes.
 */

export type EtatAutreCandidature =
  | { statut: 'inactif' }
  | { statut: 'ouverte' }
  | { statut: 'erreur'; message: string; valeur?: string; champ?: 'cible' | 'accord' }

const ouverture = z.object({
  dossier: z.uuid(),
  jti: z.uuid(),
  expire_le: z.string().min(10).max(40),
  demande: z.boolean(),
})

async function empreinteAppelant(): Promise<string> {
  const entetes = await headers()
  return (
    entetes.get('x-forwarded-for')?.split(',')[0]?.trim() || entetes.get('x-real-ip') || 'inconnu'
  )
}

/**
 * Ouvre une autre candidature et y fait entrer le locataire.
 *
 * Un dossier neuf nait dans la base, deja rattache : il n'y a donc pas de
 * retour en arriere, et l'accord se verifie ici comme pour tout rattachement.
 * Le succes se termine par une redirection vers le nouveau dossier.
 */
export async function ouvrirAutreCandidature(
  _precedent: EtatAutreCandidature,
  donnees: FormData,
): Promise<EtatAutreCandidature> {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn).locataire
  const session = choisir(langue, sessionFr, sessionEn)

  const saisie = String(donnees.get('cible') ?? '').slice(0, 300)
  const erreur = (message: string, champ?: 'cible' | 'accord'): EtatAutreCandidature => ({
    statut: 'erreur',
    message,
    valeur: saisie,
    ...(champ ? { champ } : {}),
  })

  const porteur = await capaciteDepuisCookies()
  if (porteur && !formulaireDuDossier(donnees, porteur.capacite.dossierId))
    return erreur(session.autreDossier)
  if (!porteur || porteur.capacite.partie !== 'locataire') return erreur(texte.erreurs.echec)
  const cible = lireCibleDeCandidature(saisie)
  if (!cible) return erreur(texte.erreurs.cible, 'cible')
  if (donnees.get('accord') !== 'on') return erreur(texte.erreurs.accord, 'accord')

  let basculer: (() => void) | null = null
  try {
    if (
      !(await consommerDebit(await clientServeur(), 'ouverture_dossier', await empreinteAppelant()))
    )
      return erreur(texte.erreurs.debit)

    const db = clientPorteurDeLien(porteur.jeton)
    const { data, error } = await db.rpc(
      'ouvrir_autre_candidature',
      cible.sorte === 'agence'
        ? { l_agence: cible.designation }
        : { le_code: cible.code, ...(cible.origine ? { l_origine: cible.origine } : {}) },
    )
    if (error) {
      const refus = error.message ?? ''
      if (/Agence verifiee introuvable/.test(refus)) return erreur(texte.erreurs.agence, 'cible')
      if (/deja en cours pour ce logement/.test(refus)) return erreur(texte.erreurs.deja, 'cible')
      if (error.code !== 'PGRST202' && !/Candidature indisponible/.test(refus))
        console.error('[candidatures] ouverture refusee')
      return erreur(texte.erreurs.echec)
    }
    const lue = ouverture.safeParse(data)
    const emission = lue.success ? lireEmission(lue.data) : null
    if (!lue.success || !emission) {
      console.error('[candidatures] reponse inattendue')
      return erreur(texte.erreurs.echec)
    }

    // A partir d'ici la candidature existe : plus rien ne doit la faire
    // passer pour un echec, sinon le locataire en ouvrirait une seconde.
    try {
      // Son lien part au locataire ; la demande part au garant avec le lien
      // de la candidature d'origine, que la base vient de reemettre.
      await reprendreLivraisonLiens(lue.data.dossier)
      if (lue.data.demande) await reprendreLivraisonLiens(porteur.capacite.dossierId)
      await prevenirSiLeStatutAChange(db, lue.data.dossier, null)
      basculer = await preparerActivation(lue.data.dossier, 'locataire', emission, false)
    } catch {
      console.error('[candidatures] bascule impossible')
    }
  } catch {
    console.error('[candidatures] ouverture impossible')
    return erreur(texte.erreurs.echec)
  }

  // Sans bascule, le lien parti par courriel reste le chemin.
  if (!basculer) return { statut: 'ouverte' }
  basculer()
  redirect('/locataire?candidature=ouverte')
}

/** Le locataire et le formulaire de son dossier, ou une redirection. */
async function locataireDuFormulaire(donnees: FormData, retour: () => never) {
  const porteur = await capaciteDepuisCookies()
  if (!porteur || porteur.capacite.partie !== 'locataire') redirect('/lien-invalide')
  if (!formulaireDuDossier(donnees, porteur.capacite.dossierId)) retour()
  return porteur
}

/**
 * Passe a une autre candidature de la meme recherche, sans repasser par le
 * courriel : la base rend le lien qui y vit encore, ou en tire un neuf.
 */
export async function entrerDansCandidature(donnees: FormData): Promise<void> {
  const indisponible = (): never => redirect('/locataire?candidature=indisponible#candidatures')
  const porteur = await locataireDuFormulaire(donnees, indisponible)
  const cible = donnees.get('candidature')

  let basculer: (() => void) | null = null
  if (estUuidCanonique(cible) && cible !== porteur.capacite.dossierId) {
    try {
      const { data, error } = await clientPorteurDeLien(porteur.jeton).rpc(
        'entrer_dans_candidature',
        { le_dossier: cible },
      )
      const emission = error ? null : lireEmission(data)
      if (emission) basculer = await preparerActivation(cible, 'locataire', emission, false)
    } catch {
      console.error('[candidatures] bascule impossible')
    }
  }
  if (!basculer) indisponible()
  else basculer()
  redirect('/locataire')
}

/**
 * Demande, ou redemande, au garant de la candidature d'origine de presenter
 * son dossier a l'agence de celle-ci. Le lien de sa candidature d'origine
 * repart : c'est ce courriel qui lui porte la demande.
 */
export async function demanderPresentationAuGarant(donnees: FormData): Promise<void> {
  const porteur = await locataireDuFormulaire(donnees, () =>
    redirect('/locataire?presentation=indisponible#garant'),
  )
  let issue: 'demandee' | 'limite' | 'indisponible' = 'indisponible'
  try {
    if (!(await consommerDebit(await clientServeur(), 'lien_garant', await empreinteAppelant()))) {
      issue = 'limite'
    } else {
      const { data, error } = await clientPorteurDeLien(porteur.jeton).rpc('demander_presentation')
      if (!error && estUuidCanonique(data)) {
        await reprendreLivraisonLiens(data)
        issue = 'demandee'
      } else if (
        error &&
        error.code !== 'PGRST202' &&
        !/Presentation indisponible/.test(error.message ?? '')
      ) {
        console.error('[candidatures] demande refusee')
      }
    }
  } catch {
    console.error('[candidatures] demande impossible')
  }
  if (issue === 'demandee') redirect('/locataire?presentation=demandee#garant')
  if (issue === 'limite') redirect('/locataire?presentation=limite#garant')
  redirect('/locataire?presentation=indisponible#garant')
}

/** Retire la demande tant que le garant n'a pas repondu : le locataire en designera un autre. */
export async function retirerDemandePresentation(donnees: FormData): Promise<void> {
  const porteur = await locataireDuFormulaire(donnees, () =>
    redirect('/locataire?presentation=indisponible#garant'),
  )
  let retiree = false
  try {
    const { data, error } = await clientPorteurDeLien(porteur.jeton).rpc(
      'retirer_demande_presentation',
    )
    retiree = !error && data === true
    if (
      error &&
      error.code !== 'PGRST202' &&
      !/Presentation indisponible/.test(error.message ?? '')
    )
      console.error('[candidatures] retrait refuse')
  } catch {
    console.error('[candidatures] retrait impossible')
  }
  if (retiree) redirect('/locataire?presentation=retiree#garant')
  redirect('/locataire?presentation=indisponible#garant')
}
