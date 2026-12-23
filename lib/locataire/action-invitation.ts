'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'

import { consommerDebit } from '@/lib/acces/debit'
import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { clientServeur } from '@/lib/acces/serveur'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { sessionPorteur as sessionPorteurEn } from '@/lib/content/en/session-porteur'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { sessionPorteur as sessionPorteurFr } from '@/lib/content/session-porteur'
import { ecrireALAgenceInvitee } from '@/lib/courriels/invitation-agence'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { choisir } from '@/lib/i18n'
import { adresseDeLInvitation, lireMonInvitation } from '@/lib/invitations/lecture'
import { langueAction } from '@/lib/langue-espace'

/**
 * Inviter mon agence (migration 0114) : les trois gestes du locataire.
 *
 * Aucun ne decide ici. La base dit si le dossier peut inviter, si l'agence
 * est deja verifiee, si le courriel peut partir. Ces actions empruntent le
 * jeton du locataire pour ce qui est a lui (inviter, retirer), et le role du
 * serveur pour ce qui ne l'est pas : faire partir un courriel vers un tiers.
 */

export type EtatInvitation =
  | { statut: 'inactif' }
  | { statut: 'ok'; message: string }
  /** `valeur` rend au formulaire l'adresse saisie : le locataire la corrige, il ne la retape pas. */
  | { statut: 'erreur'; message: string; valeur?: string }

const DESIGNATION = /^([a-z0-9._%+-]+@)?[a-z0-9.-]+\.[a-z]{2,}$/

async function contexte(form: FormData) {
  const langue = await langueAction(form)
  const t = choisir(langue, invitationFr, invitationEn).locataire.messages
  const sessionPorteur = choisir(langue, sessionPorteurFr, sessionPorteurEn)
  const porteur = await capaciteDepuisCookies()
  if (porteur && !formulaireDuDossier(form, porteur.capacite.dossierId))
    return { t, porteur: null, refus: sessionPorteur.autreDossier }
  if (!porteur || porteur.capacite.partie !== 'locataire')
    return { t, porteur: null, refus: t.erreur }
  return { t, porteur, refus: null }
}

const erreur = (message: string): EtatInvitation => ({ statut: 'erreur', message })
const ok = (message: string): EtatInvitation => ({ statut: 'ok', message })

/**
 * Inviter l'agence designee, avec l'accord du locataire pour un rattachement
 * differe. Si l'agence a ete verifiee entre-temps, la base rattache tout de
 * suite, et l'agence est prevenue comme pour tout rattachement.
 */
export async function inviterMonAgence(
  _etat: EtatInvitation,
  form: FormData,
): Promise<EtatInvitation> {
  const { t, porteur, refus } = await contexte(form)
  if (!porteur) return erreur(refus)
  const designation = String(form.get('designation') ?? '')
    .trim()
    .toLowerCase()
  if (designation.length < 4 || designation.length > 180 || !DESIGNATION.test(designation))
    return erreur(t.designation)
  if (form.get('accord') !== 'on') return erreur(t.accord)
  try {
    const db = clientPorteurDeLien(porteur.jeton)
    const { data, error } = await db.rpc('inviter_mon_agence', { la_designation: designation })
    if (error) {
      if (/Agence a designer/.test(error.message ?? '')) return erreur(t.designation)
      if (/Invitation indisponible/.test(error.message ?? '')) return erreur(t.indisponible)
      console.error('[invitation] invitation refusee')
      return erreur(t.erreur)
    }
    const reponse = data as { etat?: unknown; agence?: unknown } | null
    if (reponse?.etat === 'rattache') {
      await prevenirSiLeStatutAChange(db, porteur.capacite.dossierId, null)
      revalidatePath('/locataire')
      return ok(t.rattache(typeof reponse.agence === 'string' ? reponse.agence : 'Cloison'))
    }
    if (reponse?.etat !== 'invitee') return erreur(t.erreur)
    revalidatePath('/locataire')
    return ok(t.invitee)
  } catch {
    console.error('[invitation] invitation impossible')
    return erreur(t.erreur)
  }
}

/**
 * Demander a Cloison d'ecrire a l'agence, une seule fois. L'adresse saisie
 * doit etre celle que l'invitation designe : son domaine exact, ou l'adresse
 * elle-meme pour une agence independante.
 */
export async function demanderCourrielInvitation(
  _etat: EtatInvitation,
  form: FormData,
): Promise<EtatInvitation> {
  const { t, porteur, refus } = await contexte(form)
  if (!porteur) return erreur(refus)
  const saisie = String(form.get('adresse') ?? '')
    .trim()
    .slice(0, 180)
  const rendre = (message: string): EtatInvitation => ({
    statut: 'erreur',
    message,
    valeur: saisie,
  })
  try {
    const serveur = await clientServeur()
    const entetes = await headers()
    const ip =
      entetes.get('x-forwarded-for')?.split(',')[0]?.trim() || entetes.get('x-real-ip') || 'inconnu'
    if (!(await consommerDebit(serveur, 'invitation_ip', ip))) return rendre(t.debit)

    const db = clientPorteurDeLien(porteur.jeton)
    const mienne = await lireMonInvitation(db)
    if (!mienne) return rendre(t.absente)
    if (mienne.courriel_le) return rendre(t.deja)
    const adresse = adresseDeLInvitation(mienne.cle, form.get('adresse'))
    if (!adresse) return rendre(t.adresse(mienne.cle))

    // Le locataire lit son propre dossier : c'est ce qui donne l'adresse que
    // le courriel montrera a l'agence.
    const { data: dossier } = await db
      .from('dossiers')
      .select('email_locataire')
      .eq('id', porteur.capacite.dossierId)
      .maybeSingle()
    const locataire = dossier ? String(dossier.email_locataire).trim().toLowerCase() : ''
    if (!locataire) return rendre(t.absente)
    // On n'invite pas sa propre adresse : le courriel n'apprendrait rien a personne.
    if (locataire === adresse) return rendre(t.adresse(mienne.cle))

    const issue = await ecrireALAgenceInvitee(serveur, {
      dossierId: porteur.capacite.dossierId,
      cle: mienne.cle,
      code: mienne.code,
      adresse,
      locataire,
    })
    revalidatePath('/locataire')
    if (issue === 'envoye') return ok(t.envoye)
    if (issue === 'echec') return rendre(t.erreur)
    return rendre(t[issue])
  } catch {
    console.error('[invitation] courriel impossible')
    return rendre(t.erreur)
  }
}

/** Retirer l'invitation tant qu'elle n'est pas honoree : le lien ne mene plus nulle part. */
export async function retirerMonInvitation(
  _etat: EtatInvitation,
  form: FormData,
): Promise<EtatInvitation> {
  const { t, porteur, refus } = await contexte(form)
  if (!porteur) return erreur(refus)
  try {
    const { data, error } = await clientPorteurDeLien(porteur.jeton).rpc('retirer_mon_invitation')
    if (error) {
      console.error('[invitation] retrait refuse')
      return erreur(t.erreur)
    }
    revalidatePath('/locataire')
    return data === true ? ok(t.retiree) : erreur(t.absente)
  } catch {
    console.error('[invitation] retrait impossible')
    return erreur(t.erreur)
  }
}
