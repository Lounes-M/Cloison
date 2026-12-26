import { verifierDocument } from './validation-document.ts'
import { moteurPdf } from './rasterisation.ts'
import type { TypeAccepte } from '../lib/coffre/type-reel.ts'

/**
 * Lecture des proprietes d'un fichier PDF, dans le moteur confine.
 *
 * Ce que le fichier DECLARE de lui-meme : le logiciel qui l'a produit, ses
 * dates de creation et de modification, le nombre de fois ou il a ete
 * enregistre, la presence d'une signature. Ce module ne juge rien : la regle
 * qui en tire une reponse vit hors du moteur (`lib/indices/proprietes.ts`),
 * pour se regler sans reconstruire l'image du moteur.
 *
 * Rien d'autre ne sort d'ici : ni page, ni texte, ni titre, ni auteur, ni
 * sujet, ni mot-cle. Les chaines viennent d'un inconnu : elles sortent
 * bornees, sur une ligne, sans caractere de controle ni marque d'ecriture
 * invisible.
 */
export type ProprietesPdf = {
  /** `Producer` : le dernier logiciel a avoir ecrit le fichier. */
  producteur: string | null
  /** `Creator` : l'application d'ou vient le document. */
  createur: string | null
  /** Instants en UTC, a la seconde, ou rien si la date ne se lit pas strictement. */
  creeLe: string | null
  modifieLe: string | null
  /** Les memes proprietes, telles que le paquet XMP les repete quand il existe. */
  xmpProducteur: string | null
  xmpOutil: string | null
  xmpCreeLe: string | null
  xmpModifieLe: string | null
  /** Nombre de fois ou le fichier a ete ecrit ; 0 si sa structure ne le dit pas. */
  enregistrements: number
  signe: boolean
}

export const CHAINE_MAX = 80
export const ENREGISTREMENTS_MAX = 99
/** Un paquet XMP tient en quelques milliers de caracteres. */
const XMP_MAX = 200_000
const ANNEE_MIN = 1980
const ANNEE_MAX = 2100

/** Une chaine d'un inconnu : une ligne, bornee, sans controle ni marque invisible. */
export function chainePropre(valeur: unknown): string | null {
  if (typeof valeur !== 'string') return null
  const propre = valeur
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!propre) return null
  return [...propre].slice(0, CHAINE_MAX).join('').trim()
}

function instant(
  annee: number,
  mois: number,
  jour: number,
  heure: number,
  minute: number,
  seconde: number,
  decalageMinutes: number,
): string | null {
  if (annee < ANNEE_MIN || annee > ANNEE_MAX) return null
  if (mois < 1 || mois > 12 || jour < 1 || heure > 23 || minute > 59 || seconde > 59) return null
  const local = Date.UTC(annee, mois - 1, jour, heure, minute, seconde)
  // Le 31 fevrier n'existe pas : `Date.UTC` le reporterait en mars sans rien dire.
  if (new Date(local).getUTCDate() !== jour) return null
  if (Math.abs(decalageMinutes) > 14 * 60) return null
  return new Date(local - decalageMinutes * 60_000).toISOString().slice(0, 19) + 'Z'
}

/**
 * Une date du dictionnaire d'informations : « D:AAAAMMJJHHmmSS+HH'mm' ».
 *
 * Lecture stricte, a la difference de celle de pdf.js, qui reporte un
 * treizieme mois sur l'annee suivante : une date qui ne se lit pas vaut rien.
 * Sans decalage, l'heure est prise pour de l'UTC ; la regle ne compare donc
 * jamais une date d'une source a celle d'une autre.
 */
export function datePdf(valeur: unknown): string | null {
  if (typeof valeur !== 'string' || valeur.length > 40) return null
  const m =
    /^\s*(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*(?:(Z)(?:00'?(?:00'?)?)?|([+-])(\d{2})'?(\d{2})?'?)?\s*$/.exec(
      valeur,
    )
  if (!m) return null
  const nombre = (texte: string | undefined, defaut: number) =>
    texte === undefined ? defaut : Number(texte)
  const decalage =
    m[8] === undefined ? 0 : (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + nombre(m[10], 0))
  if (nombre(m[10], 0) > 59) return null
  return instant(
    Number(m[1]),
    nombre(m[2], 1),
    nombre(m[3], 1),
    nombre(m[4], 0),
    nombre(m[5], 0),
    nombre(m[6], 0),
    decalage,
  )
}

