// @vitest-environment jsdom
import { screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const { attribuerPlusieurs } = vi.hoisted(() => ({ attribuerPlusieurs: vi.fn() }))
vi.mock('@/lib/agences/action-attributions', () => ({ attribuerPlusieurs }))

import { FormulaireAttributions } from '@/components/forms/FormulaireAttributions'
import { FournisseurLangue } from '@/components/langue/LangueContexte'
import { pilotage } from '@/lib/content/pilotage'

const dossiers = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `d${i + 1}`,
    revision: `r${i + 1}`,
    reference: `REF${i + 1}`,
  }))
const CHOIX = [
  { id: 'u1', email: 'moi@agence.example' },
  { id: 'u2', email: 'b@agence.example' },
]
const monter = (liste = dossiers(3), disponible = true) =>
  rendre(
    <FormulaireAttributions
      dossiers={liste}
      choix={CHOIX}
      utilisateurId="u1"
      disponible={disponible}
    />,
  )
const envoyer = () => screen.getByRole('button', { name: pilotage.envoyer })

test('sans dossier coche, le bouton reste desactive', async () => {
  const { utilisateur } = monter()
  expect(screen.getByRole('group', { name: pilotage.selection(0) })).toBeDefined()
  expect(envoyer()).toHaveProperty('disabled', true)
  await utilisateur.click(screen.getByLabelText('REF2'))
  expect(screen.getByRole('group', { name: pilotage.selection(1) })).toBeDefined()
  expect(envoyer()).toHaveProperty('disabled', false)
  await utilisateur.click(screen.getByLabelText('REF2'))
  expect(envoyer()).toHaveProperty('disabled', true)
})

test('le responsable propose soi-meme en premier, la liberation, puis les collegues', () => {
  monter()
  const membres = screen.getByLabelText(pilotage.choix) as HTMLSelectElement
  expect([...membres.options].map((o) => [o.value, o.textContent])).toEqual([
    ['u1', pilotage.moi],
    ['', pilotage.liberer],
    ['u2', 'b@agence.example'],
  ])
  expect(membres.value).toBe('u1')
})

test('au-dela de vingt dossiers, les autres cases se desactivent', async () => {
  const { utilisateur } = monter(dossiers(21))
  for (let i = 1; i <= 20; i++) await utilisateur.click(screen.getByLabelText(`REF${i}`))
  expect(screen.getByLabelText('REF21')).toHaveProperty('disabled', true)
  expect(screen.getByLabelText('REF20')).toHaveProperty('disabled', false)
  await utilisateur.click(screen.getByLabelText('REF20'))
  expect(screen.getByLabelText('REF21')).toHaveProperty('disabled', false)
})

test('sans confirmation rien ne part ; avec, la liste part avec ses revisions', async () => {
  attribuerPlusieurs.mockResolvedValue({
    statut: 'termine',
    resultats: [
      { id: 'd1', etat: 'confirme' },
      { id: 'd3', etat: 'incertain' },
    ],
  })
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText('REF1'))
  await utilisateur.click(screen.getByLabelText('REF3'))
  await utilisateur.click(envoyer())
  expect(attribuerPlusieurs).not.toHaveBeenCalled()

  await utilisateur.selectOptions(screen.getByLabelText(pilotage.choix), 'u2')
  await utilisateur.click(screen.getByLabelText(pilotage.confirmation))
  await utilisateur.click(envoyer())
  const envoi = champsEnvoyes(attribuerPlusieurs)
  expect(JSON.parse(String(envoi.liste))).toEqual([
    { id: 'd1', revision: 'r1' },
    { id: 'd3', revision: 'r3' },
  ])
  expect(envoi).toMatchObject({ membre: 'u2', confirmation: 'on' })

  // Le bilan nomme chaque dossier par sa reference, avec son resultat.
  const bilan = await screen.findByRole('status')
  expect(
    within(bilan)
      .getAllByRole('listitem')
      .map((li) => li.textContent),
  ).toEqual([`REF1 : ${pilotage.etats.confirme}`, `REF3 : ${pilotage.etats.incertain}`])
  expect(within(bilan).getByText(pilotage.precaution)).toBeDefined()
  // Un envoi termine ne se rejoue pas sans recharger la liste.
  expect(screen.getByLabelText('REF1').matches(':disabled')).toBe(true)
})

test("un echec global s'annonce comme une alerte", async () => {
  attribuerPlusieurs.mockResolvedValue({ statut: 'erreur', resultats: [] })
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText('REF1'))
  await utilisateur.click(screen.getByLabelText(pilotage.confirmation))
  await utilisateur.click(envoyer())
  expect((await screen.findByRole('alert')).textContent).toBe(pilotage.erreur)
})

test('un pilotage indisponible desactive toute la saisie', () => {
  monter(dossiers(2), false)
  expect(screen.getByLabelText('REF1').matches(':disabled')).toBe(true)
  expect(screen.getByLabelText(pilotage.confirmation).matches(':disabled')).toBe(true)
})

test('une liste vide le dit', () => {
  monter([])
  expect(screen.getByText(pilotage.aucun)).toBeDefined()
})

test('si un dossier coche quitte la liste, la selection est signalee et bloquee', async () => {
  const { utilisateur, rerender } = monter()
  await utilisateur.click(screen.getByLabelText('REF3'))
  rerender(
    <FournisseurLangue langue="fr">
      <FormulaireAttributions dossiers={dossiers(2)} choix={CHOIX} utilisateurId="u1" disponible />
    </FournisseurLangue>,
  )
  expect(screen.getByRole('alert').textContent).toBe(pilotage.selectionModifiee)
  expect(envoyer()).toHaveProperty('disabled', true)
})
