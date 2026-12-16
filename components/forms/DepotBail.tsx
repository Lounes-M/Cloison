'use client'
import { useActionState, useRef, useState } from 'react'
import {
  annoncerBail,
  cloreDepotBail,
  deposerMorceauBail,
  reserverDepotBail,
} from '@/lib/signature/actions-bail'
import { TAILLE_MAX_BAIL, TAILLE_MORCEAU_BAIL } from '@/lib/signature/bail-limites'
import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir } from '@/lib/i18n'
import { useLangue } from '@/components/langue/LangueContexte'

const hexa = (octets: ArrayBuffer) =>
  Array.from(new Uint8Array(octets), (o) => o.toString(16).padStart(2, '0')).join('')

/**
 * Le depot du bail par l'agence (migration 0107).
 *
 * Le navigateur calcule l'empreinte du PDF, puis l'envoie par morceaux de
 * 3 Mio : une action serveur n'en recoit pas davantage. Le serveur chiffre
 * chaque morceau, relit le fichier entier et recalcule son empreinte avant de
 * le declarer remis. Un envoi interrompu se reprend avec le meme fichier : la
 * reservation dit quels morceaux sont deja la.
 */
export function DepotBail({ acte }: { acte: string }) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).bail

  const champ = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const [refus, setRefus] = useState(false)
  const [occupe, setOccupe] = useState(false)

  async function deposer(evenement: React.FormEvent) {
    evenement.preventDefault()
    const fichier = champ.current?.files?.[0]
    if (!fichier || occupe) return
    const dire = (texte: string, erreur = false) => {
      setMessage(texte)
      setRefus(erreur)
    }
    if (fichier.size > TAILLE_MAX_BAIL) return dire(t.tropGros, true)
    if (fichier.size < 8) return dire(t.pdfInvalide, true)
    setOccupe(true)
    try {
      dire(t.lecture)
      const octets = new Uint8Array(await fichier.arrayBuffer())
      if (String.fromCharCode(...octets.subarray(0, 5)) !== '%PDF-')
        return dire(t.pdfInvalide, true)
      const empreinte = hexa(await crypto.subtle.digest('SHA-256', octets))
      const base = () => {
        const form = new FormData()
        form.set('acte', acte)
        return form
      }
      const demande = base()
      demande.set('empreinte', empreinte)
      demande.set('taille', String(octets.length))
      const reservation = await reserverDepotBail(demande)
      if (!reservation.ok) return dire(reservation.message, true)
      for (let rang = 0; rang < reservation.morceaux; rang++) {
        if (reservation.confirmes.includes(rang)) continue
        dire(t.envoi(rang + 1, reservation.morceaux))
        const envoi = base()
        envoi.set('bail', reservation.bail)
        envoi.set('rang', String(rang))
        envoi.set(
          'morceau',
          new Blob([octets.subarray(rang * TAILLE_MORCEAU_BAIL, (rang + 1) * TAILLE_MORCEAU_BAIL)]),
          'morceau',
        )
        const etape = await deposerMorceauBail(envoi)
        if (!etape.ok) return dire(etape.message, true)
      }
      dire(t.verification)
      const cloture = base()
      cloture.set('bail', reservation.bail)
      const fin = await cloreDepotBail(cloture)
      dire(fin.message, !fin.ok)
      if (fin.ok && champ.current) champ.current.value = ''
    } catch {
      dire(t.erreur, true)
    } finally {
      setOccupe(false)
    }
  }

  return (
    <form onSubmit={deposer} className="mt-5 grid gap-4">
      <label className="text-[14px] font-bold">
        {t.fichier}
        <input
          ref={champ}
          className="file:border-ink file:bg-paper mt-2 block w-full text-sm font-medium file:mr-3 file:cursor-pointer file:rounded-[10px] file:border-2 file:px-4 file:py-2 file:text-[14px] file:font-bold"
          type="file"
          accept="application/pdf"
          required
          disabled={occupe}
        />
      </label>
      <div>
        <button className="btn btn-secondaire" disabled={occupe}>
          {t.deposer}
        </button>
      </div>
      {/* Deux noeuds distincts : un refus s'annonce comme une alerte neuve. */}
      {refus ? (
        <p key="refus" role="alert" className="message-erreur">
          {message}
        </p>
      ) : (
        <p key="etat" role="status">
          {message}
        </p>
      )}
    </form>
  )
}

/** L'agence annonce le bail avant la validation du garant, ou y renonce. */
export function AnnonceBail({ acte, attendu }: { acte: string; attendu: boolean }) {
  const langue = useLangue()
  const t = choisir(langue, tFr, tEn).bail

  const [etat, action, attente] = useActionState(annoncerBail, { message: '' })
  return (
    <form action={action} className="mt-4 grid gap-3">
      <input type="hidden" name="acte" value={acte} />
      <input type="hidden" name="attendu" value={attendu ? 'non' : 'oui'} />
      <div>
        <button className="btn btn-secondaire" disabled={attente}>
          {attendu ? t.renoncer : t.annoncer}
        </button>
      </div>
      <p role="status">{etat.message}</p>
    </form>
  )
}
