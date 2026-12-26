import { createHash } from 'node:crypto'
import { z } from 'zod'

import { contexteAgence } from '@/lib/agences/contexte'
import { facturation as tFr } from '@/lib/content/facturation'
import { facturation as tEn } from '@/lib/content/en/facturation'
import { choisir, type Langue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { estUuidCanonique } from '@/lib/validation/uuid'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const prive = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}
const rendu = z.strictObject({
  numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
  document: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/),
  empreinte: z.string().regex(/^[0-9a-f]{64}$/),
})

/**
 * La facture d'un releve (migration 0116), en PDF, pour tout membre rattache.
 *
 * Le document est celui que le serveur a rendu une fois a l'emission et que
 * la base garde tel quel : la route ne redessine rien, elle le remet. La base
 * ne le rend qu'a l'agence du releve.
 */
export async function GET(_requete: Request, { params }: { params: Promise<{ id: string }> }) {
  let langue: Langue = 'fr'
  const refus = (status: 403 | 404 | 503) =>
    new Response(choisir(langue, tFr, tEn).mensuel.releves.preparation, {
      status,
      headers: { ...prive, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  try {
    langue = await langueEspace()
    const { id } = await params
    if (!estUuidCanonique(id)) return refus(404)
    const c = await contexteAgence()
    if (c.etat !== 'rattache') return refus(403)
    const r = await c.supabase.rpc('document_de_mon_releve', { le_releve: id })
    if (r.error) return refus(503)
    if (r.data === null) return refus(404)
    const lu = rendu.parse(r.data)
    const pdf = Buffer.from(lu.document, 'base64')
    // Le document remis est celui que la base a scelle a l'emission, ou rien.
    if (
      pdf.subarray(0, 5).toString('latin1') !== '%PDF-' ||
      createHash('sha256').update(pdf).digest('hex') !== lu.empreinte
    )
      return refus(503)
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...prive,
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.length),
        'Content-Disposition': `attachment; filename="facture-${lu.numero}.pdf"`,
      },
    })
  } catch {
    // Une session sans second facteur arrive ici aussi : un lien de
    // telechargement ne suit pas une redirection vers une page, il l'enregistre.
    return refus(503)
  }
}
