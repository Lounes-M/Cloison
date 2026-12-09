/**
 * La Content-Security-Policy, en deux versions.
 *
 * Ce qu'une CSP attenue avant tout, c'est l'execution d'un script injecte
 * dans une page. La surface existe depuis que l'espace agence affiche ce que
 * d'autres ont saisi : le nom d'une piece, une adresse, une mention. React
 * echappe tout ce qu'il rend, et la CSP est la ceinture par-dessus les
 * bretelles : si un jour quelque chose passait, le navigateur refuserait de
 * l'executer.
 *
 * Deux politiques, parce que le site a deux natures.
 *
 * 1. Les pages prerendues au build, le marketing et les pages juridiques,
 *    n'ont pas de nonce par requete : leur HTML est fige. Leurs scripts en
 *    ligne, ceux que Next pose pour hydrater, sont autorises un par un, par
 *    leur empreinte SHA-256, calculee au build sur le HTML reellement
 *    produit (`scripts/construire.mjs`). Un script injecte n'a pas
 *    l'empreinte d'un script connu : il ne s'execute pas.
 *
 * 2. Tout le reste est rendu a chaque requete : l'applicatif, agence et
 *    porteurs de lien, les pages publiques dynamiques (`/demarrer`,
 *    `/candidater/...`) et la page 404. Le proxy y tire un nonce, et seuls
 *    les scripts qui le portent, ou que ceux-ci chargent
 *    (`'strict-dynamic'`), s'executent.
 *
 * Les deux politiques nomment la meme adresse de rapport : le navigateur y
 * envoie chaque refus, et `app/api/securite/csp` le journalise sans rien qui
 * designe une personne.
 *
 * Ce module n'importe rien : il sert au proxy, qui tourne dans le runtime
 * Node.js, a `next.config.ts`, qui est lu au build, et au script de build,
 * qui le charge tel quel.
 */

/** Ou le navigateur envoie les refus, et le nom du groupe `report-to`. */
export const CHEMIN_RAPPORTS_CSP = '/api/securite/csp'
export const GROUPE_RAPPORTS_CSP = 'csp'

/** La valeur de l'en-tete `Reporting-Endpoints`, posee sur toutes les reponses. */
export function enteteReportingEndpoints(): string {
  return `${GROUPE_RAPPORTS_CSP}="${CHEMIN_RAPPORTS_CSP}"`
}

/**
 * Les segments de premier niveau de l'applicatif, sans lecture des groupes de
 * routes : `(agence)` et `(porteur)` n'apparaissent pas dans l'URL.
 *
 * Cette liste doit rester le miroir exact de deux choses : le `matcher` du
 * proxy, que Next exige litteral, et les dossiers de `app/(agence)` et
 * `app/(porteur)`. Un test compare les trois. Ce sont aussi les seules pages
 * que le proxy ecarte des moteurs de recherche.
 */
export const SEGMENTS_APPLICATIFS = [
  'espace',
  'connexion',
  'locataire',
  'garant',
  'lien',
  'lien-invalide',
  'remise-donnees',
] as const

/**
 * Les pages prerendues au build : les seules sous la politique a empreintes.
 *
 * Cette liste doit rester le miroir exact de ce que le build prerend. Une
 * page prerendue absente d'ici passerait par le proxy, recevrait une
 * politique a nonce que son HTML fige ne porte pas, et ses scripts seraient
 * refuses ; une page dynamique ecrite ici recevrait des empreintes qui ne
 * sont pas les siennes. `scripts/construire.mjs` compare la liste au build
 * et le fait echouer dans les deux cas.
 */
export const PAGES_PRERENDUES = [
  '/',
  '/agences',
  '/conditions',
  '/confidentialite',
  '/intelligence-artificielle',
  '/mentions-legales',
  '/questions',
  '/en',
  '/en/agences',
  '/en/conditions',
  '/en/confidentialite',
  '/en/intelligence-artificielle',
  '/en/mentions-legales',
  '/en/questions',
] as const

