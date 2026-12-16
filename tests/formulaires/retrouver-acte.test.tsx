// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const actions = vi.hoisted(() => ({ demanderAccesActe: vi.fn(), fermerAccesActe: vi.fn() }))
vi.mock('@/lib/signature/action-acces', () => actions)

import { FormulaireRetrouverActe } from '@/components/forms/FormulaireRetrouverActe'
import { accesActe as fr } from '@/lib/content/acces-acte'
import { accesActe as en } from '@/lib/content/en/acces-acte'

// La page « Retrouver mon acte » (0108) : une adresse, et toujours la meme reponse.
test('le garant saisit son adresse, et la reponse s annonce', async () => {
  actions.demanderAccesActe.mockResolvedValue({ message: fr.porte.resultat })
  const { utilisateur } = rendre(<FormulaireRetrouverActe />)
  const adresse = screen.getByLabelText(fr.porte.email)
  expect(adresse.getAttribute('type')).toBe('email')
  expect(adresse.getAttribute('autocomplete')).toBe('email')
  expect(adresse.hasAttribute('required')).toBe(true)
  // La meme borne que celle que l'action applique.
  expect(adresse.getAttribute('maxlength')).toBe('254')

  // Sans adresse, le navigateur retient l'envoi.
  await utilisateur.click(screen.getByRole('button', { name: fr.porte.envoyer }))
  expect(actions.demanderAccesActe).not.toHaveBeenCalled()

  await utilisateur.type(adresse, 'garant@example.invalid')
  await utilisateur.click(screen.getByRole('button', { name: fr.porte.envoyer }))
  expect(champsEnvoyes(actions.demanderAccesActe)).toEqual({
    langue: 'fr',
    email: 'garant@example.invalid',
  })
  // La reponse arrive dans une zone annoncee aux lecteurs d'ecran.
  expect((await screen.findByRole('status')).textContent).toBe(fr.porte.resultat)
})

test('une saisie qui n est pas une adresse n est pas envoyee', async () => {
  const { utilisateur } = rendre(<FormulaireRetrouverActe />)
  await utilisateur.type(screen.getByLabelText(fr.porte.email), 'pas une adresse')
  await utilisateur.click(screen.getByRole('button', { name: fr.porte.envoyer }))
  expect(actions.demanderAccesActe).not.toHaveBeenCalled()
  expect(screen.queryByRole('status')).toBeNull()
})

test('en anglais, la demande part dans la langue de la page', async () => {
  actions.demanderAccesActe.mockResolvedValue({ message: en.porte.resultat })
  const { utilisateur } = rendre(<FormulaireRetrouverActe />, 'en')
  await utilisateur.type(screen.getByLabelText(en.porte.email), 'guarantor@example.invalid')
  await utilisateur.click(screen.getByRole('button', { name: en.porte.envoyer }))
  expect(champsEnvoyes(actions.demanderAccesActe).langue).toBe('en')
  expect((await screen.findByRole('status')).textContent).toBe(en.porte.resultat)
})

test('avant toute demande, la page n annonce rien', () => {
  rendre(<FormulaireRetrouverActe />)
  expect(screen.queryByRole('status')).toBeNull()
  // La reponse ne distingue jamais une adresse connue d'une inconnue.
  expect(fr.porte.resultat.startsWith('Si un acte signé est rattaché')).toBe(true)
  expect(en.porte.resultat.startsWith('If a signed deed is attached')).toBe(true)
})
