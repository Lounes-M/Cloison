// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { modifierCollaborateur } = vi.hoisted(() => ({ modifierCollaborateur: vi.fn() }))
vi.mock('@/lib/agences/action-collaborateur', () => ({ modifierCollaborateur }))

import { FormulaireCollaborateur } from '@/components/forms/FormulaireCollaborateur'
import { collaborateurs } from '@/lib/content/collaborateurs'

type Props = Parameters<typeof FormulaireCollaborateur>[0]
const monter = (props: Partial<Props> = {}) =>
  rendre(
    <FormulaireCollaborateur
      agence="a1"
      cible="u2"
      avant="membre"
      soi={false}
      admissible
      {...props}
    />,
  )
const operations = () =>
  [...(screen.getByLabelText(collaborateurs.action) as HTMLSelectElement).options]
    .filter((o) => o.value !== '')
    .map((o) => `${o.value}${o.disabled ? ' (desactivee)' : ''}`)

test.each([
  ['un membre admissible', { avant: 'membre' }, ['admin', 'exclure', 'mfa']],
  ['un membre non admissible', { avant: 'membre', admissible: false }, ['exclure', 'mfa']],
  ['un administrateur', { avant: 'admin' }, ['membre', 'exclure', 'mfa']],
  ['soi-meme, administrateur', { avant: 'admin', soi: true }, ['membre']],
  ['une demande en attente', { avant: 'en_attente' }, ['accepter', 'refuser']],
  [
    'une demande en attente non admissible',
    { avant: 'en_attente', admissible: false },
    ['accepter (desactivee)', 'refuser'],
  ],
  ['un exclu', { avant: 'exclu' }, ['readmettre']],
  ['un exclu non admissible', { avant: 'exclu', admissible: false }, ['readmettre (desactivee)']],
] as const)('pour %s, seules les operations permises sont proposees', (_cas, props, attendues) => {
  monter(props)
  expect(operations()).toEqual(attendues)
})

test('sans operation choisie ou sans confirmation, rien ne part', async () => {
  const { utilisateur } = monter()
  const liste = screen.getByLabelText(collaborateurs.action) as HTMLSelectElement
  expect(liste.required).toBe(true)
  expect(liste.value).toBe('')
  await utilisateur.click(screen.getByLabelText(collaborateurs.confirmer))
  await utilisateur.click(screen.getByRole('button', { name: collaborateurs.appliquer }))
  expect(modifierCollaborateur).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(collaborateurs.confirmer))
  await utilisateur.selectOptions(liste, 'exclure')
  await utilisateur.click(screen.getByRole('button', { name: collaborateurs.appliquer }))
  expect(modifierCollaborateur).not.toHaveBeenCalled()
})

test("l'operation confirmee part avec l'etat d'avant, et la reponse s'annonce", async () => {
  modifierCollaborateur.mockResolvedValue({ message: 'Collaborateur exclu.' })
  const { utilisateur } = monter()
  await utilisateur.selectOptions(screen.getByLabelText(collaborateurs.action), 'exclure')
  await utilisateur.click(screen.getByLabelText(collaborateurs.confirmer))
  await utilisateur.click(screen.getByRole('button', { name: collaborateurs.appliquer }))
  expect(champsEnvoyes(modifierCollaborateur)).toEqual({
    agence: 'a1',
    cible: 'u2',
    avant: 'membre',
    operation: 'exclure',
    confirmation: 'on',
  })
  expect((await screen.findByRole('status')).textContent).toBe('Collaborateur exclu.')
})

test('un refus du serveur est une alerte, pas un simple statut', async () => {
  modifierCollaborateur.mockResolvedValue({
    erreur: true,
    message: 'Le dernier administrateur ne peut pas être rétrogradé.',
  })
  const { utilisateur } = monter({ avant: 'admin', soi: true })
  await utilisateur.selectOptions(screen.getByLabelText(collaborateurs.action), 'membre')
  await utilisateur.click(screen.getByLabelText(collaborateurs.confirmer))
  await utilisateur.click(screen.getByRole('button', { name: collaborateurs.appliquer }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Le dernier administrateur ne peut pas être rétrogradé.',
  )
  expect(screen.queryByRole('status')).toBeNull()
})
