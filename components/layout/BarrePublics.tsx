import { LanguesPubliques, LienCourant } from '@/components/layout/LienCourant'
import * as navEn from '@/lib/content/en/navigation'
import * as siteEn from '@/lib/content/en/site'
import * as navFr from '@/lib/content/navigation'
import { choisir, lien, type Langue } from '@/lib/i18n'
import { joindre } from '@/lib/classes'
import * as siteFr from '@/lib/site'

/**
 * La barre verte au-dessus de l'en-tete : a gauche les publics du site, la
 * page courante en pastille ; a droite la bascule de langue et l'acces au
 * compte agence.
 *
 * Composant serveur. La pastille de la page courante est du CSS pose sur
 * `aria-current`, que `LienCourant` calcule dans le navigateur.
 */
export function BarrePublics({ langue = 'fr' }: { langue?: Langue }) {
  const { barrePublics } = choisir(langue, navFr, navEn)
  const { chrome } = choisir(langue, siteFr, siteEn)
  return (
    <div className="bg-cobalt text-white">
      <div className="flex h-[var(--entete-barre)] items-center justify-between gap-4 px-[1.7rem] text-[1rem] max-[479px]:gap-2 max-[479px]:px-4">
        <nav aria-label={barrePublics.aria} className="flex min-w-0 items-center gap-1">
          <span className="mr-2 hidden sm:inline">{barrePublics.libelle}</span>
          {barrePublics.liens.map((entree) => (
            <LienCourant
              key={entree.href}
              href={lien(langue, entree.href)}
              exact={entree.href === '/'}
              className={joindre(
                "relative rounded-full px-[0.9rem] py-2 text-[1rem] leading-none whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:-inset-y-[10px] after:content-[''] hover:bg-white/10 max-[479px]:px-[0.7rem] max-[479px]:text-[0.875rem]",
                'aria-[current=page]:bg-white/20 aria-[current=page]:font-semibold aria-[current=page]:hover:bg-white/20',
                entree.href === '/questions' && 'hidden sm:inline',
              )}
            >
              {entree.label}
            </LienCourant>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-[1.25rem] max-[479px]:gap-0">
          <LanguesPubliques langue={langue} etiquette={chrome.langue} />
          <LienCourant
            href={lien(langue, barrePublics.connexion.href)}
            className="hidden rounded-full px-[0.9rem] py-2 leading-none whitespace-nowrap underline-offset-4 hover:underline aria-[current=page]:bg-white/20 aria-[current=page]:font-semibold aria-[current=page]:no-underline sm:inline"
          >
            {barrePublics.connexion.label}
          </LienCourant>
        </div>
      </div>
    </div>
  )
}
