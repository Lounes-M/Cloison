// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { rendre } from './outils'

import { ExportRegistre } from '@/components/agences/ExportRegistre'
import { cautionnements } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { exportsRegistres } from '@/lib/content/exports-registres'

// L'export du registre des cautionnements (0111) : le seul export de l'espace
// qui porte des noms. Il suit l'affichage choisi sur la page, et ne livre
// jamais de fichier partiel.
const t = cautionnements.export
const recuperer = vi.fn()
const creerObjet = vi.fn(() => 'blob:registre')
const revoquer = vi.fn()
/** Les fichiers que le navigateur aurait enregistres : leur nom et leur adresse. */
const telecharges: { nom: string; adresse: string }[] = []

const csv = (texte = 'Référence acte;Locataire\r\n') =>
  new Response(texte, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } })

beforeEach(() => {
  vi.stubGlobal('fetch', recuperer)
  // jsdom ne sait pas fabriquer d'adresse d'objet.
  URL.createObjectURL = creerObjet
  URL.revokeObjectURL = revoquer
  telecharges.length = 0
  // jsdom ne telecharge rien : le clic sur le lien du fichier est note ici.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    telecharges.push({ nom: this.download, adresse: this.href })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  recuperer.mockReset()
})

test('le registre des cautionnements s annonce avec ses noms et son journal', () => {
  rendre(<ExportRegistre registre="cautionnements" filtre="fin_proche" />)
  expect(screen.getByRole('region', { name: t.titre })).toBeDefined()
  expect(screen.getByText(t.aide)).toBeDefined()
  // L'agence sait, avant de cliquer, que le fichier nomme des personnes et que l'export est note.
  expect(t.aide).toContain('avec le nom des locataires et des garants')
  expect(t.aide).toContain('noté au journal')
  expect(screen.getByRole('button', { name: t.telecharger })).toBeDefined()
  // Les autres registres gardent leur texte : celui-ci ne le remplace que pour lui.
  expect(screen.queryByText(exportsRegistres.aide)).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('')
})

test.each([
  ['fin_proche', '/espace/exports/cautionnements?filtre=fin_proche'],
  ['tous', '/espace/exports/cautionnements?filtre=tous'],
  // Quoi qu'on lui passe, l'affichage reste un seul parametre de l'adresse.
  ['a b&c=d', '/espace/exports/cautionnements?filtre=a%20b%26c%3Dd'],
])('l export suit l affichage choisi (%s)', async (filtre, adresse) => {
  recuperer.mockResolvedValue(csv())
  const { utilisateur } = rendre(<ExportRegistre registre="cautionnements" filtre={filtre} />)
  await utilisateur.click(screen.getByRole('button', { name: t.telecharger }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(exportsRegistres.succes))
  expect(recuperer).toHaveBeenCalledTimes(1)
  expect(recuperer.mock.calls[0]![0]).toBe(adresse)
  // Jamais de cache, jamais de redirection suivie : le fichier vient de cette adresse ou pas du tout.
  expect(recuperer.mock.calls[0]![1]).toMatchObject({ cache: 'no-store', redirect: 'error' })
  expect(creerObjet).toHaveBeenCalledTimes(1)
  expect(telecharges).toEqual([{ nom: 'cloison-cautionnements.csv', adresse: 'blob:registre' }])
})

test('les autres registres s exportent sans parametre', async () => {
  recuperer.mockResolvedValue(csv())
  const { utilisateur } = rendre(<ExportRegistre registre="archives" />)
  await utilisateur.click(screen.getByRole('button', { name: exportsRegistres.telecharger }))
  await waitFor(() => expect(recuperer).toHaveBeenCalled())
  expect(recuperer.mock.calls[0]![0]).toBe('/espace/exports/archives')
})

test('au-dela de mille lignes, aucun fichier partiel n est livre', async () => {
  recuperer.mockResolvedValue(new Response('Export indisponible.', { status: 413 }))
  const { utilisateur } = rendre(<ExportRegistre registre="cautionnements" filtre="tous" />)
  await utilisateur.click(screen.getByRole('button', { name: t.telecharger }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(exportsRegistres.limite))
  expect(creerObjet).not.toHaveBeenCalled()
  expect(telecharges).toEqual([])
})

test.each([
  ['un refus', () => new Response('Export indisponible.', { status: 403 })],
  [
    'une page a la place du fichier',
    () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }),
  ],
  ['un fichier vide', () => csv('')],
])('%s se dit, sans rien telecharger', async (_cas, reponse) => {
  recuperer.mockResolvedValue(reponse())
  const { utilisateur } = rendre(<ExportRegistre registre="cautionnements" filtre="tous" />)
  await utilisateur.click(screen.getByRole('button', { name: t.telecharger }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(exportsRegistres.erreur))
  expect(creerObjet).not.toHaveBeenCalled()
  expect(telecharges).toEqual([])
})

test('en anglais, l export suit la langue de l espace', () => {
  rendre(<ExportRegistre registre="cautionnements" filtre="tous" />, 'en')
  expect(screen.getByRole('button', { name: cautionnementsEn.export.telecharger })).toBeDefined()
  expect(screen.getByText(cautionnementsEn.export.aide)).toBeDefined()
})
