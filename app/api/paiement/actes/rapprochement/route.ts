import { NextResponse } from 'next/server'
import { z } from 'zod'
import { suivreTraitementActes } from '@/lib/exploitation/suivi-actes'
import { clientServeur } from '@/lib/acces/serveur'
import { rapprocherSessionActe } from '@/lib/paiement/stripe'
import { facturationMensuelle } from '@/lib/paiement/activation-mensuelle'
import { traiterReleves } from '@/lib/paiement/releves'
export const runtime = 'nodejs'
export const maxDuration = 60
const headers = { 'Cache-Control': 'no-store' }
export async function POST(request: Request) {
  return suivreTraitementActes('reglements', request, executer)
}
async function executer(request: Request) {
  const actif = process.env.FACTURATION_ACTES_ENABLED === 'true'
  // Un seul budget pour les deux passages : la route rend la main avant sa duree maximale.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45000)])
  let traites = 0,
    echecs = 0
  if (actif)
    try {
      const db = await clientServeur(signal)
      const r = await db.rpc('reglements_actes_a_rapprocher')
      if (r.error) throw new Error()
      const liste = z
        .array(
          z.object({ id: z.uuid(), session_ref: z.string().regex(/^cs_[A-Za-z0-9_]{1,190}$/) }),
        )
        .max(3)
        .parse(r.data)
      for (const ligne of liste) {
        try {
          request.signal.throwIfAborted()
          await rapprocherSessionActe(ligne.session_ref, ligne.id, signal)
          traites++
        } catch {
          echecs++
        }
      }
      const anomalies = await db.rpc('reglements_actes_a_examiner')
      if (anomalies.error || anomalies.data !== 0) echecs++
    } catch {
      echecs++
    }
  // La facturation mensuelle (0116) passe par cette route, sans quatrieme traitement a
  // planifier ni a surveiller. `traites` reste le compte des reglements a l'acte, borne
  // a trois ; les releves ont leur propre compte, present seulement quand ils sont ouverts.
  let releves: number | undefined
  if (facturationMensuelle())
    try {
      const bilan = await traiterReleves(await clientServeur(signal), signal)
      if (bilan.actif) releves = bilan.traites
      echecs += bilan.echecs
    } catch {
      echecs++
    }
  return NextResponse.json(
    { actif, traites, echecs, ...(releves === undefined ? {} : { releves }) },
    { status: echecs ? 503 : 200, headers },
  )
}