/**
 * Ce qui n'est pas une page : les routes d'API, les fichiers de Next, les
 * images de partage, et tout chemin qui finit par une extension. Ni nonce ni
 * rendu : ces reponses gardent la politique statique, et le proxy ne tourne
 * pas pour elles.
 */
const HORS_PAGES = 'api(?:/|$)|_next(?:/|$)|opengraph-image$|twitter-image$|.*\\.\\w+$'

/** Les pages prerendues, en alternative de motif ; la racine est le vide. */
function alternativePrerendues(): string {
  return PAGES_PRERENDUES.map((page) => page.slice(1))
    .filter(Boolean)
    .join('|')
}

/**
 * Le dernier motif du `matcher` du proxy : toute page qui n'est ni prerendue
 * ni un fichier. Les pages publiques dynamiques et la 404 y recoivent leur
 * nonce sans avoir a etre nommees : une page ajoutee demain est couverte
 * d'office.
 *
 * Next exige le motif en clair dans `proxy.ts` ; un test verifie que les deux
 * ecritures sont identiques.
 */
export function motifProxyReste(): string {
  return `/((?!${HORS_PAGES}|(?:${alternativePrerendues()})?$).*)`
}

/**
 * Source Next des en-tetes de la politique statique : le complement exact du
 * proxy. Les pages prerendues, et ce qui n'est pas une page, hors applicatif.
 * Deux en-tetes CSP sur la meme reponse s'appliqueraient tous les deux : un
 * test verifie qu'un chemin ne recoit jamais les deux politiques.
 */
export function sourcePolitiqueStatique(): string {
  const applicatif = `(?!(?:${SEGMENTS_APPLICATIFS.join('|')})(?:/|$))`
  return `/(${applicatif}(?:api(?:/.*)?|_next(?:/.*)?|opengraph-image|twitter-image|.*\\.\\w+|(?:${alternativePrerendues()})?))`
}

/** Le chemin est-il sous l'applicatif, agence ou porteur de lien ? */
export function estCheminApplicatif(chemin: string): boolean {
  return SEGMENTS_APPLICATIFS.some(
    (segment) => chemin === `/${segment}` || chemin.startsWith(`/${segment}/`),
  )
}

/**
 * Ce que les deux politiques ont en commun.
 *
 * Les styles, en trois directives. Une feuille de style ne vient que de nos
 * fichiers (`style-src-elem`) : un bloc `<style>` injecte, celui qui sait
 * lire une page a coups de selecteurs, est refuse. Les attributs `style=`
 * restent admis (`style-src-attr`) : le site en pose pour ses inclinaisons et
 * ses retards d'animation, `next/image` en pose sur chaque image, et un
 * attribut ne porte ni selecteur ni regle. `style-src` reste pour les
 * navigateurs qui ne connaissent pas les deux autres : ceux qui les
 * connaissent l'ignorent.
 *
 * En developpement, Next injecte ses styles a chaud dans des blocs `<style>` :
 * la restriction ne vaut qu'en production.
 *
 * `frame-ancestors 'none'` redit `X-Frame-Options: DENY` dans le vocabulaire
 * moderne : aucun tiers n'encadre une page Cloison, base d'une superposition
 * sur un bouton de signature.
 *
 * `report-uri` pour les navigateurs d'hier, `report-to` pour ceux
 * d'aujourd'hui : le second renvoie au groupe declare par l'en-tete
 * `Reporting-Endpoints`.
 */
function commun(production: boolean, stylesAdmis: readonly string[]): string[] {
  return [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    ...(production
      ? [`style-src-elem ${["'self'", ...stylesAdmis].join(' ')}`, "style-src-attr 'unsafe-inline'"]
      : []),
    // `blob:` et `data:` : la reduction d'une photo dans le navigateur, avant
    // depot, et les icones dessinees en ligne.
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // Les actions serveur, la mesure d'audience, rien d'autre. En
    // developpement, le rechargement a chaud passe par une WebSocket.
    production ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    ...(production ? ['upgrade-insecure-requests'] : []),
    `report-uri ${CHEMIN_RAPPORTS_CSP}`,
    `report-to ${GROUPE_RAPPORTS_CSP}`,
  ]
}

