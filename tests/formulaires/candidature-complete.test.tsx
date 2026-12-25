// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const h = vi.hoisted(() => ({
  partagerMonDossierFacile: vi.fn(),
  retirerMonDossierFacile: vi.fn(),
  declarerMaGarantie: vi.fn(),
  retirerMaGarantie: vi.fn(),
}))
vi.mock('@/lib/locataire/action-candidature-complete', () => h)

import { FormulaireDossierFacile } from '@/components/forms/FormulaireDossierFacile'
import { FournisseurLangue } from '@/components/langue/LangueContexte'
import { FormulaireGarantieDeclaree } from '@/components/forms/FormulaireGarantieDeclaree'
import { candidatureComplete } from '@/lib/content/candidature-complete'
import { candidatureComplete as enAnglais } from '@/lib/content/en/candidature-complete'

const t = candidatureComplete.locataire
const lien =
  'https://locataire.dossierfacile.logement.gouv.fr/file/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const partage = {
  sorte: 'complet',
  partageLe: '16 décembre 2026',
  ouvertures: 0,
  ouvertLe: null,
} as const

test('sans lien, le locataire colle le sien : un champ, son aide, un bouton', () => {
  rendre(<FormulaireDossierFacile dossierId="d1" partage={null} partageable />)
  const champ = screen.getByLabelText(t.dossierfacile.champ)
  expect(champ.getAttribute('type')).toBe('url')
  expect(champ.getAttribute('autocomplete')).toBe('off')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('aria-describedby')).toBeTruthy()
  expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(
    t.dossierfacile.champAide,
  )
  expect(screen.getByRole('button', { name: t.dossierfacile.bouton })).toBeDefined()
  expect(screen.queryByRole('button', { name: t.dossierfacile.retirer })).toBeNull()
})

test('le lien colle part avec le dossier de la page', async () => {
  h.partagerMonDossierFacile.mockResolvedValue({ statut: 'fait' })
  const { utilisateur } = rendre(
    <FormulaireDossierFacile dossierId="d1" partage={null} partageable />,
  )
  await utilisateur.type(screen.getByLabelText(t.dossierfacile.champ), lien)
  await utilisateur.click(screen.getByRole('button', { name: t.dossierfacile.bouton }))
  expect(champsEnvoyes(h.partagerMonDossierFacile)).toEqual({ dossier: 'd1', lien })
})

