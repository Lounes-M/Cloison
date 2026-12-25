import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'

import { composerZip, TAILLE_ZIP_MAX, type FichierZip } from '@/lib/signature/archive-zip'
import { crc32Lent, relireZip as relire } from './zip-outils'

// L'archive du dossier de mise en jeu (0111) : quelques PDF ranges tels quels.
// Ces essais la relisent avec un lecteur ecrit d'apres le format lui-meme
// (`zip-outils`), et une somme de controle calculee sans la bibliotheque que
// le code emploie.

const QUAND = new Date('2026-12-15T23:30:00.000Z')
const fichier = (nom: string, taille = 64): FichierZip => ({ nom, contenu: randomBytes(taille) })

test('l archive rend chaque fichier tel quel, sous son nom, avec sa somme de controle', () => {
  const fichiers = [
    fichier('bordereau.pdf', 4096),
    fichier('acte-signe.pdf', 70000),
    fichier('preuve-de-signature.pdf', 1),
    fichier('attestation-remise-du-bail.pdf', 513),
  ]
  const zip = composerZip(fichiers, QUAND)
  const lu = relire(zip)
  expect(lu.map((e) => e.nom)).toEqual(fichiers.map((f) => f.nom))
  for (const [i, e] of lu.entries()) {
    const origine = fichiers[i]!.contenu
    // Sans compression ni drapeau : un PDF signe ne change pas d'un octet.
    expect(e.methode).toBe(0)
    expect(e.drapeaux).toBe(0)
    expect(e.contenu.equals(Buffer.from(origine))).toBe(true)
    expect(e.somme).toBe(crc32Lent(origine))
  }
  // Rien d'autre que les fichiers, leurs en-tetes et le repertoire.
  const noms = fichiers.reduce((n, f) => n + f.nom.length, 0)
  const contenus = fichiers.reduce((n, f) => n + f.contenu.byteLength, 0)
  expect(zip.length).toBe(contenus + fichiers.length * (30 + 46) + 2 * noms + 22)
})

test('la somme de controle est celle du format : une valeur connue', () => {
  // « 123456789 » a pour CRC-32 0xCBF43926, la valeur de reference du format.
  const [e] = relire(
    composerZip([{ nom: 'a.txt', contenu: Buffer.from('123456789', 'ascii') }], QUAND),
  )
  expect(e!.somme).toBe(0xcbf43926)
  expect(crc32Lent(Buffer.from('123456789', 'ascii'))).toBe(0xcbf43926)
})

test('memes fichiers, meme date : memes octets', () => {
  const fichiers = [fichier('a.pdf', 300), fichier('b.pdf', 200)]
  const zip = composerZip(fichiers, QUAND)
  expect(composerZip(fichiers, new Date(QUAND.getTime())).equals(zip)).toBe(true)
  // Deux secondes plus tard, seule la date change : les contenus restent a leur place.
  const plusTard = composerZip(fichiers, new Date(QUAND.getTime() + 2000))
  expect(plusTard.equals(zip)).toBe(false)
  expect(plusTard.length).toBe(zip.length)
  expect(relire(plusTard).map((e) => e.contenu.toString('hex'))).toEqual(
    relire(zip).map((e) => e.contenu.toString('hex')),
  )
  // L'ordre des fichiers est celui qu'on lui donne.
  expect(relire(composerZip([...fichiers].reverse(), QUAND)).map((e) => e.nom)).toEqual([
    'b.pdf',
    'a.pdf',
  ])
})

test('les fichiers sont dates a l heure de Paris, hiver comme ete', () => {
  const dateDe = (quand: string) => {
    const [e] = relire(composerZip([fichier('a.pdf')], new Date(quand)))
    return {
      annee: (e!.jour >> 9) + 1980,
      mois: (e!.jour >> 5) & 15,
      jour: e!.jour & 31,
      heure: e!.heure >> 11,
      minute: (e!.heure >> 5) & 63,
      seconde: (e!.heure & 31) * 2,
    }
  }
  // 23 h 30 en temps universel, l'hiver : deja le lendemain a Paris.
  expect(dateDe('2026-12-15T23:30:00.000Z')).toEqual({
    annee: 2026,
    mois: 12,
    jour: 16,
    heure: 0,
    minute: 30,
    seconde: 0,
  })
  // L'ete, Paris est a deux heures du temps universel ; le format compte par deux secondes.
  expect(dateDe('2026-07-01T10:05:07.000Z')).toEqual({
    annee: 2026,
    mois: 7,
    jour: 1,
    heure: 12,
    minute: 5,
    seconde: 6,
  })
  // Le dernier instant de l'annee, vu de Paris, appartient deja a la suivante.
  expect(dateDe('2026-12-31T23:59:59.000Z')).toMatchObject({ annee: 2027, mois: 1, jour: 1 })
  // Le format ne connait rien avant 1980 : une date plus ancienne y est ramenee.
  expect(dateDe('1970-06-01T12:00:00.000Z').annee).toBe(1980)
})

