// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const actions = vi.hoisted(() => ({ attribuerLeLogement: vi.fn(), decrireLeLogement: vi.fn() }))
vi.mock('@/lib/agences/action-logements', () => actions)

import { FormulaireAttributionLogement } from '@/components/forms/FormulaireAttributionLogement'
import { FormulaireDescriptionLogement } from '@/components/forms/FormulaireDescriptionLogement'
import { candidature } from '@/lib/content/candidature'
import { logements } from '@/lib/content/logements'

const a = logements.attribution
const d = candidature.description
const RETENUS = [
  { id: 'd1', reference: 'CL-2026-0041' },
  { id: 'd2', reference: 'CL-2026-0042' },
]

test('attribuer propose les dossiers retenus et demande une confirmation', () => {
  rendre(<FormulaireAttributionLogement logementId="l1" retenus={RETENUS} />)
  const liste = screen.getByLabelText(a.champ) as HTMLSelectElement
  expect([...liste.options].map((o) => o.textContent)).toEqual(['CL-2026-0041', 'CL-2026-0042'])
  expect(liste.value).toBe('d1')
  expect(screen.getByLabelText(a.confirmation).hasAttribute('required')).toBe(true)
})

test("l'attribution confirmee part, et le bilan remplace le formulaire", async () => {
  actions.attribuerLeLogement.mockResolvedValue({ statut: 'attribue', refuses: 2, enCours: 1 })
  const { utilisateur } = rendre(
    <FormulaireAttributionLogement logementId="l1" retenus={RETENUS} />,
  )
  await utilisateur.selectOptions(screen.getByLabelText(a.champ), 'd2')
  await utilisateur.click(screen.getByLabelText(a.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: a.bouton }))
  expect(champsEnvoyes(actions.attribuerLeLogement)).toEqual({
    logement: 'l1',
    dossier: 'd2',
    confirme: 'oui',
  })
  expect((await screen.findByRole('status')).textContent).toBe(a.succes(2, 1))
  expect(screen.queryByRole('button')).toBeNull()
})

test("sans confirmation, c'est le serveur qui refuse, et son message s'annonce", async () => {
  // Le formulaire est `noValidate` : la case non cochee part telle quelle.
  actions.attribuerLeLogement.mockResolvedValue({
    statut: 'erreur',
    message: 'Confirmez l’attribution.',
  })
  const { utilisateur } = rendre(
    <FormulaireAttributionLogement logementId="l1" retenus={RETENUS} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: a.bouton }))
  expect(champsEnvoyes(actions.attribuerLeLogement)).toEqual({ logement: 'l1', dossier: 'd1' })
  expect((await screen.findByRole('alert')).textContent).toBe('Confirmez l’attribution.')
})

const DESCRIPTION = {
  ville: 'Lyon',
  surface_m2: 42,
  pieces: 2,
  meuble: false,
  disponible_le: '2027-01-15',
}

test('la description reprend ce qui est connu, la ville bornee et decrite', () => {
  rendre(<FormulaireDescriptionLogement logementId="l1" description={DESCRIPTION} />)
  const ville = screen.getByLabelText(d.ville)
  expect(ville.getAttribute('maxlength')).toBe('80')
  expect(document.getElementById(ville.getAttribute('aria-describedby')!)?.textContent).toBe(
    d.villeAide,
  )
  expect(valeur(ville)).toBe('Lyon')
  expect(valeur(screen.getByLabelText(d.surface))).toBe('42')
  expect(screen.getByLabelText(d.surface).getAttribute('inputmode')).toBe('numeric')
  expect(valeur(screen.getByLabelText(d.pieces))).toBe('2')
  expect(valeur(screen.getByLabelText(d.meuble))).toBe('non')
  expect(screen.getByLabelText(d.disponible).getAttribute('type')).toBe('date')
  expect(valeur(screen.getByLabelText(d.disponible))).toBe('2027-01-15')
})

test("une description vide n'invente rien : champs vides et meuble inconnu", async () => {
  actions.decrireLeLogement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireDescriptionLogement
      logementId="l1"
      description={{
        ville: null,
        surface_m2: null,
        pieces: null,
        meuble: null,
        disponible_le: null,
      }}
    />,
  )
  await utilisateur.click(screen.getByRole('button', { name: d.bouton }))
  expect(champsEnvoyes(actions.decrireLeLogement)).toEqual({
    logement: 'l1',
    ville: '',
    surface: '',
    pieces: '',
    meuble: '',
    disponible: '',
  })
  expect((await screen.findByRole('status')).textContent).toBe(d.succes)
})

test("une description refusee s'annonce", async () => {
  actions.decrireLeLogement.mockResolvedValue({
    statut: 'erreur',
    message: 'La surface est un nombre entier.',
  })
  const { utilisateur } = rendre(
    <FormulaireDescriptionLogement logementId="l1" description={DESCRIPTION} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: d.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('La surface est un nombre entier.')
  expect(screen.queryByRole('status')).toBeNull()
})
