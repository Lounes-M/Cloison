'use client'

import { useActionState, useId } from 'react'

import { nommerAgence, type EtatNomAgence } from '@/lib/agences/action-rattachement'
import { rattachement as rattachementFr } from '@/lib/content/rattachement'
import { cn } from '@/lib/utils'
import { rattachement as rattachementEn } from '@/lib/content/en/rattachement'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

const ETAT_INITIAL: EtatNomAgence = { statut: 'inactif' }

/**
 * La derniere etape de la premiere connexion, et seulement pour la premiere
 * personne d'un domaine.
 *
 * Celles qui suivront ne verront jamais cet ecran : leur agence existe deja, et
 * son nom ne leur appartient pas.
 *
 * Une adresse grand public cree une agence independante : `adresse` est alors
 * fournie, et le texte parle d'un espace lie a elle plutot que d'un domaine
 * partage avec des collegues.
 */
export function FormulaireNomAgence({ domaine, adresse }: { domaine: string; adresse?: string }) {
  const langue = useLangue()
  const rattachement = choisir(langue, rattachementFr, rattachementEn)

  const [etat, envoyer, enCours] = useActionState(nommerAgence, ETAT_INITIAL)
  const idChamp = useId()

  return (
    <form action={envoyer} noValidate className="flex flex-col gap-5">
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}

      <div>
        <label htmlFor={idChamp} className="mb-2 block text-[14px] font-bold">
          {rattachement.nomRequis.libelle}
        </label>
        <input
          id={idChamp}
          name="nom"
          type="text"
          required
          minLength={2}
          maxLength={120}
          autoComplete="organization"
          defaultValue={etat.statut === 'erreur' ? etat.valeur : ''}
          placeholder="Agence du Vieux Port"
          aria-describedby={`${idChamp}-aide`}
          className={cn(
            'border-ink bg-paper w-full rounded-xl border-2 px-4 py-3 text-[15px] font-medium',
            'placeholder:text-muted placeholder:font-normal',
          )}
        />
        <p id={`${idChamp}-aide`} className="text-muted mt-2 text-[13px] font-medium">
          <strong className="text-ink break-words">
            {adresse
              ? rattachement.nomRequis.premierIndependante(adresse)
              : rattachement.nomRequis.premier(domaine)}
          </strong>{' '}
          {adresse ? rattachement.nomRequis.aideIndependante : rattachement.nomRequis.aide}
        </p>
      </div>

      <button type="submit" disabled={enCours} className="btn btn-principal btn-grand">
        {enCours ? rattachement.nomRequis.envoi : rattachement.nomRequis.bouton}
      </button>
    </form>
  )
}
