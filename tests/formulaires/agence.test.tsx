// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { envoyerDemandeAgence } = vi.hoisted(() => ({ envoyerDemandeAgence: vi.fn() }))
vi.mock('@/lib/agences/action', () => ({ envoyerDemandeAgence }))

import { FormulaireAgence } from '@/components/forms/FormulaireAgence'
import { demande } from '@/lib/content/agences'
import * as en from '@/lib/content/en/formulaires'

const champ = (libelle: string) => screen.getByRole('textbox', { name: new RegExp(`^${libelle}`) })

test('nom, ville et adresse sont obligatoires et bornes ; le message est facultatif', () => {
  rendre(<FormulaireAgence />)
  for (const [libelle, longueur] of [
    [demande.nom, '120'],
    [demande.ville, '80'],
    [demande.email, '180'],
  ] as const) {
    expect(champ(libelle).hasAttribute('required')).toBe(true)
    expect(champ(libelle).getAttribute('maxlength')).toBe(longueur)
    expect(champ(libelle).getAttribute('aria-invalid')).toBe('false')
  }
  expect(champ(demande.email).getAttribute('type')).toBe('email')
  expect(champ(demande.message).hasAttribute('required')).toBe(false)
  expect(champ(demande.message).getAttribute('maxlength')).toBe('2000')
  // La deuxieme tranche de volume est proposee par defaut.
  expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).checked)).toEqual([
    false,
    true,
    false,
    false,
  ])
})

test('le piege a robots reste hors du clavier et des lecteurs d ecran', () => {
  rendre(<FormulaireAgence />)
  const piege = document.querySelector<HTMLInputElement>('input[name="siteWeb"]')!
  expect(piege.tabIndex).toBe(-1)
  expect(piege.closest('[aria-hidden="true"]')).not.toBeNull()
  expect(screen.queryByRole('textbox', { name: demande.siteWeb })).toBeNull()
})

test("l'envoi porte la saisie, la langue, le piege vide et l'horodatage d'affichage", async () => {
  envoyerDemandeAgence.mockResolvedValue({ statut: 'succes' })
  const avant = Date.now()
  const { utilisateur } = rendre(<FormulaireAgence />)
  await utilisateur.type(champ(demande.nom), 'Agence du Port')
  await utilisateur.type(champ(demande.ville), 'Lyon')
  await utilisateur.type(champ(demande.email), 'contact@agence.example')
  await utilisateur.click(screen.getAllByRole('radio')[3]!)
  await utilisateur.click(screen.getByRole('button', { name: demande.bouton }))

  const envoi = champsEnvoyes(envoyerDemandeAgence)
  expect(envoi).toMatchObject({
    langue: 'fr',
    nomAgence: 'Agence du Port',
    ville: 'Lyon',
    email: 'contact@agence.example',
    dossiersParAn: 'plus-de-200',
    message: '',
    siteWeb: '',
  })
  expect(Number(envoi['affichéÀ'])).toBeGreaterThanOrEqual(avant)

  const merci = await screen.findByText(demande.merci)
  expect(screen.queryByRole('button')).toBeNull()
  expect(document.activeElement).toBe(merci.parentElement)
})

test('chaque erreur se rattache a son champ, et la saisie revient', async () => {
  envoyerDemandeAgence.mockResolvedValue({
    statut: 'erreur',
    message: 'Deux champs sont à corriger.',
    champs: { email: 'Cette adresse est invalide.', ville: 'Indiquez votre ville.' },
    valeurs: {
      nomAgence: 'Agence du Port',
      ville: '',
      email: 'contact@',
      dossiersParAn: '50-200',
      message: 'Bonjour',
    },
  })
  const { utilisateur } = rendre(<FormulaireAgence />)
  await utilisateur.click(screen.getByRole('button', { name: demande.bouton }))

  const alerte = await screen.findByRole('alert')
  expect(alerte.textContent).toBe('Deux champs sont à corriger.')
  expect(document.activeElement).toBe(alerte)

  const courriel = champ(demande.email)
  expect(courriel.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(courriel.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Cette adresse est invalide.',
  )
  const ville = champ(demande.ville)
  expect(ville.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(ville.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Indiquez votre ville.',
  )
  // Un champ sans erreur ne pointe vers rien.
  expect(champ(demande.nom).getAttribute('aria-invalid')).toBe('false')
  expect(champ(demande.nom).hasAttribute('aria-describedby')).toBe(false)

  expect(valeur(champ(demande.nom))).toBe('Agence du Port')
  expect(valeur(courriel)).toBe('contact@')
  expect(valeur(champ(demande.message))).toBe('Bonjour')
  expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).checked)).toEqual([
    false,
    false,
    true,
    false,
  ])
})

test('en anglais, les libelles et la langue transmise suivent', async () => {
  envoyerDemandeAgence.mockResolvedValue({ statut: 'succes' })
  const { utilisateur } = rendre(<FormulaireAgence langue="en" />)
  await utilisateur.click(screen.getByRole('button', { name: en.demande.bouton }))
  expect(champsEnvoyes(envoyerDemandeAgence).langue).toBe('en')
})
