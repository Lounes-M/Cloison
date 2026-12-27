import assert from 'node:assert/strict'

import { TRACES_GARDEES_MS } from './https-parcours-local.mjs'

/** Assez de lignes pour voir ce qui retient la page, pas tout un chargement. */
const DEMANDES_AU_PLUS = 8
/** Les dernieres demandes du relais, pour voir ce qu'il a servi juste avant. */
const DERNIERES_DU_RELAIS = 3
/**
 * Une demande part du navigateur avant d'arriver au relais. L'ecart tolere
 * couvre l'ordre dans lequel les deux evenements sont lus, pas davantage.
 */
const ECART_TOLERE_MS = 1000

/** Le chemin seul : les parametres d'une adresse n'ont rien a faire dans un journal. */
function chemin(adresse) {
  try {
    return new URL(adresse, 'https://relais.invalid').pathname.slice(0, 80)
  } catch {
    return 'adresse illisible'
  }
}

/** Ce que le relais a fait d'une demande, vu a l'instant du constat. */
function sortDansLeRelais(trace, constat) {
  const recue = `recue il y a ${constat - trace.recue} ms`
  const reponse = trace.statut === null ? 'aucune reponse' : `reponse ${trace.statut}`
  if (trace.fermee === null)
    return trace.statut === null
      ? `${recue}, sans reponse de l'application`
      : `${recue}, ${reponse} en cours`
  const duree = trace.fermee - trace.recue
  if (trace.entiere) return `${recue}, ${reponse} servie en entier en ${duree} ms`
  if (trace.defaut === 'muette')
    return `${recue}, ${reponse}, application muette, abandon du relais apres ${duree} ms`
  if (trace.defaut === 'injoignable')
    return `${recue}, ${reponse}, application injoignable apres ${duree} ms`
  return `${recue}, ${reponse}, coupee par le navigateur apres ${duree} ms`
}

/**
 * Releve ou en etaient le navigateur et le serveur quand un parcours depasse
 * son delai.
 *
 * « Timeout 10000ms exceeded » ne dit pas ce qui manquait : une demande que le
 * navigateur n'a jamais envoyee, une reponse que l'application n'a pas rendue,
 * ou une reponse bien servie que le moteur n'a pas fini de charger. Firefox et
 * WebKit ne tournent qu'en integration continue, ou un echec rare ne se rejoue
 * pas : ce releve est alors tout ce qu'il en reste. Il n'ajoute que des lignes
 * au journal. Le parcours echoue comme avant.
 *
 * Deux points de vue, parce qu'un seul ne suffit pas. Le navigateur dit quelles
 * demandes il attend encore. Le relais, par ou passe tout ce qu'il envoie, dit
 * lesquelles lui sont arrivees et ce que l'application en a fait. Une page ne
 * peut pas etre interrogee pendant qu'elle navigue : Chromium garde alors les
 * lectures en attente, et une page qui se tait ne prouverait rien.
 *
 * Les adresses sont celles des donnees fictives du harnais, et seul leur
 * chemin est ecrit.
 */
