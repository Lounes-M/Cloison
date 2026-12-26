'use client'

import { useActionState, useId } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { choisir, type Langue } from '@/lib/i18n'
import {
  demanderCourrielInvitation,
  inviterMonAgence,
  retirerMonInvitation,
  type EtatInvitation,
} from '@/lib/locataire/action-invitation'

const INACTIF: EtatInvitation = { statut: 'inactif' }

function Retour({ etat, id }: { etat: EtatInvitation; id?: string }) {
  if (etat.statut === 'inactif') return null
  return etat.statut === 'ok' ? (
    <p role="status" className="message-succes">
      {etat.message}
    </p>
  ) : (
    <p id={id} role="alert" className="message-erreur">
      {etat.message}
    </p>
  )
}

/**
 * Inviter l'agence que le rattachement n'a pas trouvee (migration 0114).
 *
 * Un second accord, distinct de celui du rattachement : le locataire autorise
 * ici une agence que Cloison n'a pas encore verifiee, pour plus tard.
 */
export function PropositionInvitation({
  dossierId,
  designation,
  remplace = false,
  langue: langueChoisie,
}: {
  dossierId: string
  designation: string
  /** Une invitation est deja en cours : celle-ci la remplacera. */
  remplace?: boolean
  langue?: Langue
}) {
  const langueDuContexte = useLangue()
  const langue = langueChoisie ?? langueDuContexte
  const t = choisir(langue, invitationFr, invitationEn).locataire.proposer
  const [etat, action, enCours] = useActionState(inviterMonAgence, INACTIF)
  const idTitre = useId()
  const idAccord = useId()

  if (etat.statut === 'ok') return <Retour etat={etat} />

  return (
    <section aria-labelledby={idTitre} className="message-info flex flex-col gap-3">
      <h3 id={idTitre} className="text-[16px] font-bold">
        {t.titre}
      </h3>
      <p className="text-[14px] leading-relaxed font-medium">{t.texte(designation)}</p>
      <p className="text-[14px] leading-relaxed font-medium">{t.limites}</p>
      {remplace ? <p className="text-[14px] font-semibold">{t.remplace}</p> : null}
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="langue" value={langue} />
        <input type="hidden" name="dossier" value={dossierId} />
        <input type="hidden" name="designation" value={designation} />
        <div className="flex gap-3">
          <input
            id={idAccord}
            type="checkbox"
            name="accord"
            required
            className="accent-cobalt mt-0.5 size-5 shrink-0"
          />
          <label htmlFor={idAccord} className="text-[14px] font-medium">
            {t.consentement}
          </label>
        </div>
        <button disabled={enCours} className="btn btn-principal self-start">
          {enCours ? t.envoi : t.bouton}
        </button>
        <Retour etat={etat} />
      </form>
    </section>
  )
}

/**
 * Demander a Cloison d'ecrire a l'agence, une seule fois. Une agence a domaine
 * propre attend une adresse de ce domaine ; une agence independante est deja
 * designee par la sienne, il n'y a rien a saisir.
 *
 * Une fois le courriel parti, `parti` dit quand, et le formulaire n'a plus
 * lieu d'etre. Le composant reste le meme d'un etat a l'autre : la
 * confirmation du geste ne disparait pas avec le formulaire.
 */
export function FormulaireCourrielInvitation({
  dossierId,
  cle,
  parti,
}: {
  dossierId: string
  cle: string
  parti: string | null
}) {
  const langue = useLangue()
  const t = choisir(langue, invitationFr, invitationEn).locataire.enCours
  const [etat, action, enCours] = useActionState(demanderCourrielInvitation, INACTIF)
  const idChamp = useId()
  const independante = cle.includes('@')

  if (parti || etat.statut === 'ok')
    return (
      <div className="mt-1 flex flex-col gap-3">
        {parti ? <p className="text-[14px] leading-relaxed font-medium">{parti}</p> : null}
        {etat.statut === 'ok' ? <Retour etat={etat} /> : null}
      </div>
    )

  return (
    <form action={action} className="mt-1 flex flex-col gap-3">
      <p className="text-muted text-[14px] leading-relaxed font-medium">{t.courrielAide}</p>
      <input type="hidden" name="langue" value={langue} />
      <input type="hidden" name="dossier" value={dossierId} />
      {independante ? (
        <p className="text-[14px] font-medium">{t.courrielIndependante(cle)}</p>
      ) : (
        <>
          <label htmlFor={idChamp} className="text-[14px] font-bold">
            {t.courrielChamp(cle)}
          </label>
          <input
            id={idChamp}
            name="adresse"
            type="email"
            required
            maxLength={180}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            // Un refus rend la saisie : l'adresse se corrige, elle ne se retape pas.
            defaultValue={etat.statut === 'erreur' ? (etat.valeur ?? '') : ''}
            aria-invalid={etat.statut === 'erreur' ? true : undefined}
            aria-describedby={etat.statut === 'erreur' ? `${idChamp}-refus` : undefined}
            placeholder={`contact@${cle}`}
            className="outlined bg-paper rounded-lg p-3"
          />
        </>
      )}
      <button disabled={enCours} className="btn btn-secondaire self-start">
        {enCours ? t.courrielEnvoi : t.courrielBouton}
      </button>
      <Retour etat={etat} id={`${idChamp}-refus`} />
    </form>
  )
}

/** Retirer l'invitation : le lien cesse de fonctionner, rien ne sera rattache. */
export function FormulaireRetraitInvitation({ dossierId }: { dossierId: string }) {
  const langue = useLangue()
  const t = choisir(langue, invitationFr, invitationEn).locataire.enCours
  const [etat, action, enCours] = useActionState(retirerMonInvitation, INACTIF)

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="langue" value={langue} />
      <input type="hidden" name="dossier" value={dossierId} />
      <button disabled={enCours} className="btn btn-secondaire self-start">
        {enCours ? t.retrait : t.retirer}
      </button>
      <Retour etat={etat} />
    </form>
  )
}
