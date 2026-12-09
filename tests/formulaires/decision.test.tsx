// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { prendreLeDossier, refuserLeDossier } = vi.hoisted(() => ({
  prendreLeDossier: vi.fn(),
  refuserLeDossier: vi.fn(),
}))
vi.mock('@/lib/agences/action-dossier', () => ({ prendreLeDossier, refuserLeDossier }))

import { BoutonsDecision } from '@/components/forms/BoutonsDecision'
import { dossier } from '@/lib/content/espace'

test('une decision qui ne peut pas etre prise a ses boutons desactives', () => {
  rendre(<BoutonsDecision dossierId="d1" peutPrendre={false} peutRefuser={false} />)
  expect(screen.getByRole('button', { name: dossier.prendre })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: dossier.refuser })).toHaveProperty('disabled', true)
  expect(screen.queryByRole('checkbox')).toBeNull()
})

test('refuser demande une confirmation cochee avant de partir', async () => {
  refuserLeDossier.mockResolvedValue({ statut: 'inactif' })
  const { utilisateur } = rendre(<BoutonsDecision dossierId="d1" peutPrendre peutRefuser />)
  await utilisateur.click(screen.getByRole('button', { name: dossier.refuser }))
  expect(refuserLeDossier).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(dossier.refuserConfirmer))
  await utilisateur.click(screen.getByRole('button', { name: dossier.refuser }))
  expect(champsEnvoyes(refuserLeDossier)).toEqual({ dossier: 'd1', confirme: 'on' })
  expect(prendreLeDossier).not.toHaveBeenCalled()
})

test('prendre un dossier complet part sans case a cocher', async () => {
  prendreLeDossier.mockResolvedValue({ statut: 'inactif' })
  const { utilisateur } = rendre(<BoutonsDecision dossierId="d1" peutPrendre peutRefuser />)
  expect(screen.queryByLabelText(dossier.prendreSansActe)).toBeNull()
  await utilisateur.click(screen.getByRole('button', { name: dossier.prendre }))
  expect(champsEnvoyes(prendreLeDossier)).toEqual({ dossier: 'd1' })
  expect(refuserLeDossier).not.toHaveBeenCalled()
})

test("prendre sans acte complet exige d'en prendre acte", async () => {
  prendreLeDossier.mockResolvedValue({ statut: 'inactif' })
  const { utilisateur } = rendre(
    <BoutonsDecision dossierId="d1" peutPrendre peutRefuser acteIncomplet />,
  )
  expect(screen.getByText(dossier.acteIncomplet)).toBeDefined()
  await utilisateur.click(screen.getByRole('button', { name: dossier.prendre }))
  expect(prendreLeDossier).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(dossier.prendreSansActe))
  await utilisateur.click(screen.getByRole('button', { name: dossier.prendre }))
  expect(champsEnvoyes(prendreLeDossier)).toEqual({ dossier: 'd1', sansActe: 'on' })
})

test("le refus du serveur s'annonce, que ce soit pour prendre ou pour refuser", async () => {
  prendreLeDossier.mockResolvedValue({ statut: 'erreur', message: 'Dossier déjà décidé.' })
  const { utilisateur } = rendre(<BoutonsDecision dossierId="d1" peutPrendre peutRefuser />)
  await utilisateur.click(screen.getByRole('button', { name: dossier.prendre }))
  expect((await screen.findByRole('alert')).textContent).toBe('Dossier déjà décidé.')
})
