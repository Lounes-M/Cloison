// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { demanderLActivation } = vi.hoisted(() => ({ demanderLActivation: vi.fn() }))
vi.mock('@/lib/agences/action-activation', () => ({ demanderLActivation }))

import { FormulaireActivation } from '@/components/forms/FormulaireActivation'
import { activation } from '@/lib/content/espace'

test('SIREN et carte professionnelle sont obligatoires et preremplis', () => {
  rendre(<FormulaireActivation siren="123456789" cartePro="CPI 1" />)
  const siren = screen.getByLabelText(activation.siren)
  const carte = screen.getByLabelText(activation.cartePro)
  expect(siren.hasAttribute('required')).toBe(true)
  expect(siren.getAttribute('inputmode')).toBe('numeric')
  expect(carte.hasAttribute('required')).toBe(true)
  expect(valeur(siren)).toBe('123456789')
  expect(valeur(carte)).toBe('CPI 1')
})

test("le refus du serveur s'annonce et garde la saisie refusee", async () => {
  demanderLActivation.mockResolvedValue({
    statut: 'erreur',
    message: 'Un SIREN compte neuf chiffres.',
    valeurs: { siren: '12', cartePro: 'CPI 2' },
  })
  const { utilisateur } = rendre(<FormulaireActivation siren="" cartePro="" />)
  await utilisateur.type(screen.getByLabelText(activation.siren), '12')
  await utilisateur.type(screen.getByLabelText(activation.cartePro), 'CPI 2')
  await utilisateur.click(screen.getByRole('button', { name: activation.bouton }))
  expect(champsEnvoyes(demanderLActivation)).toEqual({ siren: '12', cartePro: 'CPI 2' })
  expect((await screen.findByRole('alert')).textContent).toBe('Un SIREN compte neuf chiffres.')
  expect(valeur(screen.getByLabelText(activation.siren))).toBe('12')
  expect(valeur(screen.getByLabelText(activation.cartePro))).toBe('CPI 2')
})

test('la demande acceptee remplace le formulaire par sa confirmation', async () => {
  demanderLActivation.mockResolvedValue({ statut: 'demandee' })
  const { utilisateur } = rendre(<FormulaireActivation siren="123456789" cartePro="CPI 1" />)
  await utilisateur.click(screen.getByRole('button', { name: activation.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(activation.succes)
  expect(screen.queryByRole('button')).toBeNull()
})
