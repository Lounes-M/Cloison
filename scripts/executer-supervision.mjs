import { lireJsonBorne } from './lire-json-borne.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { lireRapportSupervision, contientAlertes } from '../lib/exploitation/supervision.mjs'
export async function executerSupervision(adresse, secret) {
  const signal = AbortSignal.timeout(30_000)
  if (!secret) throw new Error('CRON_SECRET absent')
  let reponse
  try {
    reponse = await fetch(adresse, {
      headers: { Authorization: `Bearer ${secret}` },
      redirect: 'error',
      signal,
    })
  } catch {
    throw new Error('Supervision inaccessible ou redirigee')
  }
  if (reponse.status !== 200) throw new Error(`Supervision : HTTP ${reponse.status}`)
  let rapport
  try {
    rapport = await lireJsonBorne(reponse, signal)
  } catch {
    throw new Error('Rapport de supervision invalide')
  }
  return lireRapportSupervision(rapport)
}
/**
 * Une indisponibilite passagere (HTTP 5xx, reseau) est relue une fois apres une
 * attente. Depuis que la supervision passe toutes les heures, un 503 isole de la
 * route alertait a lui seul ; une panne qui dure echoue toujours, au second essai.
 * Un refus (401), un rapport invalide ou un secret absent ne sont jamais relus.
 */
export async function executerAvecReprise(adresse, secret, options = {}) {
  const { attente = 20_000, lire = executerSupervision } = options
  try {
    return await lire(adresse, secret)
  } catch (erreur) {
    const motif = erreur instanceof Error ? erreur.message : ''
    if (
      !/^Supervision : HTTP 5\d\d$/.test(motif) &&
      motif !== 'Supervision inaccessible ou redirigee'
    )
      throw erreur
    console.error(`${motif}, nouvel essai`)
    await new Promise((suite) => setTimeout(suite, attente))
    return lire(adresse, secret)
  }
}
// Les motifs d'echec sont des libelles constants de ce fichier : les imprimer
// ne revele ni secret ni donnee, et dit si la route a refuse, plante ou menti.
const MOTIFS =
  /^(Supervision : HTTP \d{3}|Supervision inaccessible ou redirigee|Rapport de supervision invalide|CRON_SECRET absent)$/
if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    // L'attente ne se regle que pour les essais ; hors bornes, la valeur par defaut.
    const attente = Number(process.env.SUPERVISION_ATTENTE_MS)
    const rapport = await executerAvecReprise(
      'https://www.cloison.immo/api/supervision',
      process.env.CRON_SECRET,
      Number.isSafeInteger(attente) && attente >= 0 && attente <= 60_000 ? { attente } : {},
    )
    console.log(JSON.stringify(rapport))
    if (contientAlertes(rapport)) {
      console.error('Supervision : activite ou file a examiner')
      process.exitCode = 1
    }
  } catch (erreur) {
    const motif = erreur instanceof Error && MOTIFS.test(erreur.message) ? erreur.message : null
    console.error(`Supervision indisponible ou rapport invalide${motif ? ` (${motif})` : ''}`)
    process.exitCode = 1
  }
}
