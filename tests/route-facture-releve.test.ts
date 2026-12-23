import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { facturation as t } from '@/lib/content/facturation'

/**
 * Le telechargement d'une facture mensuelle : la route remet le document que
 * la base a scelle a l'emission, a un membre de l'agence, ou rien.
 */

const h = vi.hoisted(() => ({ contexte: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))

import { GET } from '@/app/(agence)/espace/facturation/releves/[id]/facture/route'

const RELEVE = '11111111-1111-4111-8111-111111111111'
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1')
const rendu = (o: Record<string, unknown> = {}) => ({
  numero: 'F2027-000001',
  document: PDF.toString('base64'),
  empreinte: createHash('sha256').update(PDF).digest('hex'),
  ...o,
})
const lire = (id = RELEVE) =>
  GET(new Request('https://www.cloison.immo/x'), { params: Promise.resolve({ id }) })

async function refuse(reponse: Response, status: number) {
  expect(reponse.status).toBe(status)
  expect(reponse.headers.get('content-type')).toBe('text/plain; charset=utf-8')
  expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  expect(reponse.headers.get('content-disposition')).toBeNull()
  // Le meme texte pour tous les refus : la route ne dit pas pourquoi.
  expect(await reponse.text()).toBe(t.mensuel.releves.preparation)
}

beforeEach(() => {
  vi.resetAllMocks()
  h.contexte.mockResolvedValue({ etat: 'rattache', role: 'membre', supabase: { rpc: h.rpc } })
  h.rpc.mockResolvedValue({ data: rendu(), error: null })
})

describe('le document', () => {
  test('est remis tel quel a un simple membre, en piece jointe privee', async () => {
    const reponse = await lire()
    expect(reponse.status).toBe(200)
    expect(Object.fromEntries(reponse.headers)).toEqual({
      'cache-control': 'private, no-store',
      'content-disposition': 'attachment; filename="facture-F2027-000001.pdf"',
      'content-length': String(PDF.length),
      'content-type': 'application/pdf',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
    })
    expect(Buffer.from(await reponse.arrayBuffer()).equals(PDF)).toBe(true)
    expect(h.rpc.mock.calls).toEqual([['document_de_mon_releve', { le_releve: RELEVE }]])
  })
})

describe('les refus', () => {
  test.each([
    '',
    'F2027-000001',
    '1',
    `${RELEVE}0`,
    'AAAAAAAA-1111-4111-8111-111111111111',
    '../facture',
  ])('un identifiant mal forme (%j) : introuvable, sans session ni base', async (id) => {
    await refuse(await lire(id), 404)
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each(['anonyme', 'non-rattache'])('un compte %s : interdit, sans base', async (etat) => {
    h.contexte.mockResolvedValue({ etat })
    await refuse(await lire(), 403)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('la facture d une autre agence, ou sans document : introuvable', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    await refuse(await lire(), 404)
  })

  test('une base en panne : indisponible', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'DETAIL_PRIVE' } })
    await refuse(await lire(), 503)
  })

  test('une session a renforcer ne suit pas de redirection : indisponible', async () => {
    h.contexte.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await refuse(await lire(), 503)
  })

  test.each([
    ['une cle de trop', rendu({ agence_id: 'x' })],
    ['un numero mal forme', rendu({ numero: '../../etc/passwd' })],
    ['un numero qui casserait l en-tete', rendu({ numero: 'F2027-000001"\r\nX-Autre: 1' })],
    ['un document qui n est pas du base64', rendu({ document: '%PDF-1.7' })],
    ['un document vide', rendu({ document: '' })],
    ['une empreinte mal formee', rendu({ empreinte: 'abc' })],
    [
      'un document qui n est pas un PDF',
      (() => {
        const autre = Buffer.from('<html><script>alert(1)</script></html>')
        return rendu({
          document: autre.toString('base64'),
          empreinte: createHash('sha256').update(autre).digest('hex'),
        })
      })(),
    ],
    [
      'un document qui n est plus celui scelle',
      rendu({ document: Buffer.concat([PDF, Buffer.from('ajout')]).toString('base64') }),
    ],
    ['une empreinte d un autre document', rendu({ empreinte: 'a'.repeat(64) })],
    ['une forme inattendue', 'facture'],
  ])('%s : rien n est remis', async (_, data) => {
    h.rpc.mockResolvedValue({ data, error: null })
    await refuse(await lire(), 503)
  })
})
