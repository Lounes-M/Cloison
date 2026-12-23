'use client'

import { useActionState, useId } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { repondreAuDossier, type EtatPageBailleur } from '@/lib/bailleur/action-accord'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatPageBailleur = { statut: 'inactif' }

/**
 * La reponse du bailleur (migration 0117) : il accepte le candidat, ou il
 * demande a en parler avec l'agence. Pas de refus, pas de texte libre : un
 * motif ecrit ici partirait a l'agence sans que personne ne l'ait relu.
 *
 * Chaque envoi porte l'empreinte de la synthese affichee : la base refuse une
 * reponse donnee sur un dossier qui a change depuis.
 *
 * `discussion` est la date deja mise en forme de sa demande d'echange, s'il
 * en a fait une : l'accord reste possible, la demande ne se refait pas.
 */
export function FormulaireReponseBailleur({
  accord,
  empreinte,
  discussion,
}: {
  accord: string
  empreinte: string
  discussion: string | null
}) {
  const texte = choisir(useLangue(), texteFr, texteEn).bailleur.reponse
  const [etat, envoyer, enCours] = useActionState(repondreAuDossier, ETAT_INITIAL)
  const idErreur = useId()
  const erreurLu = etat.statut === 'erreur' && etat.champ === 'lu'
  const erreur = etat.statut === 'erreur' && !etat.champ ? etat.message : null

  return (
    <div className="flex flex-col gap-5">
      {discussion ? (
        <p role="status" className="message-info">
          {texte.discussion(discussion)}
        </p>
      ) : null}
      {erreur ? (
        <p role="alert" className="message-erreur">
          {erreur}
        </p>
      ) : null}
      <form action={envoyer} noValidate className="flex flex-col gap-3">
        <input type="hidden" name="accord" value={accord} />
        <input type="hidden" name="empreinte" value={empreinte} />
        <input type="hidden" name="reponse" value="accepte" />
        {/* L'etiquette porte la case : quarante-quatre pixels a toucher, meme sur une ligne. */}
        <label className="flex min-h-[44px] items-center gap-3 text-[14px] font-medium">
          <input
            type="checkbox"
            name="lu"
            required
            aria-invalid={erreurLu ? true : undefined}
            aria-describedby={erreurLu ? idErreur : undefined}
            className="accent-cobalt size-5 shrink-0"
          />
          {texte.lu}
        </label>
        {erreurLu ? (
          <p id={idErreur} role="alert" className="message-erreur">
            {etat.message}
          </p>
        ) : null}
        <button type="submit" disabled={enCours} className="btn btn-principal self-start">
          {enCours ? texte.enCours : texte.accepter}
        </button>
        <p className="text-muted text-[13px] leading-relaxed font-medium">{texte.definitif}</p>
      </form>
      {discussion ? null : (
        <form action={envoyer}>
          <input type="hidden" name="accord" value={accord} />
          <input type="hidden" name="empreinte" value={empreinte} />
          <input type="hidden" name="reponse" value="discussion" />
          <button type="submit" disabled={enCours} className="btn btn-secondaire">
            {texte.discuter}
          </button>
        </form>
      )}
    </div>
  )
}
