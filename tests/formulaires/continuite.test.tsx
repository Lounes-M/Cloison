// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const actions = vi.hoisted(() => ({ retrouverMonDossier: vi.fn(), rattacherMonDossier: vi.fn() }))
vi.mock('@/lib/locataire/action-continuite', () => actions)

import { FormulaireContinuite } from '@/components/forms/FormulaireContinuite'
import { continuite } from '@/lib/content/continuite'
import { continuite as continuiteEn } from '@/lib/content/en/continuite'

test('retrouver son dossier exige une adresse valide et une reference', async () => {
  actions.retrouverMonDossier.mockResolvedValue({ message: 'Si ce dossier existe, un lien part.' })
  const { utilisateur } = rendre(<FormulaireContinuite mode="retrouver" />)
  const courriel = screen.getByLabelText(continuite.email)
  const reference = screen.getByLabelText(continuite.reference)
  expect(courriel.getAttribute('type')).toBe('email')
  expect(courriel.getAttribute('maxlength')).toBe('180')
  expect(reference.getAttribute('maxlength')).toBe('100')

  await utilisateur.type(courriel, 'l@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: continuite.envoyer }))
  expect(actions.retrouverMonDossier).not.toHaveBeenCalled()

  await utilisateur.type(reference, 'CL-2026-0042')
  await utilisateur.click(screen.getByRole('button', { name: continuite.envoyer }))
  expect(champsEnvoyes(actions.retrouverMonDossier)).toEqual({
    langue: 'fr',
    dossier: '',
    email: 'l@exemple.fr',
    reference: 'CL-2026-0042',
  })
  expect(actions.rattacherMonDossier).not.toHaveBeenCalled()
  expect((await screen.findByRole('status')).textContent).toBe(
    'Si ce dossier existe, un lien part.',
  )
})

test("transmettre a une agence exige son domaine et l'accord du locataire", async () => {
  actions.rattacherMonDossier.mockResolvedValue({ message: 'Dossier transmis.' })
  const { utilisateur } = rendre(<FormulaireContinuite mode="agence" dossierId="d1" />)
  const domaine = screen.getByLabelText(continuite.domaine)
  expect(domaine.hasAttribute('required')).toBe(true)
  expect(domaine.getAttribute('maxlength')).toBe('180')
  expect(screen.getByText(continuite.aide)).toBeDefined()

  await utilisateur.type(domaine, 'agence.example')
  await utilisateur.click(screen.getByRole('button', { name: continuite.transmettre }))
  expect(actions.rattacherMonDossier).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(continuite.consentement))
  await utilisateur.click(screen.getByRole('button', { name: continuite.transmettre }))
  expect(champsEnvoyes(actions.rattacherMonDossier)).toEqual({
    langue: 'fr',
    dossier: 'd1',
    domaine: 'agence.example',
    accord: 'on',
  })
  expect((await screen.findByRole('status')).textContent).toBe('Dossier transmis.')
})

test("un dossier deja regle ne parle plus de paiement, et la langue imposee l'emporte", () => {
  rendre(<FormulaireContinuite mode="agence" dossierId="d1" regle langue="en" />)
  expect(screen.getByText(continuiteEn.aideRegle)).toBeDefined()
  expect(screen.queryByText(continuiteEn.aide)).toBeNull()
  expect(document.querySelector<HTMLInputElement>('input[name="langue"]')?.value).toBe('en')
})
