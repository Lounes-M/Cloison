import { PAGES_PRERENDUES, SEGMENTS_APPLICATIFS } from '@/lib/securite/csp'

/**
 * Ce qu'on garde d'un refus de la Content-Security-Policy.
 *
 * Un rapport de navigateur en dit beaucoup trop : l'adresse complete de la
 * page, donc le jeton d'un lien porteur ; un extrait du script refuse, donc
 * peut-etre ce qu'une personne a saisi ; l'adresse de ce qui a ete bloque,
 * avec ses parametres. Rien de tout cela n'entre dans le journal. On n'ecrit
 * que ce qui sert a corriger la politique : quelle directive, quelle famille
 * de pages, quel hote ou quel genre de contenu. Ni adresse IP, ni navigateur,
 * ni cookie : la route ne les lit pas.
 *
 * Ce module ne fait confiance a rien de ce qu'il recoit. N'importe qui peut
 * poster ici : chaque champ est soit choisi dans une liste connue, soit
 * reduit a une forme qui ne peut rien transporter.
 */

export type RapportCsp = {
  /** La directive qui a refuse, parmi celles que nous ecrivons. */
  directive: string
  /** Ce qui a ete refuse : un mot-cle (`inline`, `eval`), ou une origine. */
  bloque: string
  /** La famille de pages, jamais l'adresse : `/lien`, pas le jeton. */
  page: string
  /** Notre fichier, ou l'origine d'un fichier tiers. */
  source: string
  ligne: number | null
  /** `report` pour une politique en observation, `enforce` sinon. */
  mode: 'enforce' | 'report'
}

/** Au plus dix rapports lus par envoi : un navigateur les groupe rarement plus. */
export const RAPPORTS_PAR_ENVOI = 10
/** Seize kilo-octets : dix rapports honnetes tiennent largement. */
export const PLAFOND_CORPS_RAPPORT = 16 * 1024

const DIRECTIVES = new Set([
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'frame-src',
  'object-src',
  'base-uri',
  'form-action',
  'frame-ancestors',
  'media-src',
  'worker-src',
  'manifest-src',
])

const MOTS_CLES = new Set(['inline', 'eval', 'wasm-eval', 'self', 'data', 'blob', 'about'])

/** Une extension du navigateur a ete bloquee : ce n'est pas notre page. */
const EXTENSION = /^(?:chrome|moz|safari|safari-web|ms-browser|webkit-masked-url)(?:-extension)?:/i

const FAMILLES = new Set<string>([
  ...SEGMENTS_APPLICATIFS,
  'demarrer',
  'candidater',
  ...PAGES_PRERENDUES.map((page) => page.split('/')[1]!).filter(Boolean),
])

function texte(valeur: unknown): string {
  return typeof valeur === 'string' ? valeur.slice(0, 2048) : ''
}

function adresse(valeur: string): URL | null {
  try {
    return new URL(valeur)
  } catch {
    return null
  }
}

function origine(url: URL): string {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return `${url.protocol}`
  return /^[a-z0-9.-]{1,100}(?::\d{1,5})?$/i.test(url.host)
    ? `${url.protocol}//${url.host}`
    : 'autre'
}

function directiveConnue(valeur: string): string {
  const nom = valeur.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  return DIRECTIVES.has(nom) ? nom : 'autre'
}

function bloqueReduit(valeur: string): string {
  const brut = valeur.trim().toLowerCase()
  if (!brut) return 'autre'
  if (MOTS_CLES.has(brut)) return brut
  const url = adresse(brut)
  if (!url) return 'autre'
  const schema = url.protocol.slice(0, -1)
  if (MOTS_CLES.has(schema)) return schema
  return origine(url)
}

/** La famille de la page : son premier segment s'il est connu, et rien de plus. */
function familleDePage(document: URL | null): string {
  if (!document) return 'autre'
  const chemin = document.pathname.replace(/\/+$/, '') || '/'
  if ((PAGES_PRERENDUES as readonly string[]).includes(chemin)) return chemin
  const segments = chemin.split('/').filter(Boolean)
  const [premier, second] = segments
  if (premier === 'en' && second && FAMILLES.has(second)) return `/en/${second}`
  return premier && FAMILLES.has(premier) ? `/${premier}` : 'autre'
}

