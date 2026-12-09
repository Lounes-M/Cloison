// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { designerSecondGarant, retirerSecondGarant } = vi.hoisted(() => ({
  designerSecondGarant: vi.fn(),
  retirerSecondGarant: vi.fn(),
}))
vi.mock('@/lib/locataire/action-second-garant', () => ({
  designerSecondGarant,
  retirerSecondGarant,
}))

import { FormulaireSecondGarant } from '@/components/forms/FormulaireSecondGarant'
import { interfaceEspace } from '@/lib/content/interface'
import { secondGarant } from '@/lib/content/locataire'

test("sans second garant, l'adresse est obligatoire et la langue se choisit", () => {
  rendre(<FormulaireSecondGarant dossierId="d1" secondActuel={null} />)
  const champ = screen.getByLabelText(secondGarant.champ)
  expect(champ.getAttribute('type')).toBe('email')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ).toHaveProperty('readOnly', false)
  expect(screen.getByLabelText(interfaceEspace.invitation.garant)).toBeDefined()
  expect(screen.queryByRole('button', { name: secondGarant.retirer })).toBeNull()
})

test('un second garant qui a commence garde son adresse : seul le renvoi reste', () => {
  rendre(<FormulaireSecondGarant dossierId="d1" secondActuel="g2@exemple.fr" />)
  const champ = screen.getByLabelText(secondGarant.champ)
  expect(champ).toHaveProperty('readOnly', true)
  expect(valeur(champ)).toBe('g2@exemple.fr')
  expect(screen.queryByLabelText(interfaceEspace.invitation.garant)).toBeNull()
  expect(screen.getByRole('button', { name: secondGarant.renvoyer })).toBeDefined()
  expect(screen.queryByRole('button', { name: secondGarant.retirer })).toBeNull()
})

test("le refus du serveur s'annonce et rend l'adresse saisie", async () => {
  designerSecondGarant.mockResolvedValue({
    statut: 'erreur',
    message: 'Cette adresse est déjà celle du premier garant.',
    valeur: 'g1@exemple.fr',
  })
  const { utilisateur } = rendre(<FormulaireSecondGarant dossierId="d1" secondActuel={null} />)
  await utilisateur.type(screen.getByLabelText(secondGarant.champ), 'g1@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: secondGarant.bouton }))
  expect(champsEnvoyes(designerSecondGarant)).toEqual({
    dossier: 'd1',
    courriel: 'g1@exemple.fr',
    langueGarant: 'fr',
  })
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Cette adresse est déjà celle du premier garant.',
  )
  expect(valeur(screen.getByLabelText(secondGarant.champ))).toBe('g1@exemple.fr')
})

test("un second garant qui n'a rien commence se retire, et le retrait se confirme", async () => {
  retirerSecondGarant.mockResolvedValue({ statut: 'retire' })
  const { utilisateur } = rendre(
    <FormulaireSecondGarant dossierId="d1" secondActuel="g2@exemple.fr" libre />,
  )
  expect(screen.getByLabelText(secondGarant.champ)).toHaveProperty('readOnly', false)
  await utilisateur.click(screen.getByRole('button', { name: secondGarant.retirer }))
  expect(champsEnvoyes(retirerSecondGarant)).toEqual({ dossier: 'd1' })
  expect(designerSecondGarant).not.toHaveBeenCalled()
  expect((await screen.findByRole('status')).textContent).toBe(secondGarant.retire)
})

test("un retrait refuse s'annonce au-dessus du formulaire", async () => {
  retirerSecondGarant.mockResolvedValue({ statut: 'erreur', message: 'Retrait impossible.' })
  const { utilisateur } = rendre(
    <FormulaireSecondGarant dossierId="d1" secondActuel="g2@exemple.fr" libre />,
  )
  await utilisateur.click(screen.getByRole('button', { name: secondGarant.retirer }))
  expect((await screen.findByRole('alert')).textContent).toBe('Retrait impossible.')
})