export function temoinDeBlocage(contexte, relais) {
  /** Les demandes parties du navigateur et pas encore abouties. */
  const enCours = new Map()
  contexte.on('request', (demande) => enCours.set(demande, { depart: Date.now(), statut: null }))
  contexte.on('response', (reponse) => {
    const suivi = enCours.get(reponse.request())
    if (suivi) suivi.statut = reponse.status()
  })
  contexte.on('requestfinished', (demande) => enCours.delete(demande))
  contexte.on('requestfailed', (demande) => enCours.delete(demande))

  return {
    /** Les lignes du releve. Aucune pour une erreur qui n'est pas un delai depasse. */
    relever(erreur) {
      if (erreur?.name !== 'TimeoutError') return []
      try {
        const constat = Date.now()
        const lignes = contexte.pages().map((page) => `page sur ${chemin(page.url())}`)
        const recues = relais.demandes()
        const dejaDites = new Set()
        const attendues = [...enCours].sort((a, b) => b[1].depart - a[1].depart)
        for (const [demande, suivi] of attendues.slice(0, DEMANDES_AU_PLUS)) {
          const adresse = new URL(demande.url())
          const trace = recues.findLast(
            (recue) =>
              recue.methode === demande.method() &&
              recue.cible === adresse.pathname + adresse.search &&
              recue.recue >= suivi.depart - ECART_TOLERE_MS,
          )
          const attente =
            suivi.statut === null ? 'sans reponse' : `reponse ${suivi.statut} inachevee`
          // Sans trace, la demande n'est pas arrivee, sauf si elle est partie
          // depuis plus longtemps que le relais ne garde les siennes.
          const sort = trace
            ? sortDansLeRelais(trace, constat)
            : constat - suivi.depart < TRACES_GARDEES_MS - ECART_TOLERE_MS
              ? 'jamais recue'
              : 'trace trop ancienne pour le dire'
          dejaDites.add(trace)
          lignes.push(
            `navigateur : ${demande.method()} ${chemin(demande.url())} (${demande.resourceType()}) ${attente} depuis ${constat - suivi.depart} ms ; relais : ${sort}`,
          )
        }
        if (attendues.length > DEMANDES_AU_PLUS)
          lignes.push(
            `navigateur : et ${attendues.length - DEMANDES_AU_PLUS} demandes plus anciennes`,
          )
        if (!attendues.length) lignes.push('navigateur : aucune demande en cours')
        const autres = recues.filter((trace) => !dejaDites.has(trace))
        for (const trace of autres.slice(-DERNIERES_DU_RELAIS).reverse())
          lignes.push(
            `relais : ${trace.methode} ${chemin(trace.cible)} ${sortDansLeRelais(trace, constat)}`,
          )
        if (!recues.length) lignes.push('relais : aucune demande recue')
        return lignes
      } catch (panne) {
        // Le releve ne doit jamais prendre la place de l'echec qu'il decrit.
        return [`releve impossible : ${String(panne?.message ?? panne).slice(0, 120)}`]
      }
    },
  }
}

/**
 * Contre-preuve du releve, dans chacun des trois moteurs : une navigation que
 * rien ne sert doit s'y lire comme attendue par le navigateur et jamais recue
 * par le relais, a cote d'une page que le relais a bien servie.
 */
export async function verifierTemoinDeBlocage(navigateur, relais) {
  const contexte = await navigateur.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
  try {
    const temoin = temoinDeBlocage(contexte, relais)
    // Interceptee et jamais servie : rien ne part vers le serveur.
    await contexte.route('**/temoin-sans-reponse', () => {})
    const page = await contexte.newPage()
    await page.goto(relais.site + '/accessibilite')
    const partie = page.waitForRequest('**/temoin-sans-reponse')
    const navigation = page.goto(relais.site + '/temoin-sans-reponse', { timeout: 1000 }).then(
      () => null,
      (erreur) => erreur,
    )
    await partie
    const delai = await navigation
    assert.equal(delai?.name, 'TimeoutError', 'Une navigation sans reponse doit depasser son delai')
    const releve = temoin.relever(delai)
    const lu = `Releve inattendu : ${JSON.stringify(releve)}`
    assert.equal(releve[0], 'page sur /accessibilite', lu)
    assert(
      releve.some((ligne) =>
        /^navigateur : GET \/temoin-sans-reponse \(document\) sans reponse depuis \d+ ms ; relais : jamais recue$/.test(
          ligne,
        ),
      ),
      lu,
    )
    assert(
      releve.some((ligne) => /^relais : GET \/\S* recue il y a \d+ ms, /.test(ligne)),
      lu,
    )
    assert(
      relais
        .demandes()
        .some(
          (trace) =>
            trace.methode === 'GET' &&
            trace.cible === '/accessibilite' &&
            trace.statut === 200 &&
            trace.entiere,
        ),
      'La page servie avant la navigation manque aux traces du relais',
    )
    assert.deepEqual(temoin.relever(new Error('Une autre erreur')), [])
  } finally {
    await contexte.close()
  }
  console.log(
    `OK : temoin de blocage ${navigateur.browserType().name()}, navigation sans reponse relevee des deux cotes`,
  )
}
