/**
 * Dit si une photo semble floue, dans le navigateur, sans rien envoyer.
 *
 * Une photo floue est la premiere cause de redepot : l'agence la decouvre a
 * l'examen, demande un complement, et le dossier attend un jour de plus. Ici
 * la personne l'apprend avant d'envoyer, quand reprendre la photo ne coute
 * que dix secondes. C'est un avis, jamais un refus : le depot reste possible.
 *
 * La mesure est une largeur de contour. Dans chaque tuile de l'image, le
 * contraste local est divise par la plus forte pente entre deux pixels
 * voisins : un trait net change de teinte en un pixel, un trait flou en
 * plusieurs. Le rapport ne depend ni de l'eclairage ni du contraste de
 * l'encre, et le grain de la photo le deplace peu, parce qu'il ne compte que
 * la ou le document a du contenu.
 *
 * Deux choix la rendent prudente. Elle regarde le dixieme des tuiles les plus
 * nettes : une carte nette devant un arriere-plan flou, ou une page dont seul
 * le bas est flou, ne declenchent rien. Et elle se tait sans contenu : une
 * page presque blanche ne prouve rien.
 *
 * Les deux directions sont mesurees a part, et la plus floue l'emporte : un
 * bouge horizontal laisse nets les bords horizontaux des lettres, et une
 * mesure unique ne le verrait pas.
 *
 * Etalonnee sur des pages de synthese (ADR 0031) : flou de mise au point, de
 * bouge, grain, JPEG tres compresse, petites et grandes definitions.
 */

/** Cote de la toile d'analyse : le flou se juge a l'echelle de la page, pas du capteur. */
const COTE = 1000
const TUILE = 50
/** Ecart de teinte, sur 255, en dessous duquel une tuile n'a rien a mesurer. */
const CONTRASTE = 30
/** En dessous, l'image n'a pas assez de contenu pour qu'on se prononce. */
const TUILES_MIN = 8
/** Part des tuiles les plus nettes qui fait foi. */
const PART_NETTE = 0.1
/**
 * Largeur de contour, en pixels de la toile d'analyse, a partir de laquelle
 * la photo est dite floue. Une photo douce mais lisible mesure moins de 3 ;
 * un texte courant devenu penible a lire, plus de 3,7.
 */
export const SEUIL_FLOU = 3.6
/** Au-dela, on ne retient pas le formulaire : pas d'avis vaut mieux qu'une attente. */
const DELAI = 3000
/** Ce que le controle de toutes les pages d'un document peut prendre en tout. */
const DELAI_PAGES = 4000

export type LargeurContours = { x: number; y: number }

function centile(histogramme: Uint32Array, total: number, part: number) {
  const cible = total * part
  let cumul = 0
  for (let valeur = 0; valeur < histogramme.length; valeur += 1) {
    cumul += histogramme[valeur]!
    if (cumul >= cible) return valeur
  }
  return histogramme.length - 1
}

/**
 * La largeur des contours les plus nets, par direction, pour des pixels RGBA.
 *
 * `null` quand l'image n'a pas assez de contenu pour etre jugee. Fonction
 * pure : ni toile, ni fichier.
 */
export function largeurDesContours(
  rgba: Uint8ClampedArray | Uint8Array,
  largeur: number,
  hauteur: number,
): LargeurContours | null {
  if (rgba.length < largeur * hauteur * 4) return null
  const gris = new Uint8Array(largeur * hauteur)
  for (let pixel = 0, octet = 0; pixel < gris.length; pixel += 1, octet += 4)
    gris[pixel] = (rgba[octet]! * 77 + rgba[octet + 1]! * 150 + rgba[octet + 2]! * 29) >> 8

  const enX: number[] = []
  const enY: number[] = []
  const teintes = new Uint32Array(256)
  const pentesX = new Uint32Array(256)
  const pentesY = new Uint32Array(256)
  const mesures = (TUILE - 1) * (TUILE - 1)
  for (let haut = 0; haut + TUILE <= hauteur; haut += TUILE) {
    for (let gauche = 0; gauche + TUILE <= largeur; gauche += TUILE) {
      teintes.fill(0)
      pentesX.fill(0)
      pentesY.fill(0)
      for (let y = haut; y < haut + TUILE - 1; y += 1) {
        let pixel = y * largeur + gauche
        for (let x = gauche; x < gauche + TUILE - 1; x += 1, pixel += 1) {
          const teinte = gris[pixel]!
          teintes[teinte]! += 1
          pentesX[Math.abs(gris[pixel + 1]! - teinte)]! += 1
          pentesY[Math.abs(gris[pixel + largeur]! - teinte)]! += 1
        }
      }
      // Les extremes sont pris au centile : un pixel isole ne fait pas un contraste.
      const contraste = centile(teintes, mesures, 0.98) - centile(teintes, mesures, 0.02)
      if (contraste < CONTRASTE) continue
      enX.push(contraste / Math.max(1, centile(pentesX, mesures, 0.99)))
      enY.push(contraste / Math.max(1, centile(pentesY, mesures, 0.99)))
    }
  }
  if (enX.length < TUILES_MIN) return null
  const lesPlusNettes = (largeurs: number[]) =>
    largeurs.sort((a, b) => a - b)[Math.floor(largeurs.length * PART_NETTE)]!
  return { x: lesPlusNettes(enX), y: lesPlusNettes(enY) }
}

