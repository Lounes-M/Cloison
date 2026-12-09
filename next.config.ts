import type { NextConfig } from 'next'

import {
  enteteReportingEndpoints,
  lireEmpreintes,
  politiqueStatique,
  sourcePolitiqueStatique,
} from './lib/securite/csp'

/**
 * En-tetes de securite appliques a toutes les reponses.
 *
 * La Content-Security-Policy n'est pas ici mais juste en dessous, parce
 * qu'elle a deux formes : celle du site public, statique, declaree dans ce
 * fichier, et celle de l'applicatif, avec un nonce par requete, posee par le
 * proxy. Le raisonnement est dans `lib/securite/csp.ts`.
 */
const securityHeaders = [
  {
    // Deux ans, sous-domaines inclus : a n'activer qu'une fois le domaine
    // definitivement en HTTPS, la directive etant difficile a revenir dessus.
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    // Empeche le navigateur de deviner un type MIME : vecteur classique quand
    // le site servira des pieces televersees.
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    // Aucun tiers ne doit pouvoir encadrer une page Cloison : c'est la base
    // d'une attaque par superposition sur un bouton de signature.
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    // Rien de tout cela n'est utilise ; le declarer evite qu'une dependance le
    // demande un jour sans qu'on s'en apercoive.
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  },
  {
    // Isole l'origine des fenetres ouvertes depuis le site.
    key: 'Cross-Origin-Opener-Policy',
    value: 'same-origin',
  },
  {
    // Ou le navigateur envoie les refus de la Content-Security-Policy : le
    // groupe que ses directives `report-to` nomment.
    key: 'Reporting-Endpoints',
    value: enteteReportingEndpoints(),
  },
]

/**
 * Les empreintes des scripts et des styles en ligne des pages prerendues.
 *
 * Elles ne peuvent etre connues qu'une fois le HTML produit : le build tourne
 * donc deux fois (`scripts/construire.mjs`). La premiere passe les releve, la
 * seconde les recoit ici, avec l'identifiant de build de la premiere pour que
 * le HTML, donc les empreintes, soit le meme. Hors de ce script, les deux
 * variables sont absentes et rien ne change.
 */
const empreintesEnLigne = {
  scripts: lireEmpreintes(process.env.CSP_EMPREINTES_SCRIPTS),
  styles: lireEmpreintes(process.env.CSP_EMPREINTES_STYLES),
}
const identifiantDeBuild = process.env.CSP_IDENTIFIANT_BUILD?.trim()

/**
 * URL publique du site, resolue une seule fois au build et exposee a tout le
 * code via `NEXT_PUBLIC_SITE_URL` (cote serveur comme cote client).
 *
 * Ordre de priorite :
 *
 * 1. `NEXT_PUBLIC_SITE_URL` si tu la renseignes toi-meme : elle gagne toujours.
 * 2. `VERCEL_PROJECT_PRODUCTION_URL`, posee par Vercel : le domaine de
 *    production le plus court. C'est le `.vercel.app` tant qu'aucun domaine
 *    personnalise n'est rattache, puis le domaine personnalise des qu'il l'est.
 *    Elle ne contient pas le protocole, d'ou le `https://` ajoute ici.
 * 3. `localhost` en developpement.
 *
 * Consequence : rien a saisir pour la premiere mise en ligne, et rien a
 * modifier le jour du domaine definitif : un redeploiement suffit.
 */

/**
 * Premiere valeur reellement renseignee.
 *
 * `??` ne suffit pas : il ne se declenche que sur `null` et `undefined`. Une
 * variable creee dans le tableau de bord Vercel puis laissee vide vaut `''`,
 * ce qui l'emporterait sur toutes les sources suivantes et produirait une URL
 * invalide. Une variable vide vaut absente.
 */
function premiereRenseignee(...valeurs: (string | undefined)[]): string | undefined {
  for (const valeur of valeurs) {
    const propre = valeur?.trim()
    if (propre) return propre
  }
  return undefined
}

/** Accepte `cloison.immo` comme `https://cloison.immo`, et retire la barre finale. */
function normaliseUrl(valeur: string): string {
  const avecProtocole = /^https?:\/\//i.test(valeur) ? valeur : `https://${valeur}`
  return avecProtocole.replace(/\/+$/, '')
}

const domaineVercel = premiereRenseignee(process.env.VERCEL_PROJECT_PRODUCTION_URL)

const siteUrl = normaliseUrl(
  premiereRenseignee(process.env.NEXT_PUBLIC_SITE_URL, domaineVercel) ?? 'http://localhost:3000',
)

