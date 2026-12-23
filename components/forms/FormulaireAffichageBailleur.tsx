'use client'

import { useActionState } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { afficherSyntheseBailleur, type EtatPageBailleur } from '@/lib/bailleur/action-accord'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatPageBailleur = { statut: 'inactif' }

/**
 * « Afficher la synthese » : le seul geste qui montre le candidat au bailleur
 * (migration 0117). Un formulaire, donc une requete que personne n'envoie en
 * suivant simplement un lien.
 */
export function FormulaireAffichageBailleur({ accord }: { accord: string }) {
  const texte = choisir(useLangue(), texteFr, texteEn).bailleur.porte
  const [etat, envoyer, enCours] = useActionState(afficherSyntheseBailleur, ETAT_INITIAL)

  return (
    <form action={envoyer} className="mt-6 flex flex-col gap-3">
      <input type="hidden" name="accord" value={accord} />
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
      <button type="submit" disabled={enCours} className="btn btn-principal self-start">
        {texte.bouton}
      </button>
    </form>
  )
}
