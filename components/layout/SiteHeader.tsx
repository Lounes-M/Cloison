import { Logo } from '@/components/brand/Logo'
import { AppelPrincipal } from '@/components/layout/AppelPrincipal'
import { BarrePublics } from '@/components/layout/BarrePublics'
import { EnteteSuivie } from '@/components/layout/EnteteSuivie'
import { MenuMobile } from '@/components/layout/MenuMobile'
import { heroAgences as agencesFr } from '@/lib/content/agences'
import { heroAgences as agencesEn } from '@/lib/content/en/agences'
import * as navEn from '@/lib/content/en/navigation'
import * as siteEn from '@/lib/content/en/site'
import * as navFr from '@/lib/content/navigation'
import { choisir, lien, type Langue } from '@/lib/i18n'
import * as siteFr from '@/lib/site'

/**
 * En-tete du site public, pose par-dessus la premiere section.
 *
 * Transparent tant que la page n'a pas defile, puis sur fond creme. Le seul
 * JavaScript pose `data-defile` (`EnteteSuivie`) ; la couleur du logo au repos
 * se regle en CSS selon la premiere section de la page (voir `.entete` dans
 * globals.css).
 *
 * Composant serveur : les textes des deux langues, le bouton et le logo sont
 * rendus au build et n'entrent pas dans le JavaScript des pages. Seuls ce qui
 * depend de l'adresse courante (page active, bascule de langue, appel
 * principal) et le menu mobile sont des composants client, et ils recoivent
 * leurs libelles en proprietes.
 */
export function SiteHeader({ langue = 'fr' }: { langue?: Langue }) {
  const { barrePublics, navigationMobile } = choisir(langue, navFr, navEn)
  const { navLinks, chrome } = choisir(langue, siteFr, siteEn)
  const liens = navLinks.map((link) => ({ href: lien(langue, link.href), label: link.label }))

  return (
    <EnteteSuivie>
      <BarrePublics langue={langue} />
      <div className="entete-fond">
        <nav
          aria-label={chrome.navigationPrincipale}
          className="gouttiere relative flex h-[var(--entete-nav)] items-center justify-between gap-3"
        >
          <Logo langue={langue} className="entete-logo text-[1.6rem] max-[479px]:text-[1.4rem]" />

          <div className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-[0.375rem] lg:flex">
            {liens.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="bg-paper text-ink hover:text-cobalt rounded-brut inline-flex items-center p-[0.625rem] text-[0.875rem] leading-[1.4] font-semibold uppercase transition-colors"
              >
                {link.label}
              </a>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <AppelPrincipal
              langue={langue}
              libelle={barrePublics.cta}
              className="hidden sm:inline-flex"
            />
            <MenuMobile
              libelleMenu={navigationMobile.menu}
              liens={liens}
              appel={{ href: lien(langue, '/demarrer'), label: barrePublics.cta }}
              appelAgences={{
                href: '#demander',
                label: choisir(langue, agencesFr, agencesEn).ancreFormulaire,
              }}
            />
          </div>
        </nav>
      </div>
    </EnteteSuivie>
  )
}
