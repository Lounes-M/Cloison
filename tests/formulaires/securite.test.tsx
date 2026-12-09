// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { verifierSecondFacteur } = vi.hoisted(() => ({ verifierSecondFacteur: vi.fn() }))
vi.mock('@/lib/agences/action-securite', () => ({ verifierSecondFacteur }))

import { FormulaireSecurite } from '@/components/forms/FormulaireSecurite'
import { securite } from '@/lib/content/securite'

test('sans facteur, un seul bouton lance la configuration', async () => {
  verifierSecondFacteur.mockResolvedValue({ facteur: 'f1', qr: '<svg/>', secret: 'CLE' })
  const { utilisateur } = rendre(<FormulaireSecurite initial={{}} />)
  expect(screen.queryByLabelText(securite.code)).toBeNull()
  await utilisateur.click(screen.getByRole('button', { name: securite.activer }))
  expect(champsEnvoyes(verifierSecondFacteur)).toEqual({ operation: 'configurer' })
  expect(await screen.findByAltText(securite.qr)).toBeDefined()
  expect(screen.getByText('CLE')).toBeDefined()
})

test('le code est borne a six chiffres par le navigateur', () => {
  rendre(<FormulaireSecurite initial={{ facteur: 'f1' }} />)
  const code = screen.getByLabelText(securite.code)
  expect(code.getAttribute('pattern')).toBe('[0-9]{6}')
  expect(code.getAttribute('maxlength')).toBe('6')
  expect(code.hasAttribute('required')).toBe(true)
  expect(code.getAttribute('autocomplete')).toBe('one-time-code')
  expect(code.getAttribute('inputmode')).toBe('numeric')
})

test("un code vide ou mal forme ne part pas vers l'action", async () => {
  const { utilisateur } = rendre(<FormulaireSecurite initial={{ facteur: 'f1' }} />)
  const bouton = screen.getByRole('button', { name: securite.verifier })
  await utilisateur.click(bouton)
  expect(verifierSecondFacteur).not.toHaveBeenCalled()
  await utilisateur.type(screen.getByLabelText(securite.code), '12ab')
  await utilisateur.click(bouton)
  expect(verifierSecondFacteur).not.toHaveBeenCalled()
})

test('six chiffres partent avec le facteur et annoncent le refus du serveur', async () => {
  verifierSecondFacteur.mockResolvedValue({ facteur: 'f1', erreur: 'Code refusé.' })
  const { utilisateur } = rendre(<FormulaireSecurite initial={{ facteur: 'f1' }} />)
  await utilisateur.type(screen.getByLabelText(securite.code), '123456')
  await utilisateur.click(screen.getByRole('button', { name: securite.verifier }))
  expect(champsEnvoyes(verifierSecondFacteur)).toEqual({
    facteur: 'f1',
    code: '123456',
    operation: 'verifier',
  })
  expect((await screen.findByRole('alert')).textContent).toBe('Code refusé.')
})

test('plusieurs applications verifiees se choisissent dans une liste', () => {
  rendre(
    <FormulaireSecurite
      initial={{ facteur: 'f2' }}
      facteurs={[
        { id: 'f1', nom: 'Application 1' },
        { id: 'f2', nom: 'Application 2' },
      ]}
    />,
  )
  const liste = screen.getByLabelText(securite.choisirFacteur) as HTMLSelectElement
  expect(liste.name).toBe('facteur')
  expect(liste.value).toBe('f2')
})
