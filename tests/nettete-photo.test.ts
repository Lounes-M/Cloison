import { afterEach, expect, test, vi } from 'vitest'

import {
  SEUIL_FLOU,
  contoursFlous,
  largeurDesContours,
  pagesFloues,
  photoFloue,
} from '@/components/forms/nettete-photo'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Gris = { teintes: Float32Array; largeur: number; hauteur: number }

/** Une image en niveaux de gris, decrite pixel par pixel. */
function image(largeur: number, hauteur: number, teinte: (x: number, y: number) => number): Gris {
  const teintes = new Float32Array(largeur * hauteur)
  for (let y = 0; y < hauteur; y += 1)
    for (let x = 0; x < largeur; x += 1) teintes[y * largeur + x] = teinte(x, y)
  return { teintes, largeur, hauteur }
}

/** Un damier de dix pixels : des contours nets dans les deux directions. */
const damier = (largeur = 600, hauteur = 400, clair = 230, sombre = 40) =>
  image(largeur, hauteur, (x, y) =>
    (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? clair : sombre,
  )

/** Moyenne glissante sur `cote` pixels, dans une direction : un contour s'etale d'autant. */
function etaler({ teintes, largeur, hauteur }: Gris, cote: number, sens: 'x' | 'y'): Gris {
  const rayon = (cote - 1) / 2
  const sortie = new Float32Array(teintes.length)
  for (let y = 0; y < hauteur; y += 1)
    for (let x = 0; x < largeur; x += 1) {
      let somme = 0
      for (let d = -rayon; d <= rayon; d += 1) {
        const xi = sens === 'x' ? Math.min(largeur - 1, Math.max(0, x + d)) : x
        const yi = sens === 'y' ? Math.min(hauteur - 1, Math.max(0, y + d)) : y
        somme += teintes[yi * largeur + xi]!
      }
      sortie[y * largeur + x] = somme / cote
    }
  return { teintes: sortie, largeur, hauteur }
}
const flouter = (gris: Gris, cote: number) => etaler(etaler(gris, cote, 'x'), cote, 'y')

/** Un grain reproductible, d'ecart type donne. */
function grain({ teintes, largeur, hauteur }: Gris, ecart: number, graine = 7): Gris {
  let etat = graine
  const hasard = () => ((etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0) + 1) / 4294967297
  const sortie = new Float32Array(teintes.length)
  for (let i = 0; i < teintes.length; i += 1)
    sortie[i] =
      teintes[i]! + ecart * Math.sqrt(-2 * Math.log(hasard())) * Math.cos(2 * Math.PI * hasard())
  return { teintes: sortie, largeur, hauteur }
}

function rgba({ teintes }: Gris) {
  const pixels = new Uint8ClampedArray(teintes.length * 4)
  for (let i = 0; i < teintes.length; i += 1) {
    pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = Math.round(teintes[i]!)
    pixels[i * 4 + 3] = 255
  }
  return pixels
}
const mesurer = (gris: Gris) => largeurDesContours(rgba(gris), gris.largeur, gris.hauteur)

test('des contours nets mesurent un pixel et ne sont pas dits flous', () => {
  const mesure = mesurer(damier())!
  expect(mesure.x).toBeCloseTo(1, 1)
  expect(mesure.y).toBeCloseTo(1, 1)
  expect(contoursFlous(mesure)).toBe(false)
})

test.each([
  [3, false],
  [5, true],
  [7, true],
  [9, true],
])('un contour etale sur %i pixels : flou = %s', (cote, flou) => {
  const mesure = mesurer(flouter(damier(), cote))!
  // La mesure est la largeur du contour, a peu de chose pres.
  expect(mesure.x).toBeGreaterThan(cote * 0.8)
  expect(mesure.x).toBeLessThan(cote * 1.25)
  expect(mesure.y).toBeGreaterThan(cote * 0.8)
  expect(mesure.y).toBeLessThan(cote * 1.25)
  expect(contoursFlous(mesure)).toBe(flou)
  expect(cote >= SEUIL_FLOU).toBe(flou)
})

test.each(['x', 'y'] as const)(
  'un bouge dans une seule direction (%s) est vu, l autre direction reste nette',
  (sens) => {
    const mesure = mesurer(etaler(damier(), 7, sens))!
    const autre = sens === 'x' ? 'y' : 'x'
    expect(mesure[sens]).toBeGreaterThan(5.5)
    expect(mesure[autre]).toBeCloseTo(1, 1)
    expect(contoursFlous(mesure)).toBe(true)
  },
)

test('le grain ne fait ni une photo floue d une photo nette, ni l inverse', () => {
  expect(contoursFlous(mesurer(grain(damier(), 6)))).toBe(false)
  expect(contoursFlous(mesurer(grain(flouter(damier(), 7), 3)))).toBe(true)
})

test('le contraste de l encre ne change pas la mesure', () => {
  const fort = mesurer(flouter(damier(600, 400, 250, 10), 5))!
  const pale = mesurer(flouter(damier(600, 400, 200, 140), 5))!
  expect(pale.x).toBeCloseTo(fort.x, 0)
  expect(pale.y).toBeCloseTo(fort.y, 0)
})

test('sans contenu, on ne se prononce pas', () => {
  // Page unie, degrade d'eclairage, grain seul, encre trop pale.
  expect(mesurer(image(600, 400, () => 128))).toBeNull()
  expect(mesurer(image(600, 400, (x) => 150 + x / 10))).toBeNull()
  expect(
    mesurer(
      grain(
        image(600, 400, () => 128),
        4,
      ),
    ),
  ).toBeNull()
  expect(mesurer(damier(600, 400, 140, 120))).toBeNull()
  expect(contoursFlous(null)).toBe(false)
  // Sept tuiles de contenu ne suffisent pas, huit oui.
  const bande = (tuiles: number) =>
    image(600, 400, (x, y) =>
      y < 50 && x < tuiles * 50 ? ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 230 : 40) : 128,
    )
  expect(mesurer(bande(7))).toBeNull()
  expect(mesurer(bande(8))).not.toBeNull()
  // Une image plus petite qu'une tuile, ou des pixels manquants.
  expect(mesurer(damier(40, 40))).toBeNull()
  expect(largeurDesContours(new Uint8ClampedArray(100), 600, 400)).toBeNull()
})

