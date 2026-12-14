import { AppelSelonPage } from '@/components/layout/AppelSelonPage'
import { Button } from '@/components/ui/Button'
import { heroAgences as agencesFr } from '@/lib/content/agences'
import { heroAgences as agencesEn } from '@/lib/content/en/agences'
import { choisir, lien, type Langue } from '@/lib/i18n'

/**
 * Le bouton d'appel de l'en-tete et du pied de page. Partout, il invite a
 * creer un dossier ; sur la page des agences, il mene au formulaire de
 * demonstration, parce qu'une agence ne cree pas de dossier locataire.
 *
 * Les trois variantes sont rendues ici, cote serveur, et `AppelSelonPage`
 * n'en garde qu'une d'apres l'adresse : le layout ne connait pas la page, mais
 * ni `Button` ni les textes n'ont a partir dans le navigateur pour autant.
 */
export function AppelPrincipal({
  langue,
  libelle,
  className,
}: {
  langue: Langue
  /** Libelle par defaut, hors page agences. */
  libelle: string
  className?: string
}) {
  const demonstration = choisir(langue, agencesFr, agencesEn).ancreFormulaire
  return (
    <AppelSelonPage
      defaut={
        <Button href={lien(langue, '/demarrer')} tone="paper" className={className}>
          {libelle}
        </Button>
      }
      agences={
        <Button href="#demander" tone="paper" className={className}>
          {demonstration}
        </Button>
      }
      connexion={
        <Button href={`${lien(langue, '/agences')}#demander`} tone="paper" className={className}>
          {demonstration}
        </Button>
      }
    />
  )
}
