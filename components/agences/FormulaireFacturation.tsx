'use client'
import { useActionState, useId } from 'react'
import { enregistrerFacturation, type EtatCoordonnees } from '@/lib/paiement/action-facturation'
import { facturation as tFr } from '@/lib/content/facturation'
import { facturation as tEn } from '@/lib/content/en/facturation'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

export type CoordonneesCourantes = {
  raison_sociale: string
  adresse: string
  code_postal: string
  ville: string
  tva: string | null
}

const champ = 'outlined bg-paper w-full min-w-0 rounded-lg px-3 py-2'

/**
 * Les mentions de l'acheteur sur les factures de l'agence. Un refus rend la
 * saisie telle quelle : personne ne retape une adresse pour une faute de
 * frappe dans le code postal.
 */
export function FormulaireFacturation({
  courantes,
  siren,
}: {
  courantes: CoordonneesCourantes | null
  siren: string | null
}) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).mensuel.coordonnees
  const [etat, envoyer, attente] = useActionState(enregistrerFacturation, {
    statut: 'inactif',
  } as EtatCoordonnees)
  const id = useId()
  const saisie = etat.statut === 'erreur' ? etat.valeurs : null
  const valeurs = {
    raison: saisie?.raison ?? courantes?.raison_sociale ?? '',
    adresse: saisie?.adresse ?? courantes?.adresse ?? '',
    codePostal: saisie?.codePostal ?? courantes?.code_postal ?? '',
    ville: saisie?.ville ?? courantes?.ville ?? '',
    tva: saisie?.tva ?? courantes?.tva ?? '',
  }
  // `key` change a chaque reponse du serveur : les champs non controles
  // reprennent alors la saisie rendue, ou les coordonnees enregistrees.
  const cle = JSON.stringify([etat.statut, valeurs])
  return (
    <form key={cle} action={envoyer} className="grid min-w-0 gap-4">
      <div>
        <label htmlFor={`${id}-raison`} className="mb-1 block font-semibold">
          {t.raison}
        </label>
        <input
          id={`${id}-raison`}
          name="raison"
          required
          minLength={2}
          maxLength={160}
          autoComplete="organization"
          defaultValue={valeurs.raison}
          disabled={attente}
          className={champ}
        />
      </div>
      <div>
        <label htmlFor={`${id}-adresse`} className="mb-1 block font-semibold">
          {t.adresse}
        </label>
        <input
          id={`${id}-adresse`}
          name="adresse"
          required
          minLength={3}
          maxLength={200}
          autoComplete="street-address"
          defaultValue={valeurs.adresse}
          disabled={attente}
          className={champ}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <div>
          <label htmlFor={`${id}-code`} className="mb-1 block font-semibold">
            {t.codePostal}
          </label>
          <input
            id={`${id}-code`}
            name="codePostal"
            required
            inputMode="numeric"
            pattern="[0-9]{5}"
            maxLength={5}
            autoComplete="postal-code"
            defaultValue={valeurs.codePostal}
            disabled={attente}
            className={champ}
          />
        </div>
        <div>
          <label htmlFor={`${id}-ville`} className="mb-1 block font-semibold">
            {t.ville}
          </label>
          <input
            id={`${id}-ville`}
            name="ville"
            required
            maxLength={100}
            autoComplete="address-level2"
            defaultValue={valeurs.ville}
            disabled={attente}
            className={champ}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 font-semibold">{t.siren}</p>
          <p className="py-2 tabular-nums">{siren ?? '·'}</p>
          <p className="text-muted text-sm">{t.sirenAide}</p>
        </div>
        <div>
          <label htmlFor={`${id}-tva`} className="mb-1 block font-semibold">
            {t.tva}
          </label>
          <input
            id={`${id}-tva`}
            name="tva"
            maxLength={20}
            autoComplete="off"
            defaultValue={valeurs.tva}
            disabled={attente}
            aria-describedby={`${id}-tva-aide`}
            className={champ}
          />
          <p id={`${id}-tva-aide`} className="text-muted mt-1 text-sm">
            {t.tvaAide}
          </p>
        </div>
      </div>
      <button disabled={attente} className="btn btn-principal justify-self-start">
        {t.enregistrer}
      </button>
      {!attente && etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {t.erreurs[etat.code] ?? t.erreurs.indisponible}
        </p>
      ) : !attente && etat.statut === 'enregistre' ? (
        <p role="status" className="message-succes">
          {t.enregistrees}
        </p>
      ) : null}
    </form>
  )
}
