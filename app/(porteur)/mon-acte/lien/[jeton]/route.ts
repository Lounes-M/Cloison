import { NextResponse, type NextRequest } from 'next/server'

import {
  CHEMIN_ESPACE_ACTE,
  DUREE_ACCES_ACTE_SECONDES,
  actesDeMonAcces,
  cookieAccesActe,
  verifierAccesActe,
} from '@/lib/acces/acte'
import { optionsCookieLangue } from '@/lib/langue-espace'

/**
 * Le lien d'acces durable arrive ici (migration 0108).
 *
 * Comme pour le lien d'un dossier, le jeton quitte l'URL des la premiere
 * requete : il passe dans un cookie `HttpOnly`, qui ne voyage que sous
 * `/mon-acte`, et la personne est renvoyee vers une adresse propre.
 *
 * Deux verifications : la signature, puis la base, qui dit si cet acces ouvre
 * encore un acte. Un lien refuse renvoie a la page de demande, sans dire
 * pourquoi.
 */
export async function GET(
  requete: NextRequest,
  { params }: { params: Promise<{ jeton: string }> },
) {
  const { jeton } = await params
  const origine = new URL(requete.url).origin
  const lu = await verifierAccesActe(jeton)
  if (!lu || !(await actesDeMonAcces(jeton)))
    return NextResponse.redirect(new URL(`${CHEMIN_ESPACE_ACTE}?etat=invalide`, origine))

  const reponse = NextResponse.redirect(new URL(CHEMIN_ESPACE_ACTE, origine))
  // Le cookie ne vit pas plus longtemps que le jeton qu'il porte.
  const reste = Math.floor((lu.expireLe.getTime() - Date.now()) / 1000)
  reponse.cookies.set(
    cookieAccesActe(
      jeton,
      origine.startsWith('https://'),
      Math.max(1, Math.min(DUREE_ACCES_ACTE_SECONDES, reste)),
    ),
  )
  // La langue de la page ou le lien a ete demande suit la personne ici.
  reponse.cookies.set(optionsCookieLangue(lu.langue))
  return reponse
}
