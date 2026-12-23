import 'server-only'

import { cookies } from 'next/headers'

import { optionsCookieLangue } from '@/lib/langue-espace'
import { langueDossier } from '@/lib/langue-preferee'
import { DUREE_JETON_SECONDES, signerJeton, type Capacite, type Partie } from './jeton'
import { NOM_COOKIE_CAPACITE } from './session'
import { NOMS_AUTRES_DOSSIERS, cookiesDesAutres, rangerLesAutres } from './trousseau'

const securise = () => process.env.NODE_ENV === 'production'

/** Ce que la base rend quand elle a tire, ou retrouve, le `jti` d'un lien. */
export type Emission = { jti: string; expireLe: Date }

/**
 * Lit la reponse d'une fonction qui rend `jti` et `expire_le`, en ligne ou en
 * tableau d'une ligne. `null` pour toute autre forme, et pour un lien echu.
 */
export function lireEmission(donnees: unknown): Emission | null {
  const ligne: unknown = Array.isArray(donnees) ? donnees[0] : donnees
  if (!ligne || typeof ligne !== 'object') return null
  const { jti, expire_le: expire } = ligne as { jti?: unknown; expire_le?: unknown }
  if (typeof jti !== 'string' || !/^[0-9a-f-]{36}$/.test(jti) || typeof expire !== 'string')
    return null
  const expireLe = new Date(expire)
  return Number.isFinite(expireLe.getTime()) && expireLe.getTime() > Date.now()
    ? { jti, expireLe }
    : null
}

/**
 * Prepare la bascule de ce navigateur vers un dossier dont la base vient
 * d'emettre le lien, sans passer par le courriel (migration 0115).
 *
 * La base a tire le `jti` ; on signe, comme pour tout lien. Le dossier qu'on
 * quitte passe dans le trousseau quand `garderLAncien` le demande : le garant
 * qui vient de presenter son dossier garde ainsi sa candidature d'origine a
 * portee de geste. Le locataire, lui, passe d'une candidature a l'autre par
 * la liste de sa recherche : ses autres candidatures n'encombrent pas le
 * trousseau.
 *
 * Rend la fonction qui pose les cookies, sans rien attendre. Toutes les
 * lectures sont faites ici, avant : l'appelant l'execute puis redirige
 * aussitot. Un `await` entre les deux perd la bascule (voir
 * `ouvrirAutreDossier`).
 */
export async function preparerActivation(
  dossierId: string,
  partie: Partie,
  emission: Emission,
  garderLAncien: boolean,
): Promise<() => void> {
  const capacite: Capacite = { dossierId, partie, jti: emission.jti }
  const jeton = await signerJeton(dossierId, partie, emission.jti, emission.expireLe)
  const magasin = await cookies()
  const ranges = await rangerLesAutres(
    capacite,
    garderLAncien ? magasin.get(NOM_COOKIE_CAPACITE)?.value : undefined,
    NOMS_AUTRES_DOSSIERS.map((nom) => magasin.get(nom)?.value),
  )
  const langue = await langueDossier(dossierId, partie)
  return () => {
    magasin.set({
      name: NOM_COOKIE_CAPACITE,
      value: jeton,
      httpOnly: true,
      secure: securise(),
      sameSite: 'lax',
      path: '/',
      maxAge: DUREE_JETON_SECONDES,
    })
    for (const cookie of cookiesDesAutres(ranges, securise())) magasin.set(cookie)
    if (langue) magasin.set(optionsCookieLangue(langue))
  }
}
