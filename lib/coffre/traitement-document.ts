import 'server-only'
import { join } from 'node:path'
import { executerProcessus } from './processus-limite'
import { configurationMoteurDistant, executerMoteurDistant } from './moteur-distant'
import type { TypeAccepte } from './type-reel'

import { lireReponseDocumentaire } from './reponse-document'

/** Le budget par defaut de `executerProcessus`. */
const DELAI_LOCAL = 15_000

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
  // Service confine si configure, sans repli local ; processus local sinon.
  const distant = configurationMoteurDistant()
  const script = join(process.cwd(), 'workers', 'document.mjs')
  // Un budget ne peut que raccourcir l'attente ; mal forme ou plus long que
  // celui du moteur, il est ignore.
  const sortie = distant
    ? await executerMoteurDistant(demande, distant, delai)
    : delai !== undefined && delai > 0 && delai < DELAI_LOCAL
      ? await executerProcessus(script, demande, { delai })
      : await executerProcessus(script, demande)
  return pagination
    ? lireReponseDocumentaire(sortie, 'rasteriser', true)
    : lireReponseDocumentaire(sortie, operation)
}
