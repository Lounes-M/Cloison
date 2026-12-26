const PDF_MAX = 20 * 1024 * 1024
/** Un 2D-Doc tient dans quelques centaines d'octets ; meme borne que le moteur. */
export const CODE_MAX = 2048

/** Refus bien forme du moteur ({ ok: false }), distinct d'une reponse invalide. */
export class RefusDocumentaire extends Error {}

/**
 * Ce que le moteur rend des proprietes d'un PDF (`workers/proprietes-pdf.ts`).
 *
 * Ecrit ici une seconde fois, a dessein : ce module est copie seul sur l'hote
 * du service documentaire, sans dependance, et c'est lui qui decide de ce qui
 * a le droit de sortir du moteur.
 */
export type ProprietesDocumentaires = {
  producteur: string | null
  createur: string | null
  creeLe: string | null
  modifieLe: string | null
  xmpProducteur: string | null
  xmpOutil: string | null
  xmpCreeLe: string | null
  xmpModifieLe: string | null
  enregistrements: number
  signe: boolean
}

const CHAINE_MAX = 80
const ENREGISTREMENTS_MAX = 99
const CHAINES = ['producteur', 'createur', 'xmpProducteur', 'xmpOutil'] as const
const INSTANTS = ['creeLe', 'modifieLe', 'xmpCreeLe', 'xmpModifieLe'] as const
const INSTANT =
  /^(19[89]\d|20\d{2}|2100)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/

/** Un instant qui existe : la forme seule laisserait passer un 31 fevrier. */
function instantReel(valeur: unknown): boolean {
  if (typeof valeur !== 'string' || !INSTANT.test(valeur)) return false
  const lu = Date.parse(valeur)
  return Number.isFinite(lu) && new Date(lu).toISOString() === `${valeur.slice(0, 19)}.000Z`
}

/** Une ligne courte, sans controle ni marque invisible : ce que le moteur promet de rendre. */
function chaineBornee(valeur: unknown): valeur is string {
  return (
    typeof valeur === 'string' &&
    valeur.length > 0 &&
    valeur === valeur.trim() &&
    [...valeur].length <= CHAINE_MAX &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(valeur)
  )
}

function objetRendu(sortie: Buffer): Record<string, unknown> {
  try {
    const lu: unknown = JSON.parse(sortie.toString('utf8'))
    if (!lu || typeof lu !== 'object' || Array.isArray(lu)) throw new Error()
    return lu as Record<string, unknown>
  } catch {
    // JSON.parse peut citer la sortie brute, donc du contenu documentaire,
    // dans son erreur. L'appelant journalise uniquement ce message controle.
    throw new Error('Reponse du moteur documentaire invalide')
  }
}

function exigerChamps(resultat: Record<string, unknown>, champs: string[]) {
  if (
    (resultat.ok !== true && resultat.ok !== false) ||
    Object.keys(resultat).length !== champs.length ||
    Object.keys(resultat).some((champ) => !champs.includes(champ))
  )
    throw new Error('Reponse du moteur documentaire invalide')
}

function refuser(resultat: Record<string, unknown>): never {
  if (
    resultat.pages !== null &&
    (typeof resultat.pages !== 'number' ||
      !Number.isSafeInteger(resultat.pages) ||
      resultat.pages < 0)
  )
    throw new Error('Reponse du moteur documentaire invalide')
  if (typeof resultat.pages === 'number' && resultat.pages > 40)
    throw new RefusDocumentaire(
      `Ce document compte ${resultat.pages} pages, au-dela des 40 traitees`,
    )
  throw new RefusDocumentaire('Document invalide ou trop volumineux a traiter')
}

/**
 * Les proprietes d'un PDF, relues champ par champ.
 *
 * Dix champs exactement. Une chaine trop longue, sur plusieurs lignes ou
 * portant un caractere de controle est refusee en bloc : du texte du document
 * ne doit pas sortir par ce chemin.
 */
