'use client'

import { useEffect, useRef } from 'react'

/**
 * La balise `<header>` du site public et son seul JavaScript : poser
 * `data-defile` des que la page a defile, pour que le CSS passe l'en-tete sur
 * fond creme (voir `.entete` dans globals.css).
 *
 * Tout le contenu de l'en-tete arrive en `children`, deja rendu par le
 * serveur : seul ce suivi du defilement part dans le navigateur.
 */
export function EnteteSuivie({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const entete = ref.current
    if (!entete) return
    const suivre = () => {
      entete.dataset.defile = window.scrollY > 24 ? 'true' : 'false'
    }
    suivre()
    window.addEventListener('scroll', suivre, { passive: true })
    return () => window.removeEventListener('scroll', suivre)
  }, [])

  return (
    <header ref={ref} className="entete fixed inset-x-0 top-0 z-50">
      {children}
    </header>
  )
}
