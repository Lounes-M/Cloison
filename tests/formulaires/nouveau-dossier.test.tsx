// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { ouvrirUnDossier } = vi.hoisted(() => ({ ouvrirUnDossier: vi.fn() }))
vi.mock('@/lib/agences/action-dossier', () => ({ ouvrirUnDossier }))

import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
import { cautionnements } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { tableau as tableauEn } from '@/lib/content/en/espace'
import { tableau } from '@/lib/content/espace'
import { interfaceEspace } from '@/lib/content/interface'

test('une agence non verifiee ne peut ni saisir ni envoyer', () => {
  rendre(<FormulaireNouveauDossier verifiee={false} />)
  expect(screen.getByLabelText(tableau.nouveauChamp)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(tableau.nouveauLoyer)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(interfaceEspace.invitation.locataire)).toHaveProperty(
    'disabled',
    true,
  )
  expect(screen.getByRole('button', { name: tableau.nouveauBouton })).toHaveProperty(
    'disabled',
    true,
  )
})

test("l'adresse est obligatoire, le loyer se saisit en decimal et reprend sa valeur par defaut", () => {
  rendre(<FormulaireNouveauDossier verifiee loyerParDefaut="850" />)
  const courriel = screen.getByLabelText(tableau.nouveauChamp)
  expect(courriel.getAttribute('type')).toBe('email')
  expect(courriel.hasAttribute('required')).toBe(true)
  const loyer = screen.getByLabelText(tableau.nouveauLoyer)
  expect(loyer.getAttribute('inputmode')).toBe('decimal')
  expect(valeur(loyer)).toBe('850')
})

test("l'envoi porte l'adresse, le loyer, le logement et la langue du locataire", async () => {
  ouvrirUnDossier.mockResolvedValue({ statut: 'ouvert', email: 'l@exemple.fr' })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee logementId="logement-1" />)
  await utilisateur.type(screen.getByLabelText(tableau.nouveauChamp), 'l@exemple.fr')
  await utilisateur.type(screen.getByLabelText(tableau.nouveauLoyer), '912,50')
  await utilisateur.selectOptions(screen.getByLabelText(interfaceEspace.invitation.locataire), 'en')
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect(champsEnvoyes(ouvrirUnDossier)).toEqual({
    logement: 'logement-1',
    courriel: 'l@exemple.fr',
    langueLocataire: 'en',
    loyer: '912,50',
  })
  expect((await screen.findByRole('status')).textContent).toBe(
    tableau.nouveauSucces('l@exemple.fr'),
  )
  expect(screen.queryByRole('alert')).toBeNull()
})

test("le refus du serveur s'annonce et rend l'adresse et le loyer saisis", async () => {
  ouvrirUnDossier.mockResolvedValue({
    statut: 'erreur',
    message: 'Cette adresse est invalide.',
    valeur: 'locataire@',
    loyer: 'abc',
  })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee loyerParDefaut="850" />)
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Cette adresse est invalide.')
  expect(valeur(screen.getByLabelText(tableau.nouveauChamp))).toBe('locataire@')
  expect(valeur(screen.getByLabelText(tableau.nouveauLoyer))).toBe('abc')
})

test("un dossier ouvert mais incomplet dit le succes et l'echec du complement", async () => {
  ouvrirUnDossier.mockResolvedValue({ statut: 'ouvert', email: 'l@exemple.fr', incomplet: true })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee />)
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(tableau.nouveauComplementEchec)
  expect(screen.getByRole('status').textContent).toBe(tableau.nouveauSucces('l@exemple.fr'))
})

test("en anglais, les libelles suivent la langue de l'espace", () => {
  rendre(<FormulaireNouveauDossier verifiee />, 'en')
  expect(screen.getByLabelText(tableauEn.nouveauChamp)).toBeDefined()
  expect(screen.getByRole('button', { name: tableauEn.nouveauBouton })).toBeDefined()
})

// Le dossier d'un renouvellement (0111) : il nomme l'acte qu'il renouvelle.
const ACTE = '11111111-1111-4111-8111-111111111111'

test("le dossier d'un renouvellement designe l'acte, et dit que le lien est note", async () => {
  ouvrirUnDossier.mockResolvedValue({
    statut: 'ouvert',
    email: 'l@exemple.fr',
    renouvellement: 'note',
  })
  const { utilisateur } = rendre(
    <FormulaireNouveauDossier verifiee renouvelle={ACTE} logementId="logement-1" />,
  )
  await utilisateur.type(screen.getByLabelText(tableau.nouveauChamp), 'l@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect(champsEnvoyes(ouvrirUnDossier)).toMatchObject({
    renouvelle: ACTE,
    logement: 'logement-1',
    courriel: 'l@exemple.fr',
  })
  const statuts = (await screen.findAllByRole('status')).map((p) => p.textContent)
  expect(statuts).toEqual([
    tableau.nouveauSucces('l@exemple.fr'),
    cautionnements.renouvellement.succes,
  ])
  expect(screen.queryByRole('alert')).toBeNull()
})

test("un lien non note s'annonce comme une alerte, a cote du dossier ouvert", async () => {
  ouvrirUnDossier.mockResolvedValue({
    statut: 'ouvert',
    email: 'l@exemple.fr',
    renouvellement: 'perdu',
  })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee renouvelle={ACTE} />)
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(cautionnements.renouvellement.nonNote)
  // Le dossier existe : son succes reste dit, seul le lien manque.
  expect(screen.getByRole('status').textContent).toBe(tableau.nouveauSucces('l@exemple.fr'))
  expect(screen.queryByText(cautionnements.renouvellement.succes)).toBeNull()
})

test('un dossier ordinaire ne porte aucun acte a renouveler', async () => {
  ouvrirUnDossier.mockResolvedValue({ statut: 'ouvert', email: 'l@exemple.fr' })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee />)
  expect(document.querySelector('input[name="renouvelle"]')).toBeNull()
  await utilisateur.click(screen.getByRole('button', { name: tableau.nouveauBouton }))
  expect(champsEnvoyes(ouvrirUnDossier)).not.toHaveProperty('renouvelle')
  expect((await screen.findAllByRole('status')).map((p) => p.textContent)).toEqual([
    tableau.nouveauSucces('l@exemple.fr'),
  ])
})

test('en anglais, le lien du renouvellement se dit dans la langue de l espace', async () => {
  ouvrirUnDossier.mockResolvedValue({
    statut: 'ouvert',
    email: 'l@exemple.fr',
    renouvellement: 'perdu',
  })
  const { utilisateur } = rendre(<FormulaireNouveauDossier verifiee renouvelle={ACTE} />, 'en')
  await utilisateur.click(screen.getByRole('button', { name: tableauEn.nouveauBouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    cautionnementsEn.renouvellement.nonNote,
  )
})
