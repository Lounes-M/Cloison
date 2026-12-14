'use client'
import { useActionState, useState } from 'react'
import {
  gererCodesRecuperation,
  utiliserCodeRecuperation,
} from '@/lib/agences/action-codes-recuperation'
import { codesRecuperation as tFr } from '@/lib/content/codes-recuperation'
import { codesRecuperation as tEn } from '@/lib/content/en/codes-recuperation'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

/**
 * Creation ou remplacement du jeu de codes, dans les reglages. Les codes ne
 * vivent que dans l'etat de ce composant : les masquer le demonte, et aucune
 * page ne sait les relire.
 */
export function FormulaireCodesRecuperation({
  existant,
  statut,
}: {
  existant: boolean
  statut: string
}) {
  const t = choisir(useLangue(), tFr, tEn)
  const [masques, setMasques] = useState(false)
  return masques ? (
    <p role="status" className="retour-formulaire retour-formulaire-succes">
      {t.masques}
    </p>
  ) : (
    <CreationCodes existant={existant} statut={statut} masquer={() => setMasques(true)} />
  )
}

function CreationCodes({
  existant,
  statut,
  masquer,
}: {
  existant: boolean
  statut: string
  masquer: () => void
}) {
  const t = choisir(useLangue(), tFr, tEn)
  const [etat, action, pending] = useActionState(gererCodesRecuperation, {})
  function telecharger() {
    if (!etat.codes) return
    const url = URL.createObjectURL(
      new Blob([`${t.enteteFichier}\n\n${etat.codes.join('\n')}\n`], {
        type: 'text/plain;charset=utf-8',
      }),
    )
    const lien = document.createElement('a')
    lien.href = url
    lien.download = t.fichier
    lien.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  if (etat.codes)
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="retour-formulaire retour-formulaire-succes">
          {t.conserver}
        </p>
        <ul aria-label={t.liste} className="grid gap-2 sm:grid-cols-2">
          {etat.codes.map((code) => (
            <li key={code} className="outlined rounded-lg p-3 font-mono break-all">
              {code}
            </li>
          ))}
        </ul>
        <button type="button" onClick={telecharger} className="btn btn-secondaire self-start">
          {t.telecharger}
        </button>
        <button type="button" onClick={masquer} className="lien-espace self-start">
          {t.masquer}
        </button>
      </div>
    )
  return (
    <form action={action} className="flex flex-col gap-4">
      {/* Le decompte lu au chargement ne vaut plus une fois un jeu remis. */}
      <p className="font-bold">{statut}</p>
      {existant ? (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="accord" required disabled={pending} className="mt-1" />
          <span>{t.confirmer}</span>
        </label>
      ) : null}
      <button disabled={pending} className="btn btn-principal self-start">
        {pending ? t.attente : existant ? t.remplacer : t.creer}
      </button>
      {etat.erreur ? (
        <p role="alert" className="retour-formulaire retour-formulaire-erreur">
          {etat.erreur}
        </p>
      ) : null}
    </form>
  )
}

/** A la connexion, sous le code de l'application : la sortie de secours. */
export function ConnexionCodeRecuperation() {
  const t = choisir(useLangue(), tFr, tEn)
  const [etat, action, pending] = useActionState(utiliserCodeRecuperation, {})
  return (
    <details className="panneau-espace mt-6">
      <summary className="cursor-pointer font-bold">{t.connexion.titre}</summary>
      <form action={action} className="mt-4 flex flex-col gap-4">
        <p className="text-sm leading-relaxed">{t.connexion.aide}</p>
        <label htmlFor="code-recuperation" className="text-sm font-bold">
          {t.connexion.code}
        </label>
        <input
          id="code-recuperation"
          name="code"
          aria-describedby="code-recuperation-aide"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          minLength={16}
          maxLength={40}
          required
          disabled={pending}
          className="outlined bg-paper w-full rounded-lg p-3 font-mono"
        />
        <p id="code-recuperation-aide" className="text-muted text-sm leading-relaxed">
          {t.connexion.aideCode}
        </p>
        <button disabled={pending} className="btn btn-secondaire self-start">
          {pending ? t.connexion.attente : t.connexion.valider}
        </button>
        {etat.erreur ? (
          <p role="alert" className="retour-formulaire retour-formulaire-erreur">
            {etat.erreur}
          </p>
        ) : null}
      </form>
    </details>
  )
}
