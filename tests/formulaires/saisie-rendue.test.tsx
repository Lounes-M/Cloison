// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { declaration, declarerValidite, rendre, repondreAuBail, valeur } from './outils'

const m = vi.hoisted(() => ({
  declarerMonEngagement: vi.fn(),
  gererBrouillon: vi.fn(),
  telechargerModeleActe: vi.fn(),
  preparerActe: vi.fn(),
  creerUnLogement: vi.fn(),
  decrireLeLogement: vi.fn(),
  ouvrirUneColocation: vi.fn(),
}))
vi.mock('@/lib/garant/action-engagement', () => ({
  declarerMonEngagement: m.declarerMonEngagement,
}))
vi.mock('@/lib/brouillons/action', () => ({ gererBrouillon: m.gererBrouillon }))
vi.mock('@/lib/acte/actions', () => ({ telechargerModeleActe: m.telechargerModeleActe }))
vi.mock('@/lib/signature/actions', () => ({ preparerActe: m.preparerActe }))
vi.mock('@/lib/agences/action-logements', () => ({
  creerUnLogement: m.creerUnLogement,
  decrireLeLogement: m.decrireLeLogement,
}))
vi.mock('@/lib/agences/action-colocation', () => ({
  ouvrirUneColocation: m.ouvrirUneColocation,
}))

import { FormulaireColocation } from '@/components/forms/FormulaireColocation'
import { FormulaireDescriptionLogement } from '@/components/forms/FormulaireDescriptionLogement'
import { FormulaireEngagement } from '@/components/forms/FormulaireEngagement'
import { FormulaireLogement } from '@/components/forms/FormulaireLogement'
import { ModeleActe } from '@/components/forms/ModeleActe'
import { acte } from '@/lib/content/acte'
import { candidature } from '@/lib/content/candidature'
import { colocation } from '@/lib/content/colocation'
import { engagement } from '@/lib/content/garant'
import { interfaceEspace } from '@/lib/content/interface'
import { logements } from '@/lib/content/logements'
import { signature } from '@/lib/content/signature'

// React remet un formulaire non controle a ses valeurs par defaut des que son
// action rend la main. Ces tests tiennent la promesse inverse : un refus du
// serveur ne coute pas sa saisie a la personne.
// Chaque reponse est un nouvel objet, comme celles d'une vraie action.
const repond = (action: ReturnType<typeof vi.fn>, etat: object) =>
  action.mockImplementation(async () => ({ ...etat }))
const coche = (role: 'radio' | 'checkbox', nom: string | RegExp) =>
  (screen.getByRole(role, { name: nom }) as HTMLInputElement).checked

test('engagement : un refus garde le revenu, le plafond, la date et les choix', async () => {
  repond(m.declarerMonEngagement, { statut: 'erreur', message: 'Indiquez un revenu lisible.' })
  const { utilisateur } = rendre(<FormulaireEngagement actuel={null} dossierId="d1" version={4} />)
  const loyerSeul = engagement.couvreOptions.find((o) => o.valeur === 'loyer')!
  await utilisateur.selectOptions(screen.getByLabelText(engagement.profil), 'retraite')
  await utilisateur.type(screen.getByLabelText(engagement.revenu), 'deux mille')
  await utilisateur.click(screen.getByRole('radio', { name: loyerSeul.libelle }))
  await utilisateur.type(screen.getByLabelText(engagement.montant), '900')
  await utilisateur.type(screen.getByLabelText(engagement.jusquAu), '2029-08-31')
  await utilisateur.click(screen.getByRole('checkbox', { name: new RegExp(engagement.solidaire) }))
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  await screen.findByRole('alert')

  expect(valeur(screen.getByLabelText(engagement.profil))).toBe('retraite')
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('deux mille')
  expect(valeur(screen.getByLabelText(engagement.montant))).toBe('900')
  expect(valeur(screen.getByLabelText(engagement.jusquAu))).toBe('2029-08-31')
  expect(coche('radio', loyerSeul.libelle)).toBe(true)
  expect(coche('checkbox', new RegExp(engagement.solidaire))).toBe(false)

  // La saisie corrigee repart telle qu'elle est a l'ecran.
  await utilisateur.clear(screen.getByLabelText(engagement.revenu))
  await utilisateur.type(screen.getByLabelText(engagement.revenu), '2000')
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  const envoi = m.declarerMonEngagement.mock.calls.at(-1)![1] as FormData
  expect(Object.fromEntries(envoi.entries())).toMatchObject({
    profil: 'retraite',
    revenu: '2000',
    couvre: 'loyer',
    montant: '900',
    jusquAu: '2029-08-31',
  })
  expect(envoi.has('solidaire')).toBe(false)
})

