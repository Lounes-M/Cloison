/**
 * L'attestation de remise du bail a la caution (migration 0107).
 *
 * L'article 22-1 de la loi du 6 juillet 1989 veut que le bailleur remette a la
 * caution un exemplaire du contrat de location, a peine de nullite du
 * cautionnement. Cette page dit ce que le journal de Cloison sait de cette
 * remise : quel fichier, depose quand, ouvert quand depuis l'espace du garant.
 *
 * Elle dit aussi ce qu'elle ne sait pas. Cloison ne lit pas le fichier : elle
 * ne peut attester ni qu'il s'agit du bail, ni que la caution l'a lu. L'ecrire
 * sur la page meme evite qu'on lui fasse dire plus qu'elle ne prouve.
 *
 * En francais seulement, comme l'acte : c'est une piece d'un bail francais.
 *
 * Pur : ni base, ni environnement, ni date courante. Memes donnees, memes
 * octets.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { z } from 'zod'

import { couper, imprimable } from '@/lib/acte/pdf-cautionnement'
import { declarationsValidite } from '@/lib/acte/validite'
import { signature } from '@/lib/content/signature'
import { BAUX_MAX, TAILLE_MAX_BAIL } from './bail-limites'

const instant = z.iso.datetime({ offset: true })

export const donneesAttestation = z.strictObject({
  acte: z.uuid(),
  modele: z.string().min(1).max(120),
  agence: z.string().min(1).max(240),
  caution: z.string().min(1).max(201),
  environnement: z.enum(['sandbox', 'production']),
  valide_le: instant.nullable(),
  archive_le: instant.nullable(),
  /**
   * Ce que l'agence a declare sur la validite du cautionnement en preparant
   * l'acte (ADR 0025), et quand. Nul pour un acte prepare avant ces questions.
   */
  declarations: declarationsValidite.extend({ declare_le: instant }).nullable(),
  baux: z
    .array(
      z.strictObject({
        empreinte: z.string().regex(/^[a-f0-9]{64}$/),
        taille: z.number().int().min(8).max(TAILLE_MAX_BAIL),
        confirme_le: instant,
        ouvert_le: instant.nullable(),
        ouvertures: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(BAUX_MAX),
  etablie_le: instant,
})
export type DonneesAttestation = z.infer<typeof donneesAttestation>

export type BlocAttestation =
  | { type: 'titre' | 'sous-titre' | 'rubrique' | 'paragraphe' | 'avertissement'; texte: string }
  | { type: 'champ'; libelle: string; valeur: string; chasse?: boolean }

/** Un instant, a l'heure de Paris : c'est celle du bail, pas celle du serveur. */
export function dateDeParis(iso: string) {
  const quand = new Date(iso).toLocaleString('fr-FR', {
    timeZone: 'Europe/Paris',
    dateStyle: 'long',
    timeStyle: 'short',
  })
  return `${quand} (heure de Paris)`
}

/**
 * Ce que l'attestation dit, bloc par bloc. Les faits viennent du journal ;
 * la chronologie les range sans les qualifier.
 */
export function redigerAttestation(
  saisie: DonneesAttestation,
  /** Un nom a du etre ecrit sans certains de ses signes (`nomImprimable`). */
  nomRetouche = false,
): {
  titre: string
  pied: string
  blocs: BlocAttestation[]
} {
  const d = donneesAttestation.parse(saisie)
  const titre = 'Attestation de remise du bail à la caution'
  const plusieurs = d.baux.length > 1
  const blocs: BlocAttestation[] = [
    { type: 'titre', texte: titre },
    {
      type: 'sous-titre',
      texte: `Établie par Cloison à partir de son journal, le ${dateDeParis(d.etablie_le)}.`,
    },
  ]
  if (d.environnement === 'sandbox')
    blocs.push({
      type: 'avertissement',
      texte:
        'Environnement de test : cet acte n’a pas été signé pour de vrai, et cette attestation ne prouve rien.',
    })

  blocs.push(
    { type: 'rubrique', texte: 'L’acte de cautionnement' },
    { type: 'champ', libelle: 'Identifiant de l’acte chez Cloison', valeur: d.acte, chasse: true },
    { type: 'champ', libelle: 'Modèle d’acte', valeur: d.modele },
    { type: 'champ', libelle: 'Agence', valeur: d.agence },
    { type: 'champ', libelle: 'Caution', valeur: d.caution },
  )
  if (nomRetouche)
    blocs.push({
      type: 'paragraphe',
      texte:
        'Un nom ci-dessus contient des signes que ce document ne sait pas imprimer : ils sont remplacés par leur lettre de base ou par un point d’interrogation. L’identifiant de l’acte fait foi.',
    })

  // Les reponses de l'agence, dans les mots du formulaire ou elle les a donnees.
  const v = signature.validite
  if (d.declarations)
    blocs.push(
      { type: 'rubrique', texte: 'Ce que l’agence a déclaré en préparant l’acte' },
      { type: 'champ', libelle: v.resume.bailleur, valeur: v.bailleur[d.declarations.bailleur] },
      {
        type: 'champ',
        libelle: v.resume.couverture,
        valeur: v.couverture[d.declarations.couverture],
      },
      { type: 'champ', libelle: v.resume.locataire, valeur: v.locataire[d.declarations.locataire] },
      { type: 'champ', libelle: v.declareLe, valeur: dateDeParis(d.declarations.declare_le) },
    )

  d.baux.forEach((b, i) => {
    blocs.push(
      { type: 'rubrique', texte: plusieurs ? `Fichier remis n° ${i + 1}` : 'Le fichier remis' },
      {
        type: 'champ',
        libelle: 'Fichier',
        valeur: `PDF de ${b.taille.toLocaleString('fr-FR')} octets`,
      },
      { type: 'champ', libelle: 'Empreinte SHA-256', valeur: b.empreinte, chasse: true },
      { type: 'champ', libelle: 'Déposé par l’agence le', valeur: dateDeParis(b.confirme_le) },
      {
        type: 'champ',
        libelle: 'Première ouverture depuis l’espace de la caution',
        valeur: b.ouvert_le ? dateDeParis(b.ouvert_le) : 'Aucune à ce jour',
      },
      {
        type: 'champ',
        libelle: 'Nombre d’ouvertures depuis l’espace de la caution',
        valeur: String(b.ouvertures),
      },
    )
  })

  // La chronologie range les faits dans l'ordre ou ils se sont produits : au
  // lecteur de dire ce qu'il en deduit.
  const faits: { quand: string; texte: string }[] = []
  if (d.declarations)
    faits.push({
      quand: d.declarations.declare_le,
      texte: 'Préparation du projet d’acte par l’agence, avec ses déclarations',
    })
  d.baux.forEach((b, i) => {
    const nom = plusieurs ? `fichier n° ${i + 1}` : 'fichier'
    faits.push({ quand: b.confirme_le, texte: `Dépôt du ${nom} par l’agence` })
    if (b.ouvert_le)
      faits.push({
        quand: b.ouvert_le,
        texte: `Première ouverture du ${nom} depuis l’espace de la caution`,
      })
  })
  if (d.valide_le)
    faits.push({ quand: d.valide_le, texte: 'Validation du projet d’acte par la caution' })
  if (d.archive_le)
    faits.push({ quand: d.archive_le, texte: 'Acte signé, archivé avec sa preuve de signature' })
  faits.sort((a, b) => Date.parse(a.quand) - Date.parse(b.quand))
  blocs.push({ type: 'rubrique', texte: 'Chronologie' })
  for (const fait of faits)
    blocs.push({ type: 'champ', libelle: dateDeParis(fait.quand), valeur: fait.texte })
  if (!d.valide_le)
    blocs.push({
      type: 'paragraphe',
      texte: 'À la date de cette attestation, la caution n’a pas validé le projet d’acte.',
    })
  else if (!d.archive_le)
    blocs.push({
      type: 'paragraphe',
      texte: 'À la date de cette attestation, l’acte n’est pas encore signé et archivé.',
    })

  blocs.push(
    { type: 'rubrique', texte: 'Ce que cette attestation établit' },
    {
      type: 'paragraphe',
      texte:
        'Le fichier désigné par son empreinte a été déposé par un membre de l’agence, connecté à son compte, dans l’espace de cet acte. Cloison l’a relu en entier et a recalculé son empreinte avant de l’enregistrer.',
    },
    {
      type: 'paragraphe',
      texte:
        'À chaque ouverture, ce fichier a été demandé depuis l’espace personnel de la caution, auquel on accède par le lien envoyé à son adresse électronique. Cloison a noté la demande, puis a commencé à lui transmettre le fichier.',
    },
    {
      type: 'paragraphe',
      texte:
        'L’empreinte SHA-256 permet de vérifier qu’un fichier présenté plus tard est, octet pour octet, celui qui a été remis.',
    },
    { type: 'rubrique', texte: 'Ce qu’elle n’établit pas' },
    {
      type: 'paragraphe',
      texte:
        'Cloison n’a pas lu le contenu du fichier. Cette attestation ne dit ni qu’il s’agit du contrat de location, ni qu’il est complet, ni qu’il est signé.',
    },
    {
      type: 'paragraphe',
      texte:
        'Elle ne dit pas que la caution a lu le document, ni qui se trouvait devant l’écran au moment de l’ouverture.',
    },
  )
  if (d.declarations)
    blocs.push({
      type: 'paragraphe',
      texte:
        'Les déclarations de l’agence sont rapportées telles qu’elle les a faites. Cloison ne les a pas vérifiées.',
    })
  blocs.push({
    type: 'paragraphe',
    texte:
      'Elle ne remplace aucune des autres formalités de l’article 22-1 de la loi du 6 juillet 1989, et ne vaut pas avis juridique sur la validité du cautionnement.',
  })

  return { titre, pied: `Attestation de remise du bail · acte ${d.acte}`, blocs }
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

export async function genererAttestationBail(saisie: DonneesAttestation): Promise<Uint8Array> {
  const d = donneesAttestation.parse(saisie)
  const doc = await PDFDocument.create({ updateMetadata: false })
  const fixe = new Date(d.etablie_le)
  doc.setCreator('Cloison')
  doc.setProducer('Cloison')
  doc.setLanguage('fr-FR')
  doc.setCreationDate(fixe)
  doc.setModificationDate(fixe)

  const regulier = await doc.embedFont(StandardFonts.Helvetica, { subset: false })
  const gras = await doc.embedFont(StandardFonts.HelveticaBold, { subset: false })
  const italique = await doc.embedFont(StandardFonts.HelveticaOblique, { subset: false })
  const chasse = await doc.embedFont(StandardFonts.Courier, { subset: false })
  const agence = nomImprimable(d.agence, regulier)
  const caution = nomImprimable(d.caution, regulier)
  const attestation = redigerAttestation(
    { ...d, agence: agence.texte, caution: caution.texte },
    agence.retouche || caution.retouche,
  )
  doc.setTitle(attestation.titre)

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

  for (const bloc of attestation.blocs) {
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
        // Le libelle et sa valeur ne se separent pas d'une page a l'autre.
        place(30)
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
    p.drawText(imprimable(`${attestation.pied}   Page ${i + 1} sur ${pages.length}`, regulier), {
      x: MARGE,
      y: MARGE - 24,
      size: 7.5,
      font: regulier,
      color: GRIS,
    })
  })

  return doc.save({ useObjectStreams: false })
}
