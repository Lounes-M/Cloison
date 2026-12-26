import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'

import { couper, imprimable } from '@/lib/acte/pdf-cautionnement'
import { motsFacture as mots, type ReleveEmis } from './modele-facture'

/**
 * Le PDF de la facture mensuelle.
 *
 * Il se dessine a partir du releve fige, et de rien d'autre : ni horloge, ni
 * configuration, ni langue de l'espace. Le meme releve rend donc les memes
 * octets, ce qui permet a la base de n'en garder qu'un exemplaire et de
 * reconnaitre un second rendu comme le meme document (migration 0116).
 *
 * Les lignes se suivent sur autant de pages qu'il faut ; l'en-tete du tableau
 * se repete, et le pied de chaque page rappelle le vendeur et la pagination.
 */

const A4 = { largeur: 595.28, hauteur: 841.89 }
const MARGE = 46
const LARGEUR = A4.largeur - 2 * MARGE
const PIED = 44
const ENCRE = rgb(0.08, 0.08, 0.1)
const GRIS = rgb(0.38, 0.38, 0.42)
const FILET = rgb(0.8, 0.8, 0.83)
const FOND = rgb(0.95, 0.95, 0.97)

const LOCALE = 'fr-FR'

function euros(cents: number): string {
  return `${(cents / 100).toLocaleString(LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`
}

