'use client'

import { useActionState } from 'react'

import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { choisir, type Langue } from '@/lib/i18n'
import {
  opposerInvitation,
  signalerBailleurParticulier,
  type EtatPublic,
} from '@/lib/invitations/action-publique'

const INACTIF: EtatPublic = { statut: 'inactif' }

/**
 * « Je suis bailleur particulier » : un geste, sans champ. Il ne dit rien de
 * celui qui le fait, seulement qu'un lien d'invitation est arrive chez
 * quelqu'un qui loue sans agence (migration 0114).
 */
export function FormulaireBailleurParticulier({ code, langue }: { code: string; langue: Langue }) {
  const t = choisir(langue, invitationFr, invitationEn).page.bailleur
  const [etat, action, enCours] = useActionState(signalerBailleurParticulier, INACTIF)

  if (etat.statut === 'ok')
    return (
      <p role="status" className="message-succes">
        {etat.message}
      </p>
    )

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="langue" value={langue} />
      <input type="hidden" name="code" value={code} />
      <button disabled={enCours} className="btn btn-secondaire self-start">
        {enCours ? t.envoi : t.bouton}
      </button>
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}

/**
 * Le refus de toute nouvelle invitation. Il se confirme par un bouton, donc
 * par un POST : ouvrir le lien ne refuse rien, ce qui laisse les antivirus et
 * les apercus de messagerie le suivre sans consequence.
 */
export function FormulaireOpposition({ jeton, langue }: { jeton: string; langue: Langue }) {
  const t = choisir(langue, invitationFr, invitationEn).opposition
  const [etat, action, enCours] = useActionState(opposerInvitation, INACTIF)

  if (etat.statut === 'ok')
    return (
      <p role="status" className="message-succes">
        {etat.message}
      </p>
    )

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="langue" value={langue} />
      <input type="hidden" name="jeton" value={jeton} />
      <button disabled={enCours} className="btn btn-principal self-start">
        {enCours ? t.envoi : t.bouton}
      </button>
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}
