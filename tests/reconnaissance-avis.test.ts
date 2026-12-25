import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const { traiter } = vi.hoisted(() => ({ traiter: vi.fn() }))
vi.mock('@/lib/coffre/traitement-document', () => ({ traiterDocument: traiter }))

import { reconnaitreAvis } from '@/lib/garant/reconnaissance-avis'
import fixture from './fixtures/2ddoc.json'

const pdf = Buffer.from('%PDF-1.7\navis fictif')
const avis = Buffer.from(fixture.codes.avis, 'base64')

beforeEach(() => {
  traiter.mockReset()
  vi.stubEnv('VERIFICATION_2DDOC_ACTIVE', 'true')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test('sans activation explicite, le moteur n est pas appele', async () => {
  for (const valeur of ['', 'false', 'TRUE', '1']) {
    vi.stubEnv('VERIFICATION_2DDOC_ACTIVE', valeur)
    expect(await reconnaitreAvis(pdf, 'application/pdf')).toBeNull()
  }
  expect(traiter).not.toHaveBeenCalled()
})

test('le code est lu par le moteur confine, avec un budget de six secondes', async () => {
  traiter.mockResolvedValue(avis)
  expect(await reconnaitreAvis(pdf, 'application/pdf')).toEqual({ etat: 'reconnu', annee: 2024 })
  expect(traiter).toHaveBeenCalledExactlyOnceWith(
    pdf,
    'application/pdf',
    '',
    'lire_code',
    false,
    6000,
  )
})

test('une piece sans code lisible et un autre document sont dits', async () => {
  traiter.mockResolvedValueOnce(Buffer.alloc(0))
  expect(await reconnaitreAvis(pdf, 'image/jpeg')).toEqual({ etat: 'sans_code' })
  traiter.mockResolvedValueOnce(Buffer.from(fixture.codes.facture, 'base64'))
  expect(await reconnaitreAvis(pdf, 'image/png')).toEqual({ etat: 'autre' })
})

test('un moteur occupe ou trop lent ne dit rien et ne leve pas', async () => {
  const journal = vi.spyOn(console, 'error').mockImplementation(() => {})
  traiter.mockRejectedValue(new Error('Traitement occupe, reessaie dans un instant : revenu 31250'))
  expect(await reconnaitreAvis(pdf, 'application/pdf')).toBeNull()
  // Une etiquette constante : rien de l'erreur du moteur ne part au journal.
  expect(journal.mock.calls).toEqual([['[garant] lecture du code de l avis impossible']])
})
