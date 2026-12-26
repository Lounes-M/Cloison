import { NextResponse, type NextRequest } from 'next/server'

import { lireAccordBailleur } from '@/lib/bailleur/accord'
import { CHEMIN_BAILLEUR, cheminAccord, cookieBailleur } from '@/lib/bailleur/jeton'
import { optionsCookieLangue } from '@/lib/langue-espace'

/**
 * Le lien envoye au bailleur arrive ici (migration 0117).
 *
 * Comme pour les autres liens, le jeton quitte l'adresse des la premiere
 * requete : il passe dans un cookie `HttpOnly` qui ne voyage que sous la page
 * de ce lien, et le bailleur est renvoye vers une adresse propre.
 *
 * Cette route ne montre rien et n'inscrit rien : elle verifie que le lien
 * vaut encore, c'est tout. Un outil de messagerie qui suit les liens d'un
 * courriel s'arrete donc ici, sans avoir affiche la synthese ni laisse de
 * ligne a l'historique du dossier. Un lien refuse renvoie a la page qui le
 * dit, sans dire pourquoi.
 */
export async function GET(
  requete: NextRequest,
  { params }: { params: Promise<{ jeton: string }> },
) {
  const { jeton } = await params
  const origine = new URL(requete.url).origin
  const lecture = await lireAccordBailleur(jeton)
  if (lecture.etat !== 'lu')
    return NextResponse.redirect(
      new URL(
        lecture.etat === 'panne' ? `${CHEMIN_BAILLEUR}?etat=indisponible` : CHEMIN_BAILLEUR,
        origine,
      ),
    )

  const { id, expire_le, langue } = lecture.accord
  const reponse = NextResponse.redirect(new URL(cheminAccord(id), origine))
  // Le cookie ne vit pas plus longtemps que le lien qu'il porte.
  reponse.cookies.set(
    cookieBailleur(
      id,
      jeton,
      origine.startsWith('https://'),
      (new Date(expire_le).getTime() - Date.now()) / 1000,
    ),
  )
  // La langue que l'agence a choisie pour ce bailleur le suit sur la page.
  reponse.cookies.set(optionsCookieLangue(langue))
  return reponse
}
