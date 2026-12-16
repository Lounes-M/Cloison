'use client'

import { useActionState, useId, useState } from 'react'

import { CarteCautionnement } from '@/components/agences/CarteCautionnement'
import { useLangue } from '@/components/langue/LangueContexte'
import { chercherCautionnements, type EtatRecherche } from '@/lib/agences/action-cautionnement'
import type { Filtre } from '@/lib/agences/cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatRecherche = { statut: 'inactif' }

/**
 * La recherche dans le registre des cautionnements (migration 0111).
 *
 * Les noms sont chiffres avec chaque acte : c'est le serveur qui les compare,
 * par une action, et la recherche ne s'ecrit pas dans l'adresse de la page.
 * `children` : la liste de la page, que les resultats remplacent le temps de
 * la recherche.
 */
export function RechercheCautionnements({
  filtre,
  children,
}: {
  filtre: Filtre
  children: React.ReactNode
}) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn)
  const [etat, chercher, enCours] = useActionState(chercherCautionnements, ETAT_INITIAL)
  // Tenue par l'etat : la reponse de l'action ne vide pas le champ.
  const [saisie, saisir] = useState('')
  const [efface, effacer] = useState(false)
  const id = useId()
  const trouve = etat.statut === 'trouve' && !efface ? etat : null
  return (
    <>
      <form
        action={chercher}
        onSubmit={() => effacer(false)}
        role="search"
        className="border-ink/10 bg-cream/60 mb-6 grid items-end gap-4 rounded-xl border p-4 sm:grid-cols-[1fr_auto]"
      >
        <input type="hidden" name="filtre" value={filtre} />
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-semibold">
            {t.recherche.libelle}
          </label>
          <input
            id={id}
            name="q"
            type="search"
            // Le nom d'un tiers : le navigateur n'a rien a proposer ni a retenir.
            autoComplete="off"
            required
            minLength={2}
            maxLength={80}
            value={saisie}
            onChange={(e) => saisir(e.target.value)}
            className="outlined mt-2 w-full rounded-lg px-3 py-2"
          />
        </div>
        <button type="submit" disabled={enCours} className="btn btn-principal">
          {enCours ? t.recherche.enCours : t.recherche.bouton}
        </button>
        {trouve ? (
          <button
            type="button"
            className="lien-espace justify-self-start"
            onClick={() => {
              effacer(true)
              saisir('')
            }}
          >
            {t.recherche.effacer}
          </button>
        ) : null}
      </form>
      <div role="status">
        {etat.statut === 'erreur' && !enCours ? (
          <p className="message-erreur mb-6">{etat.message}</p>
        ) : null}
        {trouve ? (
          <p className="mb-4 text-sm leading-relaxed font-semibold">
            {trouve.total
              ? t.recherche.resultats(trouve.total, trouve.recherche)
              : t.recherche.aucun(trouve.recherche)}
            {trouve.total > trouve.lignes.length ? ` ${t.recherche.tronquee}` : ''}
            {trouve.complet ? '' : ` ${t.recherche.limite}`}
          </p>
        ) : null}
      </div>
      {trouve ? (
        trouve.lignes.length ? (
          <ul className="grid gap-4">
            {trouve.lignes.map((c) => (
              <CarteCautionnement key={c.id} c={c} langue={langue} />
            ))}
          </ul>
        ) : null
      ) : (
        children
      )}
    </>
  )
}
