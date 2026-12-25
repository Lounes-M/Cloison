'use server'
import { traducteur } from '@/lib/messages'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { sessionPorteur as sessionPorteurFr } from '@/lib/content/session-porteur'

import { verifierDocument } from '@/lib/coffre/validation-document'
import { verifierContenu } from '@/lib/coffre/type-reel'
import { clientStockage } from '@/lib/acces/stockage'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { deposer, retirerPiece, type NatureDePiece } from '@/lib/coffre/depot'
import { baseSupabase } from '@/lib/coffre/depot-supabase'
import { prevenirSiLeStatutAChange, statutActuel } from '@/lib/courriels/notifications'
import { TAILLE_MAX_DEPOT, natureDepuis, nombreDocumentsDepuis } from '@/lib/garant/validation'
import { autoriserAnalyse } from '@/lib/garant/debit-depot'
import { ecrireAvis, type AvisDepose } from '@/lib/garant/avis-reconnu'
import { reconnaitreAvis } from '@/lib/garant/reconnaissance-avis'
import {
  depot as contenuDepotFr,
  documentsDeclares as documentsDeclaresFr,
} from '@/lib/content/garant'
import { sessionPorteur as sessionPorteurEn } from '@/lib/content/en/session-porteur'
import {
  depot as contenuDepotEn,
  documentsDeclares as documentsDeclaresEn,
} from '@/lib/content/en/garant'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

/**
 * Le depot d'une piece par le garant, et son retrait.
 *
 * Ces deux actions sont minces a dessein : tout ce qui decide vit dans
 * `lib/coffre/depot.ts`, ou une doublure permet de l'eprouver. Ici on lit le
 * jeton, on borne la taille, on nomme la nature, et on passe la main.
 *
 * Les compteurs de la migration 0036 bornent aussi les tentatives invalides
 * avant analyse, par dossier, adresse IP et pour l'ensemble de l'application.
 */

export type EtatDepot =
  | { statut: 'inactif' }
  | { statut: 'depose'; nature: string }
  | { statut: 'erreur'; message: string; nature?: string }

const LIEN_EXPIRE = 'Votre lien a expiré. Demandez au locataire de vous le renvoyer.'

async function porteurGarant() {
  const porteur = await capaciteDepuisCookies()
  return porteur && porteur.capacite.partie === 'garant' ? porteur : null
}

