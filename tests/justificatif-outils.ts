import { PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, StandardFonts, rgb } from 'pdf-lib'

import type { Ecrire } from './qr-outils'

/**
 * Un PDF de la FORME d'un justificatif d'identite a usage unique, pour les
 * essais (ADR 0038). Entierement fictif : aucun exemplaire reel n'a servi a
 * l'ecrire, et rien ici ne pretend en reproduire la mise en page.
 *
 * Ce qui compte pour le coffre est la structure, pas le contenu : un PDF d'une
 * page qui porte un QR code et une signature electronique au format PAdES
 * (un dictionnaire `/Sig`, son `/ByteRange`, un champ de formulaire). La
 * signature elle-meme est du remplissage : ni pdf-lib ni pdf.js ne la
 * verifient, et Cloison non plus.
 */

const MM = 72 / 25.4

/** Les intervalles d'octets, ecrits a largeur fixe pour etre reecrits sur place. */
const INTERVALLE = '0 9999999999 9999999999 9999999999'

/**
 * L'instant que le fichier declare pour sa creation : celui de sa signature
 * fictive, le jour qu'affiche la page. pdf-lib inscrirait sinon l'instant de la
 * fabrication, a la seconde pres, et deux fabrications ne donneraient les memes
 * octets que si elles tombent dans la meme seconde.
 */
const GENERE_LE = new Date('2026-12-23T11:00:00Z')

/** Ce qu'un signataire laisse dans `/Contents` : un bloc DER, puis des zeros. */
function contenuDeSignature(): string {
  let etat = 0x2545f491
  let hex = '3082'
  for (let i = 0; i < 1500; i++) {
    etat = (Math.imul(etat, 1103515245) + 12345) >>> 0
    hex += ((etat >>> 16) & 0xff).toString(16).padStart(2, '0')
  }
  return hex.padEnd(16384, '0')
}

/** Reecrit `/ByteRange` avec les vrais intervalles : tout le fichier, sauf `/Contents`. */
function poserIntervalles(pdf: Buffer): Buffer {
  const texte = pdf.toString('latin1')
  const marque = texte.lastIndexOf(INTERVALLE)
  // Le `/Contents` de la signature est une chaine hexadecimale ; celui d'une
  // page designe son flux de dessin et ne doit pas etre pris pour lui.
  const contenu = /\/Contents\s*<[0-9a-f]{64,}>/i.exec(texte)
  if (marque < 0 || !contenu) throw new Error('Signature fictive introuvable')
  const debut = contenu.index + contenu[0].indexOf('<')
  const fin = contenu.index + contenu[0].length
  const vrais = `0 ${debut} ${fin} ${pdf.length - fin}`.padEnd(INTERVALLE.length, ' ')
  const sortie = Buffer.from(pdf)
  sortie.write(vrais, marque, 'latin1')
  return sortie
}

export type FormeDeSignature = 'aucune' | 'meme_revision' | 'revision_ajoutee'

/**
 * `code` : le texte du QR code. `coteMm` : le cote du code sur la page, marge
 * comprise. `signature` : absente, ecrite avec le document, ou ajoutee par une
 * revision a la suite du fichier, comme le fait un service de signature.
 */
