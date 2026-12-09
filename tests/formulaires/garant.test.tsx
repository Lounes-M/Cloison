// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { designerMonGarant } = vi.hoisted(() => ({ designerMonGarant: vi.fn() }))
vi.mock('@/lib/locataire/action-garant', () => ({ designerMonGarant }))

import { FormulaireGarant } from '@/components/forms/FormulaireGarant'
import { interfaceEspace } from '@/lib/content/interface'
import { espace } from '@/lib/content/locataire'

const REFUS = { statut: 'erreur', message: 'Cette adresse est invalide.', valeur: 'garant@' }

test("l'adresse du garant est obligatoire et decrite par son aide", () => {
  rendre(<FormulaireGarant dossierId="d1" garantActuel={null} />)
  const champ = screen.getByLabelText(espace.garantChamp)
  expect(champ.getAttribute('type')).toBe('email')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.hasAttribute('aria-invalid')).toBe(false)
  const aide = document.getElementById(champ.getAttribute('aria-describedby')!)
  expect(aide?.textContent).toBe(espace.garantAide)
  expect(screen.getByRole('button', { name: espace.garantBouton })).toBeDefined()
})

test("l'envoi porte le dossier, l'adresse et la langue du garant", async () => {
  designerMonGarant.mockResolvedValue({ statut: 'envoye' })
  const { utilisateur } = rendre(<FormulaireGarant dossierId="d1" garantActuel={null} />)
  await utilisateur.type(screen.getByLabelText(espace.garantChamp), 'g@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: espace.garantBouton }))
  expect(champsEnvoyes(designerMonGarant)).toEqual({
    dossier: 'd1',
    courriel: 'g@exemple.fr',
    langueGarant: 'fr',
  })
  expect((await screen.findByRole('status')).textContent).toBe(espace.garantSucces)
})

test("le refus se rattache au champ, puis s'efface des que l'adresse est corrigee", async () => {
  designerMonGarant.mockResolvedValue(REFUS)
  const { utilisateur } = rendre(<FormulaireGarant dossierId="d1" garantActuel={null} />)
  await utilisateur.type(screen.getByLabelText(espace.garantChamp), 'garant@')
  await utilisateur.click(screen.getByRole('button', { name: espace.garantBouton }))

  const alerte = await screen.findByRole('alert')
  expect(alerte.textContent).toBe(REFUS.message)
  const champ = screen.getByLabelText(espace.garantChamp)
  expect(valeur(champ)).toBe('garant@')
  expect(champ.getAttribute('aria-invalid')).toBe('true')
  expect(champ.getAttribute('aria-describedby')?.split(' ')).toContain(alerte.id)

  await utilisateur.type(champ, 'exemple.fr')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(champ.hasAttribute('aria-invalid')).toBe(false)
})

test('un garant deja engage : adresse en lecture seule, pas de choix de langue, bouton de renvoi', () => {
  rendre(<FormulaireGarant dossierId="d1" garantActuel="g@exemple.fr" verrouille />)
  const champ = screen.getByLabelText(espace.garantChamp)
  expect(champ).toHaveProperty('readOnly', true)
  expect(valeur(champ)).toBe('g@exemple.fr')
  expect(screen.queryByLabelText(interfaceEspace.invitation.garant)).toBeNull()
  expect(screen.getByRole('button', { name: espace.garantRenvoyer })).toBeDefined()
})