/** Une date du paquet XMP : ISO 8601, de l'annee seule a la fraction de seconde. */
export function dateXmp(valeur: unknown): string | null {
  if (typeof valeur !== 'string' || valeur.length > 40) return null
  const m =
    /^\s*(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:(Z)|([+-])(\d{2}):(\d{2}))?)?)?)?\s*$/.exec(
      valeur,
    )
  if (!m) return null
  const nombre = (texte: string | undefined, defaut: number) =>
    texte === undefined ? defaut : Number(texte)
  if (nombre(m[10], 0) > 59) return null
  const decalage =
    m[8] === undefined ? 0 : (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]))
  return instant(
    Number(m[1]),
    nombre(m[2], 1),
    nombre(m[3], 1),
    nombre(m[4], 0),
    nombre(m[5], 0),
    nombre(m[6], 0),
    decalage,
  )
}

const ENTITES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function sansEntites(texte: string): string {
  return texte.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|([a-z]{2,4}));/g,
    (tout, dec, hex, nom) => {
      if (nom !== undefined) return ENTITES[nom] ?? tout
      const point = dec !== undefined ? Number(dec) : parseInt(hex, 16)
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' '
    },
  )
}

/**
 * Une propriete simple du paquet XMP, ecrite en element ou en attribut.
 *
 * pdf.js ne rend que la forme en element ; les deux sont courantes. Le paquet
 * n'est pas analyse comme du XML : quatre proprietes y sont cherchees par leur
 * nom, sur une longueur bornee, et ce qui ne se trouve pas vaut rien.
 */
export function proprieteXmp(xmp: string, noms: readonly string[]): string | null {
  for (const nom of noms) {
    const element = new RegExp(`<${nom}(?:\\s[^<>]{0,200})?>([^<]{0,400})</${nom}\\s*>`).exec(xmp)
    if (element) return sansEntites(element[1]!)
    const attribut = new RegExp(`\\s${nom}\\s*=\\s*(?:"([^"<]{0,400})"|'([^'<]{0,400})')`).exec(xmp)
    if (attribut) return sansEntites(attribut[1] ?? attribut[2]!)
  }
  return null
}

/**
 * Le nombre de fois ou le fichier a ete ecrit.
 *
 * Chaque enregistrement « a la suite » ajoute au fichier une table de
 * references terminee par `startxref <position> %%EOF`. Un PDF linearise en
 * porte deux des sa creation, dont une a la position zero, qui ne compte pas.
 * Un logiciel qui reecrit tout le fichier remet ce compte a un : un seul
 * enregistrement ne prouve donc pas que rien n'a change.
 */
export function compterEnregistrements(contenu: Buffer): number {
  let compte = 0
  for (const marque of contenu
    .toString('latin1')
    .matchAll(/startxref[\0\t\n\f\r ]{1,8}(\d{1,12})[\0\t\n\f\r ]{1,8}%%EOF/g))
    if (Number(marque[1]) > 0) compte++
  return Math.min(compte, ENREGISTREMENTS_MAX)
}

/** Les proprietes d'un PDF. Une image n'en a pas : la demande est refusee. */
export async function lireProprietesPdf(
  contenu: Buffer,
  type: TypeAccepte,
): Promise<ProprietesPdf> {
  if (type !== 'application/pdf') throw new Error('Proprietes reservees aux PDF')
  await verifierDocument(contenu, type)
  const pdfjs = await moteurPdf()
  const chargement = pdfjs.getDocument({ data: new Uint8Array(contenu) })
  try {
    const document = await chargement.promise
    const { info, metadata } = await document.getMetadata()
    const champs = (info ?? {}) as Record<string, unknown>
    const brut = metadata ? metadata.getRaw() : null
    const xmp = typeof brut === 'string' ? brut.slice(0, XMP_MAX) : ''
    return {
      producteur: chainePropre(champs.Producer),
      createur: chainePropre(champs.Creator),
      creeLe: datePdf(champs.CreationDate),
      modifieLe: datePdf(champs.ModDate),
      xmpProducteur: chainePropre(proprieteXmp(xmp, ['pdf:Producer'])),
      xmpOutil: chainePropre(proprieteXmp(xmp, ['xmp:CreatorTool', 'xap:CreatorTool'])),
      xmpCreeLe: dateXmp(proprieteXmp(xmp, ['xmp:CreateDate', 'xap:CreateDate'])),
      xmpModifieLe: dateXmp(proprieteXmp(xmp, ['xmp:ModifyDate', 'xap:ModifyDate'])),
      enregistrements: compterEnregistrements(contenu),
      signe: champs.IsSignaturesPresent === true,
    }
  } finally {
    await chargement.destroy()
  }
}
