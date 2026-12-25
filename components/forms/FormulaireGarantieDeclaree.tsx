'use client'

import { useActionState, useEffect, useId, useRef, useState } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { candidatureComplete as texteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as texteEn } from '@/lib/content/en/candidature-complete'
import { choisir } from '@/lib/i18n'
import {
  declarerMaGarantie,
  retirerMaGarantie,
  type EtatCandidature,
} from '@/lib/locataire/action-candidature-complete'
import { ORGANISMES, type Organisme } from '@/lib/locataire/garantie-declaree'
import { cn } from '@/lib/utils'

const ETAT_INITIAL: EtatCandidature = { statut: 'inactif' }

/** La declaration en cours, date deja ecrite dans la langue de l'espace. */
export type GarantieAffichee = { organisme: Organisme; nom: string | null; declareeLe: string }

/**
 * Declarer une garantie d'organisme, ou retirer cette declaration.
 *
 * Le formulaire reste replie sous celui du garant : designer une personne est
 * le parcours courant, celui-ci est l'exception. Une fois la garantie
 * declaree, il prend la place du formulaire du garant, et il faut la retirer
 * pour designer quelqu'un.
 */
export function FormulaireGarantieDeclaree({
  dossierId,
  garantie,
  declarable,
}: {
  dossierId: string
  garantie: GarantieAffichee | null
  /** Le dossier accepte une declaration : ouvert, sans garant, hors colocation. */
  declarable: boolean
}) {
  const texte = choisir(useLangue(), texteFr, texteEn)
  const t = texte.locataire.garantie

  const [etat, declarer, enCours] = useActionState(declarerMaGarantie, ETAT_INITIAL)
  const [etatRetrait, retirer, retraitEnCours] = useActionState(retirerMaGarantie, ETAT_INITIAL)
  const [organisme, setOrganisme] = useState<Organisme>('visale')
  const idNom = useId()
  const zone = useRef<HTMLFieldSetElement>(null)

  // React remet le formulaire a ses valeurs par defaut des que l'action a
  // repondu : elles suivent donc le choix, pour qu'un refus ne le defasse pas.
  useEffect(() => {
    zone.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((radio) => {
      radio.defaultChecked = radio.checked
    })
  }, [organisme])

  if (garantie) {
    return (
      <>
        {etat.statut === 'fait' ? (
          <p role="status" className="message-succes mb-4">
            {t.succes}
          </p>
        ) : null}
        {etatRetrait.statut === 'erreur' ? (
          <p role="alert" className="message-erreur mb-4">
            {etatRetrait.message}
          </p>
        ) : null}
        <p className="text-[15px] leading-relaxed font-semibold">
          {garantie.organisme === 'visale' || !garantie.nom
            ? t.declaree.visale(garantie.declareeLe)
            : t.declaree.autre(garantie.nom, garantie.declareeLe)}
        </p>
        <p className="mt-2 text-[14px] leading-relaxed font-medium">{t.suite}</p>
        {garantie.organisme === 'visale' ? (
          <p className="mt-2 text-[14px] leading-relaxed font-medium">
            {t.visale.texte}{' '}
            <a
              href={t.visale.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-cobalt inline-flex min-h-[44px] items-center font-bold underline underline-offset-4"
            >
              {t.visale.libelle}
              <span className="sr-only"> ({texte.nouvelOnglet})</span>
            </a>
          </p>
        ) : null}
        <form action={retirer} className="mt-5">
          <input type="hidden" name="dossier" value={dossierId} />
          <p className="text-muted mb-3 text-[13px] leading-relaxed font-medium">{t.retraitAide}</p>
          <button type="submit" disabled={retraitEnCours} className="btn btn-secondaire">
            {retraitEnCours ? t.retrait : t.retirer}
          </button>
        </form>
      </>
    )
  }

  return (
    <>
      {etatRetrait.statut === 'fait' ? (
        <p role="status" className="message-succes mt-4">
          {t.retire}
        </p>
      ) : null}
      {declarable ? (
        <details className="aide-espace mt-6">
          <summary>{t.ouvrir}</summary>
          <p className="text-[14px] leading-relaxed font-medium">{t.aide}</p>
          <p className="text-muted mt-2 mb-4 text-[13px] leading-relaxed font-medium">{t.limite}</p>
          <form action={declarer} noValidate className="flex flex-col gap-4">
            <input type="hidden" name="dossier" value={dossierId} />
            {etat.statut === 'erreur' ? (
              <p role="alert" className="message-erreur">
                {etat.message}
              </p>
            ) : null}
            <fieldset ref={zone} className="flex flex-col gap-2">
              <legend className="mb-2 text-[14px] font-bold">{t.legende}</legend>
              {ORGANISMES.map((valeur) => (
                <label
                  key={valeur}
                  className="flex min-h-[44px] cursor-pointer items-center gap-3 text-[14px] font-medium"
                >
                  <input
                    type="radio"
                    name="organisme"
                    value={valeur}
                    checked={valeur === organisme}
                    onChange={() => setOrganisme(valeur)}
                    className="accent-cobalt size-4 shrink-0"
                  />
                  <span>{t.organismes[valeur]}</span>
                </label>
              ))}
            </fieldset>
            {organisme === 'autre' ? (
              <div>
                <label htmlFor={idNom} className="mb-2 block text-[14px] font-bold">
                  {t.nom}
                </label>
                <input
                  id={idNom}
                  name="nom"
                  type="text"
                  autoComplete="off"
                  required
                  maxLength={60}
                  defaultValue={etat.statut === 'erreur' ? (etat.valeur ?? '') : ''}
                  aria-invalid={
                    etat.statut === 'erreur' && etat.valeur !== undefined ? true : undefined
                  }
                  aria-describedby={`${idNom}-aide`}
                  className={cn(
                    'border-ink bg-paper w-full rounded-xl border-2 px-4 py-3 text-[15px] font-medium',
                    'placeholder:text-muted placeholder:font-normal',
                  )}
                />
                <p
                  id={`${idNom}-aide`}
                  className="text-muted mt-2 text-[13px] leading-relaxed font-medium"
                >
                  {t.nomAide}
                </p>
              </div>
            ) : null}
            <button type="submit" disabled={enCours} className="btn btn-secondaire self-start">
              {enCours ? t.envoi : t.bouton}
            </button>
          </form>
        </details>
      ) : null}
    </>
  )
}
