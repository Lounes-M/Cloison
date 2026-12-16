/**
 * La mise en page des documents que Cloison etablit a partir de son journal :
 * l'attestation de remise du bail (0107), le bordereau du dossier de mise en
 * jeu (0111). Des blocs de texte, une colonne, des pages numerotees.
 *
 * Pur : ni base, ni environnement, ni date courante. Memes blocs, meme date,
 * memes octets.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'

import { couper, imprimable } from '@/lib/acte/pdf-cautionnement'

export type BlocDocument =
  | { type: 'titre' | 'sous-titre' | 'rubrique' | 'paragraphe' | 'avertissement'; texte: string }
  | {
      type: 'champ'
      libelle: string
      valeur: string
      chasse?: boolean
      /** Le champ suivant ne s'en separe pas : une piece et son empreinte, sur la meme page. */
      lie?: boolean
    }

/** Un instant, a l'heure de Paris : c'est celle du bail, pas celle du serveur. */
export function dateDeParis(iso: string) {
  const quand = new Date(iso).toLocaleString('fr-FR', {
    timeZone: 'Europe/Paris',
    dateStyle: 'long',
    timeStyle: 'short',
  })
  return `${quand} (heure de Paris)`
}

/** Les lettres latines que la decomposition Unicode ne ramene pas a leur base. */
const LETTRES_DE_BASE: Record<string, string> = {
  ł: 'l',
  Ł: 'L',
  đ: 'd',
  Đ: 'D',
  ı: 'i',
  ħ: 'h',
  Ħ: 'H',
  ŧ: 't',
  Ŧ: 'T',
}

/**
 * Un nom, tel que les polices du PDF savent l'ecrire.
 *
 * Elles ne couvrent que le jeu WinAnsi : « Wałęsa » ou « Ionuț » en sortent.
 * L'acte, lui, refuse d'ecrire un nom approche. L'attestation designe l'acte
 * par son identifiant : elle ecrit donc le nom sans les signes qui manquent,
 * et le dit, plutot que de priver l'agence de sa piece.
 */
export function nomImprimable(texte: string, police: PDFFont) {
  try {
    return { texte: imprimable(texte, police), retouche: false }
  } catch {
    let rendu = ''
    for (const signe of texte.normalize('NFD').replace(/\p{M}/gu, '')) {
      const lettre = LETTRES_DE_BASE[signe] ?? signe
      try {
        police.encodeText(lettre)
        rendu += lettre
      } catch {
        rendu += '?'
      }
    }
    return { texte: rendu, retouche: true }
  }
}

const A4 = { largeur: 595.28, hauteur: 841.89 }
const MARGE = 56
const LARGEUR = A4.largeur - 2 * MARGE
const ENCRE = rgb(0.08, 0.08, 0.1)
const GRIS = rgb(0.38, 0.38, 0.42)

/**
 * Met en page un document fait de blocs : A4, une colonne, pagine.
 *
 * `etabliLe` date le fichier, pour que les memes donnees donnent les memes
 * octets. `rediger` recoit la police du texte courant, pour ecrire les noms
 * tels qu'elle sait les imprimer (`nomImprimable`) avant de rendre les blocs.
 */
export async function composerDocument(
  etabliLe: string,
  rediger: (regulier: PDFFont) => { titre: string; pied: string; blocs: BlocDocument[] },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const fixe = new Date(etabliLe)
  doc.setCreator('Cloison')
  doc.setProducer('Cloison')
  doc.setLanguage('fr-FR')
  doc.setCreationDate(fixe)
  doc.setModificationDate(fixe)

  const regulier = await doc.embedFont(StandardFonts.Helvetica, { subset: false })
  const gras = await doc.embedFont(StandardFonts.HelveticaBold, { subset: false })
  const italique = await doc.embedFont(StandardFonts.HelveticaOblique, { subset: false })
  const chasse = await doc.embedFont(StandardFonts.Courier, { subset: false })
  const document = rediger(regulier)
  doc.setTitle(document.titre)

  let page: PDFPage = doc.addPage([A4.largeur, A4.hauteur])
  let y = A4.hauteur - MARGE
  const place = (hauteur: number) => {
    if (y - hauteur < MARGE + 24) {
      page = doc.addPage([A4.largeur, A4.hauteur])
      y = A4.hauteur - MARGE
    }
  }
  const ecrire = (
    texte: string,
    o: { police?: PDFFont; taille?: number; retrait?: number; couleur?: typeof ENCRE } = {},
  ) => {
    const police = o.police ?? regulier
    const taille = o.taille ?? 10
    const retrait = o.retrait ?? 0
    const interligne = taille * 1.4
    for (const ligne of couper(imprimable(texte, police), police, taille, LARGEUR - retrait)) {
      place(interligne)
      y -= interligne
      page.drawText(ligne, {
        x: MARGE + retrait,
        y: y + taille * 0.3,
        size: taille,
        font: police,
        color: o.couleur ?? ENCRE,
      })
    }
  }

  for (const bloc of document.blocs) {
    switch (bloc.type) {
      case 'titre':
        ecrire(bloc.texte.toUpperCase(), { police: gras, taille: 16 })
        y -= 4
        break
      case 'sous-titre':
        ecrire(bloc.texte, { police: italique, taille: 10, couleur: GRIS })
        y -= 6
        break
      case 'avertissement':
        y -= 6
        ecrire(bloc.texte, { police: gras, taille: 10.5 })
        y -= 4
        break
      case 'rubrique':
        place(44)
        y -= 12
        ecrire(bloc.texte, { police: gras, taille: 11.5 })
        page.drawLine({
          start: { x: MARGE, y: y - 2 },
          end: { x: MARGE + LARGEUR, y: y - 2 },
          thickness: 0.6,
          color: GRIS,
        })
        y -= 6
        break
      case 'champ':
        // Le libelle et sa valeur ne se separent pas d'une page a l'autre ; un
        // champ lie garde aussi la place du suivant, sa valeur tenant sur deux lignes.
        place(bloc.lie ? 76 : 30)
        ecrire(bloc.libelle, { police: gras, taille: 9, couleur: GRIS })
        // Une empreinte tient sur une ligne en chasse fixe : 64 signes a 9 points.
        ecrire(
          bloc.valeur,
          bloc.chasse ? { police: chasse, taille: 9, retrait: 12 } : { retrait: 12 },
        )
        y -= 3
        break
      case 'paragraphe':
        ecrire(bloc.texte)
        y -= 5
        break
    }
  }

  const pages = doc.getPages()
  pages.forEach((p, i) => {
    p.drawText(imprimable(`${document.pied}   Page ${i + 1} sur ${pages.length}`, regulier), {
      x: MARGE,
      y: MARGE - 24,
      size: 7.5,
      font: regulier,
      color: GRIS,
    })
  })

  return doc.save({ useObjectStreams: false })
}
