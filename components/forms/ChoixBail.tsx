'use client'
import { useEffect, useRef, useState } from 'react'
import { CHOIX_BAIL, type ChoixBail as Choix } from '@/lib/signature/bail-limites'
import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

/**
 * Ce que l'agence dit du bail en preparant l'acte (migration 0107).
 *
 * Elle le joint juste apres, et le garant ne valide qu'une fois le bail
 * ouvert, ou elle le remettra plus tard. La question est obligatoire : la
 * remise du bail a la caution est prescrite a peine de nullite, et l'agence
 * choisit en le sachant.
 *
 * Comme pour les declarations de validite, les valeurs par defaut suivent la
 * reponse : React remet le formulaire a ses valeurs par defaut des que
 * l'action a repondu, et un refus du serveur ne doit pas couter sa reponse a
 * l'agence.
 */
export function ChoixBail({ disabled }: { disabled: boolean }) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).bail.choix

  const [reponse, setReponse] = useState<Choix>()
  const zone = useRef<HTMLFieldSetElement>(null)

  useEffect(() => {
    zone.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((radio) => {
      radio.defaultChecked = radio.checked
    })
  }, [reponse])

  return (
    <fieldset ref={zone} disabled={disabled} className="flex min-w-0 flex-col">
      <legend className="mb-1 text-[14px] font-bold">{t.question}</legend>
      <p className="text-muted mb-1 text-sm">{t.aide}</p>
      {CHOIX_BAIL.map((valeur) => (
        <label
          key={valeur}
          className="flex min-h-[44px] cursor-pointer items-center gap-3 text-[15px] font-medium"
        >
          <input
            type="radio"
            name="bail"
            value={valeur}
            required
            checked={reponse === valeur}
            onChange={() => setReponse(valeur)}
            className="accent-cobalt size-4 shrink-0"
          />
          <span>{t[valeur]}</span>
        </label>
      ))}
    </fieldset>
  )
}