test("un lien refuse s'annonce, et la saisie revient pour etre corrigee", async () => {
  h.partagerMonDossierFacile.mockResolvedValue({
    statut: 'erreur',
    message: t.dossierfacile.erreurs.lien,
    valeur: 'https://exemple.fr/x',
  })
  const { utilisateur } = rendre(
    <FormulaireDossierFacile dossierId="d1" partage={null} partageable />,
  )
  await utilisateur.type(screen.getByLabelText(t.dossierfacile.champ), 'https://exemple.fr/x')
  await utilisateur.click(screen.getByRole('button', { name: t.dossierfacile.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(t.dossierfacile.erreurs.lien)
  const champ = screen.getByLabelText(t.dossierfacile.champ)
  expect(valeur(champ)).toBe('https://exemple.fr/x')
  expect(champ.getAttribute('aria-invalid')).toBe('true')
})

test("un lien partage ne se relit pas : sa forme, sa date et le compte d'ouvertures", () => {
  rendre(<FormulaireDossierFacile dossierId="d1" partage={partage} partageable />)
  expect(screen.getByText(t.dossierfacile.partage.complet('16 décembre 2026'))).toBeDefined()
  expect(screen.getByText(t.dossierfacile.ouvertures.aucune)).toBeDefined()
  expect(document.body.textContent).not.toContain('dossierfacile.logement.gouv.fr/file/0a1b')
  // Le champ de remplacement est vide : l'ancien lien n'y revient jamais.
  expect(valeur(screen.getByLabelText(t.dossierfacile.champ))).toBe('')
  expect(screen.getByText(t.dossierfacile.remplacer).tagName).toBe('SUMMARY')
  expect(screen.getByRole('button', { name: t.dossierfacile.boutonRemplacer })).toBeDefined()
  expect(screen.getByRole('button', { name: t.dossierfacile.retirer })).toBeDefined()
  expect(screen.getByText(t.dossierfacile.retraitAide)).toBeDefined()
})

test.each([
  [1, t.dossierfacile.ouvertures.une('17 décembre 2026')],
  [4, t.dossierfacile.ouvertures.plusieurs(4, '17 décembre 2026')],
])('les ouvertures par l agence se comptent (%i)', (ouvertures, phrase) => {
  rendre(
    <FormulaireDossierFacile
      dossierId="d1"
      partage={{
        sorte: 'synthese',
        partageLe: '16 décembre 2026',
        ouvertures,
        ouvertLe: '17 décembre 2026',
      }}
      partageable
    />,
  )
  expect(screen.getByText(t.dossierfacile.partage.synthese('16 décembre 2026'))).toBeDefined()
  expect(screen.getByText(phrase)).toBeDefined()
})

test('le retrait se confirme une fois le lien parti, et un refus se dit au-dessus', async () => {
  h.retirerMonDossierFacile.mockResolvedValue({ statut: 'erreur', message: 'Retrait impossible.' })
  const { utilisateur, rerender } = rendre(
    <FormulaireDossierFacile dossierId="d1" partage={partage} partageable />,
  )
  await utilisateur.click(screen.getByRole('button', { name: t.dossierfacile.retirer }))
  expect(champsEnvoyes(h.retirerMonDossierFacile)).toEqual({ dossier: 'd1' })
  expect((await screen.findByRole('alert')).textContent).toBe('Retrait impossible.')

  h.retirerMonDossierFacile.mockResolvedValue({ statut: 'fait' })
  await utilisateur.click(screen.getByRole('button', { name: t.dossierfacile.retirer }))
  await vi.waitFor(() => expect(h.retirerMonDossierFacile).toHaveBeenCalledTimes(2))
  expect(h.partagerMonDossierFacile).not.toHaveBeenCalled()

  // La page se recharge sans le lien : le retrait se confirme, le champ revient.
  rerender(
    <FournisseurLangue langue="fr">
      <FormulaireDossierFacile dossierId="d1" partage={null} partageable />
    </FournisseurLangue>,
  )
  expect((await screen.findByRole('status')).textContent).toBe(t.dossierfacile.retire)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByLabelText(t.dossierfacile.champ)).toBeDefined()
})

test('le partage se confirme une fois le lien enregistre, pas avant', async () => {
  h.partagerMonDossierFacile.mockResolvedValue({ statut: 'fait' })
  const { utilisateur, rerender } = rendre(
    <FormulaireDossierFacile dossierId="d1" partage={null} partageable />,
  )
  await utilisateur.type(screen.getByLabelText(t.dossierfacile.champ), lien)
  await utilisateur.click(screen.getByRole('button', { name: t.dossierfacile.bouton }))
  await vi.waitFor(() => expect(h.partagerMonDossierFacile).toHaveBeenCalledTimes(1))
  rerender(
    <FournisseurLangue langue="fr">
      <FormulaireDossierFacile dossierId="d1" partage={partage} partageable />
    </FournisseurLangue>,
  )
  expect((await screen.findByRole('status')).textContent).toBe(t.dossierfacile.succes)
})

test('la declaration se confirme, puis son retrait rend la main au garant', async () => {
  h.declarerMaGarantie.mockResolvedValue({ statut: 'fait' })
  h.retirerMaGarantie.mockResolvedValue({ statut: 'fait' })
  const declaree = { organisme: 'visale', nom: null, declareeLe: '16 décembre 2026' } as const
  const { utilisateur, rerender } = rendre(
    <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />,
  )
  await utilisateur.click(screen.getByRole('button', { name: t.garantie.bouton }))
  await vi.waitFor(() => expect(h.declarerMaGarantie).toHaveBeenCalledTimes(1))
  rerender(
    <FournisseurLangue langue="fr">
      <FormulaireGarantieDeclaree dossierId="d1" garantie={declaree} declarable={false} />
    </FournisseurLangue>,
  )
  expect((await screen.findByRole('status')).textContent).toBe(t.garantie.succes)

  await utilisateur.click(screen.getByRole('button', { name: t.garantie.retirer }))
  await vi.waitFor(() => expect(h.retirerMaGarantie).toHaveBeenCalledTimes(1))
  rerender(
    <FournisseurLangue langue="fr">
      <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />
    </FournisseurLangue>,
  )
  await vi.waitFor(() => expect(screen.getByRole('status').textContent).toBe(t.garantie.retire))
  expect(screen.getByText(t.garantie.ouvrir)).toBeDefined()
})

test('un dossier qui n accepte plus de lien laisse seulement retirer celui qui reste', () => {
  rendre(<FormulaireDossierFacile dossierId="d1" partage={partage} partageable={false} />)
  expect(screen.queryByLabelText(t.dossierfacile.champ)).toBeNull()
  expect(screen.getByText(t.dossierfacile.ferme)).toBeDefined()
  expect(screen.getByRole('button', { name: t.dossierfacile.retirer })).toBeDefined()
})

test('sans lien et sans partage possible, le formulaire ne montre rien', () => {
  const { container } = rendre(
    <FormulaireDossierFacile dossierId="d1" partage={null} partageable={false} />,
  )
  expect(container.textContent).toBe('')
})

test('la garantie se declare repliee, Visale choisi, sans champ de nom', () => {
  rendre(<FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />)
  expect(screen.getByText(t.garantie.ouvrir).tagName).toBe('SUMMARY')
  expect(screen.getByText(t.garantie.limite)).toBeDefined()
  const visale = screen.getByRole('radio', { name: t.garantie.organismes.visale })
  expect(visale).toHaveProperty('checked', true)
  expect(screen.getByRole('radio', { name: t.garantie.organismes.autre })).toHaveProperty(
    'checked',
    false,
  )
  expect(screen.queryByLabelText(t.garantie.nom)).toBeNull()
})

test('Visale part sans nom', async () => {
  h.declarerMaGarantie.mockResolvedValue({ statut: 'fait' })
  const { utilisateur } = rendre(
    <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />,
  )
  await utilisateur.click(screen.getByRole('button', { name: t.garantie.bouton }))
  expect(champsEnvoyes(h.declarerMaGarantie)).toEqual({ dossier: 'd1', organisme: 'visale' })
})

test('un autre organisme demande son nom, et le refus le rend', async () => {
  h.declarerMaGarantie.mockResolvedValue({
    statut: 'erreur',
    message: t.garantie.erreurs.nom,
    valeur: 'G',
  })
  const { utilisateur } = rendre(
    <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />,
  )
  await utilisateur.click(screen.getByRole('radio', { name: t.garantie.organismes.autre }))
  const champ = screen.getByLabelText(t.garantie.nom)
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('maxlength')).toBe('60')
  // L'aide dit quel nom ecrire : celui du justificatif, que l'agence demandera.
  expect(document.getElementById(champ.getAttribute('aria-describedby')!)?.textContent).toBe(
    t.garantie.nomAide,
  )
  await utilisateur.type(champ, 'G')
  await utilisateur.click(screen.getByRole('button', { name: t.garantie.bouton }))
  expect(champsEnvoyes(h.declarerMaGarantie)).toEqual({
    dossier: 'd1',
    organisme: 'autre',
    nom: 'G',
  })
  expect((await screen.findByRole('alert')).textContent).toBe(t.garantie.erreurs.nom)
  expect(valeur(screen.getByLabelText(t.garantie.nom))).toBe('G')
  expect(screen.getByRole('radio', { name: t.garantie.organismes.autre })).toHaveProperty(
    'checked',
    true,
  )
})

test('une garantie Visale declaree dit la suite, pointe la demarche officielle et se retire', async () => {
  h.retirerMaGarantie.mockResolvedValue({ statut: 'erreur', message: 'Retrait impossible.' })
  const { utilisateur } = rendre(
    <FormulaireGarantieDeclaree
      dossierId="d1"
      garantie={{ organisme: 'visale', nom: null, declareeLe: '16 décembre 2026' }}
      declarable={false}
    />,
  )
  expect(screen.getByText(t.garantie.declaree.visale('16 décembre 2026'))).toBeDefined()
  expect(screen.getByText(t.garantie.suite)).toBeDefined()
  const demarche = screen.getByRole('link', { name: new RegExp(t.garantie.visale.libelle) })
  expect(demarche.getAttribute('href')).toBe(
    'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
  )
  expect(demarche.getAttribute('target')).toBe('_blank')
  expect(demarche.getAttribute('rel')).toBe('noopener noreferrer')
  expect(demarche.textContent).toContain(candidatureComplete.nouvelOnglet)
  expect(screen.queryByRole('radio')).toBeNull()

  await utilisateur.click(screen.getByRole('button', { name: t.garantie.retirer }))
  expect(champsEnvoyes(h.retirerMaGarantie)).toEqual({ dossier: 'd1' })
  expect((await screen.findByRole('alert')).textContent).toBe('Retrait impossible.')
  expect(h.declarerMaGarantie).not.toHaveBeenCalled()
})

test('une garantie d un autre organisme le nomme, sans renvoyer vers Visale', () => {
  rendre(
    <FormulaireGarantieDeclaree
      dossierId="d1"
      garantie={{ organisme: 'autre', nom: 'Garantme', declareeLe: '16 décembre 2026' }}
      declarable={false}
    />,
  )
  expect(screen.getByText(t.garantie.declaree.autre('Garantme', '16 décembre 2026'))).toBeDefined()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText(t.garantie.retraitAide)).toBeDefined()
})

test('ni declaree ni declarable : le formulaire ne montre rien', () => {
  const { container } = rendre(
    <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable={false} />,
  )
  expect(container.textContent).toBe('')
})

test('les deux formulaires parlent anglais dans un espace en anglais', () => {
  const en = enAnglais.locataire
  rendre(
    <>
      <FormulaireDossierFacile dossierId="d1" partage={null} partageable />
      <FormulaireGarantieDeclaree dossierId="d1" garantie={null} declarable />
    </>,
    'en',
  )
  expect(screen.getByLabelText(en.dossierfacile.champ)).toBeDefined()
  expect(screen.getByRole('button', { name: en.dossierfacile.bouton })).toBeDefined()
  expect(screen.getByText(en.garantie.ouvrir)).toBeDefined()
  expect(screen.getByRole('button', { name: en.garantie.bouton })).toBeDefined()
})
