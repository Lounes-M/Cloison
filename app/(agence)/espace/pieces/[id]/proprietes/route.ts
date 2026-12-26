import type { NextRequest } from 'next/server'

import { lireProprietesPour } from '@/lib/indices/acces'

/**
 * Lecture des proprietes du fichier d'un bulletin de paie.
 *
 * Runtime Node : dechiffrement et moteur documentaire. Rien n'est rendu de la
 * piece elle-meme, seulement ce que son fichier declare de lui.
 */
export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(requete: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return lireProprietesPour(requete, (await params).id)
}
