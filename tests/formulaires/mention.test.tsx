// @vitest-environment jsdom
import { screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { apposerMaMention } = vi.hoisted(() => ({ apposerMaMention: vi.fn() }))
vi.mock('@/lib/garant/action-mention', () => ({ apposerMaMention }))

import { FormulaireMention } from '@/components/forms/FormulaireMention'
import { mention } from '@/lib/content/garant'

const ACTUEL = {
  prenom: 'Camille',
  nom: 'Durand',
  adresse: '1 rue des Lilas, 69001 Lyon',
  mention: 'Je me porte caution.',
  apposeeLe: null,
}

test('les quatre champs sont obligatoires, et la mention ne propose aucun exemple', () => {
  rendre(<FormulaireMention dossierId="d1" actuel={null} solidaire version={3} />)
  for (const libelle of [mention.prenom, mention.nom, mention.adresse, mention.champ]) {
    expect(screen.getByLabelText(libelle).hasAttribute('required')).toBe(true)
  }
  // ADR 0005 : la mention est guidee, jamais fournie.
  const zone = screen.getByLabelText(mention.champ)
  expect(zone.hasAttribute('placeholder')).toBe(false)
  expect(valeur(zone)).toBe('')
})

test("la solidarite n'est demandee que pour un engagement solidaire", () => {
  const { unmount } = rendre(
    <FormulaireMention dossierId="d1" actuel={null} solidaire version={3} />,
  )
  expect(screen.getByText(mention.elements.solidarite)).toBeDefined()
  unmount()
  rendre(<FormulaireMention dossierId="d1" actuel={null} solidaire={false} version={3} />)
  expect(screen.queryByText(mention.elements.solidarite)).toBeNull()
})

test("l'envoi porte le dossier, la version des conditions et les quatre champs", async () => {
  apposerMaMention.mockResolvedValue({ statut: 'apposee' })
  const { utilisateur } = rendre(
    <FormulaireMention dossierId="d1" actuel={ACTUEL} solidaire version={3} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: mention.bouton }))
  expect(champsEnvoyes(apposerMaMention)).toEqual({
    dossier: 'd1',
    versionConditions: '3',
    prenom: ACTUEL.prenom,
    nom: ACTUEL.nom,
    adresse: ACTUEL.adresse,
    mention: ACTUEL.mention,
  })
  expect((await screen.findByRole('status')).textContent).toBe(mention.succes)
  expect(screen.queryByRole('button')).toBeNull()
})

test('le refus nomme chaque element manquant et garde ce que le garant a ecrit', async () => {
  apposerMaMention.mockResolvedValue({
    statut: 'erreur',
    message: 'Votre mention est incomplète.',
    manques: ['montant', 'solidarite'],
    valeurs: { prenom: 'Cam', nom: 'Du', adresse: '2 rue', mention: 'Texte saisi' },
  })
  const { utilisateur } = rendre(
    <FormulaireMention dossierId="d1" actuel={ACTUEL} solidaire version={3} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: mention.bouton }))

  const alerte = await screen.findByRole('alert')
  expect(within(alerte).getByText('Votre mention est incomplète.')).toBeDefined()
  expect(
    within(alerte)
      .getAllByRole('listitem')
      .map((li) => li.textContent),
  ).toEqual([mention.manques.montant, mention.manques.solidarite])
  // La saisie refusee l'emporte sur la mention deja enregistree.
  expect(valeur(screen.getByLabelText(mention.champ))).toBe('Texte saisi')
  expect(valeur(screen.getByLabelText(mention.prenom))).toBe('Cam')
  expect(valeur(screen.getByLabelText(mention.adresse))).toBe('2 rue')
})

test('une mention deja apposee se corrige, elle ne se reecrit pas en silence', () => {
  rendre(
    <FormulaireMention
      dossierId="d1"
      actuel={{ ...ACTUEL, apposeeLe: '2026-12-01T10:00:00Z' }}
      solidaire
      version={3}
    />,
  )
  expect(screen.getByRole('button', { name: mention.corriger })).toBeDefined()
})
