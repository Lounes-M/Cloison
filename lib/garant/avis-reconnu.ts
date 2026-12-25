import { analyserCode, lireValeursAvis, TYPES_AVIS } from '@/lib/2ddoc/format'

/**
 * Ce que le depot d'un avis d'imposition dit au garant, aussitot (ADR 0031).
 *
 * Un avis ancien ou une photo dont le code ne se lit plus sont decouverts par
 * l'agence a l'examen, un jour plus tard, et coutent un aller-retour. Le code
 * 2D-Doc que l'administration imprime sur l'avis dit sur quelle annee de
 * revenus il porte : le lire au depot permet de le dire tout de suite a celui
 * qui peut encore changer de fichier.
 *
 * Ce module ne verifie aucune signature et ne dit jamais « authentique » :
 * cette reponse appartient a la verification demandee par l'agence
 * (ADR 0021). Ici, le garant apprend seulement ce que nous avons reconnu de
 * son propre fichier. Rien n'est enregistre, rien n'est montre a l'agence, et
 * aucun statut ne change.
 *
 * Module pur : ni moteur, ni reseau, ni horloge.
 */
export type AvisDepose =
  { etat: 'reconnu'; annee: number | null } | { etat: 'autre' } | { etat: 'sans_code' }

/**
 * Interprete les octets du code lus par le moteur confine.
 *
 * `null` quand le code ne se decoupe pas : une version du format que nous ne
 * connaissons pas encore n'est ni un autre document ni une absence de code,
 * et dans le doute on ne dit rien.
 */
export function interpreterCode(octets: Buffer): AvisDepose | null {
  if (!octets.length) return { etat: 'sans_code' }
  const code = analyserCode(octets)
  if (!code) return null
  if (!TYPES_AVIS.includes(code.type)) return { etat: 'autre' }
  const annee = lireValeursAvis(code.message).annee
  return { etat: 'reconnu', annee: annee ? Number(annee) : null }
}

/**
 * La forme que prend le resultat dans l'adresse de la page, le temps d'un
 * affichage : une annee, ou l'un de trois mots. Rien d'autre du code n'y passe.
 */
export function ecrireAvis(avis: AvisDepose): string {
  if (avis.etat !== 'reconnu') return avis.etat
  return avis.annee === null ? 'sans_annee' : String(avis.annee)
}

/** Lecture stricte : une valeur que `ecrireAvis` n'aurait pas produite ne dit rien. */
export function lireAvis(valeur: unknown): AvisDepose | null {
  if (valeur === 'sans_code' || valeur === 'autre') return { etat: valeur }
  if (valeur === 'sans_annee') return { etat: 'reconnu', annee: null }
  if (typeof valeur === 'string' && /^(19|20)\d{2}$/.test(valeur))
    return { etat: 'reconnu', annee: Number(valeur) }
  return null
}

/**
 * L'annee de revenus sur laquelle porte le dernier avis, a une date donnee.
 *
 * L'avis sur les revenus d'une annee est mis en ligne fin juillet de l'annee
 * suivante, et poste en aout a ceux qui le recoivent sur papier. Jusqu'au
 * 31 aout, heure de Paris, celui de l'annee d'avant reste donc le dernier que
 * chacun a en main. Un avis plus ancien que cette annee est signale au
 * garant ; il n'est jamais refuse, et la phrase reste au conditionnel, parce
 * que certains avis sortent plus tard encore.
 */
export function anneeAttendue(maintenant: Date): number {
  const [annee, mois] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
  })
    .format(maintenant)
    .split('-')
    .map(Number) as [number, number]
  return mois >= 9 ? annee - 1 : annee - 2
}
