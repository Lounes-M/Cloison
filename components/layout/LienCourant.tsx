'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { Route } from 'next'
import { LANGUES, cheminDansLangue, type Langue } from '@/lib/i18n'
import { joindre } from '@/lib/classes'

/**
 * Un lien de la barre des publics qui sait s'il mene a la page affichee : il
 * porte alors `aria-current="page"`, et c'est sur cet attribut que le CSS
 * pose la pastille. Le layout, rendu une fois pour toutes les pages, ne
 * connait pas l'adresse : c'est la seule raison d'etre de ce composant client.
 */
export function LienCourant({
  href,
  exact = false,
  className,
  children,
}: {
  href: Route
  /** L'accueil n'est courant que sur lui-meme, pas sur toutes les pages. */
  exact?: boolean
  className?: string
  children: React.ReactNode
}) {
  const chemin = usePathname() ?? ''
  const actif = exact ? chemin === href : chemin.startsWith(href)
  return (
    <Link href={href} aria-current={actif ? 'page' : undefined} className={className}>
      {children}
    </Link>
  )
}

/** Le nom de chaque langue dans sa propre langue, pour les lecteurs d'ecran. */
const NOMS: Record<Langue, string> = { fr: 'Français', en: 'English' }

/** La bascule de langue du site public : la meme page, dans l'autre langue. */
export function LanguesPubliques({ langue, etiquette }: { langue: Langue; etiquette: string }) {
  const chemin = usePathname() ?? '/'
  return (
    <nav aria-label={etiquette} className="flex items-center">
      {LANGUES.map((code) => (
        <Link
          key={code}
          href={cheminDansLangue(chemin, code)}
          hrefLang={code}
          lang={code}
          aria-current={code === langue ? 'true' : undefined}
          className={joindre(
            "relative rounded-full px-[0.6rem] py-2 text-[0.875rem] leading-none font-semibold uppercase transition-colors after:absolute after:inset-x-0 after:-inset-y-[10px] after:content-['']",
            // Sur telephone, la place manque : seule l'autre langue reste.
            code === langue
              ? 'bg-white/20 hover:bg-white/20 max-[479px]:hidden'
              : 'opacity-80 hover:bg-white/10 max-[479px]:opacity-100',
          )}
        >
          {code}
          <span className="sr-only">, {NOMS[code]}</span>
        </Link>
      ))}
    </nav>
  )
}
