import { crc32 } from 'node:zlib'

/**
 * Une archive ZIP sans compression, pour reunir quelques PDF en un fichier.
 *
 * Les fichiers y sont ranges tels quels (methode « stored ») : un PDF signe
 * ne doit pas changer d'un octet, et il est deja compresse. Le format tient en
 * trois enregistrements, ecrits ici sans dependance : un en-tete par fichier,
 * le repertoire central, et sa fin.
 *
 * Pur : memes fichiers, meme date, memes octets.
 */

export type FichierZip = { nom: string; contenu: Uint8Array }

/** Des noms simples, en ASCII, sans chemin : rien qu'un outil d'extraction puisse mal placer. */
const NOM = /^[a-z0-9][a-z0-9.-]{0,63}$/
const FICHIERS_MAX = 16
/** Bien en dessous des quatre gibioctets du format : un acte pese quelques mebioctets. */
export const TAILLE_ZIP_MAX = 256 * 1024 * 1024

/** L'heure murale de Paris, au format des dates MS-DOS que le ZIP attend. */
function dateDos(date: Date): { heure: number; jour: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(date)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>
  // Le format ne connait pas les annees d'avant 1980.
  const annee = Math.min(Math.max(p.year, 1980), 2107)
  return {
    heure: (p.hour << 11) | (p.minute << 5) | (p.second >> 1),
    jour: ((annee - 1980) << 9) | (p.month << 5) | p.day,
  }
}

export function composerZip(fichiers: FichierZip[], date: Date): Buffer {
  if (fichiers.length < 1 || fichiers.length > FICHIERS_MAX) throw new Error('Archive invalide')
  if (Number.isNaN(date.getTime())) throw new Error('Archive invalide')
  const noms = new Set<string>()
  let total = 0
  for (const f of fichiers) {
    if (!NOM.test(f.nom) || noms.has(f.nom)) throw new Error('Archive invalide')
    noms.add(f.nom)
    total += f.contenu.byteLength
  }
  if (total > TAILLE_ZIP_MAX) throw new Error('Archive trop grande')

  const { heure, jour } = dateDos(date)
  const morceaux: Buffer[] = []
  const repertoire: Buffer[] = []
  let position = 0
  for (const f of fichiers) {
    const nom = Buffer.from(f.nom, 'ascii')
    const somme = crc32(f.contenu)
    const taille = f.contenu.byteLength

    const entete = Buffer.alloc(30)
    entete.writeUInt32LE(0x04034b50, 0)
    entete.writeUInt16LE(20, 4) // version requise : 2.0
    entete.writeUInt16LE(0, 6) // aucun drapeau
    entete.writeUInt16LE(0, 8) // sans compression
    entete.writeUInt16LE(heure, 10)
    entete.writeUInt16LE(jour, 12)
    entete.writeUInt32LE(somme, 14)
    entete.writeUInt32LE(taille, 18)
    entete.writeUInt32LE(taille, 22)
    entete.writeUInt16LE(nom.length, 26)
    entete.writeUInt16LE(0, 28)
    morceaux.push(entete, nom, Buffer.from(f.contenu.buffer, f.contenu.byteOffset, taille))

    const entree = Buffer.alloc(46)
    entree.writeUInt32LE(0x02014b50, 0)
    entree.writeUInt16LE(20, 4) // ecrit par : 2.0
    entree.writeUInt16LE(20, 6) // version requise
    entree.writeUInt16LE(0, 8)
    entree.writeUInt16LE(0, 10)
    entree.writeUInt16LE(heure, 12)
    entree.writeUInt16LE(jour, 14)
    entree.writeUInt32LE(somme, 16)
    entree.writeUInt32LE(taille, 20)
    entree.writeUInt32LE(taille, 24)
    entree.writeUInt16LE(nom.length, 28)
    // Ni champ supplementaire, ni commentaire, ni disque, ni attribut.
    entree.writeUInt32LE(position, 42)
    repertoire.push(entree, nom)

    position += entete.length + nom.length + taille
  }

  const tailleRepertoire = repertoire.reduce((n, b) => n + b.length, 0)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(fichiers.length, 8)
  fin.writeUInt16LE(fichiers.length, 10)
  fin.writeUInt32LE(tailleRepertoire, 12)
  fin.writeUInt32LE(position, 16)
  return Buffer.concat([...morceaux, ...repertoire, fin])
}
