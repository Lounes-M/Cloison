import { beforeAll, describe, expect, test } from 'vitest'

import { VERSION_MAX, capaciteQr, cheminQr, encoderQr, type CodeQr } from '@/lib/qr/encodeur'
import { encodeurZxing, lecteurZxing, type Ecrire, type Lire } from './qr-outils'

/**
 * L'encodeur de QR code, eprouve contre un autre moteur.
 *
 * Deux preuves independantes de l'encodeur lui-meme : le dessin est compare,
 * module par module, a celui de l'encodeur de zxing ; et le lecteur de zxing,
 * de la famille de ceux des telephones, relit ce qui a ete ecrit. La premiere
 * ne laisse passer aucune erreur que la correction masquerait a la lecture.
 */

let ecrire: Ecrire
let lire: Lire

beforeAll(async () => {
  ecrire = await encodeurZxing()
  lire = await lecteurZxing()
})

/** Un texte en minuscules, toujours le meme pour une graine : l'autre encodeur reste en mode octet. */
function lettres(longueur: number, graine: number) {
  let etat = graine * 2654435761 + 1
  let texte = ''
  for (let i = 0; i < longueur; i++) {
    etat = (Math.imul(etat, 1103515245) + 12345) >>> 0
    texte += String.fromCharCode(97 + ((etat >>> 16) % 26))
  }
  return texte
}

/** Le dessin en pixels, `k` pixels par module, avec la marge blanche de la norme. */
function pixels(modules: Uint8Array, cote: number, k = 4, marge = 4) {
  const largeur = (cote + 2 * marge) * k
  const data = new Uint8ClampedArray(largeur * largeur * 4).fill(255)
  for (let y = 0; y < cote; y++)
    for (let x = 0; x < cote; x++) {
      if (!modules[y * cote + x]) continue
      for (let dy = 0; dy < k; dy++)
        for (let dx = 0; dx < k; dx++) {
          const p = (((y + marge) * k + dy) * largeur + (x + marge) * k + dx) * 4
          data[p] = data[p + 1] = data[p + 2] = 0
        }
    }
  return { data, width: largeur, height: largeur, colorSpace: 'srgb' } as ImageData
}

async function relire(modules: Uint8Array, cote: number) {
  const lus = await lire(pixels(modules, cote), { formats: ['QRCode'], tryHarder: true })
  return lus.map((l) => ({ texte: l.text, niveau: l.ecLevel, erreur: l.error }))
}

/** Le masque que porte un dessin, lu dans ses bits de format (premiere copie). */
function masqueDe(modules: Uint8Array, cote: number) {
  const lu = (x: number, y: number) => modules[y * cote + x]!
  let bits = 0
  for (let i = 0; i <= 5; i++) bits |= lu(8, i) << i
  bits |= lu(8, 7) << 6
  bits |= lu(8, 8) << 7
  bits |= lu(7, 8) << 8
  for (let i = 9; i < 15; i++) bits |= lu(14 - i, 8) << i
  const format = bits ^ 0x5412
  return { niveau: format >>> 13, masque: (format >>> 10) & 7 }
}

describe('le dessin, compare a celui d un autre encodeur', () => {
  test('les capacites du niveau Q sont celles de la norme', () => {
    expect(VERSION_MAX).toBe(10)
    expect(Array.from({ length: VERSION_MAX }, (_, i) => capaciteQr(i + 1))).toEqual([
      11, 20, 32, 46, 60, 74, 86, 108, 130, 151,
    ])
  })

  test('chaque version, a ses deux bornes : memes modules que zxing, a masque egal', async () => {
    const masquesVus = new Set<number>()
    for (let version = 1; version <= VERSION_MAX; version++) {
      const bornes = [version === 1 ? 1 : capaciteQr(version - 1) + 1, capaciteQr(version)]
      for (const longueur of bornes) {
        for (const graine of [1, 2, 3]) {
          const texte = lettres(longueur, graine + version * 10)
          const reference = await ecrire(texte, {
            format: 'QRCode',
            ecLevel: 'Q',
            withQuietZones: false,
          })
          expect(reference.error, texte).toBe('')
          const cote = version * 4 + 17
          expect(reference.symbol.width, `version ${version}, ${longueur} octets`).toBe(cote)
          const attendu = Uint8Array.from(reference.symbol.data, (v) => (v === 0 ? 1 : 0))
          const { niveau, masque } = masqueDe(attendu, cote)
          // 3 : le niveau Q, tel que les bits de format l'ecrivent.
          expect(niveau).toBe(3)
          masquesVus.add(masque)
          const mien = encoderQr(texte, { masque })
          expect(mien.version).toBe(version)
          expect(mien.cote).toBe(cote)
          expect(mien.masque).toBe(masque)
          const ecarts: string[] = []
          for (let i = 0; i < attendu.length; i++)
            if (attendu[i] !== mien.modules[i]) ecarts.push(`${i % cote},${Math.floor(i / cote)}`)
          expect(ecarts, `version ${version}, ${longueur} octets, masque ${masque}`).toEqual([])
        }
      }
    }
    // Soixante dessins : l'autre encodeur n'a pas toujours choisi le meme masque.
    expect(masquesVus.size).toBeGreaterThanOrEqual(4)
  })
})

