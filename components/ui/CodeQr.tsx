import { MARGE_QR, cheminQr, encoderQr } from '@/lib/qr/encodeur'
import { cn } from '@/lib/utils'

/**
 * Un QR code dessine en SVG, sombre sur clair, avec la marge blanche que la
 * norme demande. Rendu cote serveur, sans script. Un texte trop long pour un
 * code ne dessine rien : l'appelant affiche toujours l'adresse a cote.
 */
export function CodeQr({
  texte,
  alt,
  className,
}: {
  texte: string
  alt: string
  className?: string
}) {
  let qr
  try {
    qr = encoderQr(texte)
  } catch {
    return null
  }
  const cote = qr.cote + 2 * MARGE_QR
  return (
    <svg
      role="img"
      aria-label={alt}
      viewBox={`0 0 ${cote} ${cote}`}
      shapeRendering="crispEdges"
      className={cn('block aspect-square', className)}
    >
      <rect width={cote} height={cote} className="fill-paper" />
      <path
        transform={`translate(${MARGE_QR} ${MARGE_QR})`}
        d={cheminQr(qr)}
        className="fill-ink"
      />
    </svg>
  )
}
