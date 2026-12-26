'use client'

import { useActionState, useId } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { choisir } from '@/lib/i18n'
import {
  ouvrirAutreCandidature,
  type EtatAutreCandidature,
} from '@/lib/locataire/action-autre-candidature'

const ETAT_INITIAL: EtatAutreCandidature = { statut: 'inactif' }

/**
 * Ouvrir une autre candidature (migration 0115) : un seul champ, ou le
 * locataire colle le lien de candidature d'une annonce ou designe l'agence.
 *
 * `reglee` dit si la recherche est deja reglee, donc ce que le formulaire
 * annonce du prix. `garant` est l'adresse du garant qui a deja commence son
 * dossier ici : c'est a lui que la demande de presentation partira.
 */
export function FormulaireAutreCandidature({
  dossierId,
  reglee,
  garant,
}: {
  dossierId: string
  reglee: boolean
  garant: string | null
}) {
  const langue = useLangue()
  const texte = choisir(langue, texteFr, texteEn).locataire
  const [etat, envoyer, enCours] = useActionState(ouvrirAutreCandidature, ETAT_INITIAL)
  const idChamp = useId()
  const idAccord = useId()

  if (etat.statut === 'ouverte') {
    return (
      <p role="status" className="message-succes mt-4">
        {texte.messages.parCourriel}
      </p>
    )
  }

  const erreurCible = etat.statut === 'erreur' && etat.champ === 'cible'
  const erreurAccord = etat.statut === 'erreur' && etat.champ === 'accord'

  return (
    <form action={envoyer} noValidate className="mt-3 flex flex-col gap-3">
      <input type="hidden" name="dossier" value={dossierId} />
      <label htmlFor={idChamp} className="text-[14px] font-bold">
        {texte.nouvelle.champ}
      </label>
      <input
        id={idChamp}
        name="cible"
        required
        maxLength={300}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={etat.statut === 'erreur' ? etat.valeur : undefined}
        aria-invalid={erreurCible ? true : undefined}
        aria-describedby={`${idChamp}-aide${erreurCible ? ` ${idChamp}-erreur` : ''}`}
        className="outlined bg-paper rounded-lg p-3"
      />
      {erreurCible ? (
        <p id={`${idChamp}-erreur`} role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
      <p id={`${idChamp}-aide`} className="text-muted text-[14px] leading-relaxed font-medium">
        {texte.nouvelle.aide}
      </p>
      <p className="text-[14px] leading-relaxed font-semibold">
        {reglee ? texte.nouvelle.tarifRegle : texte.nouvelle.tarifARegler}
      </p>
      {garant ? (
        <p className="text-[14px] leading-relaxed font-medium">
          {reglee ? texte.nouvelle.garant(garant) : texte.nouvelle.garantApresReglement(garant)}
        </p>
      ) : null}
      <div className="flex gap-3">
        <input
          id={idAccord}
          type="checkbox"
          name="accord"
          required
          aria-invalid={erreurAccord ? true : undefined}
          aria-describedby={erreurAccord ? `${idAccord}-erreur` : undefined}
          className="accent-cobalt mt-0.5 size-5 shrink-0"
        />
        <label htmlFor={idAccord} className="text-[14px] font-medium">
          {texte.nouvelle.consentement}
        </label>
      </div>
      {erreurAccord ? (
        <p id={`${idAccord}-erreur`} role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
      <button type="submit" disabled={enCours} className="btn btn-principal self-start">
        {enCours ? texte.nouvelle.envoi : texte.nouvelle.bouton}
      </button>
      {etat.statut === 'erreur' && !etat.champ ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}