test('une partie nette suffit : carte nette devant un fond flou, page a demi floue', () => {
  // Les deux premieres rangees de tuiles sont nettes, le reste est etale sur neuf pixels.
  const net = damier(600, 500)
  const flou = flouter(net, 9)
  const mixte = (rangeesNettes: number) =>
    image(600, 500, (x, y) =>
      y < rangeesNettes * 50 ? net.teintes[y * 600 + x]! : flou.teintes[y * 600 + x]!,
    )
  // Deux rangees sur dix : vingt pour cent de tuiles nettes, bien plus que le dixieme.
  expect(contoursFlous(mesurer(mixte(2)))).toBe(false)
  // Aucune rangee nette : tout est flou.
  expect(contoursFlous(mesurer(mixte(0)))).toBe(true)
  // Une demi-rangee : cinq pour cent, ce n'est plus qu'un detail.
  const detail = image(600, 500, (x, y) =>
    y < 50 && x < 300 ? net.teintes[y * 600 + x]! : flou.teintes[y * 600 + x]!,
  )
  expect(contoursFlous(mesurer(detail))).toBe(true)
})

/** Le navigateur : un decodeur et une toile qui rend les pixels voulus. */
function navigateur(pixels: () => Gris, dimensions = { width: 4000, height: 3000 }) {
  const bitmap = { ...dimensions, close: vi.fn() }
  const contexte = {
    fillStyle: '',
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, largeur: number, hauteur: number) => {
      const gris = pixels()
      expect([largeur, hauteur]).toEqual([gris.largeur, gris.hauteur])
      return { data: rgba(gris), width: largeur, height: hauteur }
    }),
  }
  const toile = { width: 0, height: 0, getContext: vi.fn(() => contexte as object | null) }
  const decoder = vi.fn(async (_source: Blob) => bitmap)
  vi.stubGlobal('createImageBitmap', decoder)
  vi.stubGlobal('document', { createElement: vi.fn(() => toile) })
  return { bitmap, contexte, toile, decoder }
}
const photo = (nom = 'photo.jpg') => new File([new Uint8Array(64)], nom, { type: 'image/jpeg' })

