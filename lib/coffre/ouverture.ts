import 'server-only'

import { ouvrirMaitresse } from './rotation-maitresse'
import { ouvrir } from './enveloppe'
import { rasteriser, rasteriserAvecPages } from './rasterisation'
import { lireProprietesDuDocument, traiterDocument } from './traitement-document'
import type { ProprietesDocumentaires } from './reponse-document'
import type { TypeAccepte } from './type-reel'

/**
 * L'ouverture d'une piece par l'agence.
 *
 * L'ordre porte ici la meme importance qu'au depot, et il en est presque le
 * miroir. Au depot, l'echec du journal n'annule rien : la ligne `pieces` est
 * deja la trace. A l'ouverture, le journal EST la trace, et rien d'autre ne
 * dira jamais que ce document a ete regarde. On n'ouvre donc pas ce qu'on ne
 * peut pas inscrire.
 *
 * Consequence assumee : l'inscription precede le dechiffrement, si bien qu'une
 * panne plus loin laisse au journal une ouverture qui n'a pas abouti. C'est le
 * sens dans lequel on prefere se tromper. Un journal qui en dit trop se
 * corrige en le lisant ; un journal qui en dit trop peu ne se corrige pas.
 */

export type PieceOuvrable = {
  dossierId: string
  chemin: string
  typeReel: TypeAccepte
}

/**
 * Ce que l'ouverture attend d'une base.
 *
 * Chaque methode rend `null` quand l'appelant n'a pas le droit, sans le
 * distinguer d'une absence : c'est la RLS qui a decide, et lui faire dire
 * pourquoi renseignerait sur ce qui existe.
 */
export interface OuvertureBase {
  piece(pieceId: string): Promise<PieceOuvrable | null>
  cleScellee(dossierId: string): Promise<Buffer | null>
  telecharger(chemin: string): Promise<Buffer | null>
  journaliser(dossierId: string, action: 'piece_ouverte', pieceId: string): Promise<boolean>
}

export type Ouverture =
  { ouverte: true; pdf: Buffer; pages?: number } | { ouverte: false; raison: string }

/** Ce que la personne lit, et ce qu'on ne lui detaille pas. */
const INTROUVABLE = "Cette pièce n'existe pas, ou vous n'y avez pas accès."
const INDISPONIBLE = "Cette pièce n'a pas pu être ouverte. Réessayez dans un instant."

/**
 * Le texte du filigrane, ecrit a un seul endroit.
 *
 * Il nomme la personne et non seulement l'agence. C'est ce qui en fait un
 * dissuasif : une capture qui circule designe quelqu'un. Et cela n'expose rien
 * de neuf, puisque `journal_acces.acteur_id` enregistre deja precisement qui a
 * ouvert.
 */
export function filigranePour(qui: string, quand: Date = new Date()): string {
  const date = quand.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  return `${qui} - ${date} - Cloison`
}

/**
 * Ouvre une piece et rend ce que l'AGENCE peut voir.
 *
 * Le nom porte la restriction, parce que l'ADR 0004 la pose explicitement : le
 * filigranage s'applique a la consultation par l'agence, jamais au depot. Le
 * garant qui relit son dossier relit ses documents, pas une copie marquee a son
 * nom, et son chemin ne passe donc pas par ici. Il reste a ecrire, avec
 * l'espace garant.
 *
 * Rend toujours un PDF rasterise et filigrane, jamais le document d'origine.
 * C'est ce detour qui detruit le contenu actif au passage, et sur quoi repose
 * le report de l'antivirus (voir `docs/dettes.md`).
 */
