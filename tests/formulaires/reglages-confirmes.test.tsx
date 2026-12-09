// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

const actions = vi.hoisted(() => ({
  reglerNotifications: vi.fn(),
  enregistrerExamen: vi.fn(),
  reglerRappels: vi.fn(),
  affecterDossier: vi.fn(),
}))
vi.mock('@/lib/agences/action-preferences', () => ({
  reglerNotifications: actions.reglerNotifications,
}))
vi.mock('@/lib/agences/action-examen', () => ({ enregistrerExamen: actions.enregistrerExamen }))
vi.mock('@/lib/agences/action-rappels', () => ({ reglerRappels: actions.reglerRappels }))
vi.mock('@/lib/agences/action-responsable', () => ({ affecterDossier: actions.affecterDossier }))

import { FormulaireExamen } from '@/components/forms/FormulaireExamen'
import { FormulairePreferences } from '@/components/forms/FormulairePreferences'
import { FormulaireRappels } from '@/components/forms/FormulaireRappels'
import { FormulaireResponsable } from '@/components/forms/FormulaireResponsable'
import { examen } from '@/lib/content/examen'
import { preferences } from '@/lib/content/preferences'
import { rappels } from '@/lib/content/rappels'
import { responsables } from '@/lib/content/responsables'

const RESPONSABLE = {
  dossier_id: 'd1',
  revision: 'r7',
  responsable_id: null,
  responsable_email: null,
  modifie_le: null,
}