describe('la lecture', () => {
  const adresse = `https://cloison.immo/candidater/${'0123456789abcdef'.repeat(2)}?via=fiche`

  test('l adresse d une fiche se relit, au niveau Q, en version 6', async () => {
    const qr = encoderQr(adresse)
    expect(qr.version).toBe(6)
    expect(qr.cote).toBe(41)
    expect(qr.modules).toHaveLength(41 * 41)
    expect(await relire(qr.modules, qr.cote)).toEqual([{ texte: adresse, niveau: 'Q', erreur: '' }])
    // Le masque retenu est bien celui que les bits de format annoncent.
    expect(masqueDe(qr.modules, qr.cote)).toEqual({ niveau: 3, masque: qr.masque })
  })

  test('chacun des huit masques donne un code lisible, et le meme texte', async () => {
    const vus = new Set<string>()
    for (let masque = 0; masque < 8; masque++) {
      const qr = encoderQr(adresse, { masque })
      expect(qr.masque).toBe(masque)
      expect(await relire(qr.modules, qr.cote), `masque ${masque}`).toEqual([
        { texte: adresse, niveau: 'Q', erreur: '' },
      ])
      vus.add(Buffer.from(qr.modules).toString('base64'))
    }
    expect(vus.size).toBe(8)
    // Sans masque impose, le dessin est l'un des huit, toujours le meme.
    expect(vus.has(Buffer.from(encoderQr(adresse).modules).toString('base64'))).toBe(true)
    expect(encoderQr(adresse)).toEqual(encoderQr(adresse))
  })

  test('toutes les longueurs se relisent, de 1 a 151 octets', async () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789-._~:/?#[]@!$&()*+,;=%'
    for (let longueur = 1; longueur <= capaciteQr(VERSION_MAX); longueur++) {
      const texte = Array.from(
        { length: longueur },
        (_, i) => alphabet[(i * 7 + longueur) % alphabet.length],
      ).join('')
      const qr = encoderQr(texte)
      expect(capaciteQr(qr.version)).toBeGreaterThanOrEqual(longueur)
      if (qr.version > 1) expect(capaciteQr(qr.version - 1)).toBeLessThan(longueur)
      expect(await relire(qr.modules, qr.cote), `${longueur} octets`).toEqual([
        { texte, niveau: 'Q', erreur: '' },
      ])
    }
  })

  test('un pli et une tache n empechent pas la lecture', async () => {
    const qr = encoderQr(adresse)
    const abime = qr.modules.slice()
    // Un pli vertical de trois modules, clair, au milieu du code.
    for (let y = 9; y < qr.cote - 9; y++) for (let x = 19; x < 22; x++) abime[y * qr.cote + x] = 0
    // Une tache sombre de six modules de cote, loin des reperes d'angle.
    for (let y = 26; y < 32; y++) for (let x = 28; x < 34; x++) abime[y * qr.cote + x] = 1
    expect(Buffer.from(abime).equals(Buffer.from(qr.modules))).toBe(false)
    expect(await relire(abime, qr.cote)).toEqual([{ texte: adresse, niveau: 'Q', erreur: '' }])
  })
})

describe('les refus', () => {
  test('un texte vide, un texte trop long et un masque inconnu', () => {
    expect(() => encoderQr('')).toThrow('QR code vide')
    expect(encoderQr('a'.repeat(151)).version).toBe(10)
    expect(() => encoderQr('a'.repeat(152))).toThrow('Texte trop long pour un QR code')
    // La longueur compte en octets : un caractere accentue en prend deux.
    expect(() => encoderQr('é'.repeat(76))).toThrow('Texte trop long pour un QR code')
    expect(encoderQr('é'.repeat(75)).version).toBe(10)
    for (const masque of [-1, 8, 1.5, Number.NaN])
      expect(() => encoderQr('abc', { masque })).toThrow('Masque de QR code inconnu')
  })
})

describe('le chemin SVG', () => {
  /** Les modules que le chemin couvre, relus depuis son texte. */
  function modulesDuChemin(chemin: string, qr: CodeQr) {
    const couverts = new Uint8Array(qr.cote * qr.cote)
    const rectangles = [...chemin.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)]
    expect(rectangles.map((r) => r[0]).join('')).toBe(chemin)
    for (const [, x, y, largeur, retour] of rectangles) {
      expect(retour).toBe(largeur)
      for (let i = 0; i < Number(largeur); i++) {
        const indice = Number(y) * qr.cote + Number(x) + i
        expect(Number(x) + i).toBeLessThan(qr.cote)
        // Aucun module n'est couvert deux fois.
        expect(couverts[indice]).toBe(0)
        couverts[indice] = 1
      }
    }
    return { couverts, rectangles: rectangles.length }
  }

  test('il couvre exactement les modules sombres, une suite par rectangle', () => {
    for (const texte of ['abc', `https://cloison.immo/candidater/${'c'.repeat(32)}?via=fiche`]) {
      const qr = encoderQr(texte)
      const { couverts, rectangles } = modulesDuChemin(cheminQr(qr), qr)
      expect(Buffer.from(couverts).equals(Buffer.from(qr.modules))).toBe(true)
      // Moins de rectangles que de modules sombres : les suites sont regroupees.
      expect(rectangles).toBeLessThan(qr.modules.reduce((n, m) => n + m, 0))
    }
  })
})
