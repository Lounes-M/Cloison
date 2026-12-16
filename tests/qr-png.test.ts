import { crc32, inflateSync } from 'node:zlib'

import { beforeAll, describe, expect, test } from 'vitest'

import { MARGE_QR, encoderQr } from '@/lib/qr/encodeur'
import { pngDuQr } from '@/lib/qr/png'
import { codesLus, lecteurZxing, pixelsDuPng, type Lire } from './qr-outils'

/**
 * L'image du QR code, relue par d'autres que celui qui l'a ecrite : un
 * decodeur PNG, puis un lecteur de QR code.
 */

const ADRESSE = `https://cloison.immo/candidater/${'0123456789abcdef'.repeat(2)}?via=fiche`
let lire: Lire

beforeAll(async () => {
  lire = await lecteurZxing()
})

/** Les blocs d'un PNG, chacun avec sa somme de controle recalculee. */
function blocs(png: Uint8Array) {
  const octets = Buffer.from(png)
  const lus: { type: string; donnees: Buffer; sommeJuste: boolean }[] = []
  let i = 8
  while (i < octets.length) {
    const longueur = octets.readUInt32BE(i)
    const type = octets.subarray(i + 4, i + 8).toString('latin1')
    const donnees = octets.subarray(i + 8, i + 8 + longueur)
    const somme = octets.readUInt32BE(i + 8 + longueur)
    lus.push({
      type,
      donnees,
      sommeJuste: somme === crc32(octets.subarray(i + 4, i + 8 + longueur)),
    })
    i += 12 + longueur
  }
  return lus
}

describe('le fichier', () => {
  test('un PNG a un bit par pixel, en trois blocs aux sommes justes', () => {
    const qr = encoderQr(ADRESSE)
    const png = pngDuQr(qr)
    expect(Buffer.from(png.subarray(0, 8)).toString('hex')).toBe('89504e470d0a1a0a')
    const lus = blocs(png)
    expect(lus.map((b) => b.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect(lus.every((b) => b.sommeJuste)).toBe(true)

    // Seize pixels par module, marge comprise : 49 modules, 784 pixels.
    const cote = (qr.cote + 2 * MARGE_QR) * 16
    expect(cote).toBe(784)
    const entete = lus[0]!.donnees
    expect(entete).toHaveLength(13)
    expect([entete.readUInt32BE(0), entete.readUInt32BE(4)]).toEqual([cote, cote])
    // Un bit, niveaux de gris, compression et filtre de la norme, sans entrelacement.
    expect([...entete.subarray(8)]).toEqual([1, 0, 0, 0, 0])
    // Chaque ligne : un octet de filtre a zero, puis ses pixels.
    const lignes = inflateSync(lus[1]!.donnees)
    expect(lignes).toHaveLength(cote * (1 + cote / 8))
    for (let y = 0; y < cote; y++) expect(lignes[y * (1 + cote / 8)]).toBe(0)
    expect(lus[2]!.donnees).toHaveLength(0)
    // Quelques kilo-octets : l'image se joint a un courriel sans y penser.
    expect(png.length).toBeLessThan(8000)
    // Le meme code donne les memes octets.
    expect(Buffer.from(pngDuQr(encoderQr(ADRESSE))).equals(Buffer.from(png))).toBe(true)
  })

  test('un pas invalide est refuse', () => {
    const qr = encoderQr('abc')
    for (const pas of [0, -1, 65, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => pngDuQr(qr, pas)).toThrow('Pas de QR code invalide')
    expect(pngDuQr(qr, 1).length).toBeGreaterThan(0)
    expect(pngDuQr(qr, 64).length).toBeGreaterThan(0)
  })
})

describe('l image, decodee par un autre moteur', () => {
  // Des largeurs multiples de huit ou non : les bits de bourrage d'une ligne ne
  // doivent ni manquer ni deborder sur le dernier pixel.
  test.each([1, 3, 5, 8, 16])(
    'a %i pixel(s) par module, chaque pixel est noir ou blanc et suit son module',
    async (pas) => {
      for (const texte of ['a', ADRESSE, 'z'.repeat(151)]) {
        const qr = encoderQr(texte)
        const image = await pixelsDuPng(pngDuQr(qr, pas))
        const cote = (qr.cote + 2 * MARGE_QR) * pas
        expect([image.width, image.height]).toEqual([cote, cote])
        const ecarts: string[] = []
        for (let y = 0; y < cote && ecarts.length < 5; y++)
          for (let x = 0; x < cote; x++) {
            const mx = Math.floor(x / pas) - MARGE_QR
            const my = Math.floor(y / pas) - MARGE_QR
            const sombre =
              mx >= 0 &&
              my >= 0 &&
              mx < qr.cote &&
              my < qr.cote &&
              qr.modules[my * qr.cote + mx] === 1
            const p = (y * cote + x) * 4
            const attendu = sombre ? 0 : 255
            if (
              image.data[p] !== attendu ||
              image.data[p + 1] !== attendu ||
              image.data[p + 2] !== attendu ||
              image.data[p + 3] !== 255
            )
              ecarts.push(`${x},${y}`)
          }
        expect(ecarts, `${texte.length} octets`).toEqual([])
      }
    },
  )

  test('le lecteur y relit l adresse, au niveau Q', async () => {
    for (const pas of [2, 4, 16]) {
      const image = await pixelsDuPng(pngDuQr(encoderQr(ADRESSE), pas))
      expect(await codesLus(lire, image), `pas ${pas}`).toEqual([
        { texte: ADRESSE, niveau: 'Q', erreur: '' },
      ])
    }
  })
})
