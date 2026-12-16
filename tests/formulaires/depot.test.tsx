// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { rendre } from './outils'

import type * as Reunion from '@/components/forms/reunir-photos'

const { deposerUnePiece, reduireSiPhoto, reunirPhotos, photoFloue } = vi.hoisted(() => ({
  deposerUnePiece: vi.fn(),
  reduireSiPhoto: vi.fn(),
  reunirPhotos: vi.fn(),
  photoFloue: vi.fn(),
}))
vi.mock('@/lib/garant/action-depot', () => ({ deposerUnePiece }))
// La reduction et la reunion passent par un canvas, que ce DOM n'a pas. Elles
// ont leurs propres tests ; ici, seul compte ce que le formulaire en fait.
vi.mock('@/components/forms/reduire-photo', () => ({ reduireSiPhoto }))
vi.mock('@/components/forms/nettete-photo', () => ({ photoFloue, pagesFloues: vi.fn() }))
vi.mock('@/components/forms/reunir-photos', async (importer) => ({
  ...(await importer<typeof Reunion>()),
  reunirPhotos,
}))

import { FormulaireDepot } from '@/components/forms/FormulaireDepot'
import { depot, documentsDeclares } from '@/lib/content/garant'
import { TAILLE_MAX_DEPOT } from '@/lib/garant/validation'

const pdf = (octets: number, nom = 'avis.pdf') =>
  new File([new Uint8Array(octets)], nom, { type: 'application/pdf' })
const photo = (nom: string) => new File([new Uint8Array(2048)], nom, { type: 'image/jpeg' })

/**
 * jsdom ne voit pas les fichiers que user-event pose sur le champ : pour lui,
 * un champ `required` reste vide et bloque l'envoi. La presence de l'attribut
 * est verifiee a part ; ici on le leve pour suivre l'envoi jusqu'a l'action.
 */
function leverObligationNative(champ: HTMLInputElement) {
  champ.required = false
}

function monter(nature = 'avis_imposition') {
  const rendu = rendre(
    <FormulaireDepot nature={nature} libelle="Avis d'imposition" dossierId="d1" />,
  )
  const champ = document.querySelector<HTMLInputElement>('input[name="fichier"]')!
  return { ...rendu, champ }
}

test("avant tout choix, ni bouton d'envoi ni nombre de documents", () => {
  const { champ } = monter('bulletin_paie')
  expect(champ.hasAttribute('required')).toBe(true)
  expect(champ.getAttribute('accept')).toBe('application/pdf,image/jpeg,image/png')
  expect(champ.multiple).toBe(true)
  expect(screen.queryByRole('button', { name: depot.deposer })).toBeNull()
  expect(screen.queryByLabelText(documentsDeclares.nombre)).toBeNull()
  // Le libelle de la piece complete le bouton pour un lecteur d'ecran.
  expect(screen.getByLabelText(/Ajouter un fichier : avis d'imposition/)).toBe(champ)
})

test('un PDF valide est nomme avec sa taille, puis part avec sa nature', async () => {
  deposerUnePiece.mockResolvedValue({ statut: 'depose', nature: 'avis_imposition' })
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(2048))

  expect(screen.getByText(`${depot.selection} avis.pdf (2 Ko)`)).toBeDefined()
  expect(screen.getByText(depot.rappelSelection)).toBeDefined()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(champ.validity.customError).toBe(false)

  leverObligationNative(champ)
  await utilisateur.click(screen.getByRole('button', { name: depot.deposer }))
  const donnees = deposerUnePiece.mock.calls[0]![1] as FormData
  expect(donnees.get('dossier')).toBe('d1')
  expect(donnees.get('nature')).toBe('avis_imposition')
  expect(await screen.findByText(depot.depose)).toBeDefined()
})

test('un fichier de plus de 4 Mo est refuse sur place et ne part pas', async () => {
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(TAILLE_MAX_DEPOT + 1))

  expect(screen.getByRole('alert').textContent).toBe(depot.tropLourd)
  expect(champ.getAttribute('aria-invalid')).toBe('true')
  expect(champ.validationMessage).toBe(depot.tropLourd)

  await utilisateur.click(screen.getByRole('button', { name: depot.deposer }))
  expect(deposerUnePiece).not.toHaveBeenCalled()
  expect(screen.getByRole('alert').textContent).toBe(depot.tropLourd)
})

