'use client'

import { useActionState, useId } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { envoyerLienBailleur, type EtatEnvoiBailleur } from '@/lib/agences/action-accord-bailleur'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatEnvoiBailleur = { statut: 'inactif' }

/**
 * Envoyer au bailleur le lien vers la synthese (migration 0117).
 *
 * L'agent saisit une adresse et choisit la langue du message. Le lien ne lui
 * revient jamais : il part du serveur, dans un courriel de Cloison, et cet
 * ecran n'affiche que l'adresse a laquelle il vient de partir.
 */
export function FormulaireLienBailleur({ dossierId }: { dossierId: string }) {
  const langue = useLangue()
  const texte = choisir(langue, texteFr, texteEn).agence
  const [etat, envoyer, enCours] = useActionState(envoyerLienBailleur, ETAT_INITIAL)
  const idAdresse = useId()
  const idLangue = useId()
  const erreurAdresse = etat.statut === 'erreur' && etat.champ === 'adresse'
  const langueRendue = etat.statut === 'erreur' ? etat.langue : undefined

  return (
    <form action={envoyer} noValidate className="mt-4 flex flex-col gap-3">
      <input type="hidden" name="dossier" value={dossierId} />
      {etat.statut === 'envoye' ? (
        <p role="status" className="message-succes">
          {texte.envoi.succes(etat.adresse)}
        </p>
      ) : null}
      <label htmlFor={idAdresse} className="text-[14px] font-bold">
        {texte.envoi.adresse}
      </label>
      <input
        id={idAdresse}
        name="adresse"
        type="email"
        inputMode="email"
        required
        maxLength={180}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={etat.statut === 'erreur' ? etat.valeur : undefined}
        aria-invalid={erreurAdresse ? true : undefined}
        aria-describedby={`${idAdresse}-aide${erreurAdresse ? ` ${idAdresse}-erreur` : ''}`}
        className="outlined bg-paper w-full max-w-[420px] rounded-lg p-3"
      />
      {erreurAdresse ? (
        <p id={`${idAdresse}-erreur`} role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
      <p id={`${idAdresse}-aide`} className="text-muted text-[14px] leading-relaxed font-medium">
        {texte.envoi.adresseAide}
      </p>
      <label htmlFor={idLangue} className="text-[14px] font-bold">
        {texte.envoi.langue}
      </label>
      <select
        // Une liste ne relit pas sa valeur par defaut apres coup : la cle la
        // fait renaitre sur la langue qu'un refus vient de rendre.
        key={langueRendue ?? 'choix'}
        id={idLangue}
        name="langue"
        defaultValue={langueRendue ?? langue}
        className="outlined bg-paper w-full max-w-[240px] rounded-lg px-3 py-2"
      >
        <option value="fr">{texte.envoi.langues.fr}</option>
        <option value="en">{texte.envoi.langues.en}</option>
      </select>
      <button type="submit" disabled={enCours} className="btn btn-secondaire self-start">
        {enCours ? texte.envoi.enCours : texte.envoi.bouton}
      </button>
      {etat.statut === 'erreur' && !etat.champ ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}
