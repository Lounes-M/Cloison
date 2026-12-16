// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { ouvrirMonDossier } = vi.hoisted(() => ({ ouvrirMonDossier: vi.fn() }))
vi.mock('@/lib/locataire/action-ouverture', () => ({ ouvrirMonDossier }))

import { FormulaireOuverture } from '@/components/forms/FormulaireOuverture'
import { candidature } from '@/lib/content/candidature'
import * as en from '@/lib/content/en/formulaires'
import { porte } from '@/lib/content/locataire'

const CANDIDATURE = { code: 'abc', agence: 'Agence du Port' }

test("l'adresse est obligatoire et decrite par son aide", () => {
  rendre(<FormulaireOuverture />)
  const champ = screen.getByLabelText(porte.champ)
  expect(champ.getAttribute('type')).toBe('email')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.hasAttribute('aria-invalid')).toBe(false)
  expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(
    porte.aide,
  )
  expect(screen.queryByRole('checkbox')).toBeNull()
})

test("l'ouverture reussie remplace le formulaire et prend le focus", async () => {
  ouvrirMonDossier.mockResolvedValue({ statut: 'envoye' })
  const { utilisateur } = rendre(<FormulaireOuverture langue="en" />)
  await utilisateur.type(screen.getByLabelText(en.porte.champ), 'l@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: en.porte.bouton }))
  expect(champsEnvoyes(ouvrirMonDossier)).toEqual({ langue: 'en', courriel: 'l@exemple.fr' })
  const titre = await screen.findByText(en.porte.succesTitre)
  expect(document.activeElement).toBe(titre.parentElement)
  expect(screen.queryByRole('button')).toBeNull()
})

test("une adresse refusee s'annonce sur le champ, pas en tete de formulaire", async () => {
  ouvrirMonDossier.mockResolvedValue({
    statut: 'erreur',
    message: 'Cette adresse est invalide.',
    valeur: 'locataire@',
    champ: 'courriel',
  })
  const { utilisateur } = rendre(<FormulaireOuverture />)
  await utilisateur.type(screen.getByLabelText(porte.champ), 'locataire@')
  await utilisateur.click(screen.getByRole('button', { name: porte.bouton }))
  const alertes = await screen.findAllByRole('alert')
  expect(alertes.map((a) => a.textContent)).toEqual(['Cette adresse est invalide.'])
  const champ = screen.getByLabelText(porte.champ)
  expect(valeur(champ)).toBe('locataire@')
  expect(champ.getAttribute('aria-invalid')).toBe('true')
  expect(champ.getAttribute('aria-describedby')?.split(' ')[0]).toBe(alertes[0]!.id)
})

test("une erreur sans champ s'annonce en tete, sans accuser l'adresse", async () => {
  ouvrirMonDossier.mockResolvedValue({
    statut: 'erreur',
    message: 'Trop de demandes. Réessayez plus tard.',
    valeur: 'l@exemple.fr',
  })
  const { utilisateur } = rendre(<FormulaireOuverture />)
  await utilisateur.click(screen.getByRole('button', { name: porte.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Trop de demandes. Réessayez plus tard.',
  )
  expect(screen.getByLabelText(porte.champ).hasAttribute('aria-invalid')).toBe(false)
})

test("depuis une annonce, l'accord nomme l'agence et part avec le code", async () => {
  ouvrirMonDossier.mockResolvedValue({ statut: 'envoye', candidature: 'rattachee' })
  const { utilisateur } = rendre(<FormulaireOuverture candidature={CANDIDATURE} />)
  const accord = screen.getByLabelText(candidature.page.accord('Agence du Port'))
  expect(accord.hasAttribute('required')).toBe(true)
  await utilisateur.type(screen.getByLabelText(porte.champ), 'l@exemple.fr')
  await utilisateur.click(accord)
  await utilisateur.click(screen.getByRole('button', { name: porte.bouton }))
  expect(champsEnvoyes(ouvrirMonDossier)).toEqual({
    langue: 'fr',
    courriel: 'l@exemple.fr',
    candidature: 'abc',
    accord: 'on',
  })
  expect(await screen.findByText(candidature.page.rattache)).toBeDefined()
})

test("depuis un QR code, l'origine du lien part avec le code, et seulement alors", async () => {
  ouvrirMonDossier.mockResolvedValue({ statut: 'envoye', candidature: 'rattachee' })
  const { utilisateur } = rendre(
    <FormulaireOuverture candidature={{ ...CANDIDATURE, origine: 'fiche' }} langue="en" />,
  )
  const cache = document.querySelector('input[name="origine"]')
  expect(cache?.getAttribute('type')).toBe('hidden')
  await utilisateur.type(screen.getByLabelText(en.porte.champ), 'l@exemple.fr')
  await utilisateur.click(screen.getByRole('checkbox'))
  await utilisateur.click(screen.getByRole('button', { name: en.porte.bouton }))
  expect(champsEnvoyes(ouvrirMonDossier)).toEqual({
    langue: 'en',
    courriel: 'l@exemple.fr',
    candidature: 'abc',
    origine: 'fiche',
    accord: 'on',
  })
})

test("sans origine, ou sans candidature, aucun champ d'origine n'existe", () => {
  rendre(<FormulaireOuverture candidature={{ ...CANDIDATURE, origine: null }} />)
  expect(document.querySelector('input[name="origine"]')).toBeNull()
  expect(document.querySelector('input[name="candidature"]')).not.toBeNull()
  document.body.innerHTML = ''
  rendre(<FormulaireOuverture />)
  expect(document.querySelector('input[name="origine"]')).toBeNull()
})

test('un accord refuse par le serveur se rattache a la case', async () => {
  ouvrirMonDossier.mockResolvedValue({
    statut: 'erreur',
    message: 'Cochez votre accord.',
    valeur: 'l@exemple.fr',
    champ: 'accord',
  })
  const { utilisateur } = rendre(<FormulaireOuverture candidature={CANDIDATURE} />)
  await utilisateur.click(screen.getByRole('button', { name: porte.bouton }))
  const alertes = await screen.findAllByRole('alert')
  expect(alertes.map((a) => a.textContent)).toEqual(['Cochez votre accord.'])
  const accord = screen.getByRole('checkbox')
  expect(accord.getAttribute('aria-invalid')).toBe('true')
  expect(accord.getAttribute('aria-describedby')).toBe(alertes[0]!.id)
  expect(screen.getByLabelText(porte.champ).hasAttribute('aria-invalid')).toBe(false)
})

test("un dossier ouvert sans rattachement a l'annonce le dit", async () => {
  ouvrirMonDossier.mockResolvedValue({ statut: 'envoye', candidature: 'echouee' })
  const { utilisateur } = rendre(<FormulaireOuverture candidature={CANDIDATURE} />)
  await utilisateur.click(screen.getByRole('button', { name: porte.bouton }))
  expect(await screen.findByText(candidature.page.nonRattache)).toBeDefined()
})
