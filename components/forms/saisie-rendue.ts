'use client'

import { useEffect, useRef, type FormEvent } from 'react'

type Champ = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

const estChamp = (element: Element): element is Champ =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLSelectElement ||
  element instanceof HTMLTextAreaElement

// Un fichier ne se replace pas par script, et un champ cache appartient au
// composant, pas a la personne qui saisit.
const IGNORES = new Set(['hidden', 'file', 'submit', 'button', 'reset', 'image'])

/**
 * Rend sa saisie a la personne quand l'action a repondu.
 *
 * React remet un formulaire non controle a ses valeurs par defaut des que son
 * action rend la main, refus compris : un loyer mal ecrit suffisait a vider
 * tous les autres champs. Le gestionnaire renvoye note chaque champ a l'envoi ;
 * une fois la reponse arrivee, ils reprennent ce qu'ils contenaient.
 *
 * `rendre` a faux laisse la remise a zero se faire, pour un formulaire qui
 * doit repartir vide apres un succes.
 */
export function useSaisieRendue(etat: unknown, rendre = true) {
  const saisie = useRef<[Champ, string | boolean][] | null>(null)

  useEffect(() => {
    const notee = saisie.current
    saisie.current = null
    if (!notee || !rendre) return
    for (const [champ, valeur] of notee) {
      if (!champ.isConnected) continue
      if (typeof valeur === 'boolean') (champ as HTMLInputElement).checked = valeur
      else champ.value = valeur
    }
  }, [etat, rendre])

  return (evenement: FormEvent<HTMLFormElement>) => {
    saisie.current = Array.from(evenement.currentTarget.elements)
      .filter(estChamp)
      .filter((champ) => !IGNORES.has(champ.type))
      .map((champ) => [
        champ,
        champ instanceof HTMLInputElement && (champ.type === 'checkbox' || champ.type === 'radio')
          ? champ.checked
          : champ.value,
      ])
  }
}
