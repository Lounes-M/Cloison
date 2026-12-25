'use server'

import { revalidatePath } from 'next/cache'

import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { candidature as candidatureFr } from '@/lib/content/candidature'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { sessionPorteur as sessionPorteurFr } from '@/lib/content/session-porteur'
import { codeDeCandidature, origineDeCandidature } from '@/lib/validation/candidature'
import { appelerCandidature } from './candidater'
import { candidature as candidatureEn } from '@/lib/content/en/candidature'
import { sessionPorteur as sessionPorteurEn } from '@/lib/content/en/session-porteur'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

export type EtatCandidature =
  | { statut: 'inactif' }
  | { statut: 'transmis'; agence: string }
  | { statut: 'erreur'; message: string }

/**
 * Le locataire rejoint un logement avec le code de l'annonce (0070).
 *
 * Seul le porteur du lien locataire peut le faire, avec son accord coche ;
 * la base verifie le reste (agence verifiee, logement ouvert, dossier libre).
 */
export async function candidaterAuLogement(
  _p: EtatCandidature,
  donnees: FormData,
): Promise<EtatCandidature> {
  const langue = await langueEspace()
  const candidature = choisir(langue, candidatureFr, candidatureEn)
  const sessionPorteur = choisir(langue, sessionPorteurFr, sessionPorteurEn)

  const porteur = await capaciteDepuisCookies()
  if (!porteur || porteur.capacite.partie !== 'locataire') {
    return { statut: 'erreur', message: candidature.espace.erreur }
  }
  if (!formulaireDuDossier(donnees, porteur.capacite.dossierId)) {
    return { statut: 'erreur', message: sessionPorteur.autreDossier }
  }
  const saisie = String(donnees.get('code') ?? '')
  const code = codeDeCandidature(saisie)
  if (!code) return { statut: 'erreur', message: candidature.espace.erreur }
  if (donnees.get('accord') !== 'on') {
    return { statut: 'erreur', message: candidature.espace.accord }
  }
  const db = clientPorteurDeLien(porteur.jeton)
  // Le lien colle depuis un QR code garde sa marque (0110).
  const { data, error } = await appelerCandidature(
    db,
    { fonction: 'candidater_au_logement', arguments: { le_code: code } },
    origineDeCandidature(saisie),
  )
  if (error || typeof data !== 'string') {
    if (error) console.error('[candidature] rattachement refuse')
    return { statut: 'erreur', message: candidature.espace.erreur }
  }
  await prevenirSiLeStatutAChange(db, porteur.capacite.dossierId, null)
  revalidatePath('/locataire')
  return { statut: 'transmis', agence: data }
}
