import { randomBytes } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { nouvelleCle, sceller } from '@/lib/coffre/enveloppe'
import { lireProprietesPourLAgence, type PieceOuvrable } from '@/lib/coffre/ouverture'

/**
 * La lecture des proprietes d'une piece, du coffre au moteur.
 *
 * Aucune inscription ici : la reservation en base l'a faite avant. Ce qui se
 * verifie est qu'un echec, quel qu'il soit, ne rend rien, et qu'une image
 * n'est ni telechargee ni dechiffree pour une lecture qui n'a pas d'objet.
 */

const DOSSIER = '44444444-4444-4444-4444-444444444444'
const PIECE = '99999999-9999-9999-9999-999999999999'

class BaseDeTest {
  appels: string[] = []
  metadonnees: PieceOuvrable | null = {
    dossierId: DOSSIER,
    chemin: `${DOSSIER}/bulletin`,
    typeReel: 'application/pdf',
  }
  cle: Buffer | null = null
  octets: Buffer | null = null

  async piece(pieceId: string) {
    this.appels.push('piece')
    return pieceId === PIECE ? this.metadonnees : null
  }
  async cleScellee() {
    this.appels.push('cleScellee')
    return this.cle
  }
  async telecharger() {
    this.appels.push('telecharger')
    return this.octets
  }
}

/** Range un contenu comme le depot l'aurait fait : deux enveloppes. */
function ranger(base: BaseDeTest, contenu: Buffer) {
  const cleDuDossier = nouvelleCle()
  base.cle = sceller(cleDuDossier, Buffer.from(process.env.CLE_MAITRESSE!, 'base64'))
  base.octets = sceller(contenu, cleDuDossier)
}

async function bulletin(): Promise<Buffer> {
  const document = await PDFDocument.create({ updateMetadata: false })
  document.addPage([595, 842]).drawText('Bulletin de paie fictif', { x: 50, y: 780, size: 14 })
  document.setCreator('Paie fictive 12')
  document.setProducer('Moteur PDF fictif 3.2')
  document.setCreationDate(new Date('2026-11-28T09:30:00Z'))
  return Buffer.from(await document.save())
}

let base: BaseDeTest
let journal: ReturnType<typeof vi.spyOn>

beforeAll(() => {
  process.env.CLE_MAITRESSE = randomBytes(32).toString('base64')
})
beforeEach(() => {
  base = new BaseDeTest()
  journal = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

test('les proprietes du fichier depose reviennent, pas le fichier', async () => {
  ranger(base, await bulletin())
  expect(await lireProprietesPourLAgence(base, PIECE)).toEqual({
    producteur: 'Moteur PDF fictif 3.2',
    createur: 'Paie fictive 12',
    creeLe: '2026-11-28T09:30:00Z',
    modifieLe: null,
    xmpProducteur: null,
    xmpOutil: null,
    xmpCreeLe: null,
    xmpModifieLe: null,
    enregistrements: 1,
    signe: false,
  })
  expect(base.appels).toEqual(['piece', 'cleScellee', 'telecharger'])
  expect(journal).not.toHaveBeenCalled()
}, 30_000)

test.each(['image/png', 'image/jpeg'] as const)(
  'une piece en %s n est ni telechargee ni dechiffree',
  async (typeReel) => {
    base.metadonnees = { ...base.metadonnees!, typeReel }
    ranger(base, createCanvas(80, 80).toBuffer('image/png'))
    expect(await lireProprietesPourLAgence(base, PIECE)).toBe('image')
    expect(base.appels).toEqual(['piece'])
  },
)

test('une piece hors de portee ne rend rien, et rien n est cherche', async () => {
  ranger(base, await bulletin())
  expect(await lireProprietesPourLAgence(base, '11111111-1111-4111-8111-111111111111')).toBeNull()
  expect(base.appels).toEqual(['piece'])
})

test('une cle ou un contenu absent ne rend rien', async () => {
  ranger(base, await bulletin())
  const { cle, octets } = base
  base.cle = null
  expect(await lireProprietesPourLAgence(base, PIECE)).toBeNull()
  expect(base.appels).toEqual(['piece', 'cleScellee'])
  base.cle = cle
  base.octets = null
  expect(await lireProprietesPourLAgence(base, PIECE)).toBeNull()
  base.octets = octets
  expect(await lireProprietesPourLAgence(base, PIECE)).not.toBeNull()
}, 30_000)

test('un octet altere ou une cle maitresse changee n ouvre rien', async () => {
  ranger(base, await bulletin())
  const intact = Buffer.from(base.octets!)
  base.octets![base.octets!.length - 1]! ^= 1
  expect(await lireProprietesPourLAgence(base, PIECE)).toBeNull()
  expect(journal).toHaveBeenCalledExactlyOnceWith('[coffre] dechiffrement impossible')
  base.octets = intact
  process.env.CLE_MAITRESSE = randomBytes(32).toString('base64')
  expect(await lireProprietesPourLAgence(base, PIECE)).toBeNull()
  expect(journal).toHaveBeenCalledTimes(2)
})

test('un contenu que le moteur refuse ne rend rien, et le journal n en dit rien de plus', async () => {
  ranger(base, Buffer.from('%PDF-1.7 contenu prive fictif'))
  expect(await lireProprietesPourLAgence(base, PIECE)).toBeNull()
  expect(journal).toHaveBeenCalledExactlyOnceWith('[coffre] lecture des proprietes impossible')
}, 30_000)
