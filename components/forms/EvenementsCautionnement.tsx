'use client'

import Link from 'next/link'
import { useActionState, useId, useState } from 'react'

import { useSaisieRendue } from './saisie-rendue'

import { useLangue } from '@/components/langue/LangueContexte'
import {
  annulerEvenement,
  noterEvenement,
  type EtatEvenement,
} from '@/lib/agences/action-cautionnement'
import type { Cautionnement } from '@/lib/agences/cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir, locale } from '@/lib/i18n'

const ETAT_INITIAL: EtatEvenement = { statut: 'inactif' }

function Message({ etat }: { etat: EtatEvenement }) {
  return (
    <div role="status">
      {etat.statut === 'inactif' ? null : (
        <p className={etat.statut === 'succes' ? 'message-succes mt-3' : 'message-erreur mt-3'}>
          {etat.message}
        </p>
      )}
    </div>
  )
}

/**
 * Ce que l'agence note sur un cautionnement (migration 0111) : une
 * resiliation recue du garant, la fin du bail. Un evenement en vigueur par
 * nature ; pour le corriger, l'agence l'annule puis le note a nouveau.
 *
 * Le conge du colocataire garanti et l'arrivee de son remplacant (0113) se
 * lisent ici, mais se notent et s'annulent depuis la fiche de la colocation :
 * ils valent pour tous les actes du colocataire a la fois.
 *
 * `signeLe` et `aujourdHui` : des jours de Paris, donnes par le serveur, pour
 * borner les dates comme la base les bornera.
 */
