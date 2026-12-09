// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { envoyerLienDeConnexion } = vi.hoisted(() => ({ envoyerLienDeConnexion: vi.fn() }))
vi.mock('@/lib/agences/connexion', () => ({ envoyerLienDeConnexion }))

import { FormulaireConnexion } from '@/components/forms/FormulaireConnexion'
import { connexion } from '@/lib/content/connexion'
import * as en from '@/lib/content/en/formulaires'

test('le champ est une adresse obligatoire, reliee a son libelle et a son aide', () => {
  rendre(<FormulaireConnexion />)
  const champ = screen.getByLabelText(connexion.email)
  expect(champ.getAttribute('type')).toBe('email')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('autocomplete')).toBe('email')
  const aide = document.getElementById(champ.getAttribute('aria-describedby')!)
  expect(aide?.textContent).toBe(connexion.aide)
})

test("l'envoi transmet l'adresse saisie et la langue a l'action", async () => {
  envoyerLienDeConnexion.mockResolvedValue({ statut: 'envoye' })
  const { utilisateur } = rendre(<FormulaireConnexion langue="en" />)
  await utilisateur.type(screen.getByLabelText(en.connexion.email), 'agent@agence.example')
  await utilisateur.click(screen.getByRole('button', { name: en.connexion.recevoir }))
  expect(champsEnvoyes(envoyerLienDeConnexion)).toEqual({
    langue: 'en',
    courriel: 'agent@agence.example',
  })
})

test("le refus du serveur s'annonce et rend sa saisie a l'utilisateur", async () => {
  envoyerLienDeConnexion.mockResolvedValue({
    statut: 'erreur',
    message: 'Cette adresse ne ressemble pas a une adresse.',
    valeur: 'agent@',
  })
  const { utilisateur } = rendre(<FormulaireConnexion />)
  await utilisateur.type(screen.getByLabelText(connexion.email), 'agent@')
  await utilisateur.click(screen.getByRole('button', { name: connexion.recevoir }))
  const alerte = await screen.findByRole('alert')
  expect(alerte.textContent).toBe('Cette adresse ne ressemble pas a une adresse.')
  expect((screen.getByLabelText(connexion.email) as HTMLInputElement).value).toBe('agent@')
})

test('le succes remplace le formulaire et prend le focus', async () => {
  envoyerLienDeConnexion.mockResolvedValue({ statut: 'envoye' })
  const { utilisateur } = rendre(<FormulaireConnexion />)
  await utilisateur.type(screen.getByLabelText(connexion.email), 'agent@agence.example')
  await utilisateur.click(screen.getByRole('button', { name: connexion.recevoir }))
  const titre = await screen.findByText(connexion.succes)
  expect(screen.queryByRole('button')).toBeNull()
  expect(document.activeElement).toBe(titre.parentElement)
})

test('un lien expire se dit au-dessus du champ', () => {
  rendre(<FormulaireConnexion lienExpire />)
  expect(screen.getByText(connexion.expire)).toBeDefined()
})
