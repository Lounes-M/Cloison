/**
 * Un QR code, de l'adresse aux modules (ISO/IEC 18004, modele 2).
 *
 * Le code du lien de candidature d'un logement : une adresse de quelques
 * dizaines d'octets, a scanner sur un ecran, sur une fiche imprimee ou a
 * travers une vitrine. D'ou deux choix fixes :
 *
 *   - le mode octet seul. Une adresse en minuscules n'entre ni dans le mode
 *     numerique ni dans l'alphanumerique ;
 *   - le niveau de correction Q, qui relit le code quand un quart de ses mots
 *     est perdu : un pli, un reflet, une tache. A la taille d'une fiche, le
 *     surcout (deux versions de plus que le niveau M) ne gene aucun appareil.
 *
 * Aucune dependance : ce module ne fait que du calcul, cote serveur comme
 * dans un test. Les tables viennent de la norme, et les essais comparent le
 * resultat, module par module, a celui d'un autre encodeur.
 */

/** Niveau Q, versions 1 a 10 : mots de correction par bloc, puis les blocs et leurs mots de donnees. */
const BLOCS: readonly (readonly [number, number, number, number, number])[] = [
  [13, 1, 13, 0, 0],
  [22, 1, 22, 0, 0],
  [18, 2, 17, 0, 0],
  [26, 2, 24, 0, 0],
  [18, 2, 15, 2, 16],
  [24, 4, 19, 0, 0],
  [18, 2, 14, 4, 15],
  [22, 4, 18, 2, 19],
  [20, 4, 16, 4, 17],
  [24, 6, 19, 2, 20],
]

/** Centres des motifs d'alignement, par version. */
const ALIGNEMENTS: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
]

export const VERSION_MAX = BLOCS.length

/** La marge blanche que la norme demande autour du code, en modules. */
export const MARGE_QR = 4

export type CodeQr = {
  version: number
  /** Le masque retenu, de 0 a 7. */
  masque: number
  /** Le cote, en modules, sans la marge blanche. */
  cote: number
  /** `cote * cote` modules, ligne par ligne : 1 pour un module sombre. */
  modules: Uint8Array
}

/** Les mots de donnees qu'une version porte au niveau Q. */
function motsDeDonnees(version: number) {
  const [, b1, d1, b2, d2] = BLOCS[version - 1]!
  return b1 * d1 + b2 * d2
}

/** Les octets qu'une version accepte : l'en-tete du mode octet prend 12 ou 20 bits. */
export function capaciteQr(version: number) {
  return Math.floor((motsDeDonnees(version) * 8 - (version < 10 ? 12 : 20)) / 8)
}

// --- Le corps de Galois GF(256), polynome 0x11D ------------------------------

