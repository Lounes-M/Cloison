import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { clientServeur } from '@/lib/acces/serveur'
import { lireRapportSupervision } from '@/lib/exploitation/supervision.mjs'
export const runtime = 'nodejs'
export const maxDuration = 15
export async function GET(requete: Request) {
  const secret = process.env.CRON_SECRET
  const recu = Buffer.from(requete.headers.get('authorization') ?? '')
  const attendu = Buffer.from(`Bearer ${secret ?? ''}`)
  if (!secret || recu.length !== attendu.length || !timingSafeEqual(recu, attendu)) {
    return new NextResponse(null, { status: 401, headers: { 'Cache-Control': 'no-store' } })
  }
  try {
    const db = await clientServeur(AbortSignal.any([requete.signal, AbortSignal.timeout(10000)]))
    const [rapport, erreurs] = await Promise.all([
      db.rpc('rapport_exploitation'),
      db.rpc('erreurs_applicatives_recentes'),
    ])
    if (rapport.error || erreurs.error) throw new Error('Lecture indisponible')
    // Le compteur d'erreurs serveur (instrumentation.ts) rejoint les alertes :
    // le contrat est valide d'un bloc, apres l'assemblage.
    const assemble = {
      ...rapport.data,
      alertes: { ...rapport.data?.alertes, erreurs_serveur: erreurs.data },
    }
    return NextResponse.json(lireRapportSupervision(assemble), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch {
    console.error('[supervision] rapport indisponible')
    return NextResponse.json(
      { disponible: false },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
