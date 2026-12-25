'use client'

import Link from 'next/link'
import { useActionState, useId, useState } from 'react'

import { useSaisieRendue } from './saisie-rendue'

import { ChoixLangueDestinataire } from '@/components/langue/ChoixLangueDestinataire'
import { useLangue } from '@/components/langue/LangueContexte'
import {
  annulerDepart,
  noterDepart,
  ouvrirRemplacant,
  type EtatDepart,
  type EtatRemplacant,
} from '@/lib/agences/action-depart'
import { colocation as texteFr } from '@/lib/content/colocation'
import { colocation as texteEn } from '@/lib/content/en/colocation'
import { choisir, locale } from '@/lib/i18n'

const INACTIF: EtatDepart = { statut: 'inactif' }
const SANS_REMPLACANT: EtatRemplacant = { statut: 'inactif' }
const CHAMP =
  'border-ink bg-paper mt-2 block w-full rounded-xl border-2 px-4 py-3 text-[15px] font-medium placeholder:text-muted placeholder:font-normal disabled:opacity-50'

/** Ce que la fiche d'une colocation sait du depart d'un colocataire signe (0113). */
export type MembreDepart = {
  dossier: string
  /** La reference et l'adresse du colocataire, comme dans le tableau. */
  libelle: string
  garantis: number
  /** Ses actes lisibles au registre : sans acte, son depart ne se note pas. */
  actes: number
  signeLe: string | null
  congeLe: string | null
  remplaceLe: string | null
  finLe: string | null
  auPlusTard: string | null
  places: number
  remplacants: { id: string; libelle: string }[]
}

type Source = 'conge' | 'arrivee' | 'annulation' | 'remplacant'

