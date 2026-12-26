import type { NextRequest } from 'next/server'

import { controlerEmployeurPour } from '@/lib/indices/acces'

/**
 * Controle de l'employeur d'un bulletin de paie a l'annuaire des entreprises.
 *
 * La piece n'est pas ouverte : l'agent saisit le numero SIRET qu'il y a lu, et
 * seul ce numero part vers l'annuaire public.
 *
 * Quinze secondes de duree maximale : l'annuaire est interroge deux fois au
 * plus, chaque appel borne a quatre secondes. C'est aussi une duree que
 * d'autres routes portent deja. Vercel range dans une meme fonction les routes
 * de meme duree : une duree nouvelle en creerait une de plus, avec ses 180 Mo
 * a deployer et son propre demarrage a froid.
 */
export const runtime = 'nodejs'
export const maxDuration = 15

export async function POST(requete: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return controlerEmployeurPour(requete, (await params).id)
}
