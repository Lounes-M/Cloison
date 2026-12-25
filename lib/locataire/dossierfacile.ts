/**
 * Le lien de partage DossierFacile que colle le locataire (migration 0112).
 *
 * DossierFacile publie deux formes de lien de partage, sur un seul hote : le
 * dossier complet, avec ses pieces filigranees (`/file/`), et sa synthese,
 * sans pieces (`/public-file/`), chacune suivie d'un identifiant. Rien d'autre
 * n'est accepte, et rien de ce que la personne a colle n'est garde tel quel :
 * l'adresse ouverte plus tard est reconstruite a partir de la forme et de
 * l'identifiant. Un lien vers un autre site, meme ressemblant, ne passe pas.
 */

export const HOTE_DOSSIERFACILE = 'locataire.dossierfacile.logement.gouv.fr'

export const SORTES_LIEN = ['complet', 'synthese'] as const
export type SorteLien = (typeof SORTES_LIEN)[number]
export type LienDossierFacile = { sorte: SorteLien; jeton: string }

/** L'identifiant d'un partage, tel que DossierFacile l'ecrit. */
export const JETON_DOSSIERFACILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const CHEMIN =
  /^\/(file|public-file)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i

/**
 * Lit un lien colle. Les espaces autour, une barre finale, les parametres et
 * l'ancre sont ignores ; tout le reste doit etre exactement la forme publiee.
 */
export function lireLienDossierFacile(saisie: unknown): LienDossierFacile | null {
  if (typeof saisie !== 'string') return null
  const texte = saisie.trim()
  if (texte.length < 20 || texte.length > 500) return null
  let url: URL
  try {
    url = new URL(texte)
  } catch {
    return null
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== HOTE_DOSSIERFACILE ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  )
    return null
  const trouve = CHEMIN.exec(url.pathname)
  if (!trouve) return null
  return { sorte: trouve[1]!.toLowerCase() === 'file' ? 'complet' : 'synthese', jeton: trouve[2]! }
}

/** L'adresse a ouvrir, reconstruite : jamais celle qui a ete collee. */
export function adresseDossierFacile(lien: LienDossierFacile): string {
  if (!JETON_DOSSIERFACILE.test(lien.jeton)) throw new Error('Lien DossierFacile invalide')
  const chemin = lien.sorte === 'complet' ? 'file' : 'public-file'
  return `https://${HOTE_DOSSIERFACILE}/${chemin}/${lien.jeton}`
}
