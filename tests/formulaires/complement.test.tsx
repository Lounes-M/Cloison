// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { modifierComplement } = vi.hoisted(() => ({ modifierComplement: vi.fn() }))
vi.mock('@/lib/agences/action-complement', () => ({ modifierComplement }))

import { FormulaireComplement } from '@/components/forms/FormulaireComplement'
import { complements } from '@/lib/content/complements'

const FICHIERS = [
  { id: 'p1', libelle: 'Bulletin de mars' },
  { id: 'p2', libelle: 'Bulletin de avril' },
]

test('demander un complement propose chaque motif et envoie celui choisi', async () => {
  modifierComplement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireComplement dossierId="d1" cible="c1" operation="demander" />,
  )
  const motifs = screen.getByLabelText(complements.motif) as HTMLSelectElement
  expect([...motifs.options].map((o) => o.value)).toEqual(Object.keys(complements.motifs))
  const dernier = Object.keys(complements.motifs).at(-1)!
  await utilisateur.selectOptions(motifs, dernier)
  await utilisateur.click(screen.getByRole('button', { name: complements.demander }))
  expect(champsEnvoyes(modifierComplement)).toEqual({
    dossier: 'd1',
    cible: 'c1',
    operation: 'demander',
    motif: dernier,
  })
  expect((await screen.findByRole('status')).textContent).toBe(complements.enregistre)
})

test('fournir un complement exige de choisir la piece de remplacement', async () => {
  modifierComplement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireComplement dossierId="d1" cible="c1" operation="fournir" fichiers={FICHIERS} />,
  )
  const pieces = screen.getByLabelText(complements.remplacement) as HTMLSelectElement
  expect(pieces.required).toBe(true)
  expect(pieces.value).toBe('')
  expect(pieces.options[0]).toHaveProperty('disabled', true)

  await utilisateur.click(screen.getByRole('button', { name: complements.fournir }))
  expect(modifierComplement).not.toHaveBeenCalled()

  await utilisateur.selectOptions(pieces, 'p2')
  await utilisateur.click(screen.getByRole('button', { name: complements.fournir }))
  expect(champsEnvoyes(modifierComplement)).toEqual({
    dossier: 'd1',
    cible: 'c1',
    operation: 'fournir',
    piece: 'p2',
  })
})

test.each(['valider', 'refuser'] as const)(
  '%s un complement part sans autre champ que la cible',
  async (operation) => {
    modifierComplement.mockResolvedValue({ statut: 'enregistre' })
    const { utilisateur } = rendre(
      <FormulaireComplement dossierId="d1" cible="c1" operation={operation} />,
    )
    expect(screen.queryByRole('combobox')).toBeNull()
    await utilisateur.click(screen.getByRole('button', { name: complements[operation] }))
    expect(champsEnvoyes(modifierComplement)).toEqual({ dossier: 'd1', cible: 'c1', operation })
  },
)

test("un echec s'annonce comme une alerte, sans confirmation", async () => {
  modifierComplement.mockResolvedValue({ statut: 'erreur' })
  const { utilisateur } = rendre(
    <FormulaireComplement dossierId="d1" cible="c1" operation="valider" />,
  )
  await utilisateur.click(screen.getByRole('button', { name: complements.valider }))
  expect((await screen.findByRole('alert')).textContent).toBe(complements.erreur)
  expect(screen.queryByRole('status')).toBeNull()
})
