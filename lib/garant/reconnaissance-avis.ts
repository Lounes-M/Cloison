import 'server-only'

import { verification2dDocActive } from '@/lib/2ddoc/activation'
import { traiterDocument } from '@/lib/coffre/traitement-document'
import type { TypeAccepte } from '@/lib/coffre/type-reel'

import { interpreterCode, type AvisDepose } from './avis-reconnu'

/**
 * Six secondes : cette lecture est une aide. Le code est en premiere page et
 * se lit en une ou deux ; au-dela, mieux vaut ne rien dire que retenir le
 * garant devant un envoi qui a deja reussi.
 */
const DELAI = 6_000

/**
 * Lit le code 2D-Doc de l'avis qui vient d'etre depose.
 *
 * `null` : rien a dire. C'est le cas quand la lecture n'est pas activee dans
 * cet environnement, quand le moteur est occupe ou trop lent, et quand le
 * code ne se decoupe pas. Ne leve jamais : le depot est fait, et rien de ce
 * qui se passe ici ne doit le faire passer pour un echec.
 */
export async function reconnaitreAvis(
  contenu: Buffer,
  type: TypeAccepte,
): Promise<AvisDepose | null> {
  if (!verification2dDocActive()) return null
  try {
    return interpreterCode(await traiterDocument(contenu, type, '', 'lire_code', false, DELAI))
  } catch {
    console.error('[garant] lecture du code de l avis impossible')
    return null
  }
}
