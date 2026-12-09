// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { rendre, valeur } from './outils'

const { gererConnecteur, refresh } = vi.hoisted(() => ({
  gererConnecteur: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('@/lib/connecteurs/action', () => ({ gererConnecteur }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { FormulaireConnecteur } from '@/components/forms/FormulaireConnecteur'
import { connecteurs } from '@/lib/content/connecteurs'

const envoi = () =>
  Object.fromEntries((gererConnecteur.mock.calls.at(-1)![0] as FormData).entries())

test('creer un connecteur exige un nom borne et une confirmation', async () => {
  const { utilisateur } = rendre(<FormulaireConnecteur agence="a1" />)
  const nom = screen.getByLabelText(connecteurs.nom)
  expect(nom.hasAttribute('required')).toBe(true)
  expect(nom.getAttribute('maxlength')).toBe('80')

  await utilisateur.click(screen.getByRole('button', { name: connecteurs.creer }))
  expect(gererConnecteur).not.toHaveBeenCalled()
  await utilisateur.type(nom, 'Logiciel de gestion')
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.creer }))
  expect(gererConnecteur).not.toHaveBeenCalled()
})

test('la cle creee est montree une fois, en lecture seule, puis se ferme', async () => {
  gererConnecteur.mockResolvedValue({ ok: true, cle: 'cle-secrete-123' })
  const { utilisateur } = rendre(<FormulaireConnecteur agence="a1" />)
  await utilisateur.type(screen.getByLabelText(connecteurs.nom), 'Logiciel de gestion')
  await utilisateur.click(screen.getByLabelText(connecteurs.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.creer }))
  expect(envoi()).toEqual({
    agence: 'a1',
    operation: 'creer',
    nom: 'Logiciel de gestion',
    confirmation: 'on',
  })

  const cle = await screen.findByLabelText(connecteurs.cle)
  expect(valeur(cle)).toBe('cle-secrete-123')
  expect(cle).toHaveProperty('readOnly', true)
  expect(cle.getAttribute('autocomplete')).toBe('off')
  expect(screen.getByRole('status').textContent).toBe(connecteurs.conserver)
  // Le formulaire repart vide et la liste des connecteurs se recharge.
  expect(valeur(screen.getByLabelText(connecteurs.nom))).toBe('')
  expect(refresh).toHaveBeenCalledOnce()

  await utilisateur.click(screen.getByRole('button', { name: connecteurs.fermer }))
  expect(screen.queryByLabelText(connecteurs.cle)).toBeNull()
  expect(screen.queryByText('cle-secrete-123')).toBeNull()
})

test("la cle disparait des que l'onglet passe en arriere-plan", async () => {
  gererConnecteur.mockResolvedValue({ ok: true, cle: 'cle-secrete-123' })
  const { utilisateur } = rendre(<FormulaireConnecteur agence="a1" />)
  await utilisateur.type(screen.getByLabelText(connecteurs.nom), 'Logiciel de gestion')
  await utilisateur.click(screen.getByLabelText(connecteurs.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.creer }))
  await screen.findByLabelText(connecteurs.cle)

  const cache = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  cache.mockRestore()
  await vi.waitFor(() => expect(screen.queryByLabelText(connecteurs.cle)).toBeNull())
})

test.each([
  ['refuse', () => gererConnecteur.mockResolvedValue({ ok: false })],
  ['en panne', () => gererConnecteur.mockRejectedValue(new Error('reseau'))],
])("un envoi %s s'annonce et garde la saisie", async (_cas, preparer) => {
  preparer()
  const { utilisateur } = rendre(<FormulaireConnecteur agence="a1" />)
  await utilisateur.type(screen.getByLabelText(connecteurs.nom), 'Logiciel de gestion')
  await utilisateur.click(screen.getByLabelText(connecteurs.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.creer }))
  expect((await screen.findByRole('alert')).textContent).toBe(connecteurs.echec)
  expect(valeur(screen.getByLabelText(connecteurs.nom))).toBe('Logiciel de gestion')
  expect(refresh).not.toHaveBeenCalled()
})

test('revoquer un connecteur ne demande que la confirmation', async () => {
  gererConnecteur.mockResolvedValue({ ok: true })
  const { utilisateur } = rendre(<FormulaireConnecteur agence="a1" id="c7" />)
  expect(screen.queryByLabelText(connecteurs.nom)).toBeNull()
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.revoquer }))
  expect(gererConnecteur).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(connecteurs.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: connecteurs.revoquer }))
  expect(envoi()).toEqual({ agence: 'a1', operation: 'revoquer', id: 'c7', confirmation: 'on' })
  expect((await screen.findByRole('status')).textContent).toBe(connecteurs.succes)
})
