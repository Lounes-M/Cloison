import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, vi } from 'vitest'

import { FournisseurLangue } from '@/components/langue/LangueContexte'
import type { DeclarationsValidite } from '@/lib/acte/validite'
import { signature } from '@/lib/content/signature'
import type { Langue } from '@/lib/i18n'
import type { ChoixBail } from '@/lib/signature/bail-limites'

// Sans les globales de vitest, Testing Library ne demonte rien tout seul : un
// formulaire du test precedent resterait dans le document du suivant.
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/**
 * Rend un formulaire comme dans un espace : dans un vrai DOM, sous le
 * fournisseur de langue, avec un utilisateur qui clique et saisit.
 */
export function rendre(formulaire: ReactElement, langue: Langue = 'fr') {
  const utilisateur = userEvent.setup()
  const rendu = render(<FournisseurLangue langue={langue}>{formulaire}</FournisseurLangue>)
  return { utilisateur, ...rendu }
}

/** Ce que l'action a recu au dernier envoi, champ par champ. */
export function champsEnvoyes(action: { mock: { calls: unknown[][] } }) {
  const donnees = action.mock.calls.at(-1)?.[1]
  if (!(donnees instanceof FormData)) throw new Error("L'action n'a recu aucun formulaire")
  return Object.fromEntries(donnees.entries())
}

/** La valeur courante d'un champ, lue dans le DOM comme le navigateur l'enverrait. */
export function valeur(champ: Element) {
  return (champ as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value
}

/** Le bouton radio d'une declaration de validite, retrouve par son libelle. */
export function declaration<C extends keyof DeclarationsValidite>(
  question: C,
  reponse: DeclarationsValidite[C],
) {
  const libelles = signature.validite[question] as Record<string, string>
  return screen.getByRole('radio', { name: libelles[reponse] }) as HTMLInputElement
}

/** Repond aux trois questions de validite, par defaut par le cas le plus courant. */
export async function declarerValidite(
  utilisateur: ReturnType<typeof userEvent.setup>,
  reponses: Partial<DeclarationsValidite> = {},
) {
  const { bailleur = 'physique', couverture = 'aucune', locataire = 'autre' } = reponses
  await utilisateur.click(declaration('bailleur', bailleur))
  await utilisateur.click(declaration('couverture', couverture))
  await utilisateur.click(declaration('locataire', locataire))
}

/** Le bouton radio du choix du bail (0107), retrouve par son libelle. */
export function choixBail(reponse: ChoixBail) {
  return screen.getByRole('radio', { name: signature.bail.choix[reponse] }) as HTMLInputElement
}

/** Dit ce qu'il en est du bail : par defaut, il sera remis plus tard. */
export async function repondreAuBail(
  utilisateur: ReturnType<typeof userEvent.setup>,
  reponse: ChoixBail = 'plus_tard',
) {
  await utilisateur.click(choixBail(reponse))
}
