import { contexteAgence } from '@/lib/agences/contexte'
import { donneesDeLaFiche, lireLogementFiche, nomDeFichier } from '@/lib/agences/fiche-logement'
import { dessinerFicheVisite } from '@/lib/agences/fiche-visite'
import { candidature as tFr } from '@/lib/content/candidature'
import { candidature as tEn } from '@/lib/content/en/candidature'
import { choisir, estLangue, type Langue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { site } from '@/lib/site'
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
 * La fiche de visite d'un logement, en PDF, pour tout membre rattache : une
 * page A4 avec le QR code de son lien de candidature (0070).
 *
 * `?langue=en` donne la fiche en anglais, dont le code mene a la page
 * anglaise ; sans lui, la fiche suit la langue de l'espace. Le logement est lu
 * avec les droits de l'agence, et la fiche ne porte rien d'un candidat : ce
 * que l'agence a deja choisi de publier, et son nom.
 */
export async function GET(requete: Request, { params }: { params: Promise<{ id: string }> }) {
  const demandee = new URL(requete.url).searchParams.get('langue')
  let langue: Langue = estLangue(demandee) ? demandee : 'fr'
  const refus = (status: 403 | 404 | 503) =>
    new Response(choisir(langue, tFr, tEn).agence.qr.indisponible, {
      status,
      headers: { ...prive, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  try {
    if (!estLangue(demandee)) langue = await langueEspace()
    const { id } = await params
    if (!estUuidCanonique(id)) return refus(404)
    const c = await contexteAgence()
    if (c.etat !== 'rattache') return refus(403)

    const lu = await lireLogementFiche(c.supabase, c.agence, id)
    if (!lu.ok) return refus(lu.motif === 'absent' ? 404 : 503)

    const t = choisir(langue, tFr, tEn).fiche
    const maintenant = new Date()
    const pdf = await dessinerFicheVisite(
      donneesDeLaFiche(lu.logement, c.agence.nom, langue, site.url, maintenant),
      { langue, textes: t, le: maintenant },
    )
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...prive,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${nomDeFichier(t.fichier, lu.logement.libelle, 'pdf')}"`,
      },
    })
  } catch {
    // Une session sans second facteur arrive ici aussi : un lien de
    // telechargement ne suit pas une redirection vers une page, il l'enregistre.
    return refus(503)
  }
}
