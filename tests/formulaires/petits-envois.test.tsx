// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const actions = vi.hoisted(() => ({
  retirerUnePiece: vi.fn(),
  relancerLeGarant: vi.fn(),
  declarerNombreDocuments: vi.fn(),
  reglerLeSeuil: vi.fn(),
  nommerAgence: vi.fn(),
  retrouverMonLienGarant: vi.fn(),
  testerApplication: vi.fn(),
}))
vi.mock('@/lib/garant/action-depot', () => ({ retirerUnePiece: actions.retirerUnePiece }))
vi.mock('@/lib/agences/action-relance', () => ({ relancerLeGarant: actions.relancerLeGarant }))
vi.mock('@/lib/garant/action-documents', () => ({
  declarerNombreDocuments: actions.declarerNombreDocuments,
}))
vi.mock('@/lib/agences/action-dossier', () => ({ reglerLeSeuil: actions.reglerLeSeuil }))
vi.mock('@/lib/agences/action-rattachement', () => ({ nommerAgence: actions.nommerAgence }))
vi.mock('@/lib/garant/action-retrouver', () => ({
  retrouverMonLienGarant: actions.retrouverMonLienGarant,
}))
vi.mock('@/lib/agences/action-tester-application', () => ({
  testerApplication: actions.testerApplication,
}))

import { BoutonCopierLien } from '@/components/forms/BoutonCopierLien'
import { BoutonRetrait } from '@/components/forms/BoutonRetrait'
import { FormulaireNomAgence } from '@/components/forms/FormulaireNomAgence'
import { FormulaireNombreDocuments } from '@/components/forms/FormulaireNombreDocuments'
import { FormulaireRelanceGarant } from '@/components/forms/FormulaireRelanceGarant'
import { FormulaireRetrouverGarant } from '@/components/forms/FormulaireRetrouverGarant'
import { FormulaireSeuil } from '@/components/forms/FormulaireSeuil'
import { FormulaireTestApplication } from '@/components/forms/FormulaireTestApplication'
import { applicationSecours } from '@/lib/content/application-secours'
import { candidature } from '@/lib/content/candidature'
import { continuite as continuiteEn } from '@/lib/content/en/continuite'
import { relanceGarant, tableau } from '@/lib/content/espace'
import { depot, documentsDeclares, engagement } from '@/lib/content/garant'
import { rattachement } from '@/lib/content/rattachement'
import { securite } from '@/lib/content/securite'

test('retirer une piece envoie la piece et le dossier, et dit le refus a cote du bouton', async () => {
  actions.retirerUnePiece.mockResolvedValue({ statut: 'erreur', message: 'Pièce inconnue.' })
  const { utilisateur } = rendre(<BoutonRetrait pieceId="p1" dossierId="d1" />)
  await utilisateur.click(screen.getByRole('button', { name: depot.retirer }))
  expect(champsEnvoyes(actions.retirerUnePiece)).toEqual({ dossier: 'd1', piece: 'p1' })
  expect(await screen.findByText('Pièce inconnue.')).toBeDefined()
})

test('relancer le garant : le succes remplace le bouton, le refus le laisse', async () => {
  actions.relancerLeGarant.mockResolvedValueOnce({
    statut: 'erreur',
    message: 'Une relance est déjà partie aujourd’hui.',
  })
  const { utilisateur } = rendre(<FormulaireRelanceGarant dossierId="d1" />)
  await utilisateur.click(screen.getByRole('button', { name: relanceGarant.bouton }))
  expect(champsEnvoyes(actions.relancerLeGarant)).toEqual({ dossier: 'd1' })
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Une relance est déjà partie aujourd’hui.',
  )

  actions.relancerLeGarant.mockResolvedValueOnce({ statut: 'relance' })
  await utilisateur.click(screen.getByRole('button', { name: relanceGarant.bouton }))
  expect((await screen.findByRole('status')).textContent).toBe(relanceGarant.succes)
  expect(screen.queryByRole('button')).toBeNull()
})

