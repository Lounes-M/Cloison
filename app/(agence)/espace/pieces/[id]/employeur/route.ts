import type { NextRequest } from 'next/server'

import { controlerEmployeurPour } from '@/lib/indices/acces'

/**
 * Controle de l'employeur d'un bulletin de paie a l'annuaire des entreprises.
 *
 * La piece n'est pas ouverte : l'agent saisit le numero SIRET qu'il y a lu, et
 * seul ce numero part vers l'annuaire public.
 */
export const runtime = 'nodejs'
export const maxDuration = 30

export async function POST(requete: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return controlerEmployeurPour(requete, (await params).id)
}
