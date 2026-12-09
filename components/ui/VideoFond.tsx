'use client'

import Image from 'next/image'
import { useEffect, useRef } from 'react'
import { joindre } from '@/lib/classes'
import { mouvementEnPause, suivreMouvement } from '@/lib/mouvement'

/**
 * Une version de la video. Le navigateur prend la premiere qu'il sait lire et
 * dont la condition d'ecran est remplie : l'ordre du tableau est donc l'ordre
 * de preference, du plus leger au plus compatible.
 */
export type SourceVideo = {
  src: string
  /** Type MIME, codec compris pour les formats que tous ne lisent pas. */
  type: string
  /** Condition d'ecran, par exemple `(max-width: 767px)`. */
  media?: string
}

type VideoFondProps = {
  sources: readonly SourceVideo[]
  poster: string
  className?: string
}

/**
 * Video d'ambiance en boucle, muette et decorative. Si la personne a demande
 * moins de mouvement, elle reste sur sa premiere image ; elle se fige aussi
 * quand la personne met les animations en pause (`CommandeMouvement`).
 *
 * Elle n'est pas telechargee du tout quand le navigateur demande d'economiser
 * les donnees : l'affiche tient lieu de fond.
 *
 * Elle passe apres tout le reste. `preload="none"` : rien n'est telecharge
 * tant que la lecture n'est pas demandee, et elle ne l'est qu'une fois la
 * page chargee (evenement `load`), pour ne disputer la bande passante ni a
 * l'affiche, ni aux polices, ni aux scripts. Hors de l'ecran, elle s'arrete :
 * une video que personne ne voit ne doit ni se decoder ni se telecharger.
 */
export function VideoFond({ sources, poster, className }: VideoFondProps) {
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const element = video.current
    if (!element) return
    const requete = window.matchMedia('(prefers-reduced-motion: reduce)')
    const connexion = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    const econome = connexion?.saveData === true
    let pageChargee = document.readyState === 'complete'
    let visible = false
    const appliquer = () => {
      if (!pageChargee || !visible || requete.matches || econome || mouvementEnPause())
        element.pause()
      else void element.play().catch(() => {})
    }
    const observateur = new IntersectionObserver((entrees) => {
      for (const entree of entrees) visible = entree.isIntersecting
      appliquer()
    })
    observateur.observe(element)
    const auChargement = () => {
      pageChargee = true
      appliquer()
    }
    if (!pageChargee) window.addEventListener('load', auChargement, { once: true })
    requete.addEventListener('change', appliquer)
    const arreter = suivreMouvement(appliquer)
    return () => {
      observateur.disconnect()
      window.removeEventListener('load', auChargement)
      requete.removeEventListener('change', appliquer)
      arreter()
    }
  }, [])

  // L'affiche est une image optimisee (format moderne, largeur de l'ecran),
  // pas l'attribut `poster`, qui servirait le meme fichier 1920 px a un
  // telephone. La video se pose par-dessus des qu'elle a une image a montrer.
  return (
    <div aria-hidden className={joindre('pointer-events-none overflow-hidden', className)}>
      <Image src={poster} alt="" fill priority sizes="100vw" className="object-cover" />
      <video
        ref={video}
        tabIndex={-1}
        muted
        loop
        playsInline
        preload="none"
        className="absolute inset-0 size-full object-cover"
      >
        {sources.map((source) => (
          <source key={source.src} src={source.src} type={source.type} media={source.media} />
        ))}
      </video>
    </div>
  )
}