function sourceReduite(valeur: string, document: URL | null): string {
  const url = adresse(valeur)
  if (!url) return ''
  if (document && url.origin === document.origin) {
    // Un de nos fichiers de build : son nom dit quel code a declenche le refus.
    return /^\/_next\/static\/[\w./-]{1,160}$/.test(url.pathname) ? url.pathname : 'page'
  }
  return origine(url)
}

function ligneReduite(valeur: unknown): number | null {
  return typeof valeur === 'number' && Number.isInteger(valeur) && valeur >= 0 && valeur < 1e7
    ? valeur
    : null
}

function reduire(champs: {
  directive: unknown
  bloque: unknown
  document: unknown
  source: unknown
  ligne: unknown
  disposition: unknown
}): RapportCsp | null {
  const bloque = texte(champs.bloque)
  const source = texte(champs.source)
  if (EXTENSION.test(bloque.trim()) || EXTENSION.test(source.trim())) return null
  const document = adresse(texte(champs.document))
  return {
    directive: directiveConnue(texte(champs.directive)),
    bloque: bloqueReduit(bloque),
    page: familleDePage(document),
    source: sourceReduite(source, document),
    ligne: ligneReduite(champs.ligne),
    mode: champs.disposition === 'report' ? 'report' : 'enforce',
  }
}

function objet(valeur: unknown): Record<string, unknown> | null {
  return typeof valeur === 'object' && valeur !== null && !Array.isArray(valeur)
    ? (valeur as Record<string, unknown>)
    : null
}

/**
 * Lit un envoi de navigateur, dans ses deux formes : celle de `report-uri`
 * (`{"csp-report": {...}}`) et celle de l'API Reporting (un tableau de
 * rapports types). Rend `null` si le corps n'est ni l'une ni l'autre, et une
 * liste, peut-etre vide, de rapports reduits sinon.
 */
export function extraireRapports(corps: string): RapportCsp[] | null {
  let lu: unknown
  try {
    lu = JSON.parse(corps)
  } catch {
    return null
  }
  const ancien = objet(objet(lu)?.['csp-report'])
  if (ancien) {
    const rapport = reduire({
      directive: ancien['effective-directive'] || ancien['violated-directive'],
      bloque: ancien['blocked-uri'],
      document: ancien['document-uri'],
      source: ancien['source-file'],
      ligne: ancien['line-number'],
      disposition: ancien['disposition'],
    })
    return rapport ? [rapport] : []
  }
  const liste = Array.isArray(lu) ? lu : objet(lu)?.['type'] ? [lu] : null
  if (!liste) return null
  const rapports: RapportCsp[] = []
  for (const element of liste.slice(0, RAPPORTS_PAR_ENVOI)) {
    const enveloppe = objet(element)
    const contenu = objet(enveloppe?.['body'])
    if (enveloppe?.['type'] !== 'csp-violation' || !contenu) continue
    const rapport = reduire({
      directive: contenu['effectiveDirective'],
      bloque: contenu['blockedURL'],
      document: contenu['documentURL'] ?? enveloppe['url'],
      source: contenu['sourceFile'],
      ligne: contenu['lineNumber'],
      disposition: contenu['disposition'],
    })
    if (rapport) rapports.push(rapport)
  }
  return rapports
}

/**
 * Le plafond du journal : trente lignes par minute et par instance.
 *
 * La limite vit en memoire, pas dans Postgres comme celles de
 * `lib/acces/debit.ts`, et c'est voulu. Ce qu'elle protege n'est pas un
 * secret mais un volume de journal : une instance qui ecrit au plus trente
 * lignes par minute ne peut pas le noyer, combien qu'on lui envoie. La
 * compter en base ajouterait une ecriture par rapport recu, donc une charge
 * que n'importe quel visiteur anonyme pourrait declencher, et obligerait a
 * identifier l'expediteur : ici, on ne lit meme pas son adresse.
 */
export const LIGNES_PAR_MINUTE = 30
const FENETRE_MS = 60_000

let debutFenetre = 0
let lignesEcrites = 0

/** Une ligne de journal peut-elle encore etre ecrite dans cette fenetre ? */
export function admettreLigne(maintenant = Date.now()): boolean {
  if (maintenant - debutFenetre >= FENETRE_MS || maintenant < debutFenetre) {
    debutFenetre = maintenant
    lignesEcrites = 0
  }
  if (lignesEcrites >= LIGNES_PAR_MINUTE) return false
  lignesEcrites += 1
  return true
}

/** Pour les tests : repart d'une fenetre vide. */
export function reinitialiserPlafond(): void {
  debutFenetre = 0
  lignesEcrites = 0
}