test('une vue sur un tampon plus grand ne livre que ses propres octets', () => {
  const grand = randomBytes(1000)
  const vue = grand.subarray(100, 400)
  const [e] = relire(composerZip([{ nom: 'vue.pdf', contenu: vue }], QUAND))
  expect(e!.contenu.equals(Buffer.from(grand.subarray(100, 400)))).toBe(true)
  expect(e!.contenu.length).toBe(300)
  // De meme pour un Uint8Array ordinaire, decale dans son tampon.
  const simple = new Uint8Array(grand.buffer, grand.byteOffset + 7, 50)
  const [f] = relire(composerZip([{ nom: 'simple.pdf', contenu: simple }], QUAND))
  expect(Buffer.from(simple).equals(f!.contenu)).toBe(true)
  // L'archive est une copie : effacer la source ensuite ne l'abime pas.
  const source = Buffer.from('contenu a effacer', 'ascii')
  const zip = composerZip([{ nom: 'copie.txt', contenu: source }], QUAND)
  source.fill(0)
  expect(relire(zip)[0]!.contenu.toString('ascii')).toBe('contenu a effacer')
})

test('un fichier vide se range aussi, avec une somme nulle', () => {
  const [e] = relire(composerZip([{ nom: 'vide.pdf', contenu: new Uint8Array(0) }], QUAND))
  expect(e!.contenu.length).toBe(0)
  expect(e!.somme).toBe(0)
})

test('un nom ne porte ni chemin, ni majuscule, ni signe hors de l ASCII', () => {
  for (const nom of [
    '',
    'Acte.pdf',
    'acte signe.pdf',
    'dossier/acte.pdf',
    '../acte.pdf',
    '..',
    '.cache',
    '-rf',
    'acte\\signe.pdf',
    'acte_signe.pdf',
    'acté.pdf',
    'acte.pdf\n',
    'acte.pdf\u0000',
    'c:acte.pdf',
    'a'.repeat(65),
  ])
    expect(() => composerZip([fichier(nom)], QUAND), JSON.stringify(nom)).toThrow(
      'Archive invalide',
    )
  // Soixante-quatre signes tiennent encore.
  expect(relire(composerZip([fichier('a'.repeat(64))], QUAND))[0]!.nom).toHaveLength(64)
  expect(relire(composerZip([fichier('0-a.b-c.pdf')], QUAND))[0]!.nom).toBe('0-a.b-c.pdf')
})

test('une archive vide, trop fournie, a deux noms egaux ou sans date est refusee', () => {
  expect(() => composerZip([], QUAND)).toThrow('Archive invalide')
  const beaucoup = Array.from({ length: 17 }, (_, i) => fichier(`f${i}.pdf`, 4))
  expect(() => composerZip(beaucoup, QUAND)).toThrow('Archive invalide')
  expect(relire(composerZip(beaucoup.slice(0, 16), QUAND))).toHaveLength(16)
  expect(() => composerZip([fichier('a.pdf'), fichier('a.pdf')], QUAND)).toThrow('Archive invalide')
  expect(() => composerZip([fichier('a.pdf')], new Date('pas une date'))).toThrow(
    'Archive invalide',
  )
})

test('la taille totale est bornee avant qu un seul octet ne soit copie', () => {
  // Un contenu qui n'a que sa taille : s'il etait lu, l'essai echouerait autrement.
  const enorme = { byteLength: TAILLE_ZIP_MAX } as Uint8Array
  expect(() =>
    composerZip(
      [
        { nom: 'a.pdf', contenu: enorme },
        { nom: 'b.pdf', contenu: new Uint8Array(1) },
      ],
      QUAND,
    ),
  ).toThrow('Archive trop grande')
  // La borne elle-meme reste tres en dessous de ce que le format sait adresser.
  expect(TAILLE_ZIP_MAX).toBeLessThan(2 ** 32 / 8)
})
