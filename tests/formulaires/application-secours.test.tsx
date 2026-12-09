// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { gererApplicationSecours } = vi.hoisted(() => ({ gererApplicationSecours: vi.fn() }))
vi.mock('@/lib/agences/action-application-secours', () => ({ gererApplicationSecours }))

import { FormulaireApplicationSecours } from '@/components/forms/FormulaireApplicationSecours'
import { applicationSecours } from '@/lib/content/application-secours'
import { securite } from '@/lib/content/securite'

test('sans facteur en preparation, un seul bouton prepare l application', async () => {
  gererApplicationSecours.mockResolvedValue({ facteur: 'f9', qr: '<svg/>', secret: 'CLE' })
  const { utilisateur } = rendre(<FormulaireApplicationSecours />)
  expect(screen.queryByLabelText(securite.code)).toBeNull()
  await utilisateur.click(screen.getByRole('button', { name: applicationSecours.ajouter }))
  expect(champsEnvoyes(gererApplicationSecours)).toEqual({ operation: 'preparer' })
  expect(await screen.findByAltText(securite.qr)).toBeDefined()
  expect(screen.getByLabelText(securite.code)).toBeDefined()
})

test('le code de verification est borne a six chiffres et decrit par son aide', () => {
  rendre(<FormulaireApplicationSecours facteur="f9" />)
  const code = screen.getByLabelText(securite.code)
  expect(code.getAttribute('pattern')).toBe('[0-9]{6}')
  expect(code.getAttribute('maxlength')).toBe('6')
  expect(code.hasAttribute('required')).toBe(true)
  expect(document.getElementById(code.getAttribute('aria-describedby')!)?.textContent).toBe(
    securite.aideCode,
  )
  // Une preparation reprise sans QR le dit plutot que d'afficher une image vide.
  expect(screen.getByText(applicationSecours.attente)).toBeDefined()
})

test("verifier exige un code bien forme ; recommencer n'en exige aucun", async () => {
  const { utilisateur } = rendre(<FormulaireApplicationSecours facteur="f9" />)
  await utilisateur.type(screen.getByLabelText(securite.code), '12')
  await utilisateur.click(screen.getByRole('button', { name: securite.verifier }))
  expect(gererApplicationSecours).not.toHaveBeenCalled()

  // jsdom ignore `formnovalidate` a l'envoi : on verifie donc l'attribut, qui
  // est ce qui laisse un vrai navigateur annuler sans code valide.
  const recommencer = screen.getByRole('button', { name: applicationSecours.recommencer })
  expect(recommencer).toHaveProperty('formNoValidate', true)
  expect(recommencer.getAttribute('value')).toBe('annuler')
  expect(screen.getByRole('button', { name: securite.verifier })).toHaveProperty(
    'formNoValidate',
    false,
  )
})

test('un code refuse s annonce, un code accepte remplace le formulaire par le succes', async () => {
  gererApplicationSecours.mockResolvedValueOnce({ facteur: 'f9', erreur: 'Code refusé.' })
  const refus = rendre(<FormulaireApplicationSecours facteur="f9" />)
  await refus.utilisateur.type(screen.getByLabelText(securite.code), '123456')
  await refus.utilisateur.click(screen.getByRole('button', { name: securite.verifier }))
  expect(champsEnvoyes(gererApplicationSecours)).toEqual({
    facteur: 'f9',
    code: '123456',
    operation: 'verifier',
  })
  expect((await screen.findByRole('alert')).textContent).toBe('Code refusé.')
  refus.unmount()

  gererApplicationSecours.mockResolvedValueOnce({ succes: true })
  const accepte = rendre(<FormulaireApplicationSecours facteur="f9" />)
  await accepte.utilisateur.type(screen.getByLabelText(securite.code), '123456')
  await accepte.utilisateur.click(screen.getByRole('button', { name: securite.verifier }))
  expect((await screen.findByRole('status')).textContent).toBe(applicationSecours.succes)
  expect(screen.queryByRole('button')).toBeNull()
})
