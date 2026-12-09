// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { declarerMonEngagement, gererBrouillon } = vi.hoisted(() => ({
  declarerMonEngagement: vi.fn(),
  gererBrouillon: vi.fn(),
}))
vi.mock('@/lib/garant/action-engagement', () => ({ declarerMonEngagement }))
vi.mock('@/lib/brouillons/action', () => ({ gererBrouillon }))

import { FormulaireEngagement } from '@/components/forms/FormulaireEngagement'
import { brouillons } from '@/lib/content/brouillons'
import { engagement, lectureRevenus } from '@/lib/content/garant'

const ACTUEL = {
  profil: 'salarie',
  couvre: 'loyer',
  montant: '1 200',
  jusquAu: '2029-08-31',
  solidaire: false,
  revenu: '3 200',
} as const

const formulaire = (actuel: typeof ACTUEL | null = null) => (
  <FormulaireEngagement actuel={actuel} dossierId="d1" version={4} />
)

test('un formulaire vierge propose loyer et charges, solidaire, salarie', () => {
  rendre(formulaire())
  expect(valeur(screen.getByLabelText(engagement.profil))).toBe('salarie')
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('')
  expect(screen.getByLabelText(engagement.revenu).getAttribute('inputmode')).toBe('decimal')
  expect(screen.getByLabelText(engagement.montant).getAttribute('inputmode')).toBe('decimal')
  expect(screen.getByLabelText(engagement.jusquAu).getAttribute('type')).toBe('date')
  const couvre = engagement.couvreOptions.find((o) => o.valeur === 'loyer_charges')!
  expect(screen.getByRole('radio', { name: couvre.libelle })).toHaveProperty('checked', true)
  expect(screen.getByRole('checkbox', { name: new RegExp(engagement.solidaire) })).toHaveProperty(
    'checked',
    true,
  )
})

test('chaque champ est decrit par son aide', () => {
  rendre(formulaire())
  for (const [libelle, aide] of [
    [engagement.profil, engagement.profilAide],
    [engagement.revenu, engagement.revenuAide],
    [engagement.montant, engagement.montantAide],
    [engagement.jusquAu, engagement.jusquAuAide],
  ] as const) {
    const champ = screen.getByLabelText(libelle)
    expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(aide)
  }
})

test("l'envoi porte l'engagement deja declare et la version des conditions", async () => {
  declarerMonEngagement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(formulaire(ACTUEL))
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  // Une case decochee ne part pas : l'absence de `solidaire` vaut non.
  expect(champsEnvoyes(declarerMonEngagement)).toEqual({
    dossier: 'd1',
    versionConditions: '4',
    profil: 'salarie',
    revenu: '3 200',
    couvre: 'loyer',
    montant: '1 200',
    jusquAu: '2029-08-31',
  })
})

test("le refus du serveur s'annonce sans effacer la saisie", async () => {
  declarerMonEngagement.mockResolvedValue({
    statut: 'erreur',
    message: 'Indiquez votre revenu mensuel.',
  })
  const { utilisateur } = rendre(formulaire())
  await utilisateur.type(screen.getByLabelText(engagement.montant), '900')
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Indiquez votre revenu mensuel.')
  expect(screen.queryByText(engagement.succes)).toBeNull()
})

test("l'enregistrement s'annonce, avec son avertissement, et prend le focus", async () => {
  declarerMonEngagement.mockResolvedValue({
    statut: 'enregistre',
    avertissement: 'Votre revenu est inférieur à trois fois le loyer.',
  })
  const { utilisateur } = rendre(formulaire(ACTUEL))
  await utilisateur.click(screen.getByRole('button', { name: engagement.bouton }))
  const annonce = await screen.findByText(engagement.succes)
  const bloc = annonce.parentElement!
  expect(bloc.getAttribute('role')).toBe('status')
  expect(bloc.textContent).toContain('Votre revenu est inférieur à trois fois le loyer.')
  expect(document.activeElement).toBe(bloc)
})

test('sans lecture activee, aucune proposition de lecture automatique', () => {
  rendre(formulaire())
  expect(screen.queryByText(lectureRevenus.titre)).toBeNull()
})

test('garder un brouillon envoie la saisie en cours sans declarer l engagement', async () => {
  gererBrouillon.mockResolvedValue({ revision: 'r1', message: brouillons.sauvegarde })
  const { utilisateur } = rendre(formulaire())
  await utilisateur.type(screen.getByLabelText(engagement.revenu), '2 500')
  await utilisateur.click(screen.getByRole('button', { name: brouillons.sauvegarder }))
  expect(champsEnvoyes(gererBrouillon)).toMatchObject({
    dossier: 'd1',
    revenu: '2 500',
    brouillonOperation: 'sauver',
    brouillonRevision: '',
  })
  expect(declarerMonEngagement).not.toHaveBeenCalled()
  expect((await screen.findByRole('status')).textContent).toBe(brouillons.sauvegarde)
  // Un brouillon connu peut etre supprime, avec sa revision.
  await utilisateur.click(screen.getByRole('button', { name: brouillons.supprimer }))
  expect(champsEnvoyes(gererBrouillon)).toMatchObject({
    brouillonOperation: 'supprimer',
    brouillonRevision: 'r1',
  })
})

test("reprendre un brouillon ne remplace la saisie qu'apres confirmation", async () => {
  gererBrouillon.mockResolvedValue({
    revision: 'r1',
    saisie: { revenu: '4 100', montant: '1 500', couvre: 'loyer', solidaire: false },
  })
  const { utilisateur } = rendre(formulaire())
  await utilisateur.type(screen.getByLabelText(engagement.revenu), '2 500')
  await utilisateur.click(screen.getByRole('button', { name: brouillons.reprendre }))
  const confirmer = await screen.findByRole('button', { name: brouillons.confirmer })
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('2 500')

  await utilisateur.click(confirmer)
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('4 100')
  expect(valeur(screen.getByLabelText(engagement.montant))).toBe('1 500')
  const loyerSeul = engagement.couvreOptions.find((o) => o.valeur === 'loyer')!
  expect(screen.getByRole('radio', { name: loyerSeul.libelle })).toHaveProperty('checked', true)
  expect(screen.getByRole('checkbox', { name: new RegExp(engagement.solidaire) })).toHaveProperty(
    'checked',
    false,
  )
})

test("un brouillon refuse ou injoignable s'annonce et laisse la saisie en place", async () => {
  gererBrouillon.mockResolvedValueOnce({ erreur: brouillons.conflit })
  const { utilisateur } = rendre(formulaire())
  await utilisateur.type(screen.getByLabelText(engagement.revenu), '2 500')
  await utilisateur.click(screen.getByRole('button', { name: brouillons.sauvegarder }))
  expect((await screen.findByRole('alert')).textContent).toBe(brouillons.conflit)

  gererBrouillon.mockRejectedValueOnce(new Error('reseau'))
  await utilisateur.click(screen.getByRole('button', { name: brouillons.sauvegarder }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(brouillons.erreur))
  expect(valeur(screen.getByLabelText(engagement.revenu))).toBe('2 500')
})
