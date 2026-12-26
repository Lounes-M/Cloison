/**
 * La facturation mensuelle est-elle ouverte, et depuis quel mois ?
 *
 * Deux variables, lues a chaque appel : `FACTURATION_MENSUELLE_ENABLED`, qui
 * ne reconnait que la valeur exacte `true`, et `FACTURATION_MENSUELLE_DEPUIS`,
 * le premier mois releve (`2027-01`). Les actes signes avant ce mois ne
 * figurent jamais sur un releve : ils restent au reglement acte par acte.
 * Ouvrir le drapeau ne facture donc rien du passe.
 *
 * Sans premier mois lisible, la facturation mensuelle reste fermee : une
 * cloture sans borne releverait tout l'historique d'un coup.
 */
export function facturationMensuelle(): { depuis: string } | null {
  if (process.env.FACTURATION_MENSUELLE_ENABLED !== 'true') return null
  const mois = process.env.FACTURATION_MENSUELLE_DEPUIS?.trim() ?? ''
  if (!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(mois)) return null
  return { depuis: `${mois}-01` }
}
