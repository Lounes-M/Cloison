// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { creerUnLogement, rattacherAuLogement } = vi.hoisted(() => ({
  creerUnLogement: vi.fn(),
  rattacherAuLogement: vi.fn(),
}))
vi.mock('@/lib/agences/action-logements', () => ({ creerUnLogement, rattacherAuLogement }))

import { FormulaireLogement } from '@/components/forms/FormulaireLogement'
import { FormulaireRattachementLogement } from '@/components/forms/FormulaireRattachementLogement'
import { logements } from '@/lib/content/logements'

const n = logements.nouveau
const r = logements.rattachement

test('le libelle du logement est obligatoire et borne, le loyer facultatif', () => {
  rendre(<FormulaireLogement />)
  const libelle = screen.getByLabelText(n.libelle)
  expect(libelle.hasAttribute('required')).toBe(true)
  expect(libelle.getAttribute('maxlength')).toBe('120')
  expect(document.getElementById(libelle.getAttribute('aria-describedby')!)?.textContent).toBe(
    n.libelleAide,
  )
  const loyer = screen.getByLabelText(n.loyer)
  expect(loyer.hasAttribute('required')).toBe(false)
  expect(loyer.getAttribute('inputmode')).toBe('decimal')
})

test("le logement cree s'annonce et le formulaire repart vide", async () => {
  creerUnLogement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(<FormulaireLogement />)
  await utilisateur.type(screen.getByLabelText(n.libelle), 'T2 rue des Lilas')
  await utilisateur.type(screen.getByLabelText(n.loyer), '850')
  await utilisateur.click(screen.getByRole('button', { name: n.bouton }))
  expect(champsEnvoyes(creerUnLogement)).toEqual({ libelle: 'T2 rue des Lilas', loyer: '850' })
  expect((await screen.findByRole('status')).textContent).toBe(n.succes)
  expect(valeur(screen.getByLabelText(n.libelle))).toBe('')
  expect(valeur(screen.getByLabelText(n.loyer))).toBe('')
})

test("le refus du serveur s'annonce a la place du succes", async () => {
  creerUnLogement.mockResolvedValue({ statut: 'erreur', message: 'Ce logement existe déjà.' })
  const { utilisateur } = rendre(<FormulaireLogement />)
  await utilisateur.type(screen.getByLabelText(n.libelle), 'T2 rue des Lilas')
  await utilisateur.click(screen.getByRole('button', { name: n.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Ce logement existe déjà.')
  expect(screen.queryByRole('status')).toBeNull()
})

const OPTIONS = [
  { id: 'l1', libelle: 'T2 rue des Lilas' },
  { id: 'l2', libelle: 'Studio quai Rambaud' },
]

test('le rattachement propose chaque logement, et aucun', () => {
  rendre(<FormulaireRattachementLogement dossierId="d1" actuel="l2" options={OPTIONS} />)
  const liste = screen.getByLabelText(r.champ) as HTMLSelectElement
  expect([...liste.options].map((o) => [o.value, o.textContent])).toEqual([
    ['', r.aucun],
    ['l1', 'T2 rue des Lilas'],
    ['l2', 'Studio quai Rambaud'],
  ])
  expect(liste.value).toBe('l2')
})

test('un dossier sans logement part de « aucun » et se rattache', async () => {
  rattacherAuLogement.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireRattachementLogement dossierId="d1" actuel={null} options={OPTIONS} />,
  )
  expect(valeur(screen.getByLabelText(r.champ))).toBe('')
  await utilisateur.selectOptions(screen.getByLabelText(r.champ), 'l1')
  await utilisateur.click(screen.getByRole('button', { name: r.bouton }))
  expect(champsEnvoyes(rattacherAuLogement)).toEqual({ dossier: 'd1', logement: 'l1' })
  expect((await screen.findByRole('status')).textContent).toBe(r.succes)
})

test("un rattachement refuse s'annonce", async () => {
  rattacherAuLogement.mockResolvedValue({ statut: 'erreur', message: 'Logement inconnu.' })
  const { utilisateur } = rendre(
    <FormulaireRattachementLogement dossierId="d1" actuel={null} options={OPTIONS} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: r.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe('Logement inconnu.')
})