test('un fichier de 4 Mo exactement passe', async () => {
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(TAILLE_MAX_DEPOT))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(champ.validity.customError).toBe(false)
})

test('un fichier vide est refuse sur place', async () => {
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(0))
  expect(screen.getByRole('alert').textContent).toBe(depot.vide)
  await utilisateur.click(screen.getByRole('button', { name: depot.deposer }))
  expect(deposerUnePiece).not.toHaveBeenCalled()
})

test('annuler la selection efface le refus et le bouton de depot', async () => {
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(TAILLE_MAX_DEPOT + 1))
  await utilisateur.click(screen.getByRole('button', { name: depot.annulerSelection }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(champ.validationMessage).not.toBe(depot.tropLourd)
  expect(champ.hasAttribute('aria-invalid')).toBe(false)
  expect(screen.queryByRole('button', { name: depot.deposer })).toBeNull()
  expect(document.activeElement).toBe(champ)
})

test('un PDF mele a des photos est refuse : un PDF se depose seul', async () => {
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, [photo('page-1.jpg'), pdf(2048)])
  expect(screen.getByRole('alert').textContent).toBe(depot.melange)
  expect(champ.files).toHaveLength(0)
  expect(reunirPhotos).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: depot.deposer })).toBeNull()
})

test.each([
  ['illisible', depot.photoIllisible],
  ['trop_lourd', depot.reunionTropLourde],
  ['trop_de_pages', depot.tropDePages],
] as const)('une reunion refusee (%s) dit pourquoi et vide le champ', async (raison, message) => {
  reunirPhotos.mockResolvedValue({ ok: false, raison })
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, [photo('page-1.jpg'), photo('page-2.jpg')])
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(message))
  expect(champ.files).toHaveLength(0)
  expect(screen.queryByRole('button', { name: depot.deposer })).toBeNull()
})

test('une seule photo passe par la reduction, et reste deposable si elle echoue', async () => {
  reduireSiPhoto.mockRejectedValue(new Error('canvas indisponible'))
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, photo('recto.jpg'))
  await waitFor(() => expect(screen.getByText(`${depot.selection} recto.jpg (2 Ko)`)).toBeDefined())
  expect(reduireSiPhoto).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('button', { name: depot.deposer })).toHaveProperty('disabled', false)
})

test('les bulletins de paie declarent jusqu a trois documents, les bilans deux', async () => {
  const bulletins = monter('bulletin_paie')
  await bulletins.utilisateur.upload(bulletins.champ, pdf(2048))
  const nombre = screen.getByLabelText(documentsDeclares.nombre) as HTMLSelectElement
  expect([...nombre.options].map((o) => o.value)).toEqual(['1', '2', '3'])
  bulletins.unmount()

  const bilans = monter('bilan_comptable')
  await bilans.utilisateur.upload(bilans.champ, pdf(2048))
  const deux = screen.getByLabelText(documentsDeclares.nombre) as HTMLSelectElement
  expect([...deux.options].map((o) => o.value)).toEqual(['1', '2'])
})

