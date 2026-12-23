'use client'

import { useActionState } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { retirerLienBailleur, type EtatRetraitBailleur } from '@/lib/agences/action-accord-bailleur'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatRetraitBailleur = { statut: 'inactif' }

/**
 * Retirer un lien envoye au bailleur (migration 0117) : une adresse mal
 * saisie, un bailleur qui dit ne pas etre le bon. Le lien ne s'ouvre plus, et
 * une reponse deja donnee reste au dossier.
 */
export function FormulaireRetraitLienBailleur({
  dossierId,
  accord,
}: {
  dossierId: string
  accord: string
}) {
  const texte = choisir(useLangue(), texteFr, texteEn).agence
  const [etat, envoyer, enCours] = useActionState(retirerLienBailleur, ETAT_INITIAL)

  if (etat.statut === 'retire')
    return (
      <p role="status" className="message-succes mt-2">
        {texte.retireSucces}
      </p>
    )

  return (
    <form action={envoyer} className="mt-2 flex flex-col gap-2">
      <input type="hidden" name="dossier" value={dossierId} />
      <input type="hidden" name="accord" value={accord} />
      <div>
        <button type="submit" disabled={enCours} className="btn-texte-danger">
          {enCours ? texte.retraitEnCours : texte.retirer}
        </button>
      </div>
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}
