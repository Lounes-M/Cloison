import { expect } from 'vitest'

// Un lecteur de ZIP ecrit d'apres le format lui-meme, pour relire les archives
// que Cloison compose sans passer par le code qui les ecrit.

/** CRC-32 (polynome 0xEDB88320), octet par octet. */
export function crc32Lent(octets: Uint8Array) {
  let c = 0xffffffff
  for (const o of octets) {
    c ^= o
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

export type EntreeZip = {
  nom: string
  contenu: Buffer
  methode: number
  drapeaux: number
  somme: number
  heure: number
  jour: number
}

/** Relit une archive en partant de sa fin, comme le fait un outil d'extraction. */
export function relireZip(zip: Buffer): EntreeZip[] {
  const fin = zip.length - 22
  expect(zip.readUInt32LE(fin)).toBe(0x06054b50)
  // Un seul disque, aucun commentaire.
  expect(zip.readUInt16LE(fin + 4)).toBe(0)
  expect(zip.readUInt16LE(fin + 6)).toBe(0)
  expect(zip.readUInt16LE(fin + 20)).toBe(0)
  const nombre = zip.readUInt16LE(fin + 10)
  expect(zip.readUInt16LE(fin + 8)).toBe(nombre)
  const taille = zip.readUInt32LE(fin + 12)
  const debut = zip.readUInt32LE(fin + 16)
  // Le repertoire central se termine exactement ou commence sa fin.
  expect(debut + taille).toBe(fin)

  const entrees: EntreeZip[] = []
  let p = debut
  let attendu = 0
  for (let i = 0; i < nombre; i++) {
    expect(zip.readUInt32LE(p)).toBe(0x02014b50)
    const drapeaux = zip.readUInt16LE(p + 8)
    const methode = zip.readUInt16LE(p + 10)
    const heure = zip.readUInt16LE(p + 12)
    const jour = zip.readUInt16LE(p + 14)
    const somme = zip.readUInt32LE(p + 16)
    const compresse = zip.readUInt32LE(p + 20)
    const reel = zip.readUInt32LE(p + 24)
    const longueurNom = zip.readUInt16LE(p + 28)
    // Ni champ supplementaire, ni commentaire, ni attribut de fichier.
    expect(zip.readUInt16LE(p + 30)).toBe(0)
    expect(zip.readUInt16LE(p + 32)).toBe(0)
    expect(zip.readUInt16LE(p + 34)).toBe(0)
    expect(zip.readUInt32LE(p + 38)).toBe(0)
    const local = zip.readUInt32LE(p + 42)
    const nom = zip.subarray(p + 46, p + 46 + longueurNom).toString('latin1')
    p += 46 + longueurNom

    // Les fichiers se suivent sans trou, et l'en-tete local dit la meme chose.
    expect(local).toBe(attendu)
    expect(zip.readUInt32LE(local)).toBe(0x04034b50)
    expect(zip.readUInt16LE(local + 6)).toBe(drapeaux)
    expect(zip.readUInt16LE(local + 8)).toBe(methode)
    expect(zip.readUInt16LE(local + 10)).toBe(heure)
    expect(zip.readUInt16LE(local + 12)).toBe(jour)
    expect(zip.readUInt32LE(local + 14)).toBe(somme)
    expect(zip.readUInt32LE(local + 18)).toBe(compresse)
    expect(zip.readUInt32LE(local + 22)).toBe(reel)
    expect(zip.readUInt16LE(local + 26)).toBe(longueurNom)
    expect(zip.readUInt16LE(local + 28)).toBe(0)
    expect(zip.subarray(local + 30, local + 30 + longueurNom).toString('latin1')).toBe(nom)
    expect(compresse).toBe(reel)
    const contenu = zip.subarray(local + 30 + longueurNom, local + 30 + longueurNom + reel)
    attendu = local + 30 + longueurNom + reel
    entrees.push({ nom, contenu, methode, drapeaux, somme, heure, jour })
  }
  // Le repertoire central suit le dernier fichier, sans octet perdu.
  expect(attendu).toBe(debut)
  expect(p).toBe(fin)
  return entrees
}
