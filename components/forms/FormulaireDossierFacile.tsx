'use client'

import { useActionState, useId } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { candidatureComplete as texteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as texteEn } from '@/lib/content/en/candidature-complete'
import { choisir } from '@/lib/i18n'
import {
  partagerMonDossierFacile,
  retirerMonDossierFacile,
  type EtatCandidature,
} from '@/lib/locataire/action-candidature-complete'
import type { SorteLien } from '@/lib/locataire/dossierfacile'
import { cn } from '@/lib/utils'

const ETAT_INITIAL: EtatCandidature = { statut: 'inactif' }

/** Le partage en cours, dates deja ecrites dans la langue de l'espace. */
export type PartageAffiche = {
  sorte: SorteLien
  partageLe: string
  ouvertures: number
  ouvertLe: string | null
}

/**
 * Coller le lien de son DossierFacile, le remplacer, le retirer.
 *
 * Le lien n'est jamais reaffiche : une fois partage, il est scelle, et cette
 * page n'en montre que la forme, la date et le nombre d'ouvertures par
 * l'agence. Pour le corriger, on en colle un autre.
 */
export function FormulaireDossierFacile({
  dossierId,
  partage,
  partageable,
}: {
  dossierId: string
  partage: PartageAffiche | null
  /** Le dossier accepte encore un lien : agence verifiee, dossier en cours. */
  partageable: boolean
}) {
  const texte = choisir(useLangue(), texteFr, texteEn).locataire.dossierfacile

  const [etat, partager, enCours] = useActionState(partagerMonDossierFacile, ETAT_INITIAL)
  const [etatRetrait, retirer, retraitEnCours] = useActionState(
    retirerMonDossierFacile,
    ETAT_INITIAL,
  )
  const idChamp = useId()

  const saisie = (
    <form action={partager} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="dossier" value={dossierId} />
      {etat.statut === 'erreur' ? (
        <p role="alert" className="message-erreur">
          {etat.message}
        </p>
      ) : null}
      <div>
        <label htmlFor={idChamp} className="mb-2 block text-[14px] font-bold">
          {texte.champ}
        </label>
        <input
          id={idChamp}
          name="lien"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          defaultValue={etat.statut === 'erreur' ? (etat.valeur ?? '') : ''}
          placeholder={texte.exemple}
          aria-invalid={etat.statut === 'erreur' ? true : undefined}
          aria-describedby={`${idChamp}-aide`}
          className={cn(
            'border-ink bg-paper w-full rounded-xl border-2 px-4 py-3 text-[15px] font-medium',
            'placeholder:text-muted placeholder:font-normal',
          )}
        />
        <p
          id={`${idChamp}-aide`}
          className="text-muted mt-2 text-[13px] leading-relaxed font-medium"
        >
          {texte.champAide}
        </p>
      </div>
      <button type="submit" disabled={enCours} className="btn btn-secondaire self-start">
        {enCours ? texte.envoi : partage ? texte.boutonRemplacer : texte.bouton}
      </button>
    </form>
  )

  if (!partage) {
    return (
      <>
        {etatRetrait.statut === 'fait' ? (
          <p role="status" className="message-succes mb-4">
            {texte.retire}
          </p>
        ) : null}
        {partageable ? saisie : null}
      </>
    )
  }

  const ouvertures =
    partage.ouvertures === 0 || !partage.ouvertLe
      ? texte.ouvertures.aucune
      : partage.ouvertures === 1
        ? texte.ouvertures.une(partage.ouvertLe)
        : texte.ouvertures.plusieurs(partage.ouvertures, partage.ouvertLe)

  return (
    <>
      {etat.statut === 'fait' ? (
        <p role="status" className="message-succes mb-4">
          {texte.succes}
        </p>
      ) : null}
      {etatRetrait.statut === 'erreur' ? (
        <p role="alert" className="message-erreur mb-4">
          {etatRetrait.message}
        </p>
      ) : null}
      <p className="text-[15px] leading-relaxed font-semibold">
        {texte.partage[partage.sorte](partage.partageLe)}
      </p>
      <p className="mt-1 text-[14px] leading-relaxed font-medium">{ouvertures}</p>
      {partageable ? (
        <details className="aide-espace mt-5">
          <summary>{texte.remplacer}</summary>
          {saisie}
        </details>
      ) : (
        <p className="text-muted mt-4 text-[13px] leading-relaxed font-medium">{texte.ferme}</p>
      )}
      <form action={retirer} className="mt-5">
        <input type="hidden" name="dossier" value={dossierId} />
        <p className="text-muted mb-3 text-[13px] leading-relaxed font-medium">
          {texte.retraitAide}
        </p>
        <button type="submit" disabled={retraitEnCours} className="btn btn-secondaire">
          {retraitEnCours ? texte.retrait : texte.retirer}
        </button>
      </form>
    </>
  )
}