/** Les empreintes des blocs en ligne des pages prerendues, relevees au build. */
export type EmpreintesEnLigne = { scripts: readonly string[]; styles: readonly string[] }

const EMPREINTE = /^sha256-[A-Za-z0-9+/]{43}=$/

/**
 * Lit une liste d'empreintes separees par des espaces, telle que le script de
 * build la passe en variable d'environnement. Une valeur mal formee leve : elle
 * finirait sinon telle quelle dans un en-tete.
 */
export function lireEmpreintes(valeur: string | undefined): string[] {
  const empreintes = (valeur ?? '').split(/\s+/).filter(Boolean)
  for (const empreinte of empreintes) {
    if (!EMPREINTE.test(empreinte)) throw new Error('Empreinte CSP invalide.')
  }
  return empreintes
}

/**
 * La politique des pages prerendues.
 *
 * Avec des empreintes, seuls nos fichiers et les scripts en ligne releves au
 * build s'executent. Sans empreintes, en developpement et pendant la premiere
 * passe du build qui sert justement a les relever, `'unsafe-inline'` reste :
 * `scripts/construire.mjs` refuse de finir sur cette forme.
 *
 * `form-action 'self'` : les formulaires du site public ne soumettent qu'a
 * nous. Le paiement, qui redirige vers Stripe, vit dans l'applicatif.
 */
export function politiqueStatique(
  production = process.env.NODE_ENV === 'production',
  empreintes: EmpreintesEnLigne = { scripts: [], styles: [] },
): string {
  for (const empreinte of [...empreintes.scripts, ...empreintes.styles]) {
    if (!EMPREINTE.test(empreinte)) throw new Error('Empreinte CSP invalide.')
  }
  const scripts =
    production && empreintes.scripts.length > 0
      ? ["'self'", ...empreintes.scripts.map((e) => `'${e}'`)]
      : ["'self'", "'unsafe-inline'"]
  return [
    ...commun(
      production,
      empreintes.styles.map((e) => `'${e}'`),
    ),
    production
      ? `script-src ${scripts.join(' ')}`
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com",
    "form-action 'self'",
  ].join('; ')
}

/**
 * La politique des pages rendues a chaque requete, pour un nonce donne.
 *
 * `'strict-dynamic'` : un script qui porte le nonce peut en charger d'autres,
 * et ceux-la heritent de la confiance. C'est ce qui laisse passer la mesure
 * d'audience, inseree par un script deja autorise, sans avoir a nommer son
 * hote. Les navigateurs qui le comprennent ignorent alors `'self'`, garde
 * pour les autres.
 *
 * Le nonce vaut aussi pour un bloc `<style>` que Next poserait lui-meme.
 *
 * `form-action` admet Stripe : le reglement du locataire est un formulaire
 * dont l'action serveur repond par une redirection vers la page de paiement,
 * et Chrome applique `form-action` a cette redirection.
 */
export function politiqueAvecNonce(
  nonce: string,
  production = process.env.NODE_ENV === 'production',
): string {
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(nonce)) {
    throw new Error('Nonce CSP invalide : il doit etre du base64 d au moins seize caracteres.')
  }
  return [
    ...commun(production, [`'nonce-${nonce}'`]),
    production
      ? `script-src 'nonce-${nonce}' 'strict-dynamic' 'self'`
      : `script-src 'nonce-${nonce}' 'strict-dynamic' 'self' 'unsafe-eval' https://va.vercel-scripts.com`,
    "form-action 'self' https://checkout.stripe.com",
  ].join('; ')
}

/**
 * Un nonce neuf, seize octets tires au hasard, en base64.
 *
 * Web Crypto garde le generateur utilisable dans le proxy Node.js comme au build.
 */
export function nouveauNonce(): string {
  const octets = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...octets))
}
