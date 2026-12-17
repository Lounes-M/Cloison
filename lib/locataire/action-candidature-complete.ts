'use server'

import { revalidatePath } from 'next/cache'

import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { candidatureComplete as texteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as texteEn } from '@/lib/content/en/candidature-complete'
import { sessionPorteur as sessionPorteurEn } from '@/lib/content/en/session-porteur'
import { sessionPorteur as sessionPorteurFr } from '@/lib/content/session-porteur'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

import { lireLienDossierFacile } from './dossierfacile'
import { lireOrganisme } from './garantie-declaree'
import { scellerLienDossierFacile } from './scelle-dossierfacile'

/**
 * Ce que le locataire ajoute a sa candidature (migration 0112) : le lien de
 * son DossierFacile, et la garantie d'organisme qu'il declare faute de garant.
 *
 * La base tranche a chaque fois : dossier d'agence verifiee, encore en cours,
 * et, pour la garantie, ouvert, sans garant et hors colocation. Ces actions ne
 * font que lire la saisie et sceller le lien : il n'atteint jamais la base en
 * clair, et rien de ce que la personne a colle n'est journalise.
 */

export type EtatCandidature =
  | { statut: 'inactif' }
  | { statut: 'fait' }
  | { statut: 'erreur'; message: string; valeur?: string }

/** La capacite du locataire pour le dossier que la page affiche, ou le refus a rendre. */
async function locataireDuFormulaire(
  donnees: FormData,
  expire: string,
): Promise<{ jeton: string; dossierId: string } | EtatCandidature> {
  const sessionPorteur = choisir(await langueEspace(), sessionPorteurFr, sessionPorteurEn)
  const porteur = await capaciteDepuisCookies()
  if (porteur && !formulaireDuDossier(donnees, porteur.capacite.dossierId)) {
    return { statut: 'erreur', message: sessionPorteur.autreDossier }
  }
  if (!porteur || porteur.capacite.partie !== 'locataire') {
    return { statut: 'erreur', message: expire }
  }
  return { jeton: porteur.jeton, dossierId: porteur.capacite.dossierId }
}

export async function partagerMonDossierFacile(
  _precedent: EtatCandidature,
  donnees: FormData,
): Promise<EtatCandidature> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).locataire.dossierfacile

  const saisie = String(donnees.get('lien') ?? '')
  const lien = lireLienDossierFacile(saisie)
  if (!lien) {
    return { statut: 'erreur', message: texte.erreurs.lien, valeur: saisie.trim().slice(0, 300) }
  }

  const locataire = await locataireDuFormulaire(donnees, texte.erreurs.expire)
  if ('statut' in locataire) return locataire

  try {
    const { data, error } = await clientPorteurDeLien(locataire.jeton).rpc(
      'partager_mon_dossierfacile',
      { le_scelle: scellerLienDossierFacile(locataire.dossierId, lien), la_sorte: lien.sorte },
    )
    if (error || data !== true) return { statut: 'erreur', message: texte.erreurs.refus }
  } catch {
    console.error('[locataire] partage du DossierFacile impossible')
    return { statut: 'erreur', message: texte.erreurs.refus }
  }

  revalidatePath('/locataire')
  return { statut: 'fait' }
}

export async function retirerMonDossierFacile(
  _precedent: EtatCandidature,
  donnees: FormData,
): Promise<EtatCandidature> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).locataire.dossierfacile

  const locataire = await locataireDuFormulaire(donnees, texte.erreurs.expire)
  if ('statut' in locataire) return locataire

  try {
    const { data, error } = await clientPorteurDeLien(locataire.jeton).rpc(
      'retirer_mon_dossierfacile',
    )
    if (error || data !== true) return { statut: 'erreur', message: texte.erreurs.retrait }
  } catch {
    console.error('[locataire] retrait du DossierFacile impossible')
    return { statut: 'erreur', message: texte.erreurs.retrait }
  }

  revalidatePath('/locataire')
  return { statut: 'fait' }
}

export async function declarerMaGarantie(
  _precedent: EtatCandidature,
  donnees: FormData,
): Promise<EtatCandidature> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).locataire.garantie

  const saisie = String(donnees.get('nom') ?? '')
  const lu = lireOrganisme(donnees.get('organisme'), saisie)
  if (!lu.ok) {
    return lu.motif === 'nom'
      ? { statut: 'erreur', message: texte.erreurs.nom, valeur: saisie.trim().slice(0, 80) }
      : { statut: 'erreur', message: texte.erreurs.organisme }
  }

  const locataire = await locataireDuFormulaire(donnees, texte.erreurs.expire)
  if ('statut' in locataire) return locataire

  try {
    const { data, error } = await clientPorteurDeLien(locataire.jeton).rpc('declarer_ma_garantie', {
      l_organisme: lu.organisme,
      le_nom: lu.nom,
    })
    if (error || data !== true) {
      return { statut: 'erreur', message: texte.erreurs.refus, valeur: lu.nom ?? undefined }
    }
  } catch {
    console.error('[locataire] declaration de garantie impossible')
    return { statut: 'erreur', message: texte.erreurs.refus, valeur: lu.nom ?? undefined }
  }

  revalidatePath('/locataire')
  return { statut: 'fait' }
}

export async function retirerMaGarantie(
  _precedent: EtatCandidature,
  donnees: FormData,
): Promise<EtatCandidature> {
  const texte = choisir(await langueEspace(), texteFr, texteEn).locataire.garantie

  const locataire = await locataireDuFormulaire(donnees, texte.erreurs.expire)
  if ('statut' in locataire) return locataire

  try {
    const { data, error } = await clientPorteurDeLien(locataire.jeton).rpc('retirer_ma_garantie')
    if (error || data !== true) return { statut: 'erreur', message: texte.erreurs.retrait }
  } catch {
    console.error('[locataire] retrait de la garantie impossible')
    return { statut: 'erreur', message: texte.erreurs.retrait }
  }

  revalidatePath('/locataire')
  return { statut: 'fait' }
}
