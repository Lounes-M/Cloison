'use client'
import { useActionState } from 'react'
import { demanderAccesActe } from '@/lib/signature/action-acces'
import { accesActe as tFr } from '@/lib/content/acces-acte'
import { accesActe as tEn } from '@/lib/content/en/acces-acte'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

/**
 * La page « Retrouver mon acte » : une adresse, et toujours la meme reponse.
 *
 * Que l'adresse soit celle d'un garant ou non, le message est identique : la
 * page ne dit a personne qui s'est porte caution.
 */
export function FormulaireRetrouverActe() {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).porte
  const [etat, action, pending] = useActionState(demanderAccesActe, {})
  return (
    <form action={action} className="mt-6 flex flex-col gap-3">
      <input type="hidden" name="langue" value={langue} />
      <label htmlFor="email-acte" className="text-[14px] font-bold">
        {t.email}
      </label>
      <input
        className="outlined bg-paper rounded-lg p-3"
        id="email-acte"
        name="email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
      />
      <button disabled={pending} className="btn btn-principal self-start">
        {t.envoyer}
      </button>
      {etat.message ? (
        <p role="status" className="message-info">
          {etat.message}
        </p>
      ) : null}
    </form>
  )
}
