import 'server-only'

import { clientServeur } from '@/lib/acces/serveur'

import { lireJetonOpposition } from './empreintes'

/**
 * Inscrire le refus que porte un jeton (migration 0114). Partage par la page,
 * qui le confirme par un formulaire, et par la route que les messageries
 * appellent d'un clic. Un jeton dont le code n'est pas le notre ne touche pas
 * la base : c'est ce qui dispense cette porte publique d'une limite de debit.
 */
export async function inscrireOpposition(jeton: unknown): Promise<boolean> {
  const empreinte = lireJetonOpposition(jeton)
  if (!empreinte) return false
  try {
    const db = await clientServeur()
    const { data, error } = await db.rpc('opposer_invitation', { l_empreinte: empreinte })
    if (error) console.error('[invitation] refus non inscrit')
    return !error && data === true
  } catch {
    console.error('[invitation] refus non inscrit')
    return false
  }
}