export function lireProprietesDocumentaires(sortie: Buffer): ProprietesDocumentaires {
  const resultat = objetRendu(sortie)
  exigerChamps(resultat, resultat.ok === false ? ['ok', 'pages'] : ['ok', 'proprietes'])
  if (resultat.ok === false) refuser(resultat)
  const lues = resultat.proprietes
  if (!lues || typeof lues !== 'object' || Array.isArray(lues))
    throw new Error('Sortie documentaire invalide')
  const p = lues as Record<string, unknown>
  const attendus = [...CHAINES, ...INSTANTS, 'enregistrements', 'signe']
  if (
    Object.keys(p).length !== attendus.length ||
    Object.keys(p).some((champ) => !(attendus as string[]).includes(champ)) ||
    CHAINES.some((champ) => p[champ] !== null && !chaineBornee(p[champ])) ||
    INSTANTS.some((champ) => p[champ] !== null && !instantReel(p[champ])) ||
    typeof p.enregistrements !== 'number' ||
    !Number.isSafeInteger(p.enregistrements) ||
    p.enregistrements < 0 ||
    p.enregistrements > ENREGISTREMENTS_MAX ||
    typeof p.signe !== 'boolean'
  )
    throw new Error('Sortie documentaire invalide')
  return p as ProprietesDocumentaires
}

export function lireReponseDocumentaire(
  sortie: Buffer,
  operation: 'verifier' | 'rasteriser' | 'lire_code',
): Buffer
export function lireReponseDocumentaire(
  sortie: Buffer,
  operation: 'rasteriser',
  pagination: true,
): { pdf: Buffer; pages: number }
export function lireReponseDocumentaire(
  sortie: Buffer,
  operation: 'verifier' | 'rasteriser' | 'lire_code',
  pagination = false,
): Buffer | { pdf: Buffer; pages: number } {
  const resultat = objetRendu(sortie)
  const champs =
    resultat.ok === false
      ? ['ok', 'pages']
      : operation === 'verifier'
        ? ['ok']
        : operation === 'lire_code'
          ? ['ok', 'code']
          : pagination
            ? ['ok', 'pdf', 'pages']
            : ['ok', 'pdf']
  exigerChamps(resultat, champs)
  if (resultat.ok === false) refuser(resultat)
  if (operation === 'verifier') return Buffer.alloc(0)
  if (operation === 'lire_code') {
    // Octets du code seulement, vides si la piece n'en porte pas de lisible.
    if (typeof resultat.code !== 'string' || resultat.code.length > 4 * Math.ceil(CODE_MAX / 3))
      throw new Error('Sortie documentaire invalide')
    const code = Buffer.from(resultat.code, 'base64')
    if (
      code.length > CODE_MAX ||
      code.toString('base64') !== resultat.code ||
      (code.length > 0 && code.subarray(0, 2).toString('latin1') !== 'DC')
    )
      throw new Error('Sortie documentaire invalide')
    return code
  }
  // Borne la representation avant allocation. Buffer.from(base64) ignore sinon
  // certains caracteres invalides et accepte des encodages incomplets.
  if (typeof resultat.pdf !== 'string' || resultat.pdf.length > 4 * Math.ceil(PDF_MAX / 3))
    throw new Error('Sortie documentaire invalide')
  const pdf = Buffer.from(resultat.pdf, 'base64')
  if (
    pdf.length > PDF_MAX ||
    pdf.toString('base64') !== resultat.pdf ||
    !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))
  )
    throw new Error('Sortie documentaire invalide')
  if (pagination) {
    if (
      typeof resultat.pages !== 'number' ||
      !Number.isSafeInteger(resultat.pages) ||
      resultat.pages < 1 ||
      resultat.pages > 40
    )
      throw new Error('Pagination du moteur documentaire invalide')
    return { pdf, pages: resultat.pages }
  }
  return pdf
}
