'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Le lien de telechargement d'un bail remis (migration 0107).
 *
 * Un telechargement ne quitte pas la page. Chez le garant, elle est donc relue
 * peu apres le clic : il y lit que son ouverture est notee, et la consigne
 * d'ouvrir le bail avant de valider disparait d'elle-meme. Le serveur note
 * l'ouverture juste avant le premier octet : un petit bail y est en une
 * seconde, un bail de 20 Mio en quelques-unes, d'ou deux relectures.
 */
const RELECTURES = [2500, 9000]

export function LienBail({
  href,
  relire,
  children,
}: {
  href: string
  relire: boolean
  children: ReactNode
}) {
  const routeur = useRouter()
  const minuteries = useRef<ReturnType<typeof setTimeout>[]>([])
  const oublier = () => {
    for (const minuterie of minuteries.current) clearTimeout(minuterie)
    minuteries.current = []
  }
  useEffect(() => oublier, [])
  return (
    <a
      className="lien-espace w-full justify-start gap-3 py-4 text-left sm:w-auto"
      href={href}
      onClick={
        relire
          ? () => {
              oublier()
              minuteries.current = RELECTURES.map((delai) =>
                setTimeout(() => routeur.refresh(), delai),
              )
            }
          : undefined
      }
    >
      {children}
    </a>
  )
}
