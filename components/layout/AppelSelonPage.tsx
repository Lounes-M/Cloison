'use client'

import { usePathname } from 'next/navigation'

/** Vrai sur la page destinee aux agences, dans les deux langues. */
export function useSurPageAgences() {
  return (usePathname() ?? '').replace(/\/$/, '').endsWith('/agences')
}

/**
 * Choisit, selon l'adresse courante, lequel des trois boutons deja rendus par
 * le serveur afficher (voir `AppelPrincipal`). Seul ce choix depend du
 * navigateur : les boutons eux-memes n'entrent pas dans le JavaScript.
 */
export function AppelSelonPage({
  defaut,
  agences,
  connexion,
}: {
  defaut: React.ReactNode
  agences: React.ReactNode
  connexion: React.ReactNode
}) {
  const surAgences = useSurPageAgences()
  const surConnexion = (usePathname() ?? '').replace(/\/$/, '').endsWith('/connexion')
  // La connexion est une page d'agence : on n'y propose pas de créer un dossier locataire.
  if (surConnexion) return connexion
  if (surAgences) return agences
  return defaut
}
