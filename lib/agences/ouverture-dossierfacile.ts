import 'server-only'
import { NextResponse } from 'next/server'

import { ouvrirLienDossierFacile } from '@/lib/locataire/scelle-dossierfacile'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { contexteAgence } from './contexte'

// `Referrer-Policy` est aussi pose par le proxy pour cette route, et c'est
// lui qui tient : l'en-tete d'une route cede devant la politique generale de
// `next.config.ts`. Il reste ecrit ici pour une reponse servie sans proxy.
const ENTETES = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

/**
 * L'agence ouvre le DossierFacile qu'un locataire a partage (migration 0112).
 *
 * Le lien n'est jamais ecrit dans une page : la fiche du dossier pointe ici,
 * et cette route redirige vers DossierFacile. La base rend le scelle a la
 * seule agence du dossier et compte l'ouverture dans la meme instruction ; le
 * locataire lit ce compte. L'adresse de destination est reconstruite a partir
 * du scelle, sur le seul hote de DossierFacile : rien de ce qui a ete colle
 * n'est suivi tel quel.
 *
 * Une lecture qui compte ne doit pas se declencher toute seule : la demande
 * doit venir d'un clic dans l'espace, ou de l'adresse saisie a la main, pas
 * d'un autre site ni d'un prechargement du navigateur.
 */
export async function ouvrirDossierFacilePourLAgence(requete: Request, id: string) {
  if (!estUuidCanonique(id)) return new NextResponse(null, { status: 404, headers: ENTETES })

  const provenance = requete.headers.get('sec-fetch-site')
  if (provenance && provenance !== 'same-origin' && provenance !== 'none')
    return new NextResponse(null, { status: 403, headers: ENTETES })
  const intention = `${requete.headers.get('sec-purpose') ?? ''} ${requete.headers.get('purpose') ?? ''}`
  if (/prefetch|prerender|preview/i.test(intention))
    return new NextResponse(null, { status: 204, headers: ENTETES })

  // Un renvoi dans le site s'ecrit en chemin : derriere un relais, l'origine
  // que la requete annonce n'est pas toujours celle que le navigateur a jointe.
  const vers = (chemin: string) =>
    new NextResponse(null, { status: 303, headers: { ...ENTETES, Location: chemin } })

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return vers('/connexion')

  const indisponible = () => vers(`/espace/dossiers/${id}?dossierfacile=indisponible#candidature`)

  let scelle: unknown
  try {
    const { data, error } = await contexte.supabase.rpc('ouvrir_dossierfacile', { le_dossier: id })
    if (error) throw new Error()
    scelle = data
  } catch {
    console.error('[agence] ouverture du DossierFacile impossible')
    return indisponible()
  }
  // Un lien retire entre-temps, un dossier clos ou celui d'une autre agence :
  // la base ne rend rien, et la fiche dit seulement que le lien ne s'ouvre pas.
  if (typeof scelle !== 'string') return indisponible()

  try {
    return NextResponse.redirect(ouvrirLienDossierFacile(scelle, id), {
      status: 303,
      headers: ENTETES,
    })
  } catch {
    // Le scelle ne s'ouvre plus : la cle qui l'a ferme a quitte le trousseau.
    console.error('[agence] lien DossierFacile illisible')
    return indisponible()
  }
}