test("le refus du serveur ne s'affiche que sous la piece concernee", async () => {
  deposerUnePiece.mockResolvedValue({
    statut: 'erreur',
    message: 'Ce fichier n’est pas un PDF lisible.',
    nature: 'avis_imposition',
  })
  const concernee = monter('avis_imposition')
  await concernee.utilisateur.upload(concernee.champ, pdf(2048))
  leverObligationNative(concernee.champ)
  await concernee.utilisateur.click(screen.getByRole('button', { name: depot.deposer }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Ce fichier n’est pas un PDF lisible.',
  )
  concernee.unmount()

  deposerUnePiece.mockResolvedValue({
    statut: 'erreur',
    message: 'Ce fichier n’est pas un PDF lisible.',
    nature: 'piece_identite',
  })
  const autre = monter('avis_imposition')
  await autre.utilisateur.upload(autre.champ, pdf(2048))
  leverObligationNative(autre.champ)
  await autre.utilisateur.click(screen.getByRole('button', { name: depot.deposer }))
  await waitFor(() => expect(deposerUnePiece).toHaveBeenCalledTimes(2))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('une photo qui semble floue est signalee, sans empecher le depot', async () => {
  const reduite = photo('recto-reduit.jpg')
  reduireSiPhoto.mockResolvedValue(reduite)
  photoFloue.mockResolvedValue(true)
  deposerUnePiece.mockResolvedValue({ statut: 'inactif' })
  const { utilisateur, champ } = monter('piece_identite')
  const choisie = photo('recto.jpg')
  await utilisateur.upload(champ, choisie)

  const avis = await screen.findByText(depot.photoFloue)
  // Un avis, pas une erreur : ni alerte, ni champ invalide, ni bouton bloque.
  expect(avis.getAttribute('role')).toBe('status')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(champ.validity.customError).toBe(false)
  expect(champ.hasAttribute('aria-invalid')).toBe(false)
  // Le jugement suit la photo choisie ; c'est sa version reduite qui est lue.
  expect(photoFloue).toHaveBeenCalledExactlyOnceWith(choisie, reduite)

  leverObligationNative(champ)
  const envoyer = screen.getByRole('button', { name: depot.deposer })
  expect(envoyer).toHaveProperty('disabled', false)
  await utilisateur.click(envoyer)
  expect(deposerUnePiece).toHaveBeenCalledOnce()
})

test('l avis de flou disparait avec la selection, et une photo nette ne dit rien', async () => {
  reduireSiPhoto.mockImplementation(async (fichier: File) => fichier)
  photoFloue.mockResolvedValue(true)
  const { utilisateur, champ } = monter('piece_identite')
  await utilisateur.upload(champ, photo('floue.jpg'))
  await screen.findByText(depot.photoFloue)
  await utilisateur.click(screen.getByRole('button', { name: depot.annulerSelection }))
  expect(screen.queryByText(depot.photoFloue)).toBeNull()

  photoFloue.mockResolvedValue(false)
  await utilisateur.upload(champ, photo('nette.jpg'))
  await waitFor(() => expect(screen.getByText(`${depot.selection} nette.jpg (2 Ko)`)).toBeDefined())
  expect(photoFloue).toHaveBeenCalledTimes(2)
  expect(screen.queryByText(depot.photoFloue)).toBeNull()
})

test('un PDF et une photo trop lourde ne passent pas par la mesure de nettete', async () => {
  photoFloue.mockResolvedValue(true)
  const { utilisateur, champ } = monter()
  await utilisateur.upload(champ, pdf(2048))
  expect(screen.getByText(`${depot.selection} avis.pdf (2 Ko)`)).toBeDefined()
  expect(photoFloue).not.toHaveBeenCalled()

  // Une photo que la reduction n'a pas pu ramener sous la borne : le refus suffit.
  const lourde = new File([new Uint8Array(TAILLE_MAX_DEPOT + 1)], 'lourde.jpg', {
    type: 'image/jpeg',
  })
  reduireSiPhoto.mockResolvedValue(lourde)
  await utilisateur.upload(champ, lourde)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(depot.tropLourd))
  expect(photoFloue).not.toHaveBeenCalled()
  expect(screen.queryByText(depot.photoFloue)).toBeNull()
})

test('les pages floues sont nommees par leur numero, au singulier comme au pluriel', () => {
  expect(depot.pagesFloues([2])).toBe(
    'La page 2 semble floue. Vérifiez que le texte s’y lit avant de déposer ; sinon, reprenez-la à plat, sans bouger.',
  )
  expect(depot.pagesFloues([1, 3])).toMatch(/^Les pages 1 et 3 semblent floues\. /)
  expect(depot.pagesFloues([1, 2, 5])).toMatch(/^Les pages 1, 2 et 5 semblent floues\. /)
})
