'use server'

import { headers } from 'next/headers'

import { consommerDebit } from '@/lib/acces/debit'
import { clientServeur } from '@/lib/acces/serveur'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { choisir } from '@/lib/i18n'
import { langueAction } from '@/lib/langue-espace'

import { FORME_CODE_INVITATION } from './lecture'
import { inscrireOpposition } from './opposition'

/**
 * Les deux gestes de celui qui ouvre le lien d'une invitation (migration
 * 0114), sans compte ni session : dire qu'il est bailleur particulier, et
 * refuser toute nouvelle invitation.
 *
 * Aucun des deux n'apprend quoi que ce soit a celui qui le fait. Le premier
 * n'ecrit qu'un fait au journal des parcours, une fois par dossier. Le second
 * n'ecrit que l'empreinte que le courriel portait, et seulement si son code
 * d'authentification est celui que Cloison a scelle.
 */

export type EtatPublic =
  { statut: 'inactif' } | { statut: 'ok'; message: string } | { statut: 'erreur'; message: string }

async function adresseAppelant(): Promise<string> {
  const entetes = await headers()
  return (
    entetes.get('x-forwarded-for')?.split(',')[0]?.trim() || entetes.get('x-real-ip') || 'inconnu'
  )
}

/** « Je suis bailleur particulier » : le signal du pari d'apres pilote, sans rien sur la personne. */
export async function signalerBailleurParticulier(
  _etat: EtatPublic,
  form: FormData,
): Promise<EtatPublic> {
  const t = choisir(await langueAction(form), invitationFr, invitationEn).page.bailleur
  const code = String(form.get('code') ?? '')
  if (!FORME_CODE_INVITATION.test(code)) return { statut: 'erreur', message: t.erreur }
  try {
    const db = await clientServeur()
    if (!(await consommerDebit(db, 'invitation_ip', await adresseAppelant())))
      return { statut: 'erreur', message: t.erreur }
    const { data, error } = await db.rpc('signaler_bailleur_particulier', { le_code: code })
    if (error) console.error('[invitation] signalement impossible')
    return !error && data === true
      ? { statut: 'ok', message: t.merci }
      : { statut: 'erreur', message: t.erreur }
  } catch {
    console.error('[invitation] signalement impossible')
    return { statut: 'erreur', message: t.erreur }
  }
}

export async function opposerInvitation(_etat: EtatPublic, form: FormData): Promise<EtatPublic> {
  const t = choisir(await langueAction(form), invitationFr, invitationEn).opposition
  return (await inscrireOpposition(form.get('jeton')))
    ? { statut: 'ok', message: t.fait }
    : { statut: 'erreur', message: t.erreur }
}
