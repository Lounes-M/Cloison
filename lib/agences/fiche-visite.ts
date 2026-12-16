/**
 * La fiche de visite d'un logement : une page A4, dessinee.
 *
 * L'agence la remet en fin de visite ou l'affiche en vitrine. Elle porte ce
 * que la page du lien de candidature montre deja (le libelle, les faits que
 * l'agence a renseignes, son nom) et le QR code de ce lien. Rien d'un
 * candidat, rien d'un dossier : c'est un document public.
 *
 * Ce module ne connait ni la base ni la personne connectee. Le rendu est
 * deterministe : memes donnees, meme date d'edition, memes octets.
 */
import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont } from 'pdf-lib'

import { couper, imprimable } from '@/lib/acte/pdf-cautionnement'
import type { candidature as Fr } from '@/lib/content/candidature'
import { locale, type Langue, type Textes } from '@/lib/i18n'
import type { FaitLogement } from '@/lib/locataire/faits-logement'
import { MARGE_QR, cheminQr, encoderQr } from '@/lib/qr/encodeur'

export type DonneesFiche = {
  agence: string
  libelle: string
  /** Six faits au plus : deux rangees de trois. */
  faits: FaitLogement[]
  /** L'adresse que porte le QR code. */
  adresseQr: string
  /** Celle qui s'ecrit sous lui, plus courte : sans protocole ni marque d'origine. */
  adresseLisible: string
}

export type ContexteFiche = {
  langue: Langue
  textes: Textes<typeof Fr>['fiche']
  le: Date
}

export const A4 = { largeur: 595.28, hauteur: 841.89 }
const MARGE = 48
const LARGEUR = A4.largeur - 2 * MARGE
const ENCRE = rgb(0.08, 0.08, 0.1)
const GRIS = rgb(0.38, 0.38, 0.42)
const FILET = rgb(0.8, 0.8, 0.83)
const NOIR = rgb(0, 0, 0)
/** Le cote du QR code sur la page, sans sa marge : un peu plus de sept centimetres. */
const COTE_QR = 204

/**
 * Un texte saisi par l'agence, rendu dans le jeu des polices standard. Un
 * caractere hors du jeu (un pictogramme, une autre ecriture) est omis plutot
 * que de faire echouer la fiche : elle reste un document d'appoint, pas un acte.
 */
function saisie(texte: string, police: PDFFont) {
  let resultat = ''
  // `\s` couvre aussi les espaces insecables et fines des nombres et des dates.
  for (const caractere of texte.replace(/\s+/g, ' ')) {
    try {
      police.encodeText(caractere)
      resultat += caractere
    } catch {
      /* Hors du jeu WinAnsi : omis. */
    }
  }
  return resultat.replace(/ +/g, ' ').trim()
}

/** Une ligne bornee a une largeur : au-dela, elle finit par des points de suspension. */
function borner(texte: string, police: PDFFont, taille: number, largeur: number) {
  if (police.widthOfTextAtSize(texte, taille) <= largeur) return texte
  let court = texte
  while (court.length > 1 && police.widthOfTextAtSize(`${court}…`, taille) > largeur)
    court = court.slice(0, -1)
  return `${court.trimEnd()}…`
}

