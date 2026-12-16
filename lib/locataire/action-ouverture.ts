'use server'

import { traducteur } from '@/lib/messages'
import { headers } from 'next/headers'
import { z } from 'zod'

import { consommerDebit } from '@/lib/acces/debit'
import { clientServeur } from '@/lib/acces/serveur'
import { ouvrirDossierAvecLien } from '@/lib/acces/session'
import { candidature as texteCandidatureFr } from '@/lib/content/candidature'
import { reprendreLivraisonLiens } from '@/lib/courriels/livraison-liens'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { candidature as texteCandidatureEn } from '@/lib/content/en/candidature'
import { choisir } from '@/lib/i18n'
import { langueAction } from '@/lib/langue-espace'
import { reglerLangueDossier } from '@/lib/langue-preferee'
import { lireOrigineCandidature } from '@/lib/validation/candidature'
import { appelerCandidature } from './candidater'

/**
 * La porte principale du produit : une adresse, un dossier, un lien.
 *
 * Pas de compte, comme la page d'accueil le promet. Ce qui autorise ensuite,
 * c'est le jeton dans le lien, jamais l'adresse : elle n'est qu'un canal de
 * livraison (ADR 0006).
 *
 * Contrairement a la connexion agence, cette action peut dire la verite sur
 * ses echecs. Il n'y a pas d'existence a cacher : chaque envoi valide cree un
 * dossier neuf, donc la reponse ne renseigne sur personne.
 */

export type EtatOuverture =
  | { statut: 'inactif' }
  | { statut: 'envoye'; candidature?: 'rattachee' | 'echouee' }
  | { statut: 'erreur'; message: string; valeur?: string; champ?: 'courriel' | 'accord' }

const schema = z.object({
  courriel: z
    .string()
    .trim()
    .toLowerCase()
    .min(5, 'Ton adresse e-mail est requise.')
    .max(180, 'Cette adresse est trop longue.')
    .pipe(z.email('Cette adresse ne ressemble pas à une adresse e-mail.')),
})

async function empreinteAppelant(): Promise<string> {
  const entetes = await headers()
  return (
    entetes.get('x-forwarded-for')?.split(',')[0]?.trim() || entetes.get('x-real-ip') || 'inconnu'
  )
}

export async function ouvrirMonDossier(
  _precedent: EtatOuverture,
  donnees: FormData,
): Promise<EtatOuverture> {
  const langue = await langueAction(donnees)
  const dire = traducteur(langue)
  const texteCandidature = choisir(langue, texteCandidatureFr, texteCandidatureEn)

  const saisie = String(donnees.get('courriel') ?? '')
  const analyse = schema.safeParse({ courriel: saisie })

  if (!analyse.success) {
    return {
      statut: 'erreur',
      message: dire(analyse.error.issues[0]?.message ?? 'Cette adresse est invalide.'),
      valeur: saisie,
      champ: 'courriel',
    }
  }

  const { courriel } = analyse.data

  // Le lien de candidature d'un logement (0070) : le code n'est lu qu'avec
  // l'accord explicite, et un code mal forme n'ouvre rien.
  const brut = String(donnees.get('candidature') ?? '')
  const code = brut === '' ? null : brut
  if (code !== null && !/^[a-f0-9]{32}$/.test(code)) {
    return { statut: 'erreur', message: texteCandidature.page.invalideTexte, valeur: saisie }
  }
  if (code !== null && donnees.get('accord') !== 'on') {
    return {
      statut: 'erreur',
      message: texteCandidature.erreurs.accord,
      valeur: saisie,
      champ: 'accord',
    }
  }
  let rattachement: 'rattachee' | 'echouee' | undefined

  try {
    if (
      !(await consommerDebit(await clientServeur(), 'ouverture_dossier', await empreinteAppelant()))
    ) {
      return {
        statut: 'erreur',
        message: dire('Trop de dossiers ouverts depuis cette connexion. Réessaie dans une heure.'),
        valeur: saisie,
      }
    }

    const ouvert = await ouvrirDossierAvecLien(courriel)
    if (!ouvert) {
      return {
        statut: 'erreur',
        message: dire("Le dossier n'a pas pu être ouvert. Réessaie dans un instant."),
        valeur: saisie,
      }
    }

    if (code !== null) {
      // Un lien venu d'un QR code le dit (0110) : la mesure du parcours le compte a part.
      const { error } = await appelerCandidature(
        await clientServeur(),
        {
          fonction: 'candidater_dossier_neuf',
          arguments: { le_dossier: ouvert.dossierId, le_code: code },
        },
        lireOrigineCandidature(donnees.get('origine')),
      )
      rattachement = error ? 'echouee' : 'rattachee'
      if (error) console.error('[porte] candidature non rattachee')
    }

    // La langue de la page devient celle du dossier, donc celle du lien
    // qui part juste apres et de l'espace ou il mene.
    await reglerLangueDossier(ouvert.dossierId, 'locataire', langue)
    await reprendreLivraisonLiens(ouvert.dossierId)
    if (rattachement === 'rattachee') {
      await prevenirSiLeStatutAChange(await clientServeur(), ouvert.dossierId, null)
    }
  } catch {
    console.error('[porte] ouverture impossible')
    return {
      statut: 'erreur',
      message: dire("Le dossier n'a pas pu être ouvert. Réessaie dans un instant."),
      valeur: saisie,
    }
  }

  return rattachement ? { statut: 'envoye', candidature: rattachement } : { statut: 'envoye' }
}