// Quatre reglages de l'agence suivent la meme regle : rien ne s'enregistre
// sans la case de confirmation, et le resultat s'annonce sous le bouton.
describe.each([
  {
    nom: 'preferences de notification',
    action: actions.reglerNotifications,
    t: preferences,
    bouton: preferences.enregistrer,
    monter: () => <FormulairePreferences courante={{ mode: 'mes', revision: 'r7' }} />,
    attendu: { revision: 'r7', mode: 'mes', confirmation: 'on' },
  },
  {
    nom: 'examen documentaire',
    action: actions.enregistrerExamen,
    t: examen,
    bouton: examen.enregistrer,
    monter: () => <FormulaireExamen dossierId="d1" pieceId="p1" />,
    attendu: { dossier: 'd1', piece: 'p1', revision: '', etat: 'a_examiner', confirmation: 'on' },
  },
  {
    nom: 'rappels',
    action: actions.reglerRappels,
    t: rappels,
    bouton: rappels.enregistrer,
    monter: () => (
      <FormulaireRappels courants={{ relance_jours: 7, echeance_jours: 3, revision: 'r7' }} />
    ),
    attendu: { revision: 'r7', relance: '7', echeance: '3', confirmation: 'on' },
  },
  {
    nom: 'responsable du dossier',
    action: actions.affecterDossier,
    t: responsables,
    bouton: responsables.enregistrer,
    monter: () => (
      <FormulaireResponsable
        dossierId="d1"
        courant={RESPONSABLE}
        admin
        utilisateurId="u1"
        choix={[{ id: 'u2', email: 'b@agence.example' }]}
      />
    ),
    attendu: { dossier: 'd1', revision: 'r7', membre: '', confirmation: 'on' },
  },
])('$nom', ({ action, t, bouton, monter, attendu }) => {
  test('sans confirmation cochee, rien ne part', async () => {
    const { utilisateur } = rendre(monter())
    expect(screen.getByLabelText(t.confirmation).hasAttribute('required')).toBe(true)
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    expect(action).not.toHaveBeenCalled()
  })

  test('avec la confirmation, le reglage courant part et le succes s annonce', async () => {
    action.mockResolvedValue({ statut: 'enregistre' })
    const { utilisateur } = rendre(monter())
    await utilisateur.click(screen.getByLabelText(t.confirmation))
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    expect(champsEnvoyes(action)).toEqual(attendu)
    expect((await screen.findByRole('status')).textContent).toBe(t.succes)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test("un echec s'annonce comme une alerte", async () => {
    action.mockResolvedValue({ statut: 'erreur' })
    const { utilisateur } = rendre(monter())
    await utilisateur.click(screen.getByLabelText(t.confirmation))
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    expect((await screen.findByRole('alert')).textContent).toBe(t.erreur)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

test('les preferences proposent les trois modes', () => {
  rendre(<FormulairePreferences courante={{ mode: 'tous', revision: null }} />)
  const modes = screen.getByLabelText(preferences.choix) as HTMLSelectElement
  expect([...modes.options].map((o) => o.value)).toEqual(Object.keys(preferences.modes))
  expect(modes.value).toBe('tous')
})

test("l'examen reprend l'appreciation precedente et sa revision", async () => {
  actions.enregistrerExamen.mockResolvedValue({ statut: 'enregistre' })
  const { utilisateur } = rendre(
    <FormulaireExamen
      dossierId="d1"
      pieceId="p1"
      precedent={{
        piece_id: 'p1',
        revision: 'r3',
        etat: 'a_revoir',
        cree_le: '2026-12-01T10:00:00Z',
        acteur: null,
      }}
    />,
  )
  const etats = screen.getByLabelText(examen.choix) as HTMLSelectElement
  expect([...etats.options].map((o) => o.value)).toEqual(Object.keys(examen.etats))
  expect(etats.value).toBe('a_revoir')
  await utilisateur.selectOptions(etats, 'examine')
  await utilisateur.click(screen.getByLabelText(examen.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: examen.enregistrer }))
  expect(champsEnvoyes(actions.enregistrerExamen)).toMatchObject({
    revision: 'r3',
    etat: 'examine',
  })
})

test('les rappels ne proposent que les delais prevus, zero valant desactive', () => {
  rendre(<FormulaireRappels courants={{ relance_jours: 0, echeance_jours: 0, revision: null }} />)
  const relance = screen.getByLabelText(rappels.relance) as HTMLSelectElement
  const echeance = screen.getByLabelText(rappels.echeance) as HTMLSelectElement
  expect([...relance.options].map((o) => o.value)).toEqual(['0', '3', '7', '14'])
  expect([...echeance.options].map((o) => o.value)).toEqual(['0', '3', '7'])
  expect(relance.selectedOptions[0]?.textContent).toBe(rappels.desactive)
  expect(relance.options[1]?.textContent).toBe(rappels.jours(3))
})

describe('responsable du dossier, selon le role', () => {
  const choix = [{ id: 'u2', email: 'b@agence.example' }]

  test('un administrateur choisit parmi les membres, ou personne', async () => {
    actions.affecterDossier.mockResolvedValue({ statut: 'enregistre' })
    const { utilisateur } = rendre(
      <FormulaireResponsable
        dossierId="d1"
        courant={{ ...RESPONSABLE, responsable_id: 'u2', responsable_email: 'b@agence.example' }}
        admin
        utilisateurId="u1"
        choix={choix}
      />,
    )
    const membres = screen.getByLabelText(responsables.choix) as HTMLSelectElement
    expect([...membres.options].map((o) => o.value)).toEqual(['', 'u2'])
    expect(membres.value).toBe('u2')
    await utilisateur.selectOptions(membres, '')
    await utilisateur.click(screen.getByLabelText(responsables.confirmation))
    await utilisateur.click(screen.getByRole('button', { name: responsables.enregistrer }))
    expect(champsEnvoyes(actions.affecterDossier)).toMatchObject({ membre: '' })
  })

  test('un membre prend un dossier libre en son nom', async () => {
    actions.affecterDossier.mockResolvedValue({ statut: 'enregistre' })
    const { utilisateur } = rendre(
      <FormulaireResponsable
        dossierId="d1"
        courant={RESPONSABLE}
        admin={false}
        utilisateurId="u1"
        choix={choix}
      />,
    )
    expect(screen.queryByRole('combobox')).toBeNull()
    await utilisateur.click(screen.getByLabelText(responsables.confirmation))
    await utilisateur.click(screen.getByRole('button', { name: responsables.prendre }))
    expect(champsEnvoyes(actions.affecterDossier)).toMatchObject({ membre: 'u1' })
  })

  test('un membre libere le dossier dont il est responsable', async () => {
    actions.affecterDossier.mockResolvedValue({ statut: 'enregistre' })
    const { utilisateur } = rendre(
      <FormulaireResponsable
        dossierId="d1"
        courant={{ ...RESPONSABLE, responsable_id: 'u1', responsable_email: 'a@agence.example' }}
        admin={false}
        utilisateurId="u1"
        choix={choix}
      />,
    )
    await utilisateur.click(screen.getByLabelText(responsables.confirmation))
    await utilisateur.click(screen.getByRole('button', { name: responsables.liberer }))
    expect(champsEnvoyes(actions.affecterDossier)).toMatchObject({ membre: '' })
  })

  test("un membre ne peut rien sur le dossier d'un collegue", () => {
    rendre(
      <FormulaireResponsable
        dossierId="d1"
        courant={{ ...RESPONSABLE, responsable_id: 'u2', responsable_email: 'b@agence.example' }}
        admin={false}
        utilisateurId="u1"
        choix={choix}
      />,
    )
    expect(screen.getByText(responsables.membre)).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.querySelector('form')).toBeNull()
  })
})
