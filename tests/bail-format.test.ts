import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import {
  assemblerBail,
  empreinteBail,
  nombreMorceaux,
  ouvrirMorceauBail,
  scellerMorceauBail,
  tailleMorceau,
  TAILLE_MAX_BAIL,
  TAILLE_MORCEAU_BAIL,
  type MorceauBail,
  type ReferenceBail,
} from '@/lib/signature/bail-format'

// Le format des morceaux du bail (0107) : ce qui est scelle ne s'ouvre qu'a sa
// place, avec la cle de son acte, et le fichier rendu est celui qui fut remis.
const cle = Buffer.alloc(32, 3)
const MIO = 1024 * 1024

function bail(octets: Buffer, acte = randomUUID()): ReferenceBail {
  return {
    id: randomUUID(),
    acte_id: acte,
    empreinte: empreinteBail(octets),
    taille: octets.length,
    morceaux: nombreMorceaux(octets.length),
  }
}
function morceau(reference: ReferenceBail, rang: number, octets: Buffer): MorceauBail {
  return {
    id: randomUUID(),
    bail_id: reference.id,
    rang,
    empreinte: empreinteBail(octets),
    taille: octets.length,
    nonce: `\\x${randomBytes(12).toString('hex')}`,
    confirme: false,
  }
}
const pdf = (taille: number) => {
  const octets = randomBytes(taille)
  octets.write('%PDF-1.7\n')
  return octets
}

test('le decoupage est celui de la base, aux bornes', () => {
  // La contrainte `baux_remis_decoupage` de la 0107 : (taille + 3145727) / 3145728.
  for (const taille of [
    8,
    TAILLE_MORCEAU_BAIL - 1,
    TAILLE_MORCEAU_BAIL,
    TAILLE_MORCEAU_BAIL + 1,
    2 * TAILLE_MORCEAU_BAIL,
    6 * TAILLE_MORCEAU_BAIL + 1,
    TAILLE_MAX_BAIL,
  ])
    expect(nombreMorceaux(taille), String(taille)).toBe(Math.floor((taille + 3145727) / 3145728))
  expect(nombreMorceaux(TAILLE_MAX_BAIL)).toBe(7)
  const reference = { taille: 2 * TAILLE_MORCEAU_BAIL + 5, morceaux: 3 }
  expect([0, 1, 2].map((rang) => tailleMorceau(reference, rang))).toEqual([
    TAILLE_MORCEAU_BAIL,
    TAILLE_MORCEAU_BAIL,
    5,
  ])
})

test('un morceau scelle se rouvre a l identique, et son chiffre ne dit rien du clair', () => {
  const octets = pdf(4096)
  const b = bail(octets)
  const m = morceau(b, 0, octets)
  const chiffre = scellerMorceauBail(octets, cle, b, m)
  expect(chiffre.length).toBe(octets.length + 16)
  expect(chiffre.includes(octets.subarray(0, 32))).toBe(false)
  expect(ouvrirMorceauBail(chiffre, cle, b, m).equals(octets)).toBe(true)
  // Meme reservation, meme chiffre : un depot repris reecrit les memes octets.
  expect(scellerMorceauBail(octets, cle, b, m).equals(chiffre)).toBe(true)
})

test('un morceau ne s ouvre qu a sa place : acte, bail, rang, empreinte et taille le lient', () => {
  // Trois morceaux, dont deux de meme taille : seul le contexte authentifie
  // distingue alors le rang 0 du rang 1.
  const entier = pdf(2 * TAILLE_MORCEAU_BAIL + 64)
  const b = bail(entier)
  const premier = entier.subarray(0, TAILLE_MORCEAU_BAIL)
  const second = entier.subarray(TAILLE_MORCEAU_BAIL, 2 * TAILLE_MORCEAU_BAIL)
  const m0 = morceau(b, 0, premier)
  const m1 = morceau(b, 1, second)
  const c0 = scellerMorceauBail(premier, cle, b, m0)
  const c1 = scellerMorceauBail(second, cle, b, m1)
  expect(ouvrirMorceauBail(c0, cle, b, m0).equals(premier)).toBe(true)
  expect(ouvrirMorceauBail(c1, cle, b, m1).equals(second)).toBe(true)
  const refuse = (chiffre: Buffer, reference: ReferenceBail, m: MorceauBail, laCle = cle) =>
    expect(() => ouvrirMorceauBail(chiffre, laCle, reference, m)).toThrow('Bail invalide')

  // Chaque champ de la reference, change seul, ferme le morceau.
  refuse(c0, b, { ...m0, rang: 1 })
  refuse(c0, b, { ...m0, id: randomUUID() })
  refuse(c0, { ...b, acte_id: randomUUID() }, m0)
  refuse(c0, { ...b, empreinte: empreinteBail(Buffer.from('autre')) }, m0)
  refuse(c0, { ...b, taille: b.taille + 1 }, m0)
  refuse(c0, b, { ...m0, nonce: `\\x${randomBytes(12).toString('hex')}` })
  refuse(c0, b, { ...m0, empreinte: empreinteBail(Buffer.from('autre')) })
  // Un autre bail du meme acte : autre identifiant, donc autre cle derivee.
  const autre = { ...b, id: randomUUID() }
  refuse(c0, autre, { ...m0, bail_id: autre.id })
  // Deux morceaux echanges au stockage : chacun refuse la place de l'autre.
  refuse(c1, b, m0)
  refuse(c0, b, m1)
  // Une autre cle d'acte, un octet retourne, un chiffre tronque.
  refuse(c0, b, m0, Buffer.alloc(32, 4))
  const altere = Buffer.from(c0)
  altere[1000] = altere[1000]! ^ 1
  refuse(altere, b, m0)
  refuse(c0.subarray(0, -1), b, m0)
  // La reference elle-meme doit tenir debout : rang hors du bail, bail etranger.
  refuse(c0, b, { ...m0, rang: 3 })
  refuse(c0, b, { ...m0, bail_id: randomUUID() })
  expect(() => ouvrirMorceauBail(c0, Buffer.alloc(16), b, m0)).toThrow('Bail invalide')
})

