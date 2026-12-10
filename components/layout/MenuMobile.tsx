'use client'

import { useRef } from 'react'
import { useSurPageAgences } from '@/components/layout/AppelSelonPage'

type LienMenu = { href: string; label: string }

/**
 * Le menu de l'en-tete public sous 1024 px. Ses libelles arrivent en
 * proprietes, deja choisis dans la bonne langue par le serveur : importer les
 * fichiers de contenu ici les enverrait en entier au navigateur.
 */
export function MenuMobile({
  libelleMenu,
  liens,
  appel,
  appelAgences,
}: {
  libelleMenu: string
  liens: readonly LienMenu[]
  /** Le dernier lien du menu, partout sauf sur la page des agences. */
  appel: LienMenu
  /** Sur la page des agences : l'ancre du formulaire de demonstration. */
  appelAgences: LienMenu
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const surAgences = useSurPageAgences()
  const dernier = surAgences ? appelAgences : appel
  const fermer = () => {
    if (menu.current) menu.current.open = false
  }
  return (
    <details
      ref={menu}
      className="lg:hidden"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu.current?.open) {
          menu.current.open = false
          menu.current.querySelector('summary')?.focus()
          event.preventDefault()
        }
      }}
    >
      <summary className="bg-paper text-ink rounded-brut flex min-h-[44px] cursor-pointer items-center px-4 text-[0.875rem] font-semibold tracking-[0.02em] uppercase">
        {libelleMenu}
      </summary>
      <div className="bg-paper rounded-brut-lg shadow-brut-lg absolute top-full right-4 left-4 mt-2 grid max-h-[70dvh] gap-1 overflow-y-auto p-3">
        {liens.map((link) => (
          <a
            key={link.href}
            href={link.href}
            onClick={fermer}
            className="hover:bg-cream rounded-brut flex min-h-[44px] items-center px-4 py-3 text-[0.875rem] font-semibold tracking-[0.02em] uppercase"
          >
            {link.label}
          </a>
        ))}
        <a
          href={dernier.href}
          onClick={fermer}
          className="bg-cobalt rounded-brut mt-2 flex min-h-[44px] items-center px-4 py-3 text-[1rem] font-semibold text-white"
        >
          {dernier.label}
        </a>
      </div>
    </details>
  )
}