function Membre({
  colocationId,
  m,
  solidaire,
  aujourdHui,
  dansDeuxAns,
}: {
  colocationId: string
  m: MembreDepart
  solidaire: boolean
  aujourdHui: string
  dansDeuxAns: string
}) {
  const langue = useLangue()
  const t = choisir(langue, texteFr, texteEn).departs
  const [conge, noterConge, envoiConge] = useActionState(noterDepart, INACTIF)
  const [arrivee, noterArrivee, envoiArrivee] = useActionState(noterDepart, INACTIF)
  const [annulation, annuler, envoiAnnulation] = useActionState(annulerDepart, INACTIF)
  const [remplacant, ouvrir, envoiRemplacant] = useActionState(ouvrirRemplacant, SANS_REMPLACANT)
  const saisieConge = useSaisieRendue(conge, conge.statut === 'erreur')
  const saisieArrivee = useSaisieRendue(arrivee, arrivee.statut === 'erreur')
  const saisieRemplacant = useSaisieRendue(remplacant, remplacant.statut === 'erreur')
  // Quatre formulaires, un seul message : celui du dernier envoi. Sans cela,
  // « Le depart est note » resterait affiche sous un depart annule depuis.
  const [dernier, retenir] = useState<Source | null>(null)
  const id = useId()
  const jour = (j: string) =>
    new Date(`${j}T00:00:00Z`).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })

  const etat: EtatDepart =
    dernier === 'conge'
      ? conge
      : dernier === 'arrivee'
        ? arrivee
        : dernier === 'annulation'
          ? annulation
          : INACTIF
  const ouvert = dernier === 'remplacant' ? remplacant : SANS_REMPLACANT

  const communs = (
    <>
      <input type="hidden" name="colocation" value={colocationId} />
      <input type="hidden" name="dossier" value={m.dossier} />
    </>
  )

  return (
    <li className="border-ink/15 rounded-xl border px-4 py-4">
      <h3 className="text-[15px] font-bold break-words">{m.libelle}</h3>

      {m.actes < 1 || !m.signeLe ? (
        <p className="text-muted mt-2 text-[14px] font-medium">{t.membre.sansActe}</p>
      ) : m.congeLe === null ? (
        <>
          <p className="text-muted mt-2 text-[14px] font-medium">{t.membre.aucun}</p>
          <form
            action={noterConge}
            onSubmit={(e) => {
              retenir('conge')
              saisieConge(e)
            }}
            className="mt-4 flex max-w-[360px] flex-col gap-3"
          >
            {communs}
            <input type="hidden" name="nature" value="conge" />
            <div>
              <label htmlFor={`${id}-conge`} className="block text-[14px] font-bold">
                {t.conge.libelle}
              </label>
              <input
                id={`${id}-conge`}
                className={CHAMP}
                type="date"
                name="jour"
                required
                min={m.signeLe}
                max={dansDeuxAns}
                disabled={envoiConge}
                aria-describedby={`${id}-conge-aide`}
              />
              <p id={`${id}-conge-aide`} className="text-muted mt-2 text-[13px] font-medium">
                {t.conge.aide}
              </p>
            </div>
            <button type="submit" className="btn btn-secondaire self-start" disabled={envoiConge}>
              {envoiConge ? t.envoi : t.conge.bouton}
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="mt-2 text-[14px] font-semibold">{t.membre.conge(jour(m.congeLe))}</p>
          {m.remplaceLe ? (
            <>
              <p className="mt-1 text-[14px] font-medium">{t.membre.arrivee(jour(m.remplaceLe))}</p>
              {m.finLe ? (
                <p className="mt-1 text-[14px] font-semibold">{t.membre.fin(jour(m.finLe))}</p>
              ) : null}
            </>
          ) : m.auPlusTard ? (
            <p className="mt-1 text-[14px] font-medium">
              {t.membre.auPlusTard(jour(m.auPlusTard))}
            </p>
          ) : null}
          {m.garantis > 1 ? (
            <p className="mt-2 text-[14px] font-medium">{t.membre.commun(m.garantis)}</p>
          ) : null}

          {m.remplacants.length > 0 ? (
            <div className="mt-3 text-[14px]">
              <h4 className="font-bold">{t.membre.remplacants}</h4>
              <ul className="mt-1 grid gap-1">
                {m.remplacants.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/espace/dossiers/${r.id}`}
                      className="text-cobalt inline-flex min-h-[44px] items-center font-semibold break-all underline underline-offset-2"
                    >
                      {r.libelle}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {m.places > 0 ? (
            <form
              action={ouvrir}
              onSubmit={(e) => {
                retenir('remplacant')
                saisieRemplacant(e)
              }}
              noValidate
              className="border-ink/15 mt-4 flex flex-col gap-4 border-t pt-4"
            >
              <input type="hidden" name="colocation" value={colocationId} />
              <input type="hidden" name="sortant" value={m.dossier} />
              <div>
                <h4 className="text-[14px] font-bold">{t.remplacant.titre}</h4>
                <p className="text-muted mt-1 text-[13px] font-medium">
                  {solidaire ? t.remplacant.aideEntier : t.remplacant.aidePart}
                </p>
              </div>
              <div>
                <label htmlFor={`${id}-courriel`} className="block text-[14px] font-bold">
                  {t.remplacant.courriel}
                </label>
                <input
                  id={`${id}-courriel`}
                  className={CHAMP}
                  type="email"
                  name="courriel"
                  autoComplete="off"
                  required
                  disabled={envoiRemplacant}
                  defaultValue={remplacant.statut === 'erreur' ? (remplacant.courriel ?? '') : ''}
                  placeholder="remplacant@exemple.fr"
                />
              </div>
              <ChoixLangueDestinataire
                name="langueLocataire"
                destinataire="locataire"
                disabled={envoiRemplacant}
              />
              <button
                type="submit"
                className="btn btn-principal self-start"
                disabled={envoiRemplacant}
              >
                {envoiRemplacant ? t.remplacant.envoi : t.remplacant.bouton}
              </button>
            </form>
          ) : null}

          {m.remplaceLe ? null : (
            <form
              action={noterArrivee}
              onSubmit={(e) => {
                retenir('arrivee')
                saisieArrivee(e)
              }}
              className="border-ink/15 mt-4 flex max-w-[360px] flex-col gap-3 border-t pt-4"
            >
              {communs}
              <input type="hidden" name="nature" value="remplacement" />
              <h4 className="text-[14px] font-bold">{t.arrivee.titre}</h4>
              <div>
                <label htmlFor={`${id}-arrivee`} className="block text-[14px] font-bold">
                  {t.arrivee.libelle}
                </label>
                <input
                  id={`${id}-arrivee`}
                  className={CHAMP}
                  type="date"
                  name="jour"
                  required
                  min={m.signeLe}
                  max={aujourdHui}
                  disabled={envoiArrivee}
                  aria-describedby={`${id}-arrivee-aide`}
                />
                <p id={`${id}-arrivee-aide`} className="text-muted mt-2 text-[13px] font-medium">
                  {t.arrivee.aide}
                </p>
              </div>
              <button
                type="submit"
                className="btn btn-secondaire self-start"
                disabled={envoiArrivee}
              >
                {envoiArrivee ? t.envoi : t.arrivee.bouton}
              </button>
            </form>
          )}

          <div className="border-ink/15 mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t pt-3">
            {m.remplaceLe ? (
              <form action={annuler} onSubmit={() => retenir('annulation')}>
                {communs}
                <input type="hidden" name="nature" value="remplacement" />
                <button type="submit" className="lien-espace" disabled={envoiAnnulation}>
                  {envoiAnnulation ? t.annulation : t.arrivee.annuler}
                </button>
              </form>
            ) : null}
            {/* La base refuse d'annuler un depart qu'un dossier a suivi : le bouton ne s'y propose pas. */}
            {m.remplacants.length === 0 ? (
              <form action={annuler} onSubmit={() => retenir('annulation')}>
                {communs}
                <input type="hidden" name="nature" value="conge" />
                <button type="submit" className="lien-espace" disabled={envoiAnnulation}>
                  {envoiAnnulation ? t.annulation : t.conge.annuler}
                </button>
              </form>
            ) : null}
          </div>
        </>
      )}

      <div role="status">
        {etat.statut === 'inactif' ? null : (
          <p className={etat.statut === 'succes' ? 'message-succes mt-3' : 'message-erreur mt-3'}>
            {etat.message}
          </p>
        )}
        {ouvert.statut === 'ouvert' ? (
          <p className={ouvert.rattache ? 'message-succes mt-3' : 'message-erreur mt-3'}>
            {ouvert.rattache ? t.remplacant.succes : t.remplacant.horsColocation}{' '}
            <Link
              href={`/espace/dossiers/${ouvert.dossier}`}
              className="font-bold underline underline-offset-2"
            >
              {t.remplacant.voir}
            </Link>
          </p>
        ) : ouvert.statut === 'erreur' ? (
          <p className="message-erreur mt-3">{ouvert.message}</p>
        ) : null}
      </div>
    </li>
  )
}

/**
 * Les departs d'une colocation signee (migration 0113) : pour chaque
 * colocataire signe, l'agence note la date d'effet de son conge, puis ouvre le
 * dossier de son remplacant et note le jour ou celui-ci figure au bail. La
 * fiche dit la fin de la solidarite du sortant, telle que la base la calcule.
 *
 * `aujourdHui` et `dansDeuxAns` : des jours de Paris, donnes par le serveur,
 * pour borner les dates comme la base les bornera.
 */
export function DepartsColocation({
  colocationId,
  membres,
  solidaire,
  aujourdHui,
  dansDeuxAns,
}: {
  colocationId: string
  membres: MembreDepart[]
  solidaire: boolean
  aujourdHui: string
  dansDeuxAns: string
}) {
  return (
    <ul className="mt-5 grid gap-4">
      {membres.map((m) => (
        <Membre
          key={m.dossier}
          colocationId={colocationId}
          m={m}
          solidaire={solidaire}
          aujourdHui={aujourdHui}
          dansDeuxAns={dansDeuxAns}
        />
      ))}
    </ul>
  )
}
