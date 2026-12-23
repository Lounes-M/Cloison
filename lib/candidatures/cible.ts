import {
  codeDeCandidature,
  origineDeCandidature,
  type OrigineCandidature,
} from '@/lib/validation/candidature'

/**
 * Ce que le locataire designe en ouvrant une autre candidature (0115) : le
 * logement d'une annonce, par son lien de candidature, ou une agence, par son
 * domaine e-mail ou son adresse entiere.
 *
 * Un seul champ pour les deux : il colle ce qu'il a sous la main. La base
 * tranche ensuite (logement ouvert, agence verifiee) ; ceci ne fait que
 * reconnaitre la forme de la saisie.
 */
export type CibleDeCandidature =
  | { sorte: 'logement'; code: string; origine: OrigineCandidature | null }
  | { sorte: 'agence'; designation: string }

/** La forme que la base attend : un domaine, ou une adresse entiere (0106, 0114). */
const DESIGNATION = /^([a-z0-9._%+-]+@)?[a-z0-9.-]+\.[a-z]{2,}$/

export function lireCibleDeCandidature(saisie: unknown): CibleDeCandidature | null {
  if (typeof saisie !== 'string') return null
  const texte = saisie.trim()
  if (texte.length < 4 || texte.length > 300) return null
  const code = codeDeCandidature(texte)
  if (code) return { sorte: 'logement', code, origine: origineDeCandidature(texte) }
  const designation = domaineDUneAdresseWeb(texte) ?? texte.toLowerCase()
  return designation.length <= 180 && DESIGNATION.test(designation)
    ? { sorte: 'agence', designation }
    : null
}

/**
 * L'adresse du site de l'agence, collee telle quelle : on n'en garde que le
 * domaine, sans `www.`. Une facilite de saisie, rien de plus : si ce domaine
 * n'est pas celui d'une agence verifiee, la base le dira.
 */
function domaineDUneAdresseWeb(texte: string): string | null {
  if (!/^https?:\/\//i.test(texte)) return null
  try {
    const hote = new URL(texte).hostname.toLowerCase()
    return hote.startsWith('www.') ? hote.slice(4) : hote
  } catch {
    return null
  }
}
