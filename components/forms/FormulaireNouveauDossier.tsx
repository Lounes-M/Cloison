'use client'

import { ChoixLangueDestinataire } from '@/components/langue/ChoixLangueDestinataire'
import { useActionState, useId } from 'react'

import { cautionnements as cautionnementsFr } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { tableau as tableauFr } from '@/lib/content/espace'
import { ouvrirUnDossier, type EtatNouveauDossier } from '@/lib/agences/action-dossier'
import { cn } from '@/lib/utils'
import { tableau as tableauEn } from '@/lib/content/en/espace'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

const ETAT_INITIAL: EtatNouveauDossier = { statut: 'inactif' }

/** L'agence ouvre un dossier : une adresse, le locataire recoit son lien. */
export function FormulaireNouveauDossier({
  verifiee,
  logementId,
  loyerParDefaut = '',
  renouvelle,
}: {
  verifiee: boolean
  logementId?: string
  loyerParDefaut?: string
  /** L'acte que ce dossier renouvelle (0111) : le dossier ouvert le designera. */
  renouvelle?: string
}) {
  const langue = useLangue()
  const tableau = choisir(langue, tableauFr, tableauEn)
  const renouvellement = choisir(langue, cautionnementsFr, cautionnementsEn).renouvellement

  const [etat, envoyer, enCours] = useActionState(ouvrirUnDossier, ETAT_INITIAL)
  const idChamp = useId()
  const idLoyer = useId()

  return (
    <form action={envoyer} noValidate className="flex flex-col gap-4">
      {logementId ? <input type="hidden" name="logement" value={logementId} /> : null}
      {renouvelle ? <input type="hidden" name="renouvelle" value={renouvelle} /> : null}
      {etat.statut === 'ouvert' ? (
        <p role="status" className="message-succes">
          {tableau.nouveauSucces(etat.email)}
        </p>
      ) : null}
      {etat.statut === 'ouvert' && etat.incomplet ? (
        <p role="alert" className="message-erreur">
          {tableau.nouveauComplementEchec}
        </p>
      ) : null}
      {etat.statut === 'ouvert' && etat.renouvellement === 'note' ? (
        <p role="status" className="message-succes">
          {renouvellement.succes}
        </p>
      ) : null}
      {etat.statut === 'ouvert' && etat.renouvellement === 'perdu' ? (
        <p role="alert" className="message-erreur">
          {renouvellement.nonNote}
        </p>
      ) : null}
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}

      <div>
        <label htmlFor={idChamp} className="mb-2 block text-[14px] font-bold">
          {tableau.nouveauChamp}
        </label>
        <input
          id={idChamp}
          name="courriel"
          type="email"
          autoComplete="off"
          required
          disabled={!verifiee}
          defaultValue={etat.statut === 'erreur' ? (etat.valeur ?? '') : ''}
          placeholder="locataire@exemple.fr"
          className={cn(
            'border-ink bg-paper w-full rounded-xl border-2 px-4 py-3 text-[15px] font-medium',
            'placeholder:text-muted placeholder:font-normal disabled:opacity-50',
          )}
        />
        <p className="text-muted mt-2 text-[13px] font-medium">{tableau.nouveauAide}</p>
      </div>

      <ChoixLangueDestinataire
        name="langueLocataire"
        destinataire="locataire"
        disabled={!verifiee}
      />

      <div>
        <label htmlFor={idLoyer} className="mb-2 block text-[14px] font-bold">
          {tableau.nouveauLoyer}
        </label>
        <input
          id={idLoyer}
          name="loyer"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          disabled={!verifiee}
          defaultValue={etat.statut === 'erreur' ? (etat.loyer ?? '') : loyerParDefaut}
          placeholder="850"
          className={cn(
            'border-ink bg-paper w-full max-w-[220px] rounded-xl border-2 px-4 py-3 text-[15px] font-medium',
            'placeholder:text-muted placeholder:font-normal disabled:opacity-50',
          )}
        />
        <p className="text-muted mt-2 text-[13px] font-medium">{tableau.nouveauLoyerAide}</p>
      </div>

      <button
        type="submit"
        disabled={enCours || !verifiee}
        className="btn btn-principal btn-grand self-start"
      >
        {enCours ? tableau.nouveauEnvoi : tableau.nouveauBouton}
      </button>
    </form>
  )
}
