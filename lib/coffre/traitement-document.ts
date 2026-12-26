import 'server-only'
import { join } from 'node:path'
import { executerProcessus } from './processus-limite'
import { configurationMoteurDistant, executerMoteurDistant } from './moteur-distant'
import type { TypeAccepte } from './type-reel'

import {
  lireProprietesDocumentaires,
  lireReponseDocumentaire,
  type ProprietesDocumentaires,
} from './reponse-document'

/** Le budget par defaut de `executerProcessus`. */
const DELAI_LOCAL = 15_000

/** Service confine si configure, sans repli local ; processus local sinon. */
async function executer(demande: Buffer, delai?: number): Promise<Buffer> {
  const distant = configurationMoteurDistant()
  const script = join(process.cwd(), 'workers', 'document.mjs')
  // Un budget ne peut que raccourcir l'attente ; mal forme ou plus long que
  // celui du moteur, il est ignore.
  return distant
    ? executerMoteurDistant(demande, distant, delai)
    : delai !== undefined && delai > 0 && delai < DELAI_LOCAL
      ? executerProcessus(script, demande, { delai })
      : executerProcessus(script, demande)
}

/**
 * Les proprietes qu'un PDF declare de lui-meme (logiciel, dates, nombre
 * d'enregistrements), lues dans le moteur et relues champ par champ. Une
 * image n'en a pas : le moteur refuse la demande.
 */
export async function lireProprietesDuDocument(
  contenu: Buffer,
  type: TypeAccepte,
): Promise<ProprietesDocumentaires> {
  const demande = Buffer.from(
    JSON.stringify({
      operation: 'lire_proprietes',
      type,
      filigrane: '',
      contenu: contenu.toString('base64'),
    }),
  )
  return lireProprietesDocumentaires(await executer(demande))
}

/**
 * `delai` : un budget plus court que celui du moteur, en millisecondes, pour
 * un traitement qui n'est qu'une aide et ne doit pas retenir l'appelant.
 */
export async function traiterDocument(
  contenu: Buffer,
  type: TypeAccepte,
  filigrane: string,
  operation: 'verifier' | 'rasteriser' | 'lire_code',
  pagination?: false,
  delai?: number,
): Promise<Buffer>
export async function traiterDocument(
  contenu: Buffer,
  type: TypeAccepte,
  filigrane: string,
  operation: 'rasteriser',
  pagination: true,
): Promise<{ pdf: Buffer; pages: number }>
export async function traiterDocument(
  contenu: Buffer,
  type: TypeAccepte,
  filigrane: string,
  operation: 'verifier' | 'rasteriser' | 'lire_code',
  pagination = false,
  delai?: number,
) {
  const demande = Buffer.from(
    JSON.stringify({
      operation,
      type,
      filigrane,
      contenu: contenu.toString('base64'),
      ...(pagination ? { pagination: true } : {}),
    }),
  )
  const sortie = await executer(demande, delai)
  return pagination
    ? lireReponseDocumentaire(sortie, 'rasteriser', true)
    : lireReponseDocumentaire(sortie, operation)
}