export async function ouvrirPiecePourLAgence(
  base: OuvertureBase,
  pieceId: string,
  filigrane: string,
  pagination = false,
): Promise<Ouverture> {
  const piece = await base.piece(pieceId)
  if (!piece) return { ouverte: false, raison: INTROUVABLE }

  // Avant tout dechiffrement, et sans rattrapage possible. `journaliser`
  // verifie elle-meme que l'appelant a acces au dossier : son refus est donc
  // aussi un controle d'acces, et non seulement une panne d'ecriture.
  if (!(await base.journaliser(piece.dossierId, 'piece_ouverte', pieceId))) {
    return { ouverte: false, raison: INTROUVABLE }
  }

  const scellee = await base.cleScellee(piece.dossierId)
  if (!scellee) return { ouverte: false, raison: INDISPONIBLE }

  const scelle = await base.telecharger(piece.chemin)
  if (!scelle) return { ouverte: false, raison: INDISPONIBLE }

  let contenu: Buffer
  try {
    // Deux ouvertures successives : la cle du dossier par la cle maitresse,
    // puis la piece par la cle du dossier. Un octet modifie a l'une ou l'autre
    // etape leve, plutot que de rendre des octets qu'on prendrait pour un
    // document.
    contenu = ouvrir(scelle, ouvrirMaitresse(scellee))
  } catch {
    console.error('[coffre] dechiffrement impossible')
    return { ouverte: false, raison: INDISPONIBLE }
  }

  try {
    if (pagination)
      return { ouverte: true, ...(await rasteriserAvecPages(contenu, piece.typeReel, filigrane)) }
    return { ouverte: true, pdf: await rasteriser(contenu, piece.typeReel, filigrane) }
  } catch {
    // Un document que le moteur refuse ne repart pas en clair pour autant : ce
    // serait rendre a l'agence exactement ce qu'on s'emploie a ne pas lui
    // donner.
    console.error('[coffre] rasterisation impossible')
    return { ouverte: false, raison: INDISPONIBLE }
  }
}

/**
 * Lit le code 2D-Doc d'une piece, pour l'agence, sans lui rendre la piece.
 *
 * Le document d'origine est dechiffre ici et confie au moteur confine, qui ne
 * rend que les octets du code : aucune page, aucune image, aucun texte ne
 * revient. L'agence ne recoit donc toujours jamais l'original.
 *
 * L'appelant a deja reserve et journalise la tentative en base
 * (`reserver_verification_2ddoc`), qui est aussi le controle d'acces et de
 * nature de piece. `piece` repasse par la RLS avant tout dechiffrement.
 *
 * Tampon vide : la piece ne porte pas de code lisible. `null` : la piece n'a
 * pas pu etre lue du tout.
 */
export async function lireCodePourLAgence(
  base: Pick<OuvertureBase, 'piece' | 'cleScellee' | 'telecharger'>,
  pieceId: string,
): Promise<Buffer | null> {
  const piece = await base.piece(pieceId)
  if (!piece) return null
  const scellee = await base.cleScellee(piece.dossierId)
  if (!scellee) return null
  const scelle = await base.telecharger(piece.chemin)
  if (!scelle) return null
  let contenu: Buffer
  try {
    contenu = ouvrir(scelle, ouvrirMaitresse(scellee))
  } catch {
    console.error('[coffre] dechiffrement impossible')
    return null
  }
  try {
    return await traiterDocument(contenu, piece.typeReel, '', 'lire_code')
  } catch {
    console.error('[coffre] lecture du code impossible')
    return null
  }
}

/**
 * Lit ce que le fichier d'une piece declare de lui-meme, pour l'AGENCE : le
 * logiciel qui l'a produit, ses dates, le nombre de fois ou il a ete
 * enregistre. Ni page, ni texte, ni titre ne sortent du moteur, et l'agence
 * ne recoit toujours pas l'original.
 *
 * Meme regle que pour le code d'un avis : aucune inscription ici, la
 * reservation en base l'a faite avant tout dechiffrement.
 *
 * `'image'` : la piece n'est pas un PDF et n'a rien a declarer ; elle n'est
 * alors ni telechargee ni dechiffree. `null` : la piece n'a pas pu etre lue.
 */
export async function lireProprietesPourLAgence(
  base: Pick<OuvertureBase, 'piece' | 'cleScellee' | 'telecharger'>,
  pieceId: string,
): Promise<ProprietesDocumentaires | 'image' | null> {
  const piece = await base.piece(pieceId)
  if (!piece) return null
  if (piece.typeReel !== 'application/pdf') return 'image'
  const scellee = await base.cleScellee(piece.dossierId)
  if (!scellee) return null
  const scelle = await base.telecharger(piece.chemin)
  if (!scelle) return null
  let contenu: Buffer
  try {
    contenu = ouvrir(scelle, ouvrirMaitresse(scellee))
  } catch {
    console.error('[coffre] dechiffrement impossible')
    return null
  }
  try {
    return await lireProprietesDuDocument(contenu, piece.typeReel)
  } catch {
    console.error('[coffre] lecture des proprietes impossible')
    return null
  }
}

/**
 * Filigrane un document que Cloison a lui-meme compose pour l'AGENCE, comme la
 * synthese remise au bailleur. Meme moteur et meme regle que pour une piece :
 * ce qui part est une photographie marquee, et un echec ne rend rien.
 */
export async function filigranerPourLAgence(pdf: Buffer, filigrane: string): Promise<Buffer> {
  return rasteriser(pdf, 'application/pdf', filigrane)
}
