// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const actions = vi.hoisted(() => ({ reglerGarantCommun: vi.fn(), reglerSolvabilite: vi.fn() }))
vi.mock('@/lib/agences/action-colocation', () => actions)

import {
  FormulaireGarantCommun,
  FormulaireSolvabilite,
} from '@/components/forms/ReglagesColocation'
import { colocation } from '@/lib/content/colocation'

const r = colocation.reglages
const radio = (libelle: string) => screen.getByRole('radio', { name: libelle }) as HTMLInputElement

test('hors bail solidaire, le jugement commun est dit indisponible, sans formulaire', () => {
  rendre(<FormulaireSolvabilite colocationId="c1" actuelle="individuelle" solidaire={false} />)
  expect(screen.getByText(r.communIndisponible)).toBeDefined()
  expect(document.querySelector('form')).toBeNull()
})

test('la solvabilite part de son reglage actuel et se change', async () => {
  actions.reglerSolvabilite.mockResolvedValue({ statut: 'fait' })
  const { utilisateur } = rendre(
    <FormulaireSolvabilite colocationId="c1" actuelle="commune" solidaire />,
  )
  expect(screen.getByRole('group', { name: r.solvabilite })).toBeDefined()
  expect(radio(colocation.solvabilites.commune).checked).toBe(true)
  await utilisateur.click(radio(colocation.solvabilites.individuelle))
  await utilisateur.click(screen.getByRole('button', { name: r.bouton }))
  expect(champsEnvoyes(actions.reglerSolvabilite)).toEqual({
    colocation: 'c1',
    solvabilite: 'individuelle',
  })
  expect((await screen.findByRole('status')).textContent).toBe(r.fait)
})

test("un changement de solvabilite refuse s'annonce", async () => {
  actions.reglerSolvabilite.mockResolvedValue({
    statut: 'erreur',
    message: 'Un dossier est déjà pris.',
  })
  const { utilisateur } = rendre(
    <FormulaireSolvabilite colocationId="c1" actuelle="commune" solidaire />,
  )
  await utilisateur.click(screen.getByRole('button', { name: r.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Un dossier est déjà pris.')
})

test('le garant commun se regle par dossier, de 1 a 8 colocataires, 2 par defaut', async () => {
  actions.reglerGarantCommun.mockResolvedValue({ statut: 'fait' })
  const { utilisateur } = rendre(
    <FormulaireGarantCommun
      colocationId="c1"
      dossiers={[
        { id: 'd1', libelle: 'a@exemple.fr', garantis: 1 },
        { id: 'd2', libelle: 'b@exemple.fr', garantis: 1 },
      ]}
    />,
  )
  const dossier = screen.getByLabelText(r.dossier) as HTMLSelectElement
  const garantis = screen.getByLabelText(r.garantis) as HTMLSelectElement
  expect(dossier.required).toBe(true)
  expect(garantis.required).toBe(true)
  expect([...dossier.options].map((o) => o.textContent)).toEqual(['a@exemple.fr', 'b@exemple.fr'])
  expect([...garantis.options].map((o) => o.value)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
  ])
  expect(garantis.value).toBe('2')

  await utilisateur.selectOptions(dossier, 'd2')
  await utilisateur.selectOptions(garantis, '3')
  await utilisateur.click(screen.getByRole('button', { name: r.bouton }))
  expect(champsEnvoyes(actions.reglerGarantCommun)).toEqual({
    colocation: 'c1',
    dossier: 'd2',
    garantis: '3',
  })
  expect((await screen.findByRole('status')).textContent).toBe(r.fait)
})
