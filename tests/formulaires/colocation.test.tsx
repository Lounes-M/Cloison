// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { ouvrirUneColocation } = vi.hoisted(() => ({ ouvrirUneColocation: vi.fn() }))
vi.mock('@/lib/agences/action-colocation', () => ({ ouvrirUneColocation }))

import { FormulaireColocation } from '@/components/forms/FormulaireColocation'
import { colocation } from '@/lib/content/colocation'

const f = colocation.formulaire
const radio = (libelle: string) => screen.getByRole('radio', { name: libelle }) as HTMLInputElement

test('une agence non verifiee ne peut rien saisir ni envoyer', () => {
  rendre(<FormulaireColocation verifiee={false} />)
  expect(screen.getByLabelText(f.courriels)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(f.loyer)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(f.garantCommun)).toHaveProperty('disabled', true)
  expect(radio(colocation.etendues.part).matches(':disabled')).toBe(true)
  expect(screen.getByRole('button', { name: f.bouton })).toHaveProperty('disabled', true)
})

test('adresses et loyer total sont obligatoires, le loyer reprend sa valeur par defaut', () => {
  rendre(<FormulaireColocation verifiee loyerParDefaut="1200" />)
  const courriels = screen.getByLabelText(f.courriels)
  expect(courriels.hasAttribute('required')).toBe(true)
  expect(document.getElementById(courriels.getAttribute('aria-describedby')!)?.textContent).toBe(
    f.courrielsAide,
  )
  const loyer = screen.getByLabelText(f.loyer)
  expect(loyer.hasAttribute('required')).toBe(true)
  expect(loyer.getAttribute('inputmode')).toBe('decimal')
  expect(valeur(loyer)).toBe('1200')
})

test('chacun sa part : la solvabilite est desactivee et ne part pas', async () => {
  ouvrirUneColocation.mockResolvedValue({ statut: 'erreur', message: 'refus' })
  const { utilisateur } = rendre(<FormulaireColocation verifiee />)
  expect(radio(colocation.etendues.part).checked).toBe(true)
  expect(radio(colocation.solvabilites.commune).matches(':disabled')).toBe(true)
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  expect(champsEnvoyes(ouvrirUneColocation)).toMatchObject({ etendue: 'part' })
  expect(champsEnvoyes(ouvrirUneColocation)).not.toHaveProperty('solvabilite')
})

test('loyer entier : la solvabilite se choisit, individuelle par defaut', async () => {
  ouvrirUneColocation.mockResolvedValue({ statut: 'erreur', message: 'refus' })
  const { utilisateur } = rendre(<FormulaireColocation verifiee />)
  await utilisateur.click(radio(colocation.etendues.loyer_entier))
  expect(radio(colocation.solvabilites.commune).matches(':disabled')).toBe(false)
  expect(radio(colocation.solvabilites.individuelle).checked).toBe(true)
  await utilisateur.click(radio(colocation.solvabilites.commune))
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  expect(champsEnvoyes(ouvrirUneColocation)).toMatchObject({
    etendue: 'loyer_entier',
    solvabilite: 'commune',
  })
})

test("l'ouverture porte les adresses, le loyer, le logement et le garant commun", async () => {
  ouvrirUneColocation.mockResolvedValue({
    statut: 'ouverte',
    colocation: 'c9',
    ouverts: 2,
    echecs: [],
  })
  const { utilisateur } = rendre(<FormulaireColocation verifiee logementId="l1" />)
  await utilisateur.type(screen.getByLabelText(f.courriels), 'a@exemple.fr{Enter}b@exemple.fr')
  await utilisateur.type(screen.getByLabelText(f.loyer), '1400')
  await utilisateur.selectOptions(screen.getByLabelText(f.garantCommun), '2')
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  expect(champsEnvoyes(ouvrirUneColocation)).toEqual({
    logement: 'l1',
    courriels: 'a@exemple.fr\nb@exemple.fr',
    garantCommun: '2',
    langueLocataire: 'fr',
    loyerTotal: '1400',
    etendue: 'part',
  })
  const succes = await screen.findByRole('status')
  expect(succes.textContent).toContain(f.succes(2))
  expect(screen.getByRole('link', { name: f.voir }).getAttribute('href')).toBe(
    '/espace/colocations/c9',
  )
  expect(screen.queryByRole('alert')).toBeNull()
})

test('les adresses qui ont echoue sont nommees a cote du succes', async () => {
  ouvrirUneColocation.mockResolvedValue({
    statut: 'ouverte',
    colocation: 'c9',
    ouverts: 1,
    echecs: ['b@exemple.fr', 'c@exemple.fr'],
  })
  const { utilisateur } = rendre(<FormulaireColocation verifiee />)
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    f.echecs('b@exemple.fr, c@exemple.fr'),
  )
  expect(screen.getByRole('status')).toBeDefined()
})

test("le refus du serveur s'annonce et rend adresses et loyer", async () => {
  ouvrirUneColocation.mockResolvedValue({
    statut: 'erreur',
    message: 'Une colocation compte au moins deux adresses.',
    courriels: 'a@exemple.fr',
    loyer: '1400',
  })
  const { utilisateur } = rendre(<FormulaireColocation verifiee loyerParDefaut="1200" />)
  await utilisateur.type(screen.getByLabelText(f.courriels), 'a@exemple.fr')
  await utilisateur.clear(screen.getByLabelText(f.loyer))
  await utilisateur.type(screen.getByLabelText(f.loyer), '1400')
  await utilisateur.click(screen.getByRole('button', { name: f.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Une colocation compte au moins deux adresses.',
  )
  expect(valeur(screen.getByLabelText(f.courriels))).toBe('a@exemple.fr')
  expect(valeur(screen.getByLabelText(f.loyer))).toBe('1400')
})

test('ajouter un colocataire ne redemande ni loyer, ni etendue, ni solvabilite', async () => {
  ouvrirUneColocation.mockResolvedValue({
    statut: 'ouverte',
    colocation: 'c9',
    ouverts: 1,
    echecs: [],
  })
  const { utilisateur } = rendre(<FormulaireColocation verifiee colocationId="c9" />)
  expect(screen.queryByLabelText(f.loyer)).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  await utilisateur.type(screen.getByLabelText(f.courrielsAjout), 'd@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: f.boutonAjout }))
  expect(champsEnvoyes(ouvrirUneColocation)).toEqual({
    colocation: 'c9',
    courriels: 'd@exemple.fr',
    garantCommun: '1',
    langueLocataire: 'fr',
  })
  await screen.findByRole('status')
  // Deja sur la page de la colocation : pas de lien vers elle-meme.
  expect(screen.queryByRole('link', { name: f.voir })).toBeNull()
})