test('deux baux d un meme acte ne partagent pas leur cle', () => {
  const octets = pdf(2048)
  const acte = randomUUID()
  const b1 = bail(octets, acte)
  const b2 = { ...b1, id: randomUUID() }
  const nonce = `\\x${randomBytes(12).toString('hex')}`
  const m1 = { ...morceau(b1, 0, octets), nonce }
  const m2 = { ...morceau(b2, 0, octets), nonce }
  // Meme cle d'acte, meme nonce, meme clair : sans derivation par bail, les
  // deux chiffres auraient le meme debut.
  const c1 = scellerMorceauBail(octets, cle, b1, m1)
  const c2 = scellerMorceauBail(octets, cle, b2, m2)
  expect(c1.subarray(0, 64).equals(c2.subarray(0, 64))).toBe(false)
})

test('on ne scelle que le contenu reserve', () => {
  const octets = pdf(1024)
  const b = bail(octets)
  const m = morceau(b, 0, octets)
  const autre = Buffer.from(octets)
  autre[10] = autre[10]! ^ 1
  expect(() => scellerMorceauBail(autre, cle, b, m)).toThrow('Bail invalide')
  expect(() => scellerMorceauBail(octets.subarray(1), cle, b, m)).toThrow('Bail invalide')
  // Un decoupage qui ne correspond pas a la taille du bail est refuse.
  expect(() => scellerMorceauBail(octets, cle, { ...b, morceaux: 2 }, m)).toThrow('Bail invalide')
})

test('le fichier assemble est celui qui fut remis, ou rien', () => {
  const entier = pdf(3 * 1024)
  const b = bail(entier)
  const parts = () => [Buffer.from(entier)]
  expect(assemblerBail(parts(), b).equals(entier)).toBe(true)

  // Une empreinte de fichier entier qui ne correspond pas : rien n'est rendu.
  expect(() =>
    assemblerBail(parts(), { ...b, empreinte: empreinteBail(Buffer.from('x')) }),
  ).toThrow('Bail invalide')
  // Un morceau en trop, ou en moins.
  expect(() => assemblerBail([...parts(), Buffer.from('x')], b)).toThrow('Bail invalide')
  expect(() => assemblerBail([], b)).toThrow('Bail invalide')
  // Un fichier qui ne s'annonce pas comme un PDF.
  const image = randomBytes(2048)
  image.write('\x89PNG\r\n')
  expect(() => assemblerBail([Buffer.from(image)], bail(image))).toThrow('Bail invalide')
})

test('les morceaux en clair sont effaces apres l assemblage, reussi ou non', () => {
  const entier = pdf(2 * 1024)
  const b = bail(entier)
  const reussi = [Buffer.from(entier)]
  assemblerBail(reussi, b).fill(0)
  expect(reussi[0]!.every((o) => o === 0)).toBe(true)
  const rate = [Buffer.from(entier)]
  expect(() => assemblerBail(rate, { ...b, empreinte: empreinteBail(Buffer.from('x')) })).toThrow()
  expect(rate[0]!.every((o) => o === 0)).toBe(true)
})

test('un bail de 20 Mio se decoupe en sept morceaux qui se rouvrent', () => {
  const entier = pdf(TAILLE_MAX_BAIL)
  const b = bail(entier)
  expect(b.morceaux).toBe(7)
  const clairs: Buffer[] = []
  for (let rang = 0; rang < b.morceaux; rang++) {
    const part = entier.subarray(rang * TAILLE_MORCEAU_BAIL, (rang + 1) * TAILLE_MORCEAU_BAIL)
    expect(part.length).toBe(tailleMorceau(b, rang))
    const m = morceau(b, rang, part)
    clairs.push(ouvrirMorceauBail(scellerMorceauBail(part, cle, b, m), cle, b, m))
  }
  expect(clairs.at(-1)!.length).toBe(2 * MIO)
  expect(assemblerBail(clairs, b).equals(entier)).toBe(true)
})
