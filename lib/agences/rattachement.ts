import 'server-only'

import { clientAgence } from '@/lib/acces/agence'
import { rattachement as textesFr } from '@/lib/content/rattachement'
import { rattachement as textesEn } from '@/lib/content/en/rattachement'
import { choisir, type Langue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

/**
 * Le rattachement d'un collaborateur a son agence.
 *
 * Toute la logique vit dans `rejoindre_ou_creer_agence`, posee par la migration
 * 0002 : elle lit le domaine de l'adresse confirmee et cree l'agence si elle
 * n'existe pas. Depuis la 0064, rejoindre une agence existante demande l'accord
 * d'un administrateur : la base depose la demande et rend `null` tant qu'elle
 * attend. Depuis la 0101, une adresse grand public cree une agence
 * independante, liee a cette adresse et a elle seule. Ce module ne fait
 * qu'appeler la fonction et traduire ses reponses.
 *
 * Le detail qui donne sa forme a l'ecran : on appelle d'abord SANS nom. La base
 * repond « il me faut un nom » seulement s'il faut creer l'agence. On ne
 * demande donc jamais son nom a quelqu'un qui rejoint une agence existante,
 * puisqu'il n'aurait de toute facon pas le droit de le choisir.
 *
 * La fonction est idempotente : rappelee, elle rend l'agence deja rattachee au
 * lieu d'echouer. Un double clic n'est pas une erreur, et `/espace` peut donc
 * l'appeler a chaque visite sans precaution.
 */

/** Le code SQLSTATE que la base emet quand le nom de l'agence manque. */
const NOM_REQUIS = '22023'

/**
 * Le message qui accompagne ce code quand l'agence a creer est independante.
 * Meme code, autre message : l'ecran explique alors un espace a soi seul, pas
 * un domaine partage avec des collegues.
 */
const NOM_REQUIS_INDEPENDANTE = "Le nom de l'agence independante est requis."

/** Celui qu'elle emet pour tout refus d'acces : adresse non confirmee, acces retire. */
const REFUS = '42501'

export type Rattachement =
  | { etat: 'rattache'; agenceId: string }
  | { etat: 'nom-requis'; independante: boolean }
  | { etat: 'en-attente' }
  | { etat: 'refus'; message: string }
  | { etat: 'panne' }

/**
 * La traduction de ce que la base a repondu, isolee de l'appel.
 *
 * Separee pour une raison simple : c'est la seule partie de ce module qui peut
 * se tromper en silence. Une comparaison de code SQLSTATE mal ecrite ferait
 * tomber un refus de domaine dans la branche « panne », et l'ecran dirait
 * « reessaie » a quelqu'un qui doit changer d'adresse. Isolee, elle s'eprouve
 * sans Supabase.
 */
export function interpreterRattachement(
  data: unknown,
  error: { code?: string; message?: string } | null,
  langue: Langue = 'fr',
): Rattachement {
  const textes = choisir(langue, textesFr, textesEn)
  if (!error && typeof data === 'string' && data.length > 0) {
    return { etat: 'rattache', agenceId: data }
  }

  // `null` sans erreur : la demande est deposee, un administrateur decidera.
  // Seule la 0064 rend cette valeur ; tout autre silence reste une panne.
  if (!error && data === null) return { etat: 'en-attente' }

  if (error?.code === NOM_REQUIS) {
    return { etat: 'nom-requis', independante: error.message === NOM_REQUIS_INDEPENDANTE }
  }

  if (error?.code === REFUS) {
    // Les messages de la base sont courts et sans accents, figes dans des
    // migrations appliquees. Chacun a sa traduction dans lib/content ; un
    // message inconnu prend le texte par defaut, jamais le libelle brut.
    const traduit = error.message ? textes.refus.messages[error.message] : undefined
    return { etat: 'refus', message: traduit ?? textes.refus.parDefaut }
  }

  return { etat: 'panne' }
}

export async function rattacher(nom?: string): Promise<Rattachement> {
  const supabase = await clientAgence()

  const { data, error } = await supabase.rpc('rejoindre_ou_creer_agence', {
    nom_souhaite: nom?.trim() || null,
  })

  const resultat = interpreterRattachement(data, error, await langueEspace())
  if (resultat.etat === 'panne') console.error('[agence] rattachement impossible')

  return resultat
}