/** Un instant, dit a la date de Paris. */
function jour(iso: string): string {
  return new Date(iso).toLocaleDateString(LOCALE, {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function jourCourt(iso: string): string {
  return new Date(iso).toLocaleDateString(LOCALE, {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

/** Une date sans heure ne change pas de jour avec le fuseau. */
function jourCivil(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(LOCALE, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function moisCivil(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(LOCALE, {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  })
}

function taux(valeur: number): string {
  return valeur.toLocaleString(LOCALE, { maximumFractionDigits: 2 })
}

function siren(valeur: string): string {
  return valeur.replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3')
}

export async function dessinerFacture(r: ReleveEmis): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const emise = new Date(r.emis_le)
  doc.setTitle(mots.numero(r.numero))
  doc.setAuthor(r.vendeur.denomination)
  doc.setSubject(mots.periode(moisCivil(r.mois), r.rang > 1))
  doc.setCreator('Cloison')
  doc.setProducer('Cloison')
  doc.setLanguage(LOCALE)
  doc.setCreationDate(emise)
  doc.setModificationDate(emise)

  const regulier = await doc.embedFont(StandardFonts.Helvetica, { subset: false })
  const gras = await doc.embedFont(StandardFonts.HelveticaBold, { subset: false })

  const avecTva = r.tva_taux !== null
  // Les colonnes de montants, de droite a gauche ; la designation prend le reste.
  const largeurMontant = avecTva ? 62 : 74
  const colonnes = avecTva
    ? [mots.colonnes.ht, mots.colonnes.tva(taux(r.tva_taux!)), mots.colonnes.ttc]
    : [mots.colonnes.montant]
  const xDate = MARGE + 6
  const xDesignation = MARGE + 64
  const xMontants = A4.largeur - MARGE - colonnes.length * largeurMontant
  const largeurDesignation = xMontants - xDesignation - 8

  let page: PDFPage = doc.addPage([A4.largeur, A4.hauteur])
  let y = A4.hauteur - MARGE

  type Style = { police?: PDFFont; taille?: number; couleur?: typeof ENCRE; x?: number; l?: number }
  /** Ecrit un texte, coupe a la largeur, sous la position courante. */
  const ecrire = (texte: string, o: Style = {}) => {
    const police = o.police ?? regulier
    const taille = o.taille ?? 9.5
    const interligne = taille * 1.4
    for (const ligne of couper(imprimable(texte, police), police, taille, o.l ?? LARGEUR)) {
      y -= interligne
      page.drawText(ligne, {
        x: o.x ?? MARGE,
        y: y + taille * 0.3,
        size: taille,
        font: police,
        color: o.couleur ?? ENCRE,
      })
    }
  }
  /** Ecrit un texte court, cale a droite sur `droite`, a la hauteur `base`. */
  const aDroite = (
    texte: string,
    droite: number,
    base: number,
    police: PDFFont = regulier,
    taille = 9,
    couleur = ENCRE,
  ) => {
    const t = imprimable(texte, police)
    page.drawText(t, {
      x: droite - police.widthOfTextAtSize(t, taille),
      y: base,
      size: taille,
      font: police,
      color: couleur,
    })
  }
  const filet = (hauteur: number) =>
    page.drawLine({
      start: { x: MARGE, y: hauteur },
      end: { x: A4.largeur - MARGE, y: hauteur },
      thickness: 0.6,
      color: FILET,
    })

  const enteteTableau = () => {
    page.drawRectangle({ x: MARGE, y: y - 20, width: LARGEUR, height: 20, color: FOND })
    const base = y - 14
    page.drawText(mots.colonnes.date, { x: xDate, y: base, size: 8.5, font: gras, color: GRIS })
    page.drawText(mots.colonnes.designation, {
      x: xDesignation,
      y: base,
      size: 8.5,
      font: gras,
      color: GRIS,
    })
    colonnes.forEach((titre, i) =>
      aDroite(titre, xMontants + (i + 1) * largeurMontant - 6, base, gras, 8.5, GRIS),
    )
    y -= 20
  }
  /** Passe a la page suivante si `hauteur` ne tient plus au-dessus du pied. */
  const place = (hauteur: number, tableau: boolean) => {
    if (y - hauteur >= MARGE + PIED) return
    page = doc.addPage([A4.largeur, A4.hauteur])
    y = A4.hauteur - MARGE
    ecrire(mots.numero(r.numero), { police: gras, taille: 10 })
    y -= 10
    if (tableau) enteteTableau()
  }

  // Le vendeur, a gauche ; la facture, a droite.
  const haut = y
  ecrire(r.vendeur.denomination, { police: gras, taille: 13, l: 270 })
  y -= 2
  for (const mention of [
    mots.vendeur.capital(r.vendeur.forme, r.vendeur.capital),
    r.vendeur.adresse,
    r.vendeur.rcs,
    ...(r.vendeur.tva ? [mots.vendeur.tva(r.vendeur.tva)] : []),
    r.vendeur.courriel,
  ])
    ecrire(mention, { taille: 8.5, couleur: GRIS, l: 270 })
  const basVendeur = y

  y = haut
  const xDroite = MARGE + 290
  const lDroite = LARGEUR - 290
  ecrire(mots.numero(r.numero), { police: gras, taille: 13, x: xDroite, l: lDroite })
  y -= 2
  ecrire(mots.emise(jour(r.emis_le)), { x: xDroite, l: lDroite })
  ecrire(mots.periode(moisCivil(r.mois), r.rang > 1), { x: xDroite, l: lDroite })
  y -= 12
  ecrire(mots.acheteur.titre, { police: gras, taille: 8.5, couleur: GRIS, x: xDroite, l: lDroite })
  ecrire(r.acheteur.raison_sociale, { police: gras, taille: 10.5, x: xDroite, l: lDroite })
  for (const mention of [
    r.acheteur.adresse,
    `${r.acheteur.code_postal} ${r.acheteur.ville}`,
    mots.acheteur.siren(siren(r.acheteur.siren)),
    ...(r.acheteur.tva ? [mots.acheteur.tva(r.acheteur.tva)] : []),
  ])
    ecrire(mention, { x: xDroite, l: lDroite })

  y = Math.min(y, basVendeur) - 26
  enteteTableau()

  // Une ligne par acte, dans l'ordre des signatures.
  for (const l of r.lignes) {
    const designation = couper(
      imprimable(
        l.regle ? `${mots.acte(l.reference)} (${mots.dejaRegle})` : mots.acte(l.reference),
        regulier,
      ),
      regulier,
      9,
      largeurDesignation,
    )
    const hauteur = designation.length * 12.5 + 7
    place(hauteur, true)
    const base = y - 14
    page.drawText(jourCourt(l.signe_le), {
      x: xDate,
      y: base,
      size: 9,
      font: regulier,
      color: ENCRE,
    })
    designation.forEach((texte, i) =>
      page.drawText(texte, {
        x: xDesignation,
        y: base - i * 12.5,
        size: 9,
        font: regulier,
        color: ENCRE,
      }),
    )
    const montants = avecTva ? [l.ht_cents, l.tva_cents, l.ttc_cents] : [l.ttc_cents]
    montants.forEach((montant, i) =>
      aDroite(euros(montant), xMontants + (i + 1) * largeurMontant - 6, base),
    )
    y -= hauteur
    filet(y)
  }

  // Les totaux, cales a droite, jamais coupes entre deux pages.
  const lignesTotaux: [string, number, boolean][] = avecTva
    ? [
        [mots.totaux.ht, r.total_ht_cents, false],
        [mots.totaux.tva(taux(r.tva_taux!)), r.total_tva_cents, false],
        [mots.totaux.ttc, r.total_ttc_cents, true],
      ]
    : [[mots.totaux.total, r.total_ttc_cents, true]]
  // Ce qui vient en deduction s'ecrit avec le signe du clavier : le signe moins
  // typographique n'existe pas dans les polices standard.
  const totaux: [string, string, boolean][] = lignesTotaux.map(([libelle, montant, fort]) => [
    libelle,
    euros(montant),
    fort,
  ])
  if (r.deja_regle_cents > 0)
    totaux.push([mots.totaux.dejaRegle, `- ${euros(r.deja_regle_cents)}`, false])
  totaux.push([mots.totaux.net, euros(r.net_cents), true])
  place(totaux.length * 16 + 150, false)
  y -= 14
  for (const [libelle, montant, fort] of totaux) {
    const police = fort ? gras : regulier
    const base = y - 12
    aDroite(libelle, A4.largeur - MARGE - 110, base, police, 9.5)
    aDroite(montant, A4.largeur - MARGE - 6, base, police, 9.5)
    y -= 16
  }

  y -= 16
  if (r.net_cents === 0) ecrire(mots.reglement.acquittee, { police: gras })
  else {
    ecrire(mots.reglement.echeance(jourCivil(r.echeance_le)), { police: gras })
    ecrire(
      r.prelevement_prevu_le && r.mandat
        ? mots.reglement.prelevement(
            jourCivil(r.prelevement_prevu_le),
            r.mandat.iban_fin,
            r.mandat.reference,
          )
        : mots.reglement.espace,
    )
  }
  y -= 10
  for (const mention of [
    mots.mentions.nature,
    ...(avecTva ? [] : [mots.mentions.franchise]),
    mots.mentions.retard,
    mots.mentions.escompte,
  ])
    ecrire(mention, { taille: 8.5, couleur: GRIS })

  // Le pied de chaque page, une fois leur nombre connu.
  const pages = doc.getPages()
  const pied = imprimable(
    mots.pied(r.vendeur.denomination, r.vendeur.forme, r.vendeur.capital, r.vendeur.rcs),
    regulier,
  )
  pages.forEach((p, i) => {
    page = p
    filet(MARGE + 22)
    p.drawText(couper(pied, regulier, 7.5, LARGEUR - 80)[0]!, {
      x: MARGE,
      y: MARGE + 8,
      size: 7.5,
      font: regulier,
      color: GRIS,
    })
    aDroite(mots.page(i + 1, pages.length), A4.largeur - MARGE, MARGE + 8, regulier, 7.5, GRIS)
  })

  return doc.save()
}