function multiplier(x: number, y: number) {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

/** Le polynome generateur de Reed-Solomon, sans son coefficient dominant. */
function diviseur(degre: number) {
  const resultat = new Uint8Array(degre)
  resultat[degre - 1] = 1
  let racine = 1
  for (let i = 0; i < degre; i++) {
    for (let j = 0; j < degre; j++) {
      resultat[j] = multiplier(resultat[j]!, racine)
      if (j + 1 < degre) resultat[j]! ^= resultat[j + 1]!
    }
    racine = multiplier(racine, 2)
  }
  return resultat
}

/** Les mots de correction d'un bloc : le reste de sa division par le generateur. */
function correction(donnees: Uint8Array, generateur: Uint8Array) {
  const reste = new Uint8Array(generateur.length)
  for (const octet of donnees) {
    const facteur = octet ^ reste[0]!
    reste.copyWithin(0, 1)
    reste[reste.length - 1] = 0
    for (let i = 0; i < reste.length; i++) reste[i]! ^= multiplier(generateur[i]!, facteur)
  }
  return reste
}

// --- Des octets aux mots, entrelaces ------------------------------------------

/** Les mots de donnees : mode octet, longueur, octets, fin, puis remplissage. */
function motsDuMessage(octets: Uint8Array, version: number) {
  const mots = new Uint8Array(motsDeDonnees(version))
  let bit = 0
  const ecrire = (valeur: number, longueur: number) => {
    for (let i = longueur - 1; i >= 0; i--, bit++)
      mots[bit >>> 3]! |= ((valeur >>> i) & 1) << (7 - (bit & 7))
  }
  ecrire(0b0100, 4)
  ecrire(octets.length, version < 10 ? 8 : 16)
  for (const octet of octets) ecrire(octet, 8)
  // La fin (quatre zeros au plus) et l'alignement sur l'octet sont deja des
  // zeros dans le tableau : il ne reste qu'a alterner les mots de remplissage.
  let prochain = Math.ceil(Math.min(bit + 4, mots.length * 8) / 8)
  for (let pair = true; prochain < mots.length; prochain++, pair = !pair)
    mots[prochain] = pair ? 0xec : 0x11
  return mots
}

/** Les blocs de donnees, chacun suivi de sa correction, puis l'entrelacement de la norme. */
function motsEntrelaces(donnees: Uint8Array, version: number) {
  const [ec, b1, d1, b2, d2] = BLOCS[version - 1]!
  const generateur = diviseur(ec)
  const blocs: { donnees: Uint8Array; correction: Uint8Array }[] = []
  let debut = 0
  for (const [nombre, longueur] of [
    [b1, d1],
    [b2, d2],
  ] as const) {
    for (let i = 0; i < nombre; i++) {
      const bloc = donnees.subarray(debut, debut + longueur)
      blocs.push({ donnees: bloc, correction: correction(bloc, generateur) })
      debut += longueur
    }
  }
  const resultat: number[] = []
  for (let i = 0; i < Math.max(d1, d2); i++)
    for (const bloc of blocs) if (i < bloc.donnees.length) resultat.push(bloc.donnees[i]!)
  for (let i = 0; i < ec; i++) for (const bloc of blocs) resultat.push(bloc.correction[i]!)
  return Uint8Array.from(resultat)
}

// --- Le dessin ------------------------------------------------------------------

const MASQUES: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Les quinze bits de format : niveau Q (11), masque, code BCH(15,5), puis le masque fixe. */
function bitsDeFormat(masque: number) {
  const donnees = (0b11 << 3) | masque
  let reste = donnees
  for (let i = 0; i < 10; i++) reste = (reste << 1) ^ ((reste >>> 9) * 0x537)
  return ((donnees << 10) | reste) ^ 0x5412
}

/** Les dix-huit bits de version, a partir de la version 7 : code BCH(18,6). */
function bitsDeVersion(version: number) {
  let reste = version
  for (let i = 0; i < 12; i++) reste = (reste << 1) ^ ((reste >>> 11) * 0x1f25)
  return (version << 12) | reste
}

/**
 * La grille d'une version, sans les donnees : les motifs fixes, et la carte
 * des modules qu'ils occupent. Les emplacements du format y sont reserves.
 */
function grille(version: number) {
  const cote = version * 4 + 17
  const modules = new Uint8Array(cote * cote)
  const fixes = new Uint8Array(cote * cote)
  const poser = (x: number, y: number, sombre: boolean) => {
    modules[y * cote + x] = sombre ? 1 : 0
    fixes[y * cote + x] = 1
  }

  // Les deux lignes de synchronisation.
  for (let i = 0; i < cote; i++) {
    poser(6, i, i % 2 === 0)
    poser(i, 6, i % 2 === 0)
  }
  // Les trois reperes d'angle, avec leur separateur clair.
  for (const [cx, cy] of [
    [3, 3],
    [cote - 4, 3],
    [3, cote - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const [x, y] = [cx + dx, cy + dy]
        if (x < 0 || x >= cote || y < 0 || y >= cote) continue
        const distance = Math.max(Math.abs(dx), Math.abs(dy))
        poser(x, y, distance !== 2 && distance !== 4)
      }
  }
  // Les motifs d'alignement, sauf ceux qui tomberaient sur un repere d'angle.
  const centres = ALIGNEMENTS[version - 1]!
  centres.forEach((cy, i) =>
    centres.forEach((cx, j) => {
      const dernier = centres.length - 1
      if ((i === 0 && j === 0) || (i === 0 && j === dernier) || (i === dernier && j === 0)) return
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          poser(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }),
  )
  // Le format : reserve ici, ecrit avec le masque. Le module toujours sombre.
  for (let i = 0; i < 9; i++) {
    if (!fixes[i * cote + 8]) poser(8, i, false)
    if (!fixes[8 * cote + i]) poser(i, 8, false)
  }
  for (let i = 0; i < 8; i++) {
    poser(cote - 1 - i, 8, false)
    poser(8, cote - 1 - i, false)
  }
  poser(8, cote - 8, true)
  // La version, deux fois, a partir de la version 7.
  if (version >= 7) {
    const bits = bitsDeVersion(version)
    for (let i = 0; i < 18; i++) {
      const sombre = ((bits >>> i) & 1) === 1
      const [a, b] = [cote - 11 + (i % 3), Math.floor(i / 3)]
      poser(a, b, sombre)
      poser(b, a, sombre)
    }
  }
  return { cote, modules, fixes }
}

/** Les mots, bit par bit, en zigzag depuis le coin bas droit, hors des motifs fixes. */
function placer(modules: Uint8Array, fixes: Uint8Array, cote: number, mots: Uint8Array) {
  let bit = 0
  for (let droite = cote - 1; droite >= 1; droite -= 2) {
    if (droite === 6) droite = 5
    for (let pas = 0; pas < cote; pas++) {
      for (let j = 0; j < 2; j++) {
        const x = droite - j
        const y = ((droite + 1) & 2) === 0 ? cote - 1 - pas : pas
        if (fixes[y * cote + x] || bit >= mots.length * 8) continue
        modules[y * cote + x] = (mots[bit >>> 3]! >>> (7 - (bit & 7))) & 1
        bit++
      }
    }
  }
}

function ecrireFormat(modules: Uint8Array, cote: number, masque: number) {
  const bits = bitsDeFormat(masque)
  const poser = (x: number, y: number, i: number) => {
    modules[y * cote + x] = (bits >>> i) & 1
  }
  for (let i = 0; i <= 5; i++) poser(8, i, i)
  poser(8, 7, 6)
  poser(8, 8, 7)
  poser(7, 8, 8)
  for (let i = 9; i < 15; i++) poser(14 - i, 8, i)
  for (let i = 0; i < 8; i++) poser(cote - 1 - i, 8, i)
  for (let i = 8; i < 15; i++) poser(8, cote - 15 + i, i)
}

/**
 * La note d'un dessin, selon les quatre regles de la norme : les longues
 * suites, les paves, les faux reperes d'angle et le desequilibre entre sombre
 * et clair. Le masque retenu est celui qui en a le moins.
 */
function penalite(modules: Uint8Array, cote: number) {
  let total = 0
  const lire = (x: number, y: number) => modules[y * cote + x]!
  for (const ligne of [true, false]) {
    for (let a = 0; a < cote; a++) {
      let suite = 0
      let couleur = -1
      let fenetre = 0
      for (let b = 0; b < cote; b++) {
        const valeur = ligne ? lire(b, a) : lire(a, b)
        if (valeur === couleur) {
          suite++
          if (suite === 5) total += 3
          else if (suite > 5) total += 1
        } else {
          couleur = valeur
          suite = 1
        }
        // Un repere d'angle vu de profil, avec quatre modules clairs d'un cote.
        fenetre = ((fenetre << 1) | valeur) & 0x7ff
        if (b >= 10 && (fenetre === 0b10111010000 || fenetre === 0b00001011101)) total += 40
      }
    }
  }
  let sombres = 0
  for (let y = 0; y < cote; y++)
    for (let x = 0; x < cote; x++) {
      const valeur = lire(x, y)
      sombres += valeur
      if (
        x + 1 < cote &&
        y + 1 < cote &&
        valeur === lire(x + 1, y) &&
        valeur === lire(x, y + 1) &&
        valeur === lire(x + 1, y + 1)
      )
        total += 3
    }
  const surface = cote * cote
  total += (Math.ceil(Math.abs(sombres * 20 - surface * 10) / surface) - 1) * 10
  return total
}

const encodeur = new TextEncoder()

/**
 * Le QR code d'un texte, en UTF-8.
 *
 * La version est la plus petite qui le contient ; au-dela de la version 10
 * (151 octets), la fonction refuse plutot que de produire un code trop dense
 * pour une fiche. `masque` impose un masque : les essais s'en servent pour
 * comparer le dessin a celui d'un autre encodeur.
 */
export function encoderQr(texte: string, options: { masque?: number } = {}): CodeQr {
  const octets = encodeur.encode(texte)
  if (octets.length === 0) throw new Error('QR code vide')
  let version = 1
  while (version <= VERSION_MAX && capaciteQr(version) < octets.length) version++
  if (version > VERSION_MAX) throw new Error('Texte trop long pour un QR code')
  if (
    options.masque !== undefined &&
    !(Number.isInteger(options.masque) && options.masque >= 0 && options.masque <= 7)
  )
    throw new Error('Masque de QR code inconnu')

  const { cote, modules: base, fixes } = grille(version)
  placer(base, fixes, cote, motsEntrelaces(motsDuMessage(octets, version), version))

  let meilleur: { masque: number; modules: Uint8Array; note: number } | null = null
  for (let masque = 0; masque < 8; masque++) {
    if (options.masque !== undefined && masque !== options.masque) continue
    const modules = base.slice()
    for (let y = 0; y < cote; y++)
      for (let x = 0; x < cote; x++)
        if (!fixes[y * cote + x] && MASQUES[masque]!(x, y)) modules[y * cote + x]! ^= 1
    ecrireFormat(modules, cote, masque)
    const note = penalite(modules, cote)
    if (!meilleur || note < meilleur.note) meilleur = { masque, modules, note }
  }
  return { version, masque: meilleur!.masque, cote, modules: meilleur!.modules }
}

/**
 * Le dessin en un seul chemin SVG, une suite horizontale par rectangle. Les
 * coordonnees sont en modules, sans marge : l'appelant ajoute la marge blanche
 * de quatre modules que la norme demande.
 */
export function cheminQr(qr: CodeQr) {
  const morceaux: string[] = []
  for (let y = 0; y < qr.cote; y++) {
    for (let x = 0; x < qr.cote; x++) {
      if (!qr.modules[y * qr.cote + x]) continue
      let fin = x
      while (fin + 1 < qr.cote && qr.modules[y * qr.cote + fin + 1]) fin++
      morceaux.push(`M${x} ${y}h${fin - x + 1}v1h-${fin - x + 1}z`)
      x = fin
    }
  }
  return morceaux.join('')
}