export async function dessinerFicheVisite(d: DonneesFiche, c: ContexteFiche): Promise<Uint8Array> {
  const t = c.textes
  const qr = encoderQr(d.adresseQr)
  const doc = await PDFDocument.create({ updateMetadata: false })
  const regulier = await doc.embedFont(StandardFonts.Helvetica, { subset: false })
  const gras = await doc.embedFont(StandardFonts.HelveticaBold, { subset: false })
  const chasseFixe = await doc.embedFont(StandardFonts.Courier, { subset: false })
  const libelle = saisie(d.libelle, gras)
  const agence = saisie(d.agence, gras)

  doc.setTitle(imprimable(libelle ? t.titreDocument(libelle) : t.titre, regulier))
  doc.setAuthor(agence)
  doc.setCreator('Cloison')
  doc.setProducer('Cloison')
  doc.setLanguage(locale(c.langue))
  doc.setCreationDate(c.le)
  doc.setModificationDate(c.le)

  const page = doc.addPage([A4.largeur, A4.hauteur])
  let y = A4.hauteur - MARGE

  type Style = {
    police?: PDFFont
    taille?: number
    couleur?: typeof ENCRE
    x?: number
    l?: number
    lignes?: number
    interligne?: number
  }
  /** Ecrit un texte sous la position courante, coupe a la largeur et borne en lignes. */
  const ecrire = (texte: string, o: Style = {}) => {
    const police = o.police ?? regulier
    const taille = o.taille ?? 10.5
    const interligne = taille * (o.interligne ?? 1.36)
    let lignes = couper(imprimable(texte, police), police, taille, o.l ?? LARGEUR)
    if (o.lignes && lignes.length > o.lignes) {
      lignes = lignes.slice(0, o.lignes)
      lignes[o.lignes - 1] = borner(`${lignes[o.lignes - 1]!}…`, police, taille, o.l ?? LARGEUR)
    }
    for (const ligne of lignes) {
      y -= interligne
      page.drawText(borner(ligne, police, taille, o.l ?? LARGEUR), {
        x: o.x ?? MARGE,
        y: y + taille * 0.28,
        size: taille,
        font: police,
        color: o.couleur ?? ENCRE,
      })
    }
  }
  const filet = (hauteur: number) =>
    page.drawLine({
      start: { x: MARGE, y: hauteur },
      end: { x: MARGE + LARGEUR, y: hauteur },
      thickness: 0.6,
      color: FILET,
    })

  // L'en-tete : l'agence a gauche, Cloison a droite.
  const marque = 'Cloison'
  const largeurMarque = gras.widthOfTextAtSize(marque, 11)
  page.drawText(
    borner(imprimable(t.proposePar(agence), gras), gras, 12, LARGEUR - largeurMarque - 24),
    {
      x: MARGE,
      y: y - 11,
      size: 12,
      font: gras,
      color: ENCRE,
    },
  )
  page.drawText(marque, {
    x: MARGE + LARGEUR - largeurMarque,
    y: y - 11,
    size: 11,
    font: gras,
    color: GRIS,
  })
  y -= 22
  filet(y)

  // Le titre, puis le logement tel que l'agence le nomme.
  y -= 26
  ecrire(t.surtitre.toUpperCase(), { police: gras, taille: 9.5, couleur: GRIS })
  y -= 2
  ecrire(t.titre, { police: gras, taille: 32, interligne: 1.16, lignes: 2 })
  y -= 12
  if (libelle) ecrire(libelle, { police: gras, taille: 18, interligne: 1.26, lignes: 2 })

  // Les faits : trois par rangee, deux rangees au plus.
  const faits = d.faits
    .slice(0, 6)
    .map((f) => ({ terme: saisie(f.terme, regulier), valeur: saisie(f.valeur, gras) }))
    .filter((f) => f.terme && f.valeur)
  if (faits.length > 0) {
    y -= 14
    filet(y)
    const colonne = LARGEUR / 3
    for (let rang = 0; rang < faits.length; rang += 3) {
      const haut = y
      faits.slice(rang, rang + 3).forEach((fait, i) => {
        y = haut - 6
        ecrire(fait.terme, {
          taille: 8.5,
          couleur: GRIS,
          x: MARGE + i * colonne,
          l: colonne - 12,
          lignes: 1,
        })
        ecrire(fait.valeur, {
          police: gras,
          taille: 12,
          x: MARGE + i * colonne,
          l: colonne - 12,
          lignes: 1,
        })
      })
      y -= 8
      filet(y)
    }
  }

  // Le code, dans son cadre, et ce qu'il faut en faire.
  y -= 26
  const pas = COTE_QR / qr.cote
  const cadre = COTE_QR + 2 * MARGE_QR * pas
  const hautBloc = y
  page.drawRectangle({
    x: MARGE,
    y: hautBloc - cadre,
    width: cadre,
    height: cadre,
    borderColor: ENCRE,
    borderWidth: 1.2,
    color: rgb(1, 1, 1),
  })
  // Un seul chemin pour tout le code : aucun interstice entre deux modules voisins.
  page.drawSvgPath(cheminQr(qr), {
    x: MARGE + MARGE_QR * pas,
    y: hautBloc - MARGE_QR * pas,
    scale: pas,
    color: NOIR,
    borderWidth: 0,
  })
  const xTexte = MARGE + cadre + 24
  const lTexte = LARGEUR - cadre - 24
  y = hautBloc + 4
  ecrire(t.scanner, { police: gras, taille: 16, interligne: 1.24, x: xTexte, l: lTexte })
  y -= 12
  ecrire(t.etapesTitre.toUpperCase(), {
    police: gras,
    taille: 9,
    couleur: GRIS,
    x: xTexte,
    l: lTexte,
  })
  t.etapes.forEach((etape, i) => {
    y -= 5
    const haut = y
    ecrire(`${i + 1}.`, { police: gras, taille: 10.5, x: xTexte, l: 14 })
    y = haut
    ecrire(etape, { taille: 10.5, x: xTexte + 16, l: lTexte - 16 })
  })
  y -= 10
  ecrire(t.gratuit, { police: gras, taille: 12, x: xTexte, l: lTexte })
  y = Math.min(y, hautBloc - cadre)

  // L'adresse, pour qui ne scanne pas. Elle se clique dans le PDF, comme le code.
  y -= 20
  ecrire(t.adresse, { taille: 9.5, couleur: GRIS })
  let tailleAdresse = 10
  const adresse = imprimable(d.adresseLisible, chasseFixe)
  while (tailleAdresse > 6 && chasseFixe.widthOfTextAtSize(adresse, tailleAdresse) > LARGEUR)
    tailleAdresse -= 0.25
  y -= tailleAdresse * 1.5
  page.drawText(adresse, {
    x: MARGE,
    y: y + 3,
    size: tailleAdresse,
    font: chasseFixe,
    color: ENCRE,
  })
  const lier = (x1: number, y1: number, x2: number, y2: number) =>
    page.node.addAnnot(
      doc.context.register(
        doc.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [x1, y1, x2, y2],
          Border: [0, 0, 0],
          A: { Type: 'Action', S: 'URI', URI: PDFString.of(d.adresseQr) },
        }),
      ),
    )
  lier(
    MARGE,
    y,
    MARGE + chasseFixe.widthOfTextAtSize(adresse, tailleAdresse),
    y + tailleAdresse * 1.4,
  )
  lier(MARGE, hautBloc - cadre, MARGE + cadre, hautBloc)

  // Le pied, ancre en bas de page.
  const jour = c.le.toLocaleDateString(locale(c.langue), {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const pied = [
    ...couper(imprimable(t.pied, regulier), regulier, 8.5, LARGEUR),
    ...couper(imprimable(t.edition(jour), regulier), regulier, 8.5, LARGEUR),
  ]
  const hautPied = MARGE + pied.length * 11.5
  // Tout est borne : le contenu ne peut pas descendre jusqu'au pied.
  if (y < hautPied + 10) throw new Error('Fiche de visite trop longue pour une page')
  filet(hautPied + 4)
  pied.forEach((ligne, i) =>
    page.drawText(ligne, {
      x: MARGE,
      y: hautPied - 9 - i * 11.5,
      size: 8.5,
      font: regulier,
      color: GRIS,
    }),
  )

  return doc.save({ useObjectStreams: false })
}