test('le nombre de documents se corrige de 1 au maximum de la piece', async () => {
  actions.declarerNombreDocuments.mockResolvedValue({ enregistre: true })
  const { utilisateur } = rendre(
    <FormulaireNombreDocuments dossierId="d1" pieceId="p1" actuel={2} maximum={3} />,
  )
  const nombre = screen.getByLabelText(documentsDeclares.nombre) as HTMLSelectElement
  expect([...nombre.options].map((o) => o.value)).toEqual(['1', '2', '3'])
  expect(nombre.value).toBe('2')
  await utilisateur.selectOptions(nombre, '3')
  await utilisateur.click(screen.getByRole('button', { name: documentsDeclares.corriger }))
  expect(champsEnvoyes(actions.declarerNombreDocuments)).toEqual({
    dossier: 'd1',
    piece: 'p1',
    nombre_documents: '3',
  })
  expect((await screen.findByRole('status')).textContent).toBe(engagement.succes)
})

test("un nombre de documents refuse s'annonce", async () => {
  actions.declarerNombreDocuments.mockResolvedValue({ erreur: 'Le dépôt est clos.' })
  const { utilisateur } = rendre(
    <FormulaireNombreDocuments dossierId="d1" pieceId="p1" actuel={1} maximum={2} />,
  )
  await utilisateur.click(screen.getByRole('button', { name: documentsDeclares.corriger }))
  expect((await screen.findByRole('alert')).textContent).toBe('Le dépôt est clos.')
  expect(screen.queryByRole('status')).toBeNull()
})

test('le seuil est obligatoire, decimal, et un refus rend la saisie', async () => {
  actions.reglerLeSeuil.mockResolvedValueOnce({
    statut: 'erreur',
    message: 'Le seuil se situe entre 1 et 10.',
    valeur: '42',
  })
  const { utilisateur } = rendre(<FormulaireSeuil seuilActuel="3" />)
  const seuil = screen.getByLabelText(tableau.seuilChamp)
  expect(seuil.hasAttribute('required')).toBe(true)
  expect(seuil.getAttribute('inputmode')).toBe('decimal')
  expect(valeur(seuil)).toBe('3')

  await utilisateur.clear(seuil)
  await utilisateur.type(seuil, '42')
  await utilisateur.click(screen.getByRole('button', { name: tableau.seuilBouton }))
  expect(champsEnvoyes(actions.reglerLeSeuil)).toEqual({ seuil: '42' })
  expect((await screen.findByRole('alert')).textContent).toBe('Le seuil se situe entre 1 et 10.')
  expect(valeur(screen.getByLabelText(tableau.seuilChamp))).toBe('42')

  actions.reglerLeSeuil.mockResolvedValueOnce({ statut: 'enregistre' })
  await utilisateur.click(screen.getByRole('button', { name: tableau.seuilBouton }))
  expect((await screen.findByRole('status')).textContent).toBe(tableau.seuilSucces)
  expect(screen.queryByRole('alert')).toBeNull()
})

test("le nom de l'agence est obligatoire, entre 2 et 120 caracteres, et dit le domaine", async () => {
  actions.nommerAgence.mockResolvedValue({
    statut: 'erreur',
    message: 'Ce nom est trop court.',
    valeur: 'A',
  })
  const { utilisateur } = rendre(<FormulaireNomAgence domaine="agence.example" />)
  const nom = screen.getByLabelText(rattachement.nomRequis.libelle)
  expect(nom.hasAttribute('required')).toBe(true)
  expect(nom.getAttribute('minlength')).toBe('2')
  expect(nom.getAttribute('maxlength')).toBe('120')
  expect(document.getElementById(nom.getAttribute('aria-describedby')!)?.textContent).toContain(
    rattachement.nomRequis.premier('agence.example'),
  )

  await utilisateur.type(nom, 'A')
  await utilisateur.click(screen.getByRole('button', { name: rattachement.nomRequis.bouton }))
  expect(champsEnvoyes(actions.nommerAgence)).toEqual({ nom: 'A' })
  expect((await screen.findByRole('alert')).textContent).toBe('Ce nom est trop court.')
  expect(valeur(screen.getByLabelText(rattachement.nomRequis.libelle))).toBe('A')
})

