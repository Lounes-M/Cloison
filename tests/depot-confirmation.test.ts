import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  deposer: vi.fn(),
  document: vi.fn(),
  contenu: vi.fn(),
  analyse: vi.fn(),
  stockage: vi.fn(),
  statut: vi.fn(),
  prevenir: vi.fn(),
  avis: vi.fn(),
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  clientPorteurDeLien: () => ({}),
}))
vi.mock('@/lib/coffre/depot', () => ({ deposer: h.deposer }))
vi.mock('@/lib/coffre/validation-document', () => ({ verifierDocument: h.document }))
vi.mock('@/lib/coffre/type-reel', () => ({ verifierContenu: h.contenu }))
vi.mock('@/lib/garant/debit-depot', () => ({ autoriserAnalyse: h.analyse }))
vi.mock('@/lib/garant/reconnaissance-avis', () => ({ reconnaitreAvis: h.avis }))
vi.mock('@/lib/acces/stockage', () => ({ clientStockage: h.stockage }))
vi.mock('@/lib/courriels/notifications', () => ({
  statutActuel: h.statut,
  prevenirSiLeStatutAChange: h.prevenir,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))

import { deposerUnePiece } from '@/lib/garant/action-depot'

const DOSSIER = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
  h.session.mockResolvedValue({
    jeton: 'fixture',
    capacite: { dossierId: DOSSIER, partie: 'garant' },
  })
  h.analyse.mockResolvedValue(true)
  h.contenu.mockReturnValue({ accepte: true, type: 'application/pdf' })
  h.document.mockResolvedValue(undefined)
  h.stockage.mockResolvedValue({})
  h.statut.mockResolvedValue('ouvert')
  h.prevenir.mockResolvedValue(undefined)
  h.deposer.mockResolvedValue({ depose: true })
  h.avis.mockResolvedValue(null)
})

function formulaire(nature = 'piece_identite') {
  const f = new FormData()
  f.set('dossier', DOSSIER)
  f.set('nature', nature)
  f.set('fichier', new File(['%PDF-1.7\n'], 'essai.pdf', { type: 'application/pdf' }))
  return f
}

test('un depot reussi renvoie vers le message persistant de la piece', async () => {
  await expect(deposerUnePiece({ statut: 'inactif' }, formulaire())).rejects.toThrow(
    'REDIRECT:/garant?deposee=piece_identite#piece-piece_identite',
  )
})

test('une nature inconnue ne redirige pas', async () => {
  const etat = await deposerUnePiece({ statut: 'inactif' }, formulaire('inconnue'))
  expect(etat.statut).toBe('erreur')
  expect(h.deposer).not.toHaveBeenCalled()
})

test('seul l avis d imposition est lu, et seulement une fois depose', async () => {
  await expect(deposerUnePiece({ statut: 'inactif' }, formulaire())).rejects.toThrow('REDIRECT:')
  expect(h.avis).not.toHaveBeenCalled()

  h.avis.mockResolvedValue({ etat: 'reconnu', annee: 2025 })
  await expect(
    deposerUnePiece({ statut: 'inactif' }, formulaire('avis_imposition')),
  ).rejects.toThrow('REDIRECT:/garant?deposee=avis_imposition&avis=2025#piece-avis_imposition')
  expect(h.avis).toHaveBeenCalledExactlyOnceWith(expect.any(Buffer), 'application/pdf')
  expect(h.deposer.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    h.avis.mock.invocationCallOrder[0]!,
  )
  expect(h.prevenir.mock.invocationCallOrder.at(-1)!).toBeLessThan(
    h.avis.mock.invocationCallOrder[0]!,
  )
})

test.each([
  [{ etat: 'reconnu', annee: null }, '&avis=sans_annee'],
  [{ etat: 'sans_code' }, '&avis=sans_code'],
  [{ etat: 'autre' }, '&avis=autre'],
  [null, ''],
])('ce que la lecture a dit suit la redirection : %j', async (lecture, parametre) => {
  h.avis.mockResolvedValue(lecture)
  await expect(
    deposerUnePiece({ statut: 'inactif' }, formulaire('avis_imposition')),
  ).rejects.toThrow(`REDIRECT:/garant?deposee=avis_imposition${parametre}#piece-avis_imposition`)
})

test('un avis refuse n est pas lu, et une lecture en panne laisse le depot reussi', async () => {
  h.deposer.mockResolvedValue({ depose: false, raison: 'Le dépôt est clos.' })
  const refuse = await deposerUnePiece({ statut: 'inactif' }, formulaire('avis_imposition'))
  expect(refuse.statut).toBe('erreur')
  expect(h.avis).not.toHaveBeenCalled()

  h.deposer.mockResolvedValue({ depose: true })
  h.avis.mockRejectedValue(new Error('moteur en panne'))
  await expect(
    deposerUnePiece({ statut: 'inactif' }, formulaire('avis_imposition')),
  ).rejects.toThrow('REDIRECT:/garant?deposee=avis_imposition#piece-avis_imposition')
})
