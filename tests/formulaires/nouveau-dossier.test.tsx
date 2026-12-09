// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { ouvrirUnDossier } = vi.hoisted(() => ({ ouvrirUnDossier: vi.fn() }))
vi.mock('@/lib/agences/action-dossier', () => ({ ouvrirUnDossier }))

import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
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