/** Vrai seulement si l'image a du contenu et qu'aucune de ses parties n'est nette. */
export function contoursFlous(mesure: LargeurContours | null) {
  return mesure !== null && Math.max(mesure.x, mesure.y) >= SEUIL_FLOU
}

/** Une photo deja jugee ne l'est pas deux fois : ajouter une page ne relit pas les autres. */
const jugees = new WeakMap<Blob, Promise<boolean>>()

async function juger(photo: Blob): Promise<boolean> {
  let image: ImageBitmap | undefined
  try {
    image = await createImageBitmap(photo)
    const echelle = Math.min(1, COTE / Math.max(image.width, image.height))
    const toile = document.createElement('canvas')
    toile.width = Math.max(1, Math.round(image.width * echelle))
    toile.height = Math.max(1, Math.round(image.height * echelle))
    const contexte = toile.getContext('2d', { willReadFrequently: true })
    if (!contexte) return false
    // Meme fond que la photo deposee : la transparence d'un PNG devient du papier.
    contexte.fillStyle = '#fff'
    contexte.fillRect(0, 0, toile.width, toile.height)
    contexte.drawImage(image, 0, 0, toile.width, toile.height)
    const pixels = contexte.getImageData(0, 0, toile.width, toile.height)
    // Liberer la toile tout de suite : Safari sur iOS plafonne leur memoire totale.
    toile.width = toile.height = 0
    return contoursFlous(largeurDesContours(pixels.data, pixels.width, pixels.height))
  } catch {
    // Photo illisible ou navigateur sans toile : le serveur dira ce qu'il en est.
    return false
  } finally {
    image?.close()
  }
}

/**
 * Vrai si la photo semble floue. Faux dans tous les autres cas, y compris
 * quand on ne sait pas : image sans contenu, navigateur sans decodeur, mesure
 * trop longue. Ne leve jamais.
 *
 * `version` : ce qui partira vraiment a la place de la photo choisie, sa
 * reduction ou sa page deja preparee. Elle est plus legere a decoder, et
 * c'est elle que l'agence lira. Le jugement reste attache a la photo choisie.
 */
export function photoFloue(photo: Blob, version: Blob = photo): Promise<boolean> {
  const connue = jugees.get(photo)
  if (connue) return connue
  if (typeof createImageBitmap !== 'function') return Promise.resolve(false)
  let minuterie: ReturnType<typeof setTimeout> | undefined
  const jugement = Promise.race([
    juger(version),
    new Promise<boolean>((resoudre) => {
      minuterie = setTimeout(() => resoudre(false), DELAI)
    }),
  ]).finally(() => clearTimeout(minuterie))
  jugees.set(photo, jugement)
  return jugement
}

/**
 * Les pages qui semblent floues, comptees a partir de 1.
 *
 * Une a la fois, comme la reunion : un telephone ne decode pas douze photos
 * de front. Le formulaire attend ce controle avant de laisser deposer : passe
 * le delai, les pages restantes ne sont pas jugees. Une page deja jugee ne
 * coute plus rien, si bien que l'ajout suivant reprend la ou celui-ci s'arrete.
 */
export async function pagesFloues<Photo extends Blob>(
  photos: readonly Photo[],
  version: (photo: Photo) => Blob = (photo) => photo,
): Promise<number[]> {
  const limite = Date.now() + DELAI_PAGES
  const numeros: number[] = []
  for (const [indice, photo] of photos.entries()) {
    if (Date.now() > limite) break
    if (await photoFloue(photo, version(photo))) numeros.push(indice + 1)
  }
  return numeros
}
