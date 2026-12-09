// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { saisirMonLoyer, fixerLeLoyer } = vi.hoisted(() => ({
  saisirMonLoyer: vi.fn(),
  fixerLeLoyer: vi.fn(),
}))
vi.mock('@/lib/locataire/action-loyer', () => ({ saisirMonLoyer }))
vi.mock('@/lib/agences/action-loyer', () => ({ fixerLeLoyer }))

import { FormulaireLoyer } from '@/components/forms/FormulaireLoyer'
import { FormulaireLoyerAgence } from '@/components/forms/FormulaireLoyerAgence'
import { loyerSaisi as loyerSaisiEn } from '@/lib/content/en/loyer'
import { loyerAgence } from '@/lib/content/espace'
import { espace } from '@/lib/content/locataire'
import { loyerSaisi } from '@/lib/content/loyer'

// Les deux formulaires partagent la meme lecture du loyer : memes refus
// locaux, memes messages, que ce soit le locataire ou l'agence qui saisit.
describe.each([
  {
    nom: 'locataire',
    action: saisirMonLoyer,
    champ: espace.loyerChamp,
    bouton: espace.loyerBouton,
    succes: espace.loyerSucces,
    monter: (actuel = '') => <FormulaireLoyer dossierId="d1" loyerActuel={actuel} />,
  },
  {
    nom: 'agence',
    action: fixerLeLoyer,
    champ: loyerAgence.champ,
    bouton: loyerAgence.bouton,
    succes: loyerAgence.succes,
    monter: (actuel = '') => <FormulaireLoyerAgence dossierId="d1" loyerActuel={actuel} />,
  },
])('loyer saisi par : $nom', ({ action, champ, bouton, succes, monter }) => {
  test('le champ est obligatoire, decimal, et reprend le loyer connu', () => {
    rendre(monter('850'))
    const loyer = screen.getByLabelText(champ)
    expect(loyer.hasAttribute('required')).toBe(true)
    expect(loyer.getAttribute('inputmode')).toBe('decimal')
    expect(valeur(loyer)).toBe('850')
    expect(loyer.hasAttribute('aria-invalid')).toBe(false)
  })

  test.each([
    ['', loyerSaisi.illisible],
    ['abc', loyerSaisi.illisible],
    ['850,123', loyerSaisi.illisible],
    ['0', loyerSaisi.negatif],
    ['-850', loyerSaisi.negatif],
    ['99999999999', loyerSaisi.plafond],
  ])('la saisie « %s » est refusee sur place, sans appel au serveur', async (saisie, message) => {
    const { utilisateur } = rendre(monter())
    if (saisie) await utilisateur.type(screen.getByLabelText(champ), saisie)
    await utilisateur.click(screen.getByRole('button', { name: bouton }))

    expect(action).not.toHaveBeenCalled()
    const alerte = screen.getByRole('alert')
    expect(alerte.textContent).toBe(message)
    const loyer = screen.getByLabelText(champ)
    expect(loyer.getAttribute('aria-invalid')).toBe('true')
    expect(loyer.getAttribute('aria-describedby')).toBe(alerte.id)
  })

  test("le refus local s'efface des la premiere correction", async () => {
    const { utilisateur } = rendre(monter())
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    expect(screen.getByRole('alert')).toBeDefined()
    await utilisateur.type(screen.getByLabelText(champ), '8')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(champ).hasAttribute('aria-invalid')).toBe(false)
  })

  test.each(['850', '912,50', '1 250 €'])(
    'la saisie « %s » part vers le serveur',
    async (saisie) => {
      action.mockResolvedValue({ statut: 'enregistre' })
      const { utilisateur } = rendre(monter())
      await utilisateur.type(screen.getByLabelText(champ), saisie)
      await utilisateur.click(screen.getByRole('button', { name: bouton }))
      expect(champsEnvoyes(action)).toEqual({ dossier: 'd1', loyer: saisie })
      expect((await screen.findByRole('status')).textContent).toBe(succes)
      expect(screen.queryByRole('alert')).toBeNull()
    },
  )

  test("le refus du serveur s'annonce sur le champ et rend la saisie", async () => {
    action.mockResolvedValue({
      statut: 'erreur',
      message: 'Le garant a déjà déclaré son engagement.',
      valeur: '900',
    })
    const { utilisateur } = rendre(monter('850'))
    await utilisateur.clear(screen.getByLabelText(champ))
    await utilisateur.type(screen.getByLabelText(champ), '900')
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toBe('Le garant a déjà déclaré son engagement.')
    expect(valeur(screen.getByLabelText(champ))).toBe('900')
    expect(screen.getByLabelText(champ).getAttribute('aria-invalid')).toBe('true')
  })

  test('en anglais, le refus local est en anglais', async () => {
    const { utilisateur } = rendre(monter(), 'en')
    await utilisateur.type(screen.getByRole('textbox'), 'abc')
    await utilisateur.click(screen.getByRole('button'))
    expect(screen.getByRole('alert').textContent).toBe(loyerSaisiEn.illisible)
  })
})