// Echoue ici, avec un message qui dit quoi faire, plutot que quinze lignes plus
// loin sur le `new URL()` des metadonnees.
try {
  new URL(siteUrl)
} catch {
  throw new Error(
    `URL du site invalide : ${JSON.stringify(siteUrl)}. ` +
      `Verifie NEXT_PUBLIC_SITE_URL dans les variables d'environnement : soit une URL ` +
      `complete (https://cloison.immo), soit supprime-la entierement pour laisser Vercel ` +
      `fournir le domaine de production.`,
  )
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,

  // `null` laisse Next tirer le sien : voir `empreintesEnLigne` plus haut.
  generateBuildId: () => identifiantDeBuild || null,

  // `@napi-rs/canvas` charge un binaire natif (`.node`) que Turbopack ne sait
  // pas emballer, et `pdfjs-dist` va chercher ses polices sur disque a cote de
  // lui. Les deux restent des modules externes, charges depuis `node_modules`
  // a l'execution, comme le fait Node. Sans cette ligne, le build echoue sur la
  // route qui les importe (« non-ecmascript placeable asset »).
  serverExternalPackages: ['@napi-rs/canvas', 'pdfjs-dist'],

  // Les photos du site public partent en AVIF quand le navigateur le lit,
  // sinon en WebP : a qualite egale, un tiers de poids en moins que le WebP
  // seul. Une image transformee est gardee un mois : les fichiers de
  // `public/accueil/` changent de nom quand ils changent de contenu.
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },

  // Le processus documentaire charge ses modules sur disque, hors du bundle.
  // Les traces doivent transporter ses sources, polices et binaires natifs.
  // Inclure toutes les routes couvre aussi les actions serveur du garant.
  outputFileTracingIncludes: {
    '/*': [
      './workers/**',
      './lib/signature/position.ts',
      './node_modules/pdfjs-dist/**',
      './node_modules/pdf-lib/**',
      './node_modules/@pdf-lib/**',
      './node_modules/pako/**',
      './node_modules/tslib/**',
      './node_modules/@napi-rs/canvas*/**',
      './node_modules/zxing-wasm/**',
    ],
  },

  experimental: {
    // La page 404 globale (`app/global-not-found.tsx`). Le site a un layout
    // racine par groupe de routes, pour que `<html lang>` dise la langue de
    // chaque page : il n'y a donc plus de layout unique ou poser une 404
    // commune. C'est la convention que Next prevoit pour ce cas ; elle est
    // encore experimentale, et la recette navigateur visite cette page a
    // chaque execution.
    globalNotFound: true,
    serverActions: {
      // Le depot d'une piece passe par une action serveur, parce que le
      // chiffrement impose de passer par nous. Next borne le corps a 1 Mo par
      // defaut ; on monte a la borne de Vercel, 4,5 Mo, que rien ne depasse de
      // toute facon. La borne pratique par fichier, 4 Mo, vit dans
      // `lib/garant/validation.ts`, et la borne haute, 20 Mo, dans la base.
      bodySizeLimit: '4.5mb',
    },
  },

  // ATTENTION : tout ce qui est declare ici est substitue par sa valeur au
  // build, y compris dans le bundle envoye au navigateur des qu'un composant
  // client le reference. Ce bloc n'accueille que des valeurs publiques :
  // l'URL du site en est une, le visiteur est deja dessus. Une cle d'API, un
  // jeton ou un secret de signature n'ont rien a y faire : ils se lisent
  // uniquement cote serveur, via `process.env`, sans prefixe `NEXT_PUBLIC_`
  // et sans passer par ici.
  env: {
    NEXT_PUBLIC_SITE_URL: siteUrl,
  },

  /**
   * L'ancien domaine de production, `cloison.vercel.app`, renvoie vers le vrai.
   *
   * Vercel ne redirige pas de lui-meme le domaine qu'il attribue au projet :
   * sans cette regle, deux hotes serviraient le meme site, et les moteurs
   * comme les liens deja partages se disperseraient. Seul cet hote exact est
   * redirige : les previews vivent sur d'autres sous-domaines et doivent
   * rester consultables telles quelles.
   *
   * Rien tant qu'aucun domaine personnalise n'est rattache : rediriger l'hote
   * de production vers lui-meme serait une boucle.
   */
  async redirects() {
    const hoteDeProduction = new URL(siteUrl).host
    const ancienHote = 'cloison.vercel.app'
    if (hoteDeProduction === ancienHote || hoteDeProduction.startsWith('localhost')) return []
    return [
      {
        source: '/:path*',
        has: [{ type: 'host' as const, value: ancienHote }],
        destination: `${siteUrl}/:path*`,
        permanent: true,
      },
    ]
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // Les pages prerendues et ce qui n'est pas une page : tout le reste
        // recoit sa politique, avec nonce, du proxy. Deux en-tetes CSP sur la
        // meme reponse s'appliqueraient tous les deux. Voir
        // `lib/securite/csp.ts`.
        source: sourcePolitiqueStatique(),
        headers: [
          {
            key: 'Content-Security-Policy',
            value: politiqueStatique(process.env.NODE_ENV === 'production', empreintesEnLigne),
          },
        ],
      },
    ]
  },
}

export default nextConfig
