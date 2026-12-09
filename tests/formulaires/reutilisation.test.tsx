// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { rendre } from './outils'

const actions = vi.hoisted(() => ({ listerPiecesReutilisables: vi.fn(), copierPiece: vi.fn() }))
vi.mock('@/lib/garant/action-reutilisation', () => actions)

import { FormulaireReutilisation } from '@/components/forms/FormulaireReutilisation'
import { reutilisation } from '@/lib/content/reutilisation'

const LIEN = 'https://cloison.example/garant/ancien-lien'
const PIECES = [
  { id: 'p1', nature: 'bulletin_paie', date: '2026-11-03T10:00:00Z', taille: 2048 },
  { id: 'p2', nature: 'avis_imposition', date: '2026-10-01T10:00:00Z', taille: 4096 },
]
const envoi = (action: { mock: { calls: unknown[][] } }) =>
  Object.fromEntries((action.mock.calls.at(-1)![0] as FormData).entries())
const lien = () => screen.getByLabelText(reutilisation.lien)

async function lister(pieces = PIECES) {
  actions.listerPiecesReutilisables.mockResolvedValue({ statut: 'liste', pieces })
  const rendu = rendre(<FormulaireReutilisation dossierId="d1" />)
  await rendu.utilisateur.type(lien(), LIEN)
  await rendu.utilisateur.click(screen.getByRole('button', { name: reutilisation.chercher }))
  return rendu
}

test('le lien source est une adresse obligatoire, bornee, sans correcteur', () => {
  rendre(<FormulaireReutilisation dossierId="d1" />)
  expect(lien().getAttribute('type')).toBe('url')
  expect(lien().hasAttribute('required')).toBe(true)
  expect(lien().getAttribute('maxlength')).toBe('4096')
  expect(lien().getAttribute('spellcheck')).toBe('false')
})

test.each(['', 'pas un lien'])('le lien « %s » ne part pas', async (saisie) => {
  const { utilisateur } = rendre(<FormulaireReutilisation dossierId="d1" />)
  if (saisie) await utilisateur.type(lien(), saisie)
  await utilisateur.click(screen.getByRole('button', { name: reutilisation.chercher }))
  expect(actions.listerPiecesReutilisables).not.toHaveBeenCalled()
})

test('chercher liste les pieces ; copier exige une piece et le consentement', async () => {
  const { utilisateur } = await lister()
  expect(envoi(actions.listerPiecesReutilisables)).toEqual({ dossier: 'd1', lien_source: LIEN })

  const pieces = (await screen.findByLabelText(reutilisation.piece)) as HTMLSelectElement
  expect(pieces.required).toBe(true)
  expect([...pieces.options].map((o) => o.value)).toEqual(['', 'p1', 'p2'])
  expect(pieces.options[1]?.textContent).toContain('2 Ko')
  const copier = screen.getByRole('button', { name: reutilisation.copier })

  await utilisateur.click(copier)
  await utilisateur.selectOptions(pieces, 'p2')
  await utilisateur.click(copier)
  expect(actions.copierPiece).not.toHaveBeenCalled()

  actions.copierPiece.mockResolvedValue({ statut: 'copie' })
  await utilisateur.click(screen.getByLabelText(reutilisation.consentement))
  await utilisateur.click(copier)
  expect(envoi(actions.copierPiece)).toEqual({
    dossier: 'd1',
    lien_source: LIEN,
    piece: 'p2',
    consentement: 'copie-v1',
  })
  expect((await screen.findByText(reutilisation.succes)).getAttribute('role')).toBe('status')
  // Une fois copiee, on repart d'une recherche, pas d'une seconde copie.
  expect(screen.getByRole('button', { name: reutilisation.chercher })).toBeDefined()
})

test('un ancien dossier sans piece reutilisable le dit et bloque la copie', async () => {
  await lister([])
  expect(await screen.findByText(reutilisation.vide)).toBeDefined()
  expect(screen.getByRole('button', { name: reutilisation.copier })).toHaveProperty(
    'disabled',
    true,
  )
  expect(screen.queryByLabelText(reutilisation.piece)).toBeNull()
})

test('modifier le lien oublie la liste : on ne copie pas depuis un autre dossier', async () => {
  const { utilisateur } = await lister()
  await screen.findByLabelText(reutilisation.piece)
  await utilisateur.type(lien(), '2')
  expect(screen.queryByLabelText(reutilisation.piece)).toBeNull()
  expect(screen.getByRole('button', { name: reutilisation.chercher })).toBeDefined()
})

test.each([
  [
    'refuse par le serveur',
    () =>
      actions.listerPiecesReutilisables.mockResolvedValue({
        statut: 'erreur',
        message: 'Ce lien a expiré.',
      }),
    'Ce lien a expiré.',
  ],
  [
    'en panne',
    () => actions.listerPiecesReutilisables.mockRejectedValue(new Error('reseau')),
    reutilisation.erreur,
  ],
])("un lien %s s'annonce comme une alerte", async (_cas, preparer, message) => {
  preparer()
  const { utilisateur } = rendre(<FormulaireReutilisation dossierId="d1" />)
  await utilisateur.type(lien(), LIEN)
  await utilisateur.click(screen.getByRole('button', { name: reutilisation.chercher }))
  expect((await screen.findByRole('alert')).textContent).toBe(message)
})