export function EvenementsCautionnement({
  acte,
  evenements,
  colocationId = null,
  duree,
  signeLe,
  aujourdHui,
}: {
  acte: string
  evenements: Cautionnement['evenements']
  colocationId?: string | null
  duree: Cautionnement['duree']
  signeLe: string
  aujourdHui: string
}) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).acte
  const [resiliation, noterResiliation, envoiResiliation] = useActionState(
    noterEvenement,
    ETAT_INITIAL,
  )
  const [finBail, noterFinBail, envoiFinBail] = useActionState(noterEvenement, ETAT_INITIAL)
  const [annulation, annuler, envoiAnnulation] = useActionState(annulerEvenement, ETAT_INITIAL)
  const saisieResiliation = useSaisieRendue(resiliation, resiliation.statut === 'erreur')
  const saisieFinBail = useSaisieRendue(finBail, finBail.statut === 'erreur')
  // Trois formulaires, un seul message : celui du dernier envoi. Sans cela,
  // « C'est note » resterait affiche sous un evenement annule depuis.
  const [dernier, retenir] = useState<'resiliation' | 'fin_bail' | 'annulation' | null>(null)
  const message = (source: typeof dernier, etat: EtatEvenement) => (
    <Message etat={dernier === source ? etat : ETAT_INITIAL} />
  )
  const id = useId()
  const jour = (j: string) =>
    new Date(`${j}T00:00:00Z`).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
  const note = (nature: 'resiliation' | 'fin_bail') => evenements.some((e) => e.nature === nature)
  const enMots = (e: Cautionnement['evenements'][number]) =>
    e.nature === 'conge'
      ? t.conge(jour(e.effet_le))
      : e.nature === 'remplacement'
        ? t.remplacement(jour(e.effet_le))
        : e.nature === 'resiliation' && e.recu_le
          ? t.resiliation(jour(e.recu_le), jour(e.effet_le))
          : t.finBail(jour(e.effet_le))
  const champ = 'border-ink bg-paper mt-2 block w-full rounded-xl border-2 px-4 py-3 font-normal'
  return (
    <>
      <h3 className="mt-6 text-sm font-bold">{t.evenements}</h3>
      {evenements.length ? (
        <ul className="mt-3 grid gap-3">
          {evenements.map((e) => (
            <li
              key={e.id}
              className="border-ink/15 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border px-4 py-2 text-sm leading-relaxed"
            >
              <span className="font-semibold">{enMots(e)}</span>
              {e.nature === 'conge' || e.nature === 'remplacement' ? (
                <span className="text-muted">
                  {t.depuisColocation}
                  {colocationId ? (
                    <>
                      {'. '}
                      <Link className="lien-espace" href={`/espace/colocations/${colocationId}`}>
                        {t.voirColocation}
                      </Link>
                    </>
                  ) : null}
                </span>
              ) : (
                <form action={annuler} onSubmit={() => retenir('annulation')}>
                  <input type="hidden" name="acte" value={acte} />
                  <input type="hidden" name="evenement" value={e.id} />
                  <button type="submit" className="lien-espace" disabled={envoiAnnulation}>
                    {envoiAnnulation ? t.annulation : t.annuler}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted mt-2 text-sm leading-relaxed">{t.aucunEvenement}</p>
      )}
      {message('annulation', annulation)}

      <h3 className="mt-6 text-sm font-bold">{t.noter.titre}</h3>
      <div className="mt-3 grid gap-6 sm:grid-cols-2">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">{t.noter.finBail.titre}</h4>
          <p className="text-muted mt-1 text-sm leading-relaxed">{t.noter.finBail.aide}</p>
          {note('fin_bail') ? (
            <p className="text-muted mt-2 text-sm leading-relaxed">{t.noter.dejaNote}</p>
          ) : (
            <form
              action={noterFinBail}
              onSubmit={(e) => {
                retenir('fin_bail')
                saisieFinBail(e)
              }}
              className="mt-3 grid gap-3"
            >
              <input type="hidden" name="acte" value={acte} />
              <input type="hidden" name="nature" value="fin_bail" />
              <label htmlFor={`${id}-fin`} className="text-sm font-semibold">
                {t.noter.finBail.effet}
                <input
                  id={`${id}-fin`}
                  className={champ}
                  type="date"
                  name="effet"
                  required
                  min={signeLe}
                  disabled={envoiFinBail}
                />
              </label>
              <button type="submit" className="btn btn-principal" disabled={envoiFinBail}>
                {envoiFinBail ? t.noter.envoi : t.noter.finBail.bouton}
              </button>
            </form>
          )}
          {message('fin_bail', finBail)}
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">{t.noter.resiliation.titre}</h4>
          {duree === 'determinee' ? (
            <p className="text-muted mt-1 text-sm leading-relaxed">
              {t.noter.resiliation.determinee}
            </p>
          ) : (
            <>
              <p className="text-muted mt-1 text-sm leading-relaxed">{t.noter.resiliation.aide}</p>
              {note('resiliation') ? (
                <p className="text-muted mt-2 text-sm leading-relaxed">{t.noter.dejaNote}</p>
              ) : (
                <form
                  action={noterResiliation}
                  onSubmit={(e) => {
                    retenir('resiliation')
                    saisieResiliation(e)
                  }}
                  className="mt-3 grid gap-3"
                >
                  <input type="hidden" name="acte" value={acte} />
                  <input type="hidden" name="nature" value="resiliation" />
                  <label htmlFor={`${id}-recu`} className="text-sm font-semibold">
                    {t.noter.resiliation.recu}
                    <input
                      id={`${id}-recu`}
                      className={champ}
                      type="date"
                      name="recu"
                      required
                      min={signeLe}
                      max={aujourdHui}
                      disabled={envoiResiliation}
                    />
                  </label>
                  <label htmlFor={`${id}-effet`} className="text-sm font-semibold">
                    {t.noter.resiliation.effet}
                    <input
                      id={`${id}-effet`}
                      className={champ}
                      type="date"
                      name="effet"
                      required
                      min={signeLe}
                      disabled={envoiResiliation}
                    />
                  </label>
                  <button type="submit" className="btn btn-principal" disabled={envoiResiliation}>
                    {envoiResiliation ? t.noter.envoi : t.noter.resiliation.bouton}
                  </button>
                </form>
              )}
              {message('resiliation', resiliation)}
            </>
          )}
        </div>
      </div>
    </>
  )
}