test('la photo est jugee sur une toile de mille pixels, a fond blanc, vite liberee', async () => {
  const largeurs: number[] = []
  const { bitmap, contexte, toile } = navigateur(() => flouter(damier(1000, 750), 7))
  contexte.drawImage.mockImplementation(() => largeurs.push(toile.width, toile.height))
  expect(await photoFloue(photo())).toBe(true)
  expect(largeurs).toEqual([1000, 750])
  expect(contexte.fillStyle).toBe('#fff')
  expect(contexte.fillRect).toHaveBeenCalledWith(0, 0, 1000, 750)
  expect(contexte.fillRect.mock.invocationCallOrder[0]!).toBeLessThan(
    contexte.drawImage.mock.invocationCallOrder[0]!,
  )
  expect(contexte.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 1000, 750)
  expect([toile.width, toile.height]).toEqual([0, 0])
  expect(bitmap.close).toHaveBeenCalledOnce()
})

test('une photo nette, ou plus petite que la toile, n est pas agrandie ni signalee', async () => {
  const { contexte } = navigateur(() => damier(600, 400), { width: 600, height: 400 })
  expect(await photoFloue(photo())).toBe(false)
  expect(contexte.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 600, 400)
})

test('le jugement suit la photo choisie, et c est sa version envoyee qui est lue', async () => {
  const { decoder } = navigateur(() => flouter(damier(1000, 750), 7))
  const choisie = photo('choisie.jpg')
  const reduite = photo('reduite.jpg')
  expect(await photoFloue(choisie, reduite)).toBe(true)
  expect(decoder).toHaveBeenCalledExactlyOnceWith(reduite)
  // Deja jugee : ni nouveau decodage, ni nouvelle toile, meme sans version.
  expect(await photoFloue(choisie)).toBe(true)
  expect(await photoFloue(choisie, photo('autre.jpg'))).toBe(true)
  expect(decoder).toHaveBeenCalledOnce()
})

test('sans decodeur, sans toile ou sur une photo illisible, on ne dit rien', async () => {
  vi.stubGlobal('createImageBitmap', undefined)
  expect(await photoFloue(photo())).toBe(false)

  const sansToile = navigateur(() => flouter(damier(1000, 750), 7))
  sansToile.toile.getContext.mockReturnValue(null)
  expect(await photoFloue(photo())).toBe(false)
  expect(sansToile.bitmap.close).toHaveBeenCalledOnce()

  const illisible = navigateur(() => damier())
  illisible.decoder.mockRejectedValue(new Error('format inconnu'))
  expect(await photoFloue(photo())).toBe(false)

  const lectureRefusee = navigateur(() => damier())
  lectureRefusee.contexte.getImageData.mockImplementation(() => {
    throw new Error('toile illisible')
  })
  expect(await photoFloue(photo())).toBe(false)
  expect(lectureRefusee.bitmap.close).toHaveBeenCalledOnce()
})

test('un decodage trop long ne retient pas le formulaire', async () => {
  vi.useFakeTimers()
  let finir!: (image: object) => void
  const bitmap = { width: 4000, height: 3000, close: vi.fn() }
  vi.stubGlobal(
    'createImageBitmap',
    () =>
      new Promise((resoudre) => {
        finir = resoudre
      }),
  )
  const toile = vi.fn()
  vi.stubGlobal('document', { createElement: toile })
  const jugement = photoFloue(photo())
  await vi.advanceTimersByTimeAsync(2999)
  let rendu: boolean | undefined
  void jugement.then((valeur) => (rendu = valeur))
  await vi.advanceTimersByTimeAsync(0)
  expect(rendu).toBeUndefined()
  await vi.advanceTimersByTimeAsync(1)
  expect(await jugement).toBe(false)
  // Le decodage tardif libere tout de meme son image.
  finir(bitmap)
  await vi.advanceTimersByTimeAsync(0)
  expect(bitmap.close).toHaveBeenCalledOnce()
})

