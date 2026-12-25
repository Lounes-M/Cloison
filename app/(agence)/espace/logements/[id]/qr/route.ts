import { contexteAgence } from '@/lib/agences/contexte'
import { lireLogementFiche, nomDeFichier } from '@/lib/agences/fiche-logement'
import { candidature as tFr } from '@/lib/content/candidature'
import { candidature as tEn } from '@/lib/content/en/candidature'
import { choisir, type Langue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { encoderQr } from '@/lib/qr/encodeur'
import { pngDuQr } from '@/lib/qr/png'
import { site } from '@/lib/site'
import { adresseCandidature } from '@/lib/validation/candidature'
import { estUuidCanonique } from '@/lib/validation/uuid'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const prive = {
  // Le code change quand l'agence change de lien : jamais de copie en cache.
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

/**
 * Le QR code du lien de candidature d'un logement, en image, pour tout membre
 * rattache : pour l'affiche ou l'annonce que l'agence compose elle-meme. Le
 * meme code que sur la page du logement et sur la fiche de visite en francais.
 */
export async function GET(_requete: Request, { params }: { params: Promise<{ id: string }> }) {
  let langue: Langue = 'fr'
  const refus = (status: 403 | 404 | 503) =>
    new Response(choisir(langue, tFr, tEn).agence.qr.indisponible, {
      status,
      headers: { ...prive, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  try {
    langue = await langueEspace()
    const { id } = await params
    if (!estUuidCanonique(id)) return refus(404)
    const c = await contexteAgence()
    if (c.etat !== 'rattache') return refus(403)

    const lu = await lireLogementFiche(c.supabase, c.agence, id)
    if (!lu.ok) return refus(lu.motif === 'absent' ? 404 : 503)

    const png = pngDuQr(
      encoderQr(adresseCandidature(site.url, lu.logement.code, { origine: 'fiche' })),
    )
    return new Response(new Uint8Array(png), {
      headers: {
        ...prive,
        'Content-Type': 'image/png',
        'Content-Disposition': `attachment; filename="${nomDeFichier(choisir(langue, tFr, tEn).fiche.fichierQr, lu.logement.libelle, 'png')}"`,
      },
    })
  } catch {
    // Une session sans second facteur arrive ici aussi : un lien de
    // telechargement ne suit pas une redirection vers une page, il l'enregistre.
    return refus(503)
  }
}
