import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { readBarcodes } from 'zxing-wasm/reader'
import type { writeBarcode } from 'zxing-wasm/writer'

/**
 * De quoi relire un QR code dans les essais, avec un autre moteur que le
 * notre : le lecteur de zxing, de la famille de ceux des telephones, et son
 * encodeur, qui sert de reference au dessin.
 */

export type Lire = typeof readBarcodes
export type Ecrire = typeof writeBarcode
export type Pixels = { data: Uint8ClampedArray; width: number; height: number }

const requerir = createRequire(import.meta.url)
const binaire = (chemin: string) =>
  new Uint8Array(readFileSync(requerir.resolve(chemin))).buffer as ArrayBuffer

export async function lecteurZxing(): Promise<Lire> {
  const lecture = await import('zxing-wasm/reader')
  await lecture.prepareZXingModule({
    overrides: { wasmBinary: binaire('zxing-wasm/reader/zxing_reader.wasm') },
    fireImmediately: true,
  })
  return lecture.readBarcodes
}

export async function encodeurZxing(): Promise<Ecrire> {
  const ecriture = await import('zxing-wasm/writer')
  await ecriture.prepareZXingModule({
    overrides: { wasmBinary: binaire('zxing-wasm/writer/zxing_writer.wasm') },
    fireImmediately: true,
  })
  return ecriture.writeBarcode
}

/** Les QR codes qu'une image contient : leur texte, leur niveau de correction, et l'erreur de lecture s'il y en a une. */
export async function codesLus(lire: Lire, image: Pixels) {
  const lus = await lire({ ...image, colorSpace: 'srgb' } as ImageData, {
    formats: ['QRCode'],
    tryHarder: true,
  })
  return lus.map((l) => ({ texte: l.text, niveau: l.ecLevel, erreur: l.error }))
}

/** Les pixels d'une image PNG, decodee par un autre moteur que celui qui l'a ecrite. */
export async function pixelsDuPng(png: Uint8Array): Promise<Pixels> {
  const image = await loadImage(Buffer.from(png))
  const toile = createCanvas(image.width, image.height)
  const ctx = toile.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const { data } = ctx.getImageData(0, 0, image.width, image.height)
  return { data, width: image.width, height: image.height }
}

/** La premiere page d'un PDF, dessinee sur fond blanc a l'echelle demandee. */
export async function pixelsDuPdf(pdf: Uint8Array, echelle = 2): Promise<Pixels> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // Sans les polices standard, pdf.js rend la page sans son texte, sur un simple avertissement.
  const chargement = pdfjs.getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: requerir
      .resolve('pdfjs-dist/package.json')
      .replace(/package\.json$/, 'standard_fonts/'),
  })
  const document = await chargement.promise
  const page = await document.getPage(1)
  const vue = page.getViewport({ scale: echelle })
  const toile = createCanvas(Math.ceil(vue.width), Math.ceil(vue.height))
  const ctx = toile.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, toile.width, toile.height)
  await page.render({
    canvas: toile as unknown as HTMLCanvasElement,
    canvasContext: ctx as unknown as CanvasRenderingContext2D,
    viewport: vue,
  }).promise
  const { data } = ctx.getImageData(0, 0, toile.width, toile.height)
  await chargement.destroy()
  return { data, width: toile.width, height: toile.height }
}
