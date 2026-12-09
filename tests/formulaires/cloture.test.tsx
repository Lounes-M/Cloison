// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { cloreLeDossier } = vi.hoisted(() => ({ cloreLeDossier: vi.fn() }))
vi.mock('@/lib/agences/action-cloture', () => ({ cloreLeDossier }))

import { FormulaireCloture } from '@/components/forms/FormulaireCloture'
import { cloture, dossier } from '@/lib/content/espace'

test('la reference a retaper est obligatoire, nommee dans le libelle, sans correcteur', () => {
  rendre(<FormulaireCloture dossierId="d1" reference="CL-2026-0042" />)
  const champ = screen.getByLabelText(cloture.champ('CL-2026-0042'))
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('spellcheck')).toBe('false')
  expect(champ.getAttribute('autocomplete')).toBe('off')
  // Jamais preremplie : la retaper est ce qui evite le clic par megarde.
  expect((champ as HTMLInputElement).value).toBe('')
  expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(
    cloture.reserve,
  )
})

test("une reference refusee par le serveur s'annonce et laisse le formulaire", async () => {
  cloreLeDossier.mockResolvedValue({
    statut: 'erreur',
    message: 'La référence ne correspond pas.',
  })
  const { utilisateur } = rendre(<FormulaireCloture dossierId="d1" reference="CL-2026-0042" />)
  await utilisateur.type(screen.getByLabelText(cloture.champ('CL-2026-0042')), 'CL-2026-0043')
  await utilisateur.click(screen.getByRole('button', { name: cloture.bouton }))
  expect(champsEnvoyes(cloreLeDossier)).toEqual({ dossier: 'd1', reference: 'CL-2026-0043' })
  expect((await screen.findByRole('alert')).textContent).toBe('La référence ne correspond pas.')
  expect(screen.getByRole('button', { name: cloture.bouton })).toBeDefined()
})

test('la cloture reussie ne laisse que le retour a la liste', async () => {
  cloreLeDossier.mockResolvedValue({ statut: 'clos', reference: 'CL-2026-0042' })
  const { utilisateur } = rendre(<FormulaireCloture dossierId="d1" reference="CL-2026-0042" />)
  await utilisateur.type(screen.getByLabelText(cloture.champ('CL-2026-0042')), 'CL-2026-0042')
  await utilisateur.click(screen.getByRole('button', { name: cloture.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(cloture.succes('CL-2026-0042'))
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByRole('link', { name: dossier.retour }).getAttribute('href')).toBe('/espace')
})