test('retrouver son lien de garant exige une adresse et une reference bornees', async () => {
  actions.retrouverMonLienGarant.mockResolvedValue({
    message: 'Si ce dossier existe, un lien part.',
  })
  const { utilisateur } = rendre(<FormulaireRetrouverGarant />, 'en')
  const t = continuiteEn.garant
  const courriel = screen.getByLabelText(t.email)
  const reference = screen.getByLabelText(t.reference)
  expect(courriel.getAttribute('type')).toBe('email')
  expect(courriel.hasAttribute('required')).toBe(true)
  expect(courriel.getAttribute('maxlength')).toBe('180')
  expect(reference.hasAttribute('required')).toBe(true)
  expect(reference.getAttribute('maxlength')).toBe('100')

  await utilisateur.click(screen.getByRole('button', { name: t.envoyer }))
  expect(actions.retrouverMonLienGarant).not.toHaveBeenCalled()
  await utilisateur.type(courriel, 'pas-une-adresse')
  await utilisateur.type(reference, 'CL-2026-0042')
  await utilisateur.click(screen.getByRole('button', { name: t.envoyer }))
  expect(actions.retrouverMonLienGarant).not.toHaveBeenCalled()

  await utilisateur.clear(courriel)
  await utilisateur.type(courriel, 'g@exemple.fr')
  await utilisateur.click(screen.getByRole('button', { name: t.envoyer }))
  expect(champsEnvoyes(actions.retrouverMonLienGarant)).toEqual({
    langue: 'en',
    email: 'g@exemple.fr',
    reference: 'CL-2026-0042',
  })
  expect((await screen.findByRole('status')).textContent).toBe(
    'Si ce dossier existe, un lien part.',
  )
})

test('tester une application de secours exige six chiffres et dit le resultat', async () => {
  const { utilisateur } = rendre(<FormulaireTestApplication facteur="f2" />)
  const code = screen.getByLabelText(securite.code)
  expect(code.getAttribute('pattern')).toBe('[0-9]{6}')
  expect(code.getAttribute('maxlength')).toBe('6')
  expect(code.hasAttribute('required')).toBe(true)

  await utilisateur.type(code, '12345')
  await utilisateur.click(screen.getByRole('button', { name: applicationSecours.tester }))
  expect(actions.testerApplication).not.toHaveBeenCalled()

  actions.testerApplication.mockResolvedValueOnce({ erreur: 'Code refusé.' })
  await utilisateur.type(code, '6')
  await utilisateur.click(screen.getByRole('button', { name: applicationSecours.tester }))
  expect(champsEnvoyes(actions.testerApplication)).toEqual({ facteur: 'f2', code: '123456' })
  expect((await screen.findByRole('alert')).textContent).toBe('Code refusé.')
})

test('un test reussi de l application de secours s annonce comme un statut', async () => {
  actions.testerApplication.mockResolvedValue({ succes: true })
  const { utilisateur } = rendre(<FormulaireTestApplication facteur="f2" />)
  await utilisateur.type(screen.getByLabelText(securite.code), '654321')
  await utilisateur.click(screen.getByRole('button', { name: applicationSecours.tester }))
  expect((await screen.findByRole('status')).textContent).toBe(applicationSecours.testReussi)
  expect(screen.queryByRole('alert')).toBeNull()
})

test.each([
  ['lien', candidature.agence.copier, candidature.agence.copie, candidature.agence.copieImpossible],
  [
    'message',
    candidature.agence.copierMessage,
    candidature.agence.messageCopie,
    candidature.agence.messageCopieImpossible,
  ],
] as const)(
  'copier un %s dit la reussite, puis l echec si le presse-papiers refuse',
  async (sorte, bouton, reussite, echec) => {
    const { utilisateur } = rendre(
      <BoutonCopierLien lien="https://cloison.immo/a/abc" sorte={sorte} />,
    )
    expect(screen.getByRole('status').textContent).toBe('')
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(reussite))
    expect(await navigator.clipboard.readText()).toBe('https://cloison.immo/a/abc')

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('refus'))
    await utilisateur.click(screen.getByRole('button', { name: bouton }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(echec))
  },
)
