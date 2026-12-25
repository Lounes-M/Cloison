import { crc32, deflateSync } from 'node:zlib'

import { MARGE_QR, type CodeQr } from './encodeur'

function bloc(type: string, donnees: Uint8Array) {
  const corps = Buffer.concat([Buffer.from(type, 'latin1'), donnees])
  const resultat = Buffer.alloc(corps.length + 8)
  resultat.writeUInt32BE(donnees.length, 0)
  corps.copy(resultat, 4)
  resultat.writeUInt32BE(crc32(corps), corps.length + 4)
  return resultat
}

/**
 * Le QR code en image PNG : noir sur blanc, un bit par pixel, avec sa marge.
 *
 * Un PNG se colle partout ou une agence compose ses propres affiches. `pas`
 * pixels par module : a seize, le code d'un lien de candidature fait un peu
 * moins de huit cents pixels de cote et quelques kilo-octets.
 */
export function pngDuQr(qr: CodeQr, pas = 16): Uint8Array {
  if (!Number.isInteger(pas) || pas < 1 || pas > 64) throw new Error('Pas de QR code invalide')
  const cote = (qr.cote + 2 * MARGE_QR) * pas
  const octetsParLigne = Math.ceil(cote / 8)
  // Chaque ligne commence par son filtre (aucun), puis ses pixels : 1 pour le blanc.
  const lignes = Buffer.alloc((octetsParLigne + 1) * cote, 0xff)
  for (let y = 0; y < cote; y++) {
    const debut = y * (octetsParLigne + 1)
    lignes[debut] = 0
    const my = Math.floor(y / pas) - MARGE_QR
    if (my < 0 || my >= qr.cote) continue
    for (let mx = 0; mx < qr.cote; mx++) {
      if (!qr.modules[my * qr.cote + mx]) continue
      for (let x = (mx + MARGE_QR) * pas; x < (mx + MARGE_QR + 1) * pas; x++)
        lignes[debut + 1 + (x >>> 3)]! &= ~(0x80 >>> (x & 7))
    }
  }
  // Les bits au-dela du dernier pixel d'une ligne ne comptent pas : ils restent a 1.
  const entete = Buffer.alloc(13)
  entete.writeUInt32BE(cote, 0)
  entete.writeUInt32BE(cote, 4)
  entete[8] = 1 // un bit par pixel
  entete[9] = 0 // niveaux de gris
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      bloc('IHDR', entete),
      bloc('IDAT', deflateSync(lignes, { level: 9 })),
      bloc('IEND', new Uint8Array(0)),
    ]),
  )
}
