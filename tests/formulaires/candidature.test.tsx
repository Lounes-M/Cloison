// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { candidaterAuLogement } = vi.hoisted(() => ({ candidaterAuLogement: vi.fn() }))
vi.mock('@/lib/locataire/action-candidature', () => ({ candidaterAuLogement }))

import { FormulaireCandidature } from '@/components/forms/FormulaireCandidature'
import { candidature } from '@/lib/content/candidature'

const t = candidature.espace

test("le lien de l'annonce est obligatoire et borne a 300 caracteres", () => {
  rendre(<FormulaireCandidature dossierId="d1" />)
  const champ = screen.getByLabelText(t.champ)
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('maxlength')).toBe('300')
  expect(screen.getByLabelText(t.consentement).hasAttribute('required')).toBe(true)
})

test("sans accord coche, rien ne part et l'erreur se rattache a la case", async () => {
  const { utilisateur } = rendre(<FormulaireCandidature dossierId="d1" />)
  await utilisateur.type(screen.getByLabelText(t.champ), 'https://cloison.immo/a/abc')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))

  expect(candidaterAuLogement).not.toHaveBeenCalled()
  const alerte = screen.getByRole('alert')
  expect(alerte.textContent).toBe(t.accord)
  const accord = screen.getByLabelText(t.consentement)
  expect(accord.getAttribute('aria-invalid')).toBe('true')
  expect(accord.getAttribute('aria-describedby')).toBe(alerte.id)
})

test("cocher l'accord efface l'erreur et laisse partir la candidature", async () => {
  candidaterAuLogement.mockResolvedValue({ statut: 'transmis', agence: 'Agence du Port' })
  const { utilisateur } = rendre(<FormulaireCandidature dossierId="d1" />)
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(screen.getByRole('alert')).toBeDefined()

  await utilisateur.click(screen.getByLabelText(t.consentement))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByLabelText(t.consentement).hasAttribute('aria-invalid')).toBe(false)

  await utilisateur.type(screen.getByLabelText(t.champ), 'abc')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(champsEnvoyes(candidaterAuLogement)).toEqual({ dossier: 'd1', code: 'abc', accord: 'on' })
  expect((await screen.findByRole('status')).textContent).toBe(t.succes('Agence du Port'))
  expect(screen.queryByRole('button')).toBeNull()
})

test("un refus du serveur sur le code s'annonce sans accuser la case", async () => {
  candidaterAuLogement.mockResolvedValue({ statut: 'erreur', message: 'Ce lien est inconnu.' })
  const { utilisateur } = rendre(<FormulaireCandidature dossierId="d1" />)
  await utilisateur.click(screen.getByLabelText(t.consentement))
  await utilisateur.type(screen.getByLabelText(t.champ), 'abc')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Ce lien est inconnu.')
  expect(screen.getByLabelText(t.consentement).hasAttribute('aria-invalid')).toBe(false)
})

test("le refus du serveur sur l'accord se rattache a la case comme le refus local", async () => {
  candidaterAuLogement.mockResolvedValue({ statut: 'erreur', message: t.accord })
  const { utilisateur } = rendre(<FormulaireCandidature dossierId="d1" />)
  await utilisateur.click(screen.getByLabelText(t.consentement))
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  const alertes = await screen.findAllByRole('alert')
  expect(alertes.map((a) => a.textContent)).toEqual([t.accord])
  expect(screen.getByLabelText(t.consentement).getAttribute('aria-invalid')).toBe('true')
})
