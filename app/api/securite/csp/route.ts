import { lireCorpsWebhook } from '@/lib/http/corps-webhook'
import { PAGES_PRERENDUES } from '@/lib/securite/csp'
import {
  PLAFOND_CORPS_RAPPORT,
  type RapportCsp,
  admettreLigne,
  extraireRapports,
} from '@/lib/securite/rapports-csp'

export const runtime = 'nodejs'
export const maxDuration = 10

/**
 * Recoit les refus de la Content-Security-Policy, envoyes par le navigateur.
 *
 * La route est publique par nature : c'est le navigateur d'un visiteur qui
 * poste, sans session. Elle ne lit donc ni cookie, ni adresse IP, ni
 * navigateur, n'ecrit rien en base, et ne journalise qu'un libelle constant,
 * choisi d'apres la forme reduite de `lib/securite/rapports-csp.ts`. Trois bornes : le type du corps, sa taille,
 * et le nombre de lignes ecrites par minute.
 */
/**
 * Une ligne par refus, choisie parmi douze libelles ecrits en clair.
 *
 * Le journal applicatif n'admet que des libelles constants
 * (`tests/journaux-confidentialite.test.ts`) : rien de ce qu'un inconnu poste
 * ici n'y entre, pas meme sous forme reduite. Trois questions suffisent a
 * corriger une politique : quelle famille de directive, un contenu en ligne
 * ou une adresse, et laquelle des deux politiques.
 */
function journaliser(rapport: RapportCsp): void {
  const script = rapport.directive.startsWith('script-src')
  const style = rapport.directive.startsWith('style-src')
  const enLigne = rapport.bloque === 'inline' || rapport.bloque === 'eval'
  const prerendue = (PAGES_PRERENDUES as readonly string[]).includes(rapport.page)
  console.warn(
    script
      ? enLigne
        ? prerendue
          ? '[csp] refus script en ligne, page prerendue'
          : '[csp] refus script en ligne, page a nonce'
        : prerendue
          ? '[csp] refus script par adresse, page prerendue'
          : '[csp] refus script par adresse, page a nonce'
      : style
        ? enLigne
          ? prerendue
            ? '[csp] refus style en ligne, page prerendue'
            : '[csp] refus style en ligne, page a nonce'
          : prerendue
            ? '[csp] refus style par adresse, page prerendue'
            : '[csp] refus style par adresse, page a nonce'
        : enLigne
          ? prerendue
            ? '[csp] refus autre directive en ligne, page prerendue'
            : '[csp] refus autre directive en ligne, page a nonce'
          : prerendue
            ? '[csp] refus autre directive par adresse, page prerendue'
            : '[csp] refus autre directive par adresse, page a nonce',
  )
}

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
    journaliser(rapport)
  }
  return reponse(204)
}