test("engagement : apres l'enregistrement, l'ecran montre ce qui vient d'etre declare", async () => {
  repond(m.declarerMonEngagement, { statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireEngagement
      actuel={{
        couvre: 'loyer_charges',
        montant: '1 200',
        jusquAu: '',
        solidaire: true,
        revenu: '3 200',
      }}
      dossierId="d1"
      version={4}
    />,
  )
  await utilisateur.clear(screen.getByLabelText(engagement.revenu))
  await utilisateur.type(screen.getByLabelText(engagement.revenu), '3 500')
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  await screen.findByText(engagement.succes)
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('3 500')
})

test("modele d'acte : un refus a la signature ne vide pas l'acte", async () => {
  repond(m.preparerActe, { message: 'Ce numéro ne peut pas recevoir de code.' })
  const { utilisateur: u } = rendre(
    <ModeleActe dossier="d1" locataire="Camille Durand" aujourdHui="2026-12-09" signatureOuverte />,
  )
  const c = acte.champs
  await u.selectOptions(screen.getByLabelText(c.civilite), 'madame')
  await u.type(screen.getByLabelText(c.naissanceLe), '1970-05-17')
  await u.type(screen.getByLabelText(c.naissanceLieu), 'Lyon')
  await u.type(screen.getByLabelText(c.bailleurNom), 'SCI des Lilas')
  await u.type(screen.getByLabelText(c.bailleurAdresse), '1 rue des Lilas, 69001 Lyon')
  await u.type(screen.getByLabelText(c.logement), '2 quai Rambaud, 69002 Lyon')
  await u.type(screen.getByLabelText(c.coCautions), 'Dominique Martin')
  await u.type(screen.getByLabelText(c.loyer), '850,50')
  await u.selectOptions(screen.getByLabelText(c.periodicite), 'trimestre')
  await u.type(screen.getByLabelText(c.revisionLe), '2027-07-01')
  await u.selectOptions(screen.getByLabelText(c.irlTrimestre), '2')
  await u.type(screen.getByLabelText(c.faitLieu), 'Lyon')
  await declarerValidite(u, { bailleur: 'societe_familiale', locataire: 'apprenti' })
  await repondreAuBail(u, 'maintenant')
  await u.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await u.click(screen.getByLabelText(acte.accord))
  await u.click(screen.getByRole('button', { name: acte.soumettre }))
  await screen.findByText('Ce numéro ne peut pas recevoir de code.')

  expect(
    [
      c.civilite,
      c.naissanceLe,
      c.naissanceLieu,
      c.bailleurNom,
      c.bailleurAdresse,
      c.logement,
      c.coCautions,
      c.loyer,
      c.periodicite,
      c.revisionLe,
      c.irlTrimestre,
      c.faitLieu,
      signature.telephone,
    ].map((libelle) => valeur(screen.getByLabelText(libelle))),
  ).toEqual([
    'madame',
    '1970-05-17',
    'Lyon',
    'SCI des Lilas',
    '1 rue des Lilas, 69001 Lyon',
    '2 quai Rambaud, 69002 Lyon',
    'Dominique Martin',
    '850,50',
    'trimestre',
    '2027-07-01',
    '2',
    'Lyon',
    '+33600000000',
  ])
  expect(coche('checkbox', acte.accord)).toBe(true)
  expect(
    (screen.getAllByRole('radio') as HTMLInputElement[])
      .filter((radio) => radio.checked)
      .map((radio) => radio.value),
  ).toEqual(['societe_familiale', 'aucune', 'apprenti', 'maintenant'])
  expect(declaration('bailleur', 'physique').checked).toBe(false)
})

test('nouveau logement : un refus garde le libelle et le loyer, un succes repart vide', async () => {
  const n = logements.nouveau
  repond(m.creerUnLogement, { statut: 'erreur', message: 'Ce loyer ne se lit pas.' })
  const { utilisateur } = rendre(<FormulaireLogement />)
  await utilisateur.type(screen.getByLabelText(n.libelle), 'T2 rue des Lilas')
  await utilisateur.type(screen.getByLabelText(n.loyer), 'huit cents')
  await utilisateur.click(screen.getByRole('button', { name: n.bouton }))
  await screen.findByRole('alert')
  expect(valeur(screen.getByLabelText(n.libelle))).toBe('T2 rue des Lilas')
  expect(valeur(screen.getByLabelText(n.loyer))).toBe('huit cents')

  repond(m.creerUnLogement, { statut: 'enregistre' })
  await utilisateur.click(screen.getByRole('button', { name: n.bouton }))
  await screen.findByRole('status')
  expect(valeur(screen.getByLabelText(n.libelle))).toBe('')
  expect(valeur(screen.getByLabelText(n.loyer))).toBe('')
})

test('description du logement : un refus garde les corrections en cours', async () => {
  const d = candidature.description
  repond(m.decrireLeLogement, { statut: 'erreur', message: 'La surface est un nombre entier.' })
  const { utilisateur } = rendre(
    <FormulaireDescriptionLogement
      logementId="l1"
      description={{
        ville: 'Lyon',
        surface_m2: 42,
        pieces: 2,
        meuble: false,
        disponible_le: null,
      }}
    />,
  )
  await utilisateur.clear(screen.getByLabelText(d.surface))
  await utilisateur.type(screen.getByLabelText(d.surface), '42,5')
  await utilisateur.selectOptions(screen.getByLabelText(d.meuble), 'oui')
  await utilisateur.type(screen.getByLabelText(d.disponible), '2027-01-15')
  await utilisateur.click(screen.getByRole('button', { name: d.bouton }))
  await screen.findByRole('alert')
  expect(valeur(screen.getByLabelText(d.ville))).toBe('Lyon')
  expect(valeur(screen.getByLabelText(d.surface))).toBe('42,5')
  expect(valeur(screen.getByLabelText(d.meuble))).toBe('oui')
  expect(valeur(screen.getByLabelText(d.disponible))).toBe('2027-01-15')
})

test("colocation : un refus garde aussi le garant commun, la langue, l'etendue et la solvabilite", async () => {
  const f = colocation.formulaire
  repond(m.ouvrirUneColocation, {
    statut: 'erreur',
    message: 'Une colocation compte au moins deux adresses.',
    courriels: 'a@exemple.fr',
    loyer: '1400',
  })
  const { utilisateur } = rendre(<FormulaireColocation verifiee />)
  await utilisateur.type(screen.getByLabelText(f.courriels), 'a@exemple.fr')
  await utilisateur.type(screen.getByLabelText(f.loyer), '1400')
  await utilisateur.selectOptions(screen.getByLabelText(f.garantCommun), '3')
  await utilisateur.selectOptions(screen.getByLabelText(interfaceEspace.invitation.locataire), 'en')
  await utilisateur.click(screen.getByRole('radio', { name: colocation.etendues.loyer_entier }))
  await utilisateur.click(screen.getByRole('radio', { name: colocation.solvabilites.commune }))
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  await screen.findByRole('alert')

  expect(valeur(screen.getByLabelText(f.courriels))).toBe('a@exemple.fr')
  expect(valeur(screen.getByLabelText(f.loyer))).toBe('1400')
  expect(valeur(screen.getByLabelText(f.garantCommun))).toBe('3')
  expect(valeur(screen.getByLabelText(interfaceEspace.invitation.locataire))).toBe('en')
  expect(coche('radio', colocation.etendues.loyer_entier)).toBe(true)
  expect(coche('radio', colocation.solvabilites.commune)).toBe(true)

  await utilisateur.type(screen.getByLabelText(f.courriels), '{Enter}b@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  const envoi = m.ouvrirUneColocation.mock.calls.at(-1)![1] as FormData
  expect(Object.fromEntries(envoi.entries())).toEqual({
    courriels: 'a@exemple.fr\nb@exemple.fr',
    garantCommun: '3',
    langueLocataire: 'en',
    loyerTotal: '1400',
    etendue: 'loyer_entier',
    solvabilite: 'commune',
  })
})

test('colocation : une ouverture reussie repart vide pour la suivante', async () => {
  const f = colocation.formulaire
  repond(m.ouvrirUneColocation, { statut: 'ouverte', colocation: 'c9', ouverts: 2, echecs: [] })
  const { utilisateur } = rendre(<FormulaireColocation verifiee />)
  await utilisateur.type(screen.getByLabelText(f.courriels), 'a@exemple.fr{Enter}b@exemple.fr')
  await utilisateur.type(screen.getByLabelText(f.loyer), '1400')
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  await screen.findByRole('status')
  expect(valeur(screen.getByLabelText(f.courriels))).toBe('')
})