export async function deposerUnePiece(
  _precedent: EtatDepot,
  donnees: FormData,
): Promise<EtatDepot> {
  const langue = await langueEspace()
  const dire = traducteur(langue)
  const documentsDeclares = choisir(langue, documentsDeclaresFr, documentsDeclaresEn)
  const sessionPorteur = choisir(langue, sessionPorteurFr, sessionPorteurEn)
  const contenuDepot = choisir(langue, contenuDepotFr, contenuDepotEn)

  const nature = natureDepuis(donnees.get('nature'))
  if (!nature) return { statut: 'erreur', message: dire('Nature de pièce inconnue.') }
  const nombre = nombreDocumentsDepuis(nature, donnees.get('nombre_documents'))
  if (nombre === null) return { statut: 'erreur', message: documentsDeclares.invalide, nature }

  const fichier = donnees.get('fichier')
  if (!(fichier instanceof File) || fichier.size === 0) {
    return { statut: 'erreur', message: dire('Choisissez un fichier.'), nature }
  }

  // La borne pratique, avant meme de lire les octets : au-dela, Vercel aurait
  // de toute facon refuse le corps de la requete, et il vaut mieux que ce
  // soit nous qui l'expliquions.
  if (fichier.size > TAILLE_MAX_DEPOT) {
    return {
      statut: 'erreur',
      message: dire(
        'Ce fichier dépasse 4 Mo. Une photo moins lourde ou un PDF plus léger passera.',
      ),
      nature,
    }
  }

  const porteur = await porteurGarant()
  if (porteur && !formulaireDuDossier(donnees, porteur.capacite.dossierId)) {
    return { statut: 'erreur', message: sessionPorteur.autreDossier }
  }
  if (!porteur) return { statut: 'erreur', message: dire(LIEN_EXPIRE), nature }

  let avis: AvisDepose | null = null
  try {
    if (!(await autoriserAnalyse(porteur.capacite.dossierId))) {
      return { statut: 'erreur', message: contenuDepot.debit, nature }
    }
    const supabase = clientPorteurDeLien(porteur.jeton)
    const avant = await statutActuel(supabase, porteur.capacite.dossierId)

    const contenu = Buffer.from(await fichier.arrayBuffer())
    const format = verifierContenu(contenu)
    if (!format.accepte) return { statut: 'erreur', message: dire(format.raison), nature }
    try {
      await verifierDocument(contenu, format.type)
    } catch {
      return {
        statut: 'erreur',
        message: dire(
          'Ce document est invalide, protégé ou trop grand. Exportez une copie lisible de moins de 40 pages.',
        ),
        nature,
      }
    }
    const resultat = await deposer(
      baseSupabase(supabase, await clientStockage(porteur.capacite)),
      porteur.capacite.dossierId,
      nature as NatureDePiece,
      contenu,
      nombre,
    )

    if (!resultat.depose) return { statut: 'erreur', message: dire(resultat.raison), nature }

    // La derniere piece peut avoir fait passer le dossier a complet : c'est la
    // base qui l'a decide, et c'est ici qu'on le dit.
    await prevenirSiLeStatutAChange(supabase, porteur.capacite.dossierId, avant)

    // L'avis est depose. Ce que son code dit de lui est une aide pour le
    // garant, lue apres coup et jamais enregistree : sans reponse, le depot
    // reste un depot reussi.
    if (nature === 'avis_imposition')
      avis = await reconnaitreAvis(contenu, format.type).catch(() => null)
  } catch {
    console.error('[garant] depot impossible')
    return {
      statut: 'erreur',
      message: dire("Le dépôt n'a pas abouti. Réessayez dans un instant."),
      nature,
    }
  }

  revalidatePath('/garant')
  // Le message « Pièce déposée. » vit dans l'URL : un rafraichissement du
  // serveur, apres revalidatePath, efface l'etat du formulaire.
  const reconnu = avis ? `&avis=${encodeURIComponent(ecrireAvis(avis))}` : ''
  redirect(
    `/garant?deposee=${encodeURIComponent(nature)}${reconnu}#piece-${encodeURIComponent(nature)}`,
  )
}

export type EtatRetrait = { statut: 'inactif' } | { statut: 'erreur'; message: string }

export async function retirerUnePiece(
  _precedent: EtatRetrait,
  donnees: FormData,
): Promise<EtatRetrait> {
  const langue = await langueEspace()
  const dire = traducteur(langue)
  const sessionPorteur = choisir(langue, sessionPorteurFr, sessionPorteurEn)

  const pieceId = String(donnees.get('piece') ?? '')
  if (!estUuidCanonique(pieceId)) return { statut: 'erreur', message: dire('Pièce inconnue.') }

  const porteur = await porteurGarant()
  if (porteur && !formulaireDuDossier(donnees, porteur.capacite.dossierId)) {
    return { statut: 'erreur', message: sessionPorteur.autreDossier }
  }
  if (!porteur) return { statut: 'erreur', message: dire(LIEN_EXPIRE) }

  try {
    const supabase = clientPorteurDeLien(porteur.jeton)
    const avant = await statutActuel(supabase, porteur.capacite.dossierId)
    const resultat = await retirerPiece(baseSupabase(supabase), pieceId)
    if (!resultat.retiree) return { statut: 'erreur', message: dire(resultat.raison) }
    await prevenirSiLeStatutAChange(supabase, porteur.capacite.dossierId, avant)
  } catch {
    console.error('[garant] retrait impossible')
    return {
      statut: 'erreur',
      message: dire("Le retrait n'a pas abouti. Réessayez dans un instant."),
    }
  }

  revalidatePath('/garant')
  return { statut: 'inactif' }
}
