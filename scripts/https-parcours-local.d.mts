/** Une demande recue par le relais, et ce qu'elle est devenue. */
export type DemandeRelayee = {
  methode: string
  /** Chemin et parametres, tels que le navigateur les a demandes. */
  cible: string
  /** Instant de la reception, en millisecondes. */
  recue: number
  /** Statut rendu par le serveur, `null` tant qu'il n'a pas repondu. */
  statut: number | null
  /** Instant ou la reponse s'est fermee, `null` tant qu'elle est ouverte. */
  fermee: number | null
  /** Vrai si la reponse est partie en entier, faux si elle a ete coupee. */
  entiere: boolean
  /**
   * Ce qui a manque du cote de l'application : `muette` si le relais a renonce
   * faute d'en recevoir un octet, `injoignable` si la liaison avec elle a
   * echoue. `null` si rien n'a manque, ou si le navigateur a renonce le premier.
   */
  defaut: 'muette' | 'injoignable' | null
}

/** Duree pendant laquelle le relais garde au moins la trace d'une demande. */
export const TRACES_GARDEES_MS: number

export function ouvrirRelaisLocal(
  site: string,
  options?: {
    /** Silence de l'application au bout duquel le relais renonce. Dix secondes par defaut. */
    patienceMs?: number
  },
): Promise<{
  site: string
  fermer(): Promise<void>
  /** Les demandes dont la trace est gardee, de la plus ancienne a la plus recente. */
  demandes(): DemandeRelayee[]
}>
