// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { chercherCautionnements } = vi.hoisted(() => ({ chercherCautionnements: vi.fn() }))
vi.mock('@/lib/agences/action-cautionnement', () => ({
  chercherCautionnements,
  noterEvenement: vi.fn(),
  annulerEvenement: vi.fn(),
}))

import { RechercheCautionnements } from '@/components/agences/RechercheCautionnements'
import type { Cautionnement } from '@/lib/agences/cautionnements'
import { cautionnements } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'

// La recherche dans le registre (0111) : les noms sont chiffres, le serveur
// les compare par une action. Les resultats prennent la place de la liste de
// la page, et la rendent quand la recherche est effacee.
const t = cautionnements.recherche
const ligne = (o: Partial<Cautionnement> = {}): Cautionnement => ({
  id: '11111111-1111-4111-8111-111111111111',
  modele: 'cloison-cautionnement-2026-11',
  environnement: 'production',
  archiveLe: '2026-12-15T13:00:00+00:00',
  conserverJusquAu: '2036-12-15T13:00:00+00:00',
  lisible: true,
  garant: 'Dominique Martin',
  registre: {
    source: 'modele',
    locataire: 'Camille Durand',
    logement: '12 rue des Lilas, 69003 Lyon',
    solidaire: true,
    couvre: 'loyer_charges',
    plafond_cents: 2880000,
    jusqu_au: '2029-08-31',
  },
  bien: null,
  logementId: null,
  duree: 'determinee',
  jusquAu: '2029-08-31',
  selon: 'acte',
  finLe: '2029-08-31',
  motif: 'echeance',
  etat: 'en_cours',
  evenements: [],
  colocationId: null,
  renouvelle: null,
  renouvelePar: null,
  dossierRenouvellement: null,
  ...o,
})
const monter = (langue: 'fr' | 'en' = 'fr') =>
  rendre(
    <RechercheCautionnements filtre="fin_proche">
      <p>La liste de la page</p>
    </RechercheCautionnements>,
    langue,
  )
const repond = (etat: object) =>
  chercherCautionnements.mockImplementation(async () => ({ ...etat }))
const champ = () => screen.getByLabelText(t.libelle) as HTMLInputElement

test('le champ ne retient rien, exige deux signes, et la liste de la page s affiche d abord', () => {
  monter()
  expect(screen.getByRole('search')).toBeDefined()
  expect([champ().type, champ().name, champ().required]).toEqual(['search', 'q', true])
  expect([champ().minLength, champ().maxLength]).toEqual([2, 80])
  // Le nom d'un tiers : le navigateur n'a rien a proposer ni a retenir.
  expect(champ().autocomplete).toBe('off')
  expect(screen.getByText('La liste de la page')).toBeDefined()
  expect(screen.queryByRole('button', { name: t.effacer })).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('')
})

test('la recherche part avec l affichage choisi, et ses resultats remplacent la liste', async () => {
  repond({
    statut: 'trouve',
    recherche: 'martin',
    lignes: [ligne()],
    total: 1,
    complet: true,
  })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'martin')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(champsEnvoyes(chercherCautionnements)).toEqual({ filtre: 'fin_proche', q: 'martin' })

  expect((await screen.findByRole('status')).textContent).toBe(t.resultats(1, 'martin'))
  expect(screen.queryByText('La liste de la page')).toBeNull()
  // La meme carte que sur la page : le garant, le locataire, le logement.
  expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('Dominique Martin')
  expect(screen.getByText('Camille Durand')).toBeDefined()
  expect(screen.getByText('12 rue des Lilas, 69003 Lyon')).toBeDefined()
  expect(screen.getByRole('link', { name: cautionnements.ligne.suivi }).getAttribute('href')).toBe(
    '/espace/actes/11111111-1111-4111-8111-111111111111',
  )
  // La saisie reste dans le champ : elle se corrige sans se retaper.
  expect(valeur(champ())).toBe('martin')
})

