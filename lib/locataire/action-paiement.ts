'use server'

import { formulaireDuDossier } from '@/lib/acces/formulaire'
import type { Route } from 'next'
import { redirect } from 'next/navigation'

import { verdictDePaiement } from '@/lib/candidatures/lecture'
import { COLONNES_PAIEMENT, resteARegler } from '@/lib/locataire/paiement-requis'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { adresseDuSite } from '@/lib/courriels/envoi'
import { versionConditions } from '@/lib/content/juridique'
import { creerSessionLocataire } from '@/lib/paiement/stripe'

/**
 * Le locataire regle son dossier.
 *
 * L'action se termine toujours par une redirection : vers Stripe si la session
 * s'est creee, vers son dossier sinon, avec ce qui s'est passe dans l'adresse.
 * Ce qui marque le dossier regle n'est pas ici : c'est l'evenement Stripe,
 * verifie, porte par le role `serveur`.
 */
export async function payerMonDossier(donnees: FormData): Promise<void> {
  const porteur = await capaciteDepuisCookies()
  if (
    !porteur ||
    porteur.capacite.partie !== 'locataire' ||
    !formulaireDuDossier(donnees, porteur.capacite.dossierId)
  )
    redirect('/lien-invalide')

  const supabase = clientPorteurDeLien(porteur.jeton)
  const { data: dossier } = await supabase
    .from('dossiers')
    .select(`reference, email_locataire, ${COLONNES_PAIEMENT}`)
    .eq('id', porteur.capacite.dossierId)
    .maybeSingle()

  if (!dossier) redirect('/lien-invalide')

  // Rien a regler : deja fait, dossier d'agence, ou candidature d'une
  // recherche deja reglee (0115). La base tranche quand elle connait la
  // recherche ; avant la 0115, la regle de l'ecran, comme toujours. Si la
  // lecture echoue, on n'encaisse pas a l'aveugle : cette candidature est
  // peut-etre deja couverte.
  const aRegler = dossier.demonstration
    ? false
    : await verdictDePaiement(supabase, resteARegler(dossier))
  if (aRegler === false) redirect('/locataire')
  if (aRegler === null) redirect('/locataire?paiement=indisponible')

  // Les deux accords se verifient ici, pas dans le navigateur : une case
  // cochee n'est qu'une valeur envoyee. La version des conditions doit etre
  // celle affichee aujourd'hui ; un onglet reste ouvert sur l'ancienne refait
  // le choix sur le texte en vigueur.
  if (
    donnees.get('accord_conditions') !== 'on' ||
    donnees.get('execution_immediate') !== 'on' ||
    donnees.get('conditions_version') !== versionConditions
  )
    redirect('/locataire?paiement=accords#paiement')

  const version = donnees.get('tarif_version')
  const montant = donnees.get('montant_cents')
  if (
    typeof version !== 'string' ||
    !/^[a-z0-9-]{1,64}$/.test(version) ||
    typeof montant !== 'string' ||
    !/^[1-9][0-9]{0,8}$/.test(montant) ||
    Number(montant) > 100000000
  )
    redirect('/locataire?paiement=indisponible')
  const site = adresseDuSite()
  const url = await creerSessionLocataire({
    dossierId: porteur.capacite.dossierId,
    tarifAttendu: { version, montant: Number(montant) },
    reference: String(dossier.reference),
    email: String(dossier.email_locataire),
    retourOk: `${site}/locataire?paiement=ok`,
    retourAnnule: `${site}/locataire?paiement=annule`,
    // La preuve des accords accompagne le paiement chez Stripe, qui la
    // conserve avec la transaction : c'est la qu'un litige la cherchera.
    accords: { conditions: versionConditions, executionImmediate: true },
  })

  if (!url) redirect('/locataire?paiement=indisponible')

  // Une adresse Stripe, hors du site : les routes typees ne la connaissent
  // pas, et c'est normal. Le `as` dit que c'est voulu.
  redirect(url as Route)
}
