'use client'
import { useEffect, useRef, useState } from 'react'
import {
  CHAMPS_VALIDITE,
  declarationsValidite,
  interdictionCautionnement,
  type DeclarationsValidite as Declarations,
} from '@/lib/acte/validite'
import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

const BAILLEURS = ['physique', 'societe_familiale', 'morale'] as const
const COUVERTURES = ['aucune', 'assurance'] as const
const LOCATAIRES = ['autre', 'etudiant_non_boursier', 'etudiant_boursier', 'apprenti'] as const

/**
 * Les trois declarations de l'agence sur la validite du cautionnement.
 *
 * La regle est celle de `lib/acte/validite.ts`, lue ici pour prevenir tout de
 * suite et relue par l'action serveur, qui seule fait foi. Une combinaison
 * interdite rend le formulaire invalide : le navigateur refuse l'envoi et
 * montre le motif, que le texte sous les questions donne aussi en clair.
 *
 * React remet le formulaire a ses valeurs par defaut des que l'action a
 * repondu, cases pilotees comprises. Les valeurs par defaut suivent donc les
 * reponses : l'ecran et l'etat du composant ne se contredisent jamais, et un
 * refus du serveur ne coute pas ses reponses a l'agence.
 */
export function DeclarationsValidite({ disabled }: { disabled: boolean }) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).validite

  const [reponses, setReponses] = useState<Partial<Declarations>>({})
  const zone = useRef<HTMLFieldSetElement>(null)

  const lu = declarationsValidite.safeParse(reponses)
  const motif = lu.success ? interdictionCautionnement(lu.data) : null
  const refus = motif ? t.refus[motif] : ''

  useEffect(() => {
    const radios = zone.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? []
    radios.forEach((radio, i) => {
      // Apres un rendu, la case cochee a l'ecran est celle de l'etat.
      radio.defaultChecked = radio.checked
      // Le motif se porte sur la premiere case : c'est elle que le navigateur montre.
      radio.setCustomValidity(i === 0 ? refus : '')
    })
  }, [reponses, refus])

  function groupe<C extends keyof Declarations>(
    cle: C,
    valeurs: readonly Declarations[C][],
    libelles: Record<Declarations[C], string> & { question: string },
  ) {
    return (
      <fieldset className="flex min-w-0 flex-col">
        <legend className="mb-1 text-[14px] font-bold">{libelles.question}</legend>
        {valeurs.map((valeur) => (
          <label
            key={valeur}
            className="flex min-h-[44px] cursor-pointer items-center gap-3 text-[15px] font-medium"
          >
            <input
              type="radio"
              name={CHAMPS_VALIDITE[cle]}
              value={valeur}
              required
              checked={reponses[cle] === valeur}
              onChange={() => setReponses((r) => ({ ...r, [cle]: valeur }))}
              className="accent-cobalt size-4 shrink-0"
            />
            <span>{libelles[valeur]}</span>
          </label>
        ))}
      </fieldset>
    )
  }

  return (
    <fieldset ref={zone} disabled={disabled} className="grid min-w-0 gap-5">
      <legend className="font-display mb-2 text-xl">{t.titre}</legend>
      <p className="text-muted text-sm">{t.aide}</p>
      {groupe('bailleur', BAILLEURS, t.bailleur)}
      {groupe('couverture', COUVERTURES, t.couverture)}
      {groupe('locataire', LOCATAIRES, t.locataire)}
      <p className="text-muted text-[13px] font-medium">{t.aideLocataire}</p>
      {refus && (
        <p role="alert" className="message-erreur">
          {refus}
        </p>
      )}
    </fieldset>
  )
}
