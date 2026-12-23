import type { ProprietesDocumentaires } from '@/lib/coffre/reponse-document'

import type { Constat, IndicePdf } from './resultat'

/**
 * La regle qui tire une reponse des proprietes d'un fichier.
 *
 * Elle vit hors du moteur documentaire, pour se regler sans le reconstruire.
 * « PDF d'origine » exige que TOUT concorde : un logiciel de paie reconnu, un
 * seul enregistrement, une date de creation, aucune date de modification qui
 * s'en ecarte de plus de deux minutes, aucune signature que nous ne savons pas
 * verifier, et un paquet XMP qui dit la meme chose que le dictionnaire
 * d'informations. Un seul ecart, et la reponse est « non verifiable », avec
 * ce qui a ete constate.
 *
 * Ces proprietes se declarent : un fraudeur peut les remettre en ordre, et un
 * vrai bulletin imprime en PDF, fusionne ou numerise les perd. La reponse est
 * un indice, jamais une preuve, et jamais « faux ».
 */

/**
 * Un logiciel de paie reconnu : ce que ses fichiers declarent comme
 * application d'origine (`Creator`) et comme logiciel d'ecriture
 * (`Producer`).
 *
 * Les deux cotes comptent. Un outil de retouche garde le plus souvent
 * l'application d'origine et remplace le logiciel d'ecriture : reconnaitre un
 * fichier sur sa seule application d'origine laisserait passer sa retouche.
 * Un cote vide exige que le fichier ne declare rien de ce cote.
 */
export type SignatureDePaie = { libelle: string; createur: string; producteur: string }

/** Deux minutes : certains logiciels datent la modification a la fin de l'ecriture. */
export const TOLERANCE_MS = 120_000
const SIGNATURES_MAX = 60
const COTE_MIN = 3
const COTE_MAX = 60

/** Minuscules, sans accent, ponctuation reduite a des espaces : « Sage Paie i7 » et « SAGE-PAIE i7 ». */
function norme(texte: string): string {
  return texte
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Vrai si `cherche` figure dans `champ` en mots entiers : « sage » n'est pas dans « message ». */
function contient(champ: string, cherche: string): boolean {
  const mots = norme(cherche)
  return mots !== '' && ` ${norme(champ)} `.includes(` ${mots} `)
}

const proches = (a: string, b: string) => norme(a) === norme(b) || contient(a, b) || contient(b, a)

/**
 * Le reglage `LOGICIELS_DE_PAIE_RECONNUS`, relu.
 *
 * Des signatures separees par « ; », chacune ecrite « application|logiciel
 * d'ecriture », telles que `scripts/essayer-proprietes-pdf.mjs` les affiche
 * pour un vrai bulletin. La liste est vide tant que l'exploitant ne l'a pas
 * construite : aucun fichier n'est alors « PDF d'origine ».
 *
 * Une signature mal formee est ecartee, jamais devinee : un cote de moins de
 * trois caracteres reconnaitrait n'importe quoi.
 */
export function lireSignatures(brut: string | undefined): {
  reconnues: SignatureDePaie[]
  ecartees: string[]
} {
  const reconnues: SignatureDePaie[] = []
  const ecartees: string[] = []
  for (const entree of (brut ?? '').split(/[;\n]/)) {
    const texte = entree.trim()
    if (!texte) continue
    const cotes = texte.split('|').map((cote) => cote.trim())
    const valide =
      cotes.length === 2 &&
      cotes.some((cote) => cote !== '') &&
      cotes.every(
        (cote) => cote === '' || (norme(cote).length >= COTE_MIN && cote.length <= COTE_MAX),
      ) &&
      reconnues.length < SIGNATURES_MAX
    if (!valide) {
      ecartees.push(texte.slice(0, 2 * COTE_MAX + 1))
      continue
    }
    reconnues.push({ libelle: cotes[0] || cotes[1]!, createur: cotes[0]!, producteur: cotes[1]! })
  }
  return { reconnues, ecartees }
}

export function signaturesReconnues(): SignatureDePaie[] {
  return lireSignatures(process.env.LOGICIELS_DE_PAIE_RECONNUS).reconnues
}

const correspond = (attendu: string, declare: string | null) =>
  attendu === '' ? declare === null : declare !== null && contient(declare, attendu)

/** Vrai si la date de modification existe et s'ecarte de la creation, ou existe sans elle. */
function ecartee(creeLe: string | null, modifieLe: string | null): boolean {
  if (modifieLe === null) return false
  return creeLe === null || Math.abs(Date.parse(modifieLe) - Date.parse(creeLe)) > TOLERANCE_MS
}

export function jugerProprietes(
  p: ProprietesDocumentaires,
  signatures: readonly SignatureDePaie[] = signaturesReconnues(),
): IndicePdf {
  // Le paquet XMP ne sert de source que la ou le dictionnaire d'informations se tait.
  const createur = p.createur ?? p.xmpOutil
  const producteur = p.producteur ?? p.xmpProducteur
  const declares = [...new Set([createur, producteur].filter((v): v is string => v !== null))]
  const logiciel = declares.length ? declares.join(' · ') : null
  const reconnue = signatures.find(
    (signature) =>
      correspond(signature.createur, createur) && correspond(signature.producteur, producteur),
  )

  const constats: Constat[] = []
  if (logiciel === null) constats.push('sans_logiciel')
  else if (!reconnue) constats.push('logiciel_non_reconnu')
  if (
    (p.createur !== null && p.xmpOutil !== null && !proches(p.createur, p.xmpOutil)) ||
    (p.producteur !== null && p.xmpProducteur !== null && !proches(p.producteur, p.xmpProducteur))
  )
    constats.push('proprietes_contradictoires')

  // Les dates ne se comparent qu'au sein d'une meme source : sans decalage
  // horaire ecrit, l'une peut etre en heure locale et l'autre en UTC.
  const sources: [string | null, string | null][] = [
    [p.creeLe, p.modifieLe],
    [p.xmpCreeLe, p.xmpModifieLe],
  ]
  const modifiee = sources.find(([cree, modifie]) => ecartee(cree, modifie))
  const creeLe = p.creeLe ?? p.xmpCreeLe
  if (creeLe === null) constats.push('sans_date')
  if (modifiee) constats.push('modifie')

  if (p.enregistrements === 0) constats.push('structure_illisible')
  else if (p.enregistrements > 1) constats.push('plusieurs_enregistrements')
  if (p.signe) constats.push('signature_non_verifiee')

  if (constats.length === 0 && reconnue && logiciel !== null && creeLe !== null)
    return { etat: 'origine', reconnu: reconnue.libelle, logiciel, creeLe }
  return {
    etat: 'non_verifiable',
    constats,
    logiciel,
    creeLe: modifiee ? modifiee[0] : creeLe,
    modifieLe: modifiee ? modifiee[1] : null,
    enregistrements: p.enregistrements,
  }
}