test('les pages sont jugees une a une, chacune sur sa version, et nommees a partir de 1', async () => {
  const [floue, nette, autre] = [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')]
  const versions = new Map([floue, nette, autre].map((page) => [page, photo(`page-${page.name}`)]))
  let courante: Blob | undefined
  const { decoder, bitmap } = navigateur(() =>
    courante === versions.get(nette) ? damier(1000, 750) : flouter(damier(1000, 750), 7),
  )
  let enCours = 0
  decoder.mockImplementation(async (source) => {
    // Jamais deux decodages de front : un telephone n'a pas cette memoire.
    expect((enCours += 1)).toBe(1)
    await Promise.resolve()
    enCours -= 1
    courante = source
    return bitmap
  })
  expect(await pagesFloues([floue, nette, autre], (page) => versions.get(page)!)).toEqual([1, 3])
  expect(decoder.mock.calls.map(([source]) => source)).toEqual([...versions.values()])
  // Sans version, la photo choisie est lue telle quelle ; sans page, rien n'est lu.
  const seule = photo('seule.jpg')
  expect(await pagesFloues([seule])).toEqual([1])
  expect(decoder).toHaveBeenLastCalledWith(seule)
  expect(await pagesFloues([])).toEqual([])
  expect(decoder).toHaveBeenCalledTimes(4)
})

test('le controle des pages a un temps total, et reprend ou il s est arrete', async () => {
  vi.useFakeTimers()
  const { decoder, bitmap } = navigateur(() => flouter(damier(1000, 750), 7))
  // Un telephone a bout de souffle : chaque decodage depasse son propre delai.
  decoder.mockImplementation(() => new Promise(() => {}))
  const pages = [photo('1.jpg'), photo('2.jpg'), photo('3.jpg'), photo('4.jpg')]
  let numeros: number[] | undefined
  void pagesFloues(pages).then((valeur) => (numeros = valeur))
  await vi.advanceTimersByTimeAsync(5999)
  expect(numeros).toBeUndefined()
  await vi.advanceTimersByTimeAsync(1)
  // Deux pages ont epuise le temps : les deux autres ne sont pas ouvertes.
  expect(numeros).toEqual([])
  expect(decoder).toHaveBeenCalledTimes(2)

  // A l'ajout suivant, les pages deja jugees ne coutent rien : la troisieme est lue.
  decoder.mockImplementation(async () => bitmap)
  expect(await pagesFloues(pages)).toEqual([3, 4])
  expect(decoder).toHaveBeenCalledTimes(4)
})

/**
 * Une vraie page de texte, par la meme chaine qu'une photo : dessinee a deux
 * mille pixels avec la police embarquee par le moteur documentaire, floutee a
 * cette echelle, encodee en JPEG, puis reduite a mille pixels pour la mesure.
 */
async function pageDeTexte(abimer: (nette: Gris) => Gris = (nette) => nette) {
  const { GlobalFonts, createCanvas, loadImage } = await import('@napi-rs/canvas')
  const { createRequire } = await import('node:module')
  if (!GlobalFonts.has('EssaiNettete'))
    GlobalFonts.registerFromPath(
      createRequire(import.meta.url).resolve(
        'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',
      ),
      'EssaiNettete',
    )
  const [largeur, hauteur] = [2000, 1500]
  const toile = createCanvas(largeur, hauteur)
  const ctx = toile.getContext('2d')
  ctx.fillStyle = '#f7f5f0'
  ctx.fillRect(0, 0, largeur, hauteur)
  ctx.fillStyle = '#1c1c1c'
  ctx.font = '26px EssaiNettete'
  for (let ligne = 0; ligne < 34; ligne += 1)
    ctx.fillText(
      `Avis d impot sur les revenus, ligne ${ligne + 1} : montant net a payer 1 ${ligne}54,00 euros, reference 25B${ligne}`,
      120,
      100 + ligne * 40,
    )
  const lue = ctx.getImageData(0, 0, largeur, hauteur)
  const photo = ctx.createImageData(largeur, hauteur)
  photo.data.set(rgba(abimer(image(largeur, hauteur, (x, y) => lue.data[(y * largeur + x) * 4]!))))
  ctx.putImageData(photo, 0, 0)
  const analyse = createCanvas(largeur / 2, hauteur / 2)
  const reduite = analyse.getContext('2d')
  reduite.drawImage(await loadImage(toile.toBuffer('image/jpeg', 85)), 0, 0, 1000, 750)
  return largeurDesContours(reduite.getImageData(0, 0, 1000, 750).data, 1000, 750)
}

test('une vraie page de texte : nette ou douce elle passe, floue elle est signalee', async () => {
  const nette = await pageDeTexte()
  expect(Math.max(nette!.x, nette!.y)).toBeLessThan(1.6)
  // Un flou de cinq pixels sur une photo de deux mille : douce, encore lisible.
  expect(contoursFlous(await pageDeTexte((page) => flouter(page, 5)))).toBe(false)
  // Quinze pixels : le texte courant ne se lit plus.
  expect(contoursFlous(await pageDeTexte((page) => flouter(page, 15)))).toBe(true)
  // Un bouge horizontal de quinze pixels, seul.
  const bougee = await pageDeTexte((page) => etaler(page, 15, 'x'))
  expect(contoursFlous(bougee)).toBe(true)
  expect(bougee!.y).toBeLessThan(2)
})
