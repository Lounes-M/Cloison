// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const actions = vi.hoisted(() => ({ ajouterNote: vi.fn(), supprimerNote: vi.fn() }))
vi.mock('@/lib/agences/action-notes', () => actions)

import { BoutonSupprimerNote, FormulaireNote } from '@/components/forms/FormulaireNote'
import { notesDossier } from '@/lib/content/notes'

test('la note est obligatoire, bornee a la limite annoncee', () => {
  rendre(<FormulaireNote dossierId="d1" />)
  const champ = screen.getByLabelText(notesDossier.champ)
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('maxlength')).toBe(String(notesDossier.limite))
  expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(
    notesDossier.indication,
  )
})

test('une note vide ne part pas', async () => {
  const { utilisateur } = rendre(<FormulaireNote dossierId="d1" />)
  await utilisateur.click(screen.getByRole('button', { name: notesDossier.bouton }))
  expect(actions.ajouterNote).not.toHaveBeenCalled()
})

test('une note ajoutee vide le champ pour la suivante', async () => {
  actions.ajouterNote.mockResolvedValue({ statut: 'ajoutee' })
  const { utilisateur } = rendre(<FormulaireNote dossierId="d1" />)
  await utilisateur.type(screen.getByLabelText(notesDossier.champ), 'Garant rappelé ce matin.')
  await utilisateur.click(screen.getByRole('button', { name: notesDossier.bouton }))
  expect(champsEnvoyes(actions.ajouterNote)).toEqual({
    dossier: 'd1',
    texte: 'Garant rappelé ce matin.',
  })
  await waitFor(() => expect(valeur(screen.getByLabelText(notesDossier.champ))).toBe(''))
  expect(screen.queryByRole('alert')).toBeNull()
})

test("une note refusee s'annonce et son texte revient dans le champ", async () => {
  actions.ajouterNote.mockResolvedValue({
    statut: 'erreur',
    message: 'La note n’a pas pu être enregistrée.',
    valeur: 'Garant rappelé ce matin.',
  })
  const { utilisateur } = rendre(<FormulaireNote dossierId="d1" />)
  await utilisateur.type(screen.getByLabelText(notesDossier.champ), 'Garant rappelé ce matin.')
  await utilisateur.click(screen.getByRole('button', { name: notesDossier.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'La note n’a pas pu être enregistrée.',
  )
  expect(valeur(screen.getByLabelText(notesDossier.champ))).toBe('Garant rappelé ce matin.')
})

test('supprimer une note nomme sa date pour un lecteur d ecran et annonce le refus', async () => {
  actions.supprimerNote.mockResolvedValue({ statut: 'erreur', message: 'Note introuvable.' })
  const { utilisateur } = rendre(
    <BoutonSupprimerNote dossierId="d1" noteId="n1" date="9 décembre 2026" />,
  )
  await utilisateur.click(
    screen.getByRole('button', { name: notesDossier.supprimerNote('9 décembre 2026') }),
  )
  expect(champsEnvoyes(actions.supprimerNote)).toEqual({ dossier: 'd1', note: 'n1' })
  expect((await screen.findByRole('alert')).textContent).toBe('Note introuvable.')
})
