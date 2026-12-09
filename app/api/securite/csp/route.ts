import { lireCorpsWebhook } from '@/lib/http/corps-webhook'
import { PLAFOND_CORPS_RAPPORT, admettreLigne, extraireRapports } from '@/lib/securite/rapports-csp'

export const runtime = 'nodejs'
export const maxDuration = 10

/**
 * Recoit les refus de la Content-Security-Policy, envoyes par le navigateur.
 *
 * La route est publique par nature : c'est le navigateur d'un visiteur qui
 * poste, sans session. Elle ne lit donc ni cookie, ni adresse IP, ni
 * navigateur, n'ecrit rien en base, et ne journalise que la forme reduite de
 * `lib/securite/rapports-csp.ts`. Trois bornes : le type du corps, sa taille,
 * et le nombre de lignes ecrites par minute.
 */
const TYPES = ['application/csp-report', 'application/reports+json', 'application/json']

function reponse(statut: number): Response {
  return new Response(null, { status: statut, headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(requete: Request) {
  const type = (requete.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (!TYPES.includes(type)) {
    void requete.body?.cancel().catch(() => {})
    return reponse(415)
  }
  let corps: string | null
  try {
    corps = await lireCorpsWebhook(requete, PLAFOND_CORPS_RAPPORT)
  } catch {
    return reponse(400)
  }
  if (corps === null) return reponse(413)
  const rapports = extraireRapports(corps)
  if (rapports === null) return reponse(400)
  for (const rapport of rapports) {
    // Au-dela du plafond, le rapport est perdu, et c'est le but : le journal
    // ne grossit pas au rythme de qui poste.
    if (!admettreLigne()) return reponse(429)
    console.warn(`[csp] ${JSON.stringify(rapport)}`)
  }
  return reponse(204)
}
