'use client'

import { startTransition, useEffect, useOptimistic, useState } from 'react'

import { suivreNavigation } from '@/lib/navigation/chargement'

/** Sous ce delai, une navigation passe pour immediate : rien ne s'affiche. */
const DELAI_ANNONCE_MS = 400

/**
 * Le contenu d'un espace, et son etat de chargement.
 *
 * Les pages des espaces sont rendues a chaque requete et attendent leurs
 * lectures (liste des dossiers, pilotage, Apimo) : pendant ce temps, une
 * navigation cote client laissait l'ecran fige sur la page precedente, sans
 * aucun signe. Ici, la page precedente reste en place, marquee `aria-busy`,
 * un filet orange court en haut de l'ecran et, si l'attente dure, une
 * pastille l'ecrit et un lecteur d'ecran l'annonce. Tout est pose en
 * `position: fixed` : rien ne se decale, ni au debut ni a la fin.
 *
 * Pourquoi pas `loading.tsx` : une frontiere Suspense fait partir la reponse
 * avant que la page ait verifie les droits. Un `notFound()` ou un
 * `redirect()` arriverait alors avec un statut 200, et sans JavaScript le
 * contenu, envoye masque, ne s'afficherait jamais, alors que le depot d'une
 * piece doit rester possible sans script. Ce composant ne touche pas au
 * rendu serveur : au premier chargement, c'est le navigateur qui indique
 * l'attente.
 *
 * L'etat est optimiste, pose dans la transition de la navigation (le crochet
 * de `instrumentation-client.ts` y est appele) : React le retire de lui-meme
 * quand elle se termine, qu'elle aboutisse, redirige ou echoue. C'est le
 * mecanisme de `useLinkStatus`, etendu a tous les liens d'un coup.
 */
export function ContenuEspace({
  children,
  libelle,
}: {
  children: React.ReactNode
  libelle: string
}) {
  const [enCours, signaler] = useOptimistic(false)
  const [annonce, setAnnonce] = useState(false)

  useEffect(() => suivreNavigation(() => startTransition(() => signaler(true))), [signaler])

  useEffect(() => {
    if (!enCours) return
    const attente = setTimeout(() => setAnnonce(true), DELAI_ANNONCE_MS)
    return () => {
      clearTimeout(attente)
      setAnnonce(false)
    }
  }, [enCours])

  return (
    <>
      <div className="filet-chargement" data-actif={enCours ? '' : undefined} aria-hidden="true" />
      {/* La region existe des le premier rendu : un lecteur d'ecran n'annonce
          que ce qui change dans une region deja presente. */}
      <p
        role="status"
        className="pastille-chargement"
        data-actif={enCours && annonce ? '' : undefined}
      >
        {enCours && annonce ? (
          <>
            <span aria-hidden="true" className="bg-flame animate-pulse-dot size-2 rounded-full" />
            {libelle}
          </>
        ) : null}
      </p>
      <main
        id="contenu-espace"
        tabIndex={-1}
        aria-busy={enCours}
        className="espace-content relative mx-auto flex w-full max-w-[1280px] flex-1 justify-center px-5 py-6 sm:px-8 md:py-10 lg:px-12"
      >
        {children}
      </main>
    </>
  )
}
