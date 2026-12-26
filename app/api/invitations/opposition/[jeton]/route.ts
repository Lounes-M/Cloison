import { NextResponse } from 'next/server'

import { lireJetonOpposition } from '@/lib/invitations/empreintes'
import { inscrireOpposition } from '@/lib/invitations/opposition'

export const runtime = 'nodejs'
export const maxDuration = 10

/**
 * Le refus d'un clic (RFC 8058) : l'adresse que porte l'en-tete
 * `List-Unsubscribe` du courriel d'invitation (migration 0114).
 *
 * Une messagerie qui affiche son propre bouton « se desabonner » poste ici,
 * sans cookie ni session, a la demande de son utilisateur. Rien d'autre
 * n'authentifie l'appel que le jeton : son code vient de la cle de Cloison, et
 * seul le destinataire du courriel le tient.
 *
 * Un GET ne refuse rien. Les antivirus et les apercus de lien suivent les
 * adresses qu'ils trouvent dans un courriel : celui qui arrive ici par un lien
 * est renvoye a la page, ou il confirme.
 */
type Contexte = { params: Promise<{ jeton: string }> }

const SANS_TRACE = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
} as const

export async function POST(_requete: Request, { params }: Contexte) {
  const { jeton } = await params
  if (!lireJetonOpposition(jeton))
    return new NextResponse(null, { status: 404, headers: SANS_TRACE })
  return new NextResponse(null, {
    status: (await inscrireOpposition(jeton)) ? 200 : 503,
    headers: SANS_TRACE,
  })
}

export async function GET(_requete: Request, { params }: Contexte) {
  const { jeton } = await params
  if (!lireJetonOpposition(jeton))
    return new NextResponse(null, { status: 404, headers: SANS_TRACE })
  // Un renvoi dans le site s'ecrit en chemin : derriere un relais, l'origine
  // que la requete annonce n'est pas toujours celle que le navigateur a jointe.
  return new NextResponse(null, {
    status: 303,
    headers: { ...SANS_TRACE, Location: `/invitation/opposition/${jeton}` },
  })
}
