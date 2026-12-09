// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { rendre, valeur } from './outils'

const { declarerMonEngagement, gererBrouillon } = vi.hoisted(() => ({
  declarerMonEngagement: vi.fn(),
  gererBrouillon: vi.fn(),
}))
vi.mock('@/lib/garant/action-engagement', () => ({ declarerMonEngagement }))
vi.mock('@/lib/brouillons/action', () => ({ gererBrouillon }))

import { FormulaireEngagement } from '@/components/forms/FormulaireEngagement'
import { engagement, lectureRevenus as t } from '@/lib/content/garant'

const requete = vi.fn()
afterEach(() => {
  requete.mockReset()
  vi.unstubAllGlobals()
})

const reponse = (corps: unknown, statut = 200) =>
  new Response(JSON.stringify(corps), { status: statut })
const LECTURE = {
  proposition: {
    revenuCents: 234567,
    salaire: { moyenneCents: 234567, periodes: ['2026-09', '2026-10'], variable: true },
    pension: null,
    contradictoires: ['2026-08'],
  },
  illisibles: 1,
  modele: 'fournisseur/modele-1',
}

function monter() {
  vi.stubGlobal('fetch', requete)
  return rendre(<FormulaireEngagement actuel={null} dossierId="d1" version={4} lectureIa />)
}
const lancer = () => screen.getByRole('button', { name: t.lancer })

test("sans accord coche, la lecture ne se lance pas et rien n'est envoye", async () => {
  const { utilisateur } = monter()
  expect(lancer()).toHaveProperty('disabled', true)
  await utilisateur.click(lancer())
  expect(requete).not.toHaveBeenCalled()
  await utilisateur.click(screen.getByLabelText(t.accord))
  expect(lancer()).toHaveProperty('disabled', false)
})

test("la lecture n'envoie que le dossier, et l'accord se redemande a chaque fois", async () => {
  requete.mockResolvedValue(reponse(LECTURE))
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText(t.accord))
  await utilisateur.click(lancer())
  await screen.findByText(t.verifier)

  const [adresse, options] = requete.mock.calls[0]!
  expect(adresse).toBe('/garant/lecture')
  expect(options).toMatchObject({
    method: 'POST',
    headers: { 'X-Cloison-Lecture': 'revenus-explicite', 'X-Cloison-Dossier': 'd1' },
    cache: 'no-store',
    redirect: 'error',
  })
  expect(options.body).toBeUndefined()
  expect(screen.getByLabelText(t.accord)).toHaveProperty('checked', false)
  expect(lancer()).toHaveProperty('disabled', true)
})

test('la proposition detaille ce qui a ete lu, ecarte ou illisible', async () => {
  requete.mockResolvedValue(reponse(LECTURE))
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText(t.accord))
  await utilisateur.click(lancer())
  await screen.findByText(t.verifier)
  const texte = document.body.textContent ?? ''
  expect(texte).toContain('septembre 2026, octobre 2026')
  expect(texte).toContain(t.variable)
  expect(texte).toContain(t.contradictoires('août 2026'))
  expect(texte).toContain(t.illisibles(1))
})

test('reporter la proposition remplit le champ sans rien enregistrer', async () => {
  requete.mockResolvedValue(reponse(LECTURE))
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText(t.accord))
  await utilisateur.click(lancer())
  await utilisateur.click(await screen.findByRole('button', { name: t.utiliser }))
  const revenu = screen.getByLabelText(engagement.revenu)
  expect(valeur(revenu)).toBe('2345,67')
  expect(document.activeElement).toBe(revenu)
  expect(screen.getByText(t.reporte).getAttribute('role')).toBe('status')
  expect(declarerMonEngagement).not.toHaveBeenCalled()
})

test('une lecture sans montant le dit et ne propose rien a reporter', async () => {
  requete.mockResolvedValue(
    reponse({
      ...LECTURE,
      proposition: { revenuCents: null, salaire: null, pension: null, contradictoires: [] },
      illisibles: 0,
    }),
  )
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText(t.accord))
  await utilisateur.click(lancer())
  expect(await screen.findByText(t.aucun)).toBeDefined()
  expect(screen.queryByRole('button', { name: t.utiliser })).toBeNull()
})

test.each([
  ['un quota depasse', () => requete.mockResolvedValue(reponse({}, 429)), t.quota],
  ['un refus du serveur', () => requete.mockResolvedValue(reponse({}, 500)), t.erreur],
  ['une panne reseau', () => requete.mockRejectedValue(new Error('reseau')), t.erreur],
  [
    'une reponse hors contrat',
    () => requete.mockResolvedValue(reponse({ ...LECTURE, surprise: true })),
    t.erreur,
  ],
  [
    'une reponse demesuree',
    () => requete.mockResolvedValue(reponse({ ...LECTURE, modele: 'x'.repeat(20000) })),
    t.erreur,
  ],
])("%s s'annonce, et la saisie manuelle reste possible", async (_cas, preparer, message) => {
  preparer()
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByLabelText(t.accord))
  await utilisateur.click(lancer())
  expect((await screen.findByRole('alert')).textContent).toBe(message)
  expect(screen.queryByRole('button', { name: t.utiliser })).toBeNull()
  expect(screen.getByLabelText(engagement.revenu)).toHaveProperty('disabled', false)
})