export async function justificatifFictif(
  ecrire: Ecrire,
  {
    code,
    coteMm = 35,
    signature = 'revision_ajoutee',
    destinataire = 'Agence du Centre',
  }: { code: string; coteMm?: number; signature?: FormeDeSignature; destinataire?: string },
): Promise<Buffer> {
  const symbole = await ecrire(code, { format: 'QRCode', ecLevel: 'M', withQuietZones: false })
  if (symbole.error) throw new Error(`QR code fictif impossible : ${symbole.error}`)
  const cote = symbole.symbol.width

  const doc = await PDFDocument.create()
  doc.setCreationDate(GENERE_LE)
  doc.setModificationDate(GENERE_LE)
  const page = doc.addPage([595.28, 841.89])
  const police = await doc.embedFont(StandardFonts.Helvetica)
  const gras = await doc.embedFont(StandardFonts.HelveticaBold)
  const ligne = (texte: string, y: number, taille = 11, fonte = police) =>
    page.drawText(texte, { x: 60, y, size: taille, font: fonte, color: rgb(0.1, 0.1, 0.1) })
  ligne('Justificatif d\u2019identit\u00e9 \u00e0 usage unique', 770, 18, gras)
  ligne('Document fictif, fabriqu\u00e9 pour les essais de Cloison', 750, 9)
  ligne('Num\u00e9ro : JIU-FICTIF-0000-0000', 720)
  ligne('Cadre d\u2019utilisation', 690, 12, gras)
  ligne(`Destinataire : ${destinataire}`, 672)
  ligne('Motif : cautionnement d\u2019une location', 656)
  ligne('G\u00e9n\u00e9r\u00e9 le : 23/12/2026', 640)
  ligne('Date limite d\u2019utilisation : 23/03/2027', 624)
  ligne('Identit\u00e9', 590, 12, gras)
  ligne('Nom : MARTIN', 572)
  ligne('Pr\u00e9noms : Camille, Dominique', 556)
  ligne('Sexe : F', 540)
  ligne('Nationalit\u00e9 : FRA', 524)
  ligne('N\u00e9e le 01/01/1970 \u00e0 Lyon', 508)

  // Le QR code, en vecteurs, avec sa marge de quatre modules.
  const pas = (coteMm * MM) / (cote + 8)
  const x0 = 595.28 - 60 - coteMm * MM
  const y0 = 500
  for (let y = 0; y < cote; y++)
    for (let x = 0; x < cote; x++)
      if (symbole.symbol.data[y * cote + x] === 0)
        page.drawRectangle({
          x: x0 + (x + 4) * pas,
          y: y0 + (cote + 3 - y) * pas,
          width: pas,
          height: pas,
          color: rgb(0, 0, 0),
        })

  if (signature === 'aucune') return Buffer.from(await doc.save({ useObjectStreams: false }))

  if (signature === 'meme_revision') {
    const sig = doc.context.register(
      doc.context.obj({
        Type: 'Sig',
        Filter: 'Adobe.PPKLite',
        SubFilter: 'ETSI.CAdES.detached',
        ByteRange: INTERVALLE.split(' ').map(Number),
        Contents: PDFHexString.of(contenuDeSignature()),
        M: PDFString.of("D:20261223120000+01'00'"),
      }),
    )
    const champ = doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Widget',
        FT: 'Sig',
        T: PDFString.of('Signature1'),
        Rect: [0, 0, 0, 0],
        F: 132,
        P: page.ref,
        V: sig,
      }),
    )
    page.node.set(PDFName.of('Annots'), doc.context.obj([champ]))
    doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [champ], SigFlags: 3 }))
    return poserIntervalles(Buffer.from(await doc.save({ useObjectStreams: false })))
  }

  // Une revision ajoutee a la suite : le fichier d'avant reste intact octet
  // pour octet, et une nouvelle table de references designe la precedente.
  const base = Buffer.from(await doc.save({ useObjectStreams: false }))
  const relu = await PDFDocument.load(base)
  const racine = relu.context.trailerInfo.Root
  const feuille = relu.getPage(0)
  const precedente = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(base.toString('latin1'))?.[1])
  if (!Number.isSafeInteger(precedente) || !(racine instanceof PDFRef))
    throw new Error('Table de references introuvable')
  const numeroSig = relu.context.largestObjectNumber + 1
  const numeroChamp = numeroSig + 1
  const champ = `${numeroChamp} 0 R`

  const pageSignee = feuille.node.clone()
  pageSignee.set(PDFName.of('Annots'), relu.context.obj([relu.context.nextRef()]))
  const catalogue = relu.catalog.clone()
  const objets: [number, string][] = [
    [
      numeroSig,
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /ByteRange [${INTERVALLE}] /Contents <${contenuDeSignature()}> /M (D:20261223120000+01'00') >>`,
    ],
    [
      numeroChamp,
      `<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /Rect [0 0 0 0] /F 132 /P ${feuille.ref.objectNumber} 0 R /V ${numeroSig} 0 R >>`,
    ],
    [
      feuille.ref.objectNumber,
      pageSignee.toString().replace(/\/Annots \[[^\]]*\]/, `/Annots [ ${champ} ]`),
    ],
    [
      racine.objectNumber,
      catalogue
        .toString()
        .replace(/>>\s*$/, `/AcroForm << /Fields [ ${champ} ] /SigFlags 3 >>\n>>`),
    ],
  ]
  const morceaux: Buffer[] = [base, Buffer.from('\n', 'latin1')]
  let position = base.length + 1
  const entrees: [number, number][] = []
  for (const [numero, corps] of objets) {
    const objet = Buffer.from(`${numero} 0 obj\n${corps}\nendobj\n`, 'latin1')
    entrees.push([numero, position])
    morceaux.push(objet)
    position += objet.length
  }
  const table = entrees
    .sort((a, b) => a[0] - b[0])
    .map(([numero, ou]) => `${numero} 1\n${String(ou).padStart(10, '0')} 00000 n \n`)
    .join('')
  morceaux.push(
    Buffer.from(
      `xref\n0 1\n0000000000 65535 f \n${table}trailer\n<< /Size ${numeroChamp + 1} /Root ${racine.toString()} /Prev ${precedente} >>\nstartxref\n${position}\n%%EOF\n`,
      'latin1',
    ),
  )
  return poserIntervalles(Buffer.concat(morceaux))
}