test('effacer la recherche rend la liste de la page et vide le champ', async () => {
  repond({ statut: 'trouve', recherche: 'martin', lignes: [ligne()], total: 1, complet: true })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'martin')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  await utilisateur.click(await screen.findByRole('button', { name: t.effacer }))
  expect(screen.getByText('La liste de la page')).toBeDefined()
  expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  expect(valeur(champ())).toBe('')
  expect(screen.getByRole('status').textContent).toBe('')
  expect(screen.queryByRole('button', { name: t.effacer })).toBeNull()

  // Une nouvelle recherche affiche de nouveau ses resultats.
  await utilisateur.type(champ(), 'durand')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(await screen.findByRole('heading', { level: 2 })).toBeDefined()
  expect(champsEnvoyes(chercherCautionnements)).toEqual({ filtre: 'fin_proche', q: 'durand' })
})

test('aucun resultat se dit, sans rendre la liste de la page', async () => {
  repond({ statut: 'trouve', recherche: 'zzz', lignes: [], total: 0, complet: true })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'zzz')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(t.aucun('zzz'))
  expect(screen.queryByText('La liste de la page')).toBeNull()
  expect(screen.queryByRole('list')).toBeNull()
  expect(screen.getByRole('button', { name: t.effacer })).toBeDefined()
})

test('des resultats tronques ou un registre trop grand se disent', async () => {
  const cinquante = Array.from({ length: 2 }, (_, i) =>
    ligne({ id: `11111111-1111-4111-8111-00000000000${i}`, garant: `Garant ${i}` }),
  )
  repond({ statut: 'trouve', recherche: 'ma', lignes: cinquante, total: 73, complet: false })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'ma')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(
    `${t.resultats(73, 'ma')} ${t.tronquee} ${t.limite}`,
  )
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2)
})

test('une erreur se lit, et la liste de la page reste', async () => {
  repond({ statut: 'erreur', message: t.erreur })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'martin')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(await screen.findByText(t.erreur)).toBeDefined()
  expect(screen.getByText('La liste de la page')).toBeDefined()
  expect(valeur(champ())).toBe('martin')
  expect(screen.queryByRole('button', { name: t.effacer })).toBeNull()
})

test('pendant une nouvelle recherche, l erreur precedente ne reste pas affichee', async () => {
  repond({ statut: 'erreur', message: t.erreur })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), 'martin')
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(await screen.findByText(t.erreur)).toBeDefined()
  // La seconde recherche tarde : le bouton le dit, et l'ancienne erreur s'efface.
  let finir: (etat: object) => void = () => {}
  chercherCautionnements.mockImplementationOnce(() => new Promise((resoudre) => (finir = resoudre)))
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(await screen.findByRole('button', { name: t.enCours })).toHaveProperty('disabled', true)
  expect(screen.queryByText(t.erreur)).toBeNull()
  finir({ statut: 'trouve', recherche: 'martin', lignes: [], total: 0, complet: true })
  expect(await screen.findByText(t.aucun('martin'))).toBeDefined()
  expect(screen.getByRole('button', { name: t.bouton })).toHaveProperty('disabled', false)
})

test('une recherche vide ne part pas', async () => {
  // La longueur minimale, elle, est tenue par le navigateur et de nouveau par
  // l'action : jsdom ne l'applique pas a une saisie simulee.
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  await utilisateur.type(champ(), 'martin')
  await utilisateur.clear(champ())
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect(chercherCautionnements).not.toHaveBeenCalled()
})

test('un nom saisi ne devient jamais du balisage', async () => {
  const hostile = '<img src=x onerror=alert(1)>'
  repond({
    statut: 'trouve',
    recherche: hostile,
    lignes: [ligne({ garant: hostile })],
    total: 1,
    complet: true,
  })
  const { utilisateur } = monter()
  await utilisateur.type(champ(), hostile)
  await utilisateur.click(screen.getByRole('button', { name: t.bouton }))
  expect((await screen.findByRole('heading', { level: 2 })).textContent).toContain(hostile)
  expect(document.querySelector('img')).toBeNull()
})

test('en anglais, la recherche suit la langue de l espace', async () => {
  const en = cautionnementsEn.recherche
  repond({ statut: 'trouve', recherche: 'martin', lignes: [ligne()], total: 1, complet: true })
  const { utilisateur } = monter('en')
  await utilisateur.type(screen.getByLabelText(en.libelle), 'martin')
  await utilisateur.click(screen.getByRole('button', { name: en.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(en.resultats(1, 'martin'))
  expect(
    screen.getByRole('link', { name: cautionnementsEn.ligne.suivi }).getAttribute('href'),
  ).toBe('/espace/actes/11111111-1111-4111-8111-111111111111')
})
