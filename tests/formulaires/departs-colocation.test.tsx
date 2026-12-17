// @vitest-environment jsdom
import { screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { noterDepart, annulerDepart, ouvrirRemplacant } = vi.hoisted(() => ({
  noterDepart: vi.fn(),
  annulerDepart: vi.fn(),
  ouvrirRemplacant: vi.fn(),
}))
vi.mock('@/lib/agences/action-depart', () => ({ noterDepart, annulerDepart, ouvrirRemplacant }))

import { DepartsColocation, type MembreDepart } from '@/components/forms/DepartsColocation'
import { colocation } from '@/lib/content/colocation'
import { colocation as colocationEn } from '@/lib/content/en/colocation'

// Les departs d'une colocation signee (0113) : l'agence note la date d'effet
// du conge, ouvre le dossier du remplacant, note son arrivee au bail. La fiche
// ne propose que ce que la base acceptera, et borne les dates comme elle.
const t = colocation.departs
const COLOC = '99999999-9999-4999-8999-999999999999'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const R = '33333333-3333-4333-8333-333333333333'

const present = (champs: Partial<MembreDepart> = {}): MembreDepart => ({
  dossier: A,
  libelle: 'CLO-AAAA · alice@x.fr',
  garantis: 1,
  actes: 1,
  signeLe: '2026-06-01',
  congeLe: null,
  remplaceLe: null,
  finLe: null,
  auPlusTard: null,
  places: 0,
  remplacants: [],
  ...champs,
})
const sorti = (champs: Partial<MembreDepart> = {}): MembreDepart =>
  present({
    congeLe: '2027-03-31',
    finLe: '2027-09-30',
    auPlusTard: '2027-09-30',
    places: 1,
    ...champs,
  })

const monter = (
  membres: MembreDepart[] = [present()],
  props: { solidaire?: boolean } = {},
  langue: 'fr' | 'en' = 'fr',
) =>
  rendre(
    <DepartsColocation
      colocationId={COLOC}
      membres={membres}
      solidaire={props.solidaire ?? false}
      aujourdHui="2027-04-10"
      dansDeuxAns="2029-04-10"
    />,
    langue,
  )
// Chaque reponse est un nouvel objet, comme celles d'une vraie action.
const repond = (action: ReturnType<typeof vi.fn>, etat: object) =>
  action.mockImplementation(async () => ({ ...etat }))
const messages = () =>
  screen
    .getAllByRole('status')
    .map((s) => s.textContent)
    .filter(Boolean)
const bouton = (nom: string) => screen.queryByRole('button', { name: nom })

test('sans depart note, seule la date d effet du conge est demandee, bornee comme en base', () => {
  monter()
  expect(screen.getByRole('heading', { level: 3, name: 'CLO-AAAA · alice@x.fr' })).toBeDefined()
  expect(screen.getByText(t.membre.aucun)).toBeDefined()
  const jour = screen.getByLabelText(t.conge.libelle) as HTMLInputElement
  // Ni avant la signature de l'acte, ni a plus de deux ans.
  expect([jour.type, jour.name, jour.required, jour.min, jour.max]).toEqual([
    'date',
    'jour',
    true,
    '2026-06-01',
    '2029-04-10',
  ])
  expect(jour.getAttribute('aria-describedby')).toBeTruthy()
  expect(screen.getByText(t.conge.aide).id).toBe(jour.getAttribute('aria-describedby'))
  // Rien d'autre ne se propose avant le conge.
  for (const nom of [t.arrivee.bouton, t.remplacant.bouton, t.conge.annuler, t.arrivee.annuler])
    expect(bouton(nom)).toBeNull()
  expect(messages()).toEqual([])
})

test('le conge part avec la colocation, le dossier, sa nature et sa date', async () => {
  repond(noterDepart, { statut: 'succes', message: t.conge.succes })
  const { utilisateur } = monter()
  await utilisateur.type(screen.getByLabelText(t.conge.libelle), '2027-03-31')
  await utilisateur.click(screen.getByRole('button', { name: t.conge.bouton }))
  expect(champsEnvoyes(noterDepart)).toEqual({
    colocation: COLOC,
    dossier: A,
    nature: 'conge',
    jour: '2027-03-31',
  })
  expect(await screen.findByText(t.conge.succes)).toBeDefined()
  expect(messages()).toEqual([t.conge.succes])
})

test('sans date, rien ne part', async () => {
  const { utilisateur } = monter([present(), sorti({ dossier: B, libelle: 'CLO-BBBB · b@x.fr' })])
  await utilisateur.click(screen.getByRole('button', { name: t.conge.bouton }))
  await utilisateur.click(screen.getByRole('button', { name: t.arrivee.bouton }))
  expect(noterDepart).not.toHaveBeenCalled()
})

test('un refus du serveur se lit, et la date saisie reste en place', async () => {
  repond(noterDepart, { statut: 'erreur', message: t.conge.refus })
  const { utilisateur } = monter()
  await utilisateur.type(screen.getByLabelText(t.conge.libelle), '2026-06-02')
  await utilisateur.click(screen.getByRole('button', { name: t.conge.bouton }))
  expect(await screen.findByText(t.conge.refus)).toBeDefined()
  expect(valeur(screen.getByLabelText(t.conge.libelle))).toBe('2026-06-02')
})

test.each([
  ['aucun acte au registre', present({ actes: 0, signeLe: null })],
  ['un acte sans date de signature', present({ signeLe: null })],
  // Un conge note sur un acte efface depuis : plus rien ne s'y annule ni ne s'y ajoute.
  ['un conge reste sans acte lisible', sorti({ actes: 0, signeLe: null })],
])('sans acte lisible (%s), le depart ne se note pas, et la fiche dit pourquoi', (_nom, m) => {
  monter([m])
  expect(screen.getByText(t.membre.sansActe)).toBeDefined()
  expect(screen.queryAllByRole('button')).toEqual([])
  expect(screen.queryAllByRole('textbox')).toEqual([])
})

test('le conge note, la fiche dit le maximum de la loi et propose la suite', () => {
  monter([sorti()])
  expect(screen.getByText('Congé à effet du 31 mars 2027.')).toBeDefined()
  expect(screen.getByText(t.membre.auPlusTard('30 septembre 2027'))).toBeDefined()
  expect(t.membre.auPlusTard('x')).toContain('au plus tard')
  expect(screen.queryByText(t.membre.aucun)).toBeNull()
  expect(bouton(t.conge.bouton)).toBeNull()

  // Le dossier du remplacant : une adresse, et la langue de son lien.
  const courriel = screen.getByLabelText(t.remplacant.courriel) as HTMLInputElement
  expect([courriel.type, courriel.name, courriel.required]).toEqual(['email', 'courriel', true])
  expect(screen.getByRole('combobox')).toHaveProperty('name', 'langueLocataire')
  expect(screen.getByText(t.remplacant.aidePart)).toBeDefined()

  // L'arrivee au bail est un fait : ni avant la signature, ni a venir.
  const arrivee = screen.getByLabelText(t.arrivee.libelle) as HTMLInputElement
  expect([arrivee.type, arrivee.name, arrivee.required, arrivee.min, arrivee.max]).toEqual([
    'date',
    'jour',
    true,
    '2026-06-01',
    '2027-04-10',
  ])
  expect(bouton(t.conge.annuler)).not.toBeNull()
  expect(bouton(t.arrivee.annuler)).toBeNull()
})

test('en bail solidaire, le remplacant s engagera sur le loyer entier', () => {
  monter([sorti()], { solidaire: true })
  expect(screen.getByText(t.remplacant.aideEntier)).toBeDefined()
  expect(screen.queryByText(t.remplacant.aidePart)).toBeNull()
})

test('le dossier du remplacant part avec la colocation, le sortant, l adresse et la langue', async () => {
  repond(ouvrirRemplacant, { statut: 'ouvert', dossier: R, rattache: true })
  const { utilisateur } = monter([sorti()])
  await utilisateur.type(screen.getByLabelText(t.remplacant.courriel), 'nouveau@x.fr')
  await utilisateur.selectOptions(screen.getByRole('combobox'), 'en')
  await utilisateur.click(screen.getByRole('button', { name: t.remplacant.bouton }))
  expect(champsEnvoyes(ouvrirRemplacant)).toEqual({
    colocation: COLOC,
    sortant: A,
    courriel: 'nouveau@x.fr',
    langueLocataire: 'en',
  })
  const succes = await screen.findByText(t.remplacant.succes, { exact: false })
  expect(succes.className).toContain('message-succes')
  expect(within(succes).getByRole('link', { name: t.remplacant.voir })).toHaveProperty(
    'pathname',
    `/espace/dossiers/${R}`,
  )
})

test('un dossier ouvert hors de la colocation se dit comme une erreur, avec son lien', async () => {
  repond(ouvrirRemplacant, { statut: 'ouvert', dossier: R, rattache: false })
  const { utilisateur } = monter([sorti()])
  await utilisateur.type(screen.getByLabelText(t.remplacant.courriel), 'nouveau@x.fr')
  await utilisateur.click(screen.getByRole('button', { name: t.remplacant.bouton }))
  const alerte = await screen.findByText(t.remplacant.horsColocation, { exact: false })
  expect(alerte.className).toContain('message-erreur')
  expect(within(alerte).getByRole('link', { name: t.remplacant.voir })).toBeDefined()
  expect(screen.queryByText(t.remplacant.succes, { exact: false })).toBeNull()
})

test('une adresse refusee se lit, et reste dans le champ', async () => {
  repond(ouvrirRemplacant, {
    statut: 'erreur',
    message: colocation.erreurs.dejaPresente,
    courriel: 'voisin@x.fr',
  })
  const { utilisateur } = monter([sorti()])
  await utilisateur.type(screen.getByLabelText(t.remplacant.courriel), 'voisin@x.fr')
  await utilisateur.click(screen.getByRole('button', { name: t.remplacant.bouton }))
  expect(await screen.findByText(colocation.erreurs.dejaPresente)).toBeDefined()
  expect(valeur(screen.getByLabelText(t.remplacant.courriel))).toBe('voisin@x.fr')
  expect(messages()).toEqual([colocation.erreurs.dejaPresente])
})

test('l arrivee du remplacant part avec la nature « remplacement »', async () => {
  repond(noterDepart, { statut: 'succes', message: t.arrivee.succes })
  const { utilisateur } = monter([sorti()])
  await utilisateur.type(screen.getByLabelText(t.arrivee.libelle), '2027-04-02')
  await utilisateur.click(screen.getByRole('button', { name: t.arrivee.bouton }))
  expect(champsEnvoyes(noterDepart)).toEqual({
    colocation: COLOC,
    dossier: A,
    nature: 'remplacement',
    jour: '2027-04-02',
  })
  expect(await screen.findByText(t.arrivee.succes)).toBeDefined()
})

test('l arrivee notee, la fin de la solidarite se lit, et sa saisie n est plus proposee', () => {
  monter([sorti({ remplaceLe: '2027-04-02', finLe: '2027-04-02', places: 0, remplacants: [] })])
  expect(
    screen.getByText('Un nouveau colocataire figure au bail depuis le 2 avril 2027.'),
  ).toBeDefined()
  expect(
    screen.getByText('La solidarité du sortant et de sa caution prend fin le 2 avril 2027.'),
  ).toBeDefined()
  expect(screen.queryByText(t.membre.auPlusTard('30 septembre 2027'))).toBeNull()
  expect(screen.queryByLabelText(t.arrivee.libelle)).toBeNull()
  expect(bouton(t.arrivee.annuler)).not.toBeNull()
})

test.each([
  ['remplacement', t.arrivee.annuler, t.arrivee.annule],
  ['conge', t.conge.annuler, t.conge.annule],
])('annuler un %s designe le dossier et la nature, sans date', async (nature, nom, message) => {
  repond(annulerDepart, { statut: 'succes', message })
  const { utilisateur } = monter([sorti({ remplaceLe: '2027-04-02', finLe: '2027-04-02' })])
  await utilisateur.click(screen.getByRole('button', { name: nom }))
  expect(champsEnvoyes(annulerDepart)).toEqual({ colocation: COLOC, dossier: A, nature })
  expect(await screen.findByText(message)).toBeDefined()
  expect(noterDepart).not.toHaveBeenCalled()
})

test('un depart qu un dossier a suivi ne propose plus de s annuler, ni une place deja prise', () => {
  monter([sorti({ places: 0, remplacants: [{ id: R, libelle: 'CLO-RRRR · nouveau@x.fr' }] })])
  expect(screen.getByRole('heading', { level: 4, name: t.membre.remplacants })).toBeDefined()
  expect(screen.getByRole('link', { name: 'CLO-RRRR · nouveau@x.fr' })).toHaveProperty(
    'pathname',
    `/espace/dossiers/${R}`,
  )
  // La base refuserait : le bouton ne s'y propose pas.
  expect(bouton(t.conge.annuler)).toBeNull()
  expect(screen.queryByLabelText(t.remplacant.courriel)).toBeNull()
  // L'arrivee au bail, elle, reste a noter.
  expect(bouton(t.arrivee.bouton)).not.toBeNull()
})

test('un garant commun qui sort laisse autant de places, et la fiche dit pourquoi', () => {
  monter([
    sorti({ garantis: 3, places: 2, remplacants: [{ id: R, libelle: 'CLO-RRRR · n@x.fr' }] }),
  ])
  expect(screen.getByText(t.membre.commun(3))).toBeDefined()
  expect(t.membre.commun(3)).toContain('3 colocataires')
  // Il reste des places : un autre dossier peut s'ouvrir.
  expect(screen.getByLabelText(t.remplacant.courriel)).toBeDefined()
  expect(screen.queryByText(t.membre.commun(1))).toBeNull()
})

test('un seul message a la fois par colocataire : celui du dernier envoi', async () => {
  repond(noterDepart, { statut: 'succes', message: t.arrivee.succes })
  repond(annulerDepart, { statut: 'erreur', message: t.conge.fige })
  const { utilisateur } = monter([sorti()])
  await utilisateur.type(screen.getByLabelText(t.arrivee.libelle), '2027-04-02')
  await utilisateur.click(screen.getByRole('button', { name: t.arrivee.bouton }))
  await screen.findByText(t.arrivee.succes)
  expect(messages()).toEqual([t.arrivee.succes])

  await utilisateur.click(screen.getByRole('button', { name: t.conge.annuler }))
  await screen.findByText(t.conge.fige)
  expect(messages()).toEqual([t.conge.fige])
})

test('chaque colocataire a ses propres champs, et le message de l un ne vaut pas pour l autre', async () => {
  repond(noterDepart, { statut: 'succes', message: t.conge.succes })
  const { utilisateur } = monter([present(), present({ dossier: B, libelle: 'CLO-BBBB · b@x.fr' })])
  const champs = screen.getAllByLabelText(t.conge.libelle)
  expect(champs).toHaveLength(2)
  expect(new Set(champs.map((c) => c.id)).size).toBe(2)
  const second = screen.getAllByRole('listitem')[1]!
  await utilisateur.type(within(second).getByLabelText(t.conge.libelle), '2027-05-31')
  await utilisateur.click(within(second).getByRole('button', { name: t.conge.bouton }))
  expect(champsEnvoyes(noterDepart)).toMatchObject({ dossier: B, jour: '2027-05-31' })
  await screen.findByText(t.conge.succes)
  const [premier] = screen.getAllByRole('listitem')
  expect(within(premier!).queryByText(t.conge.succes)).toBeNull()
  expect(within(second).getByText(t.conge.succes)).toBeDefined()
})

test('les dates ne glissent pas d un jour a l ouest de Greenwich', () => {
  const fuseau = process.env.TZ
  try {
    process.env.TZ = 'America/Los_Angeles'
    monter([sorti({ remplaceLe: '2027-04-01', finLe: '2027-04-01' })])
    expect(screen.getByText('Congé à effet du 31 mars 2027.')).toBeDefined()
    expect(screen.getByText(t.membre.fin('1 avril 2027'))).toBeDefined()
  } finally {
    if (fuseau === undefined) delete process.env.TZ
    else process.env.TZ = fuseau
  }
})

test('en anglais, la fiche parle anglais, dates comprises', () => {
  const en = colocationEn.departs
  monter([present(), sorti({ dossier: B, libelle: 'CLO-BBBB · b@x.fr' })], {}, 'en')
  expect(screen.getByText(en.membre.aucun)).toBeDefined()
  expect(screen.getByText('Notice effective on 31 March 2027.')).toBeDefined()
  expect(screen.getByText(en.membre.auPlusTard('30 September 2027'))).toBeDefined()
  expect(screen.getByRole('button', { name: en.conge.bouton })).toBeDefined()
  expect(screen.getByRole('button', { name: en.remplacant.bouton })).toBeDefined()
  expect(screen.queryByText(t.membre.aucun)).toBeNull()
})
