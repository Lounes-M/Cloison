import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  CHEMIN_RAPPORTS_CSP,
  PAGES_PRERENDUES,
  SEGMENTS_APPLICATIFS,
  enteteReportingEndpoints,
  estCheminApplicatif,
  motifProxyReste,
  nouveauNonce,
  politiqueAvecNonce,
  politiqueHorsPages,
  politiquePrerendue,
  sourceHorsPages,
} from '@/lib/securite/csp'

/**
 * La Content-Security-Policy.
 *
 * Ce qui se teste ici n'est pas qu'une politique existe, mais qu'elle
 * interdit ce qu'elle doit interdire, et que chaque page recoive une
 * politique et une seule : celle a empreintes si elle est prerendue, celle a
 * nonce sinon.
 */

const racine = join(import.meta.dirname, '..')

function directives(politique: string): Map<string, string> {
  return new Map(
    politique.split(';').map((d) => {
      const [nom, ...valeurs] = d.trim().split(/\s+/)
      return [nom!, valeurs.join(' ')]
    }),
  )
}

describe('la politique de l applicatif', () => {
  const nonce = nouveauNonce()
  const d = directives(politiqueAvecNonce(nonce, true))

  test('un script sans nonce ne s execute pas', () => {
    const scripts = d.get('script-src')!
    expect(scripts).toContain(`'nonce-${nonce}'`)
    expect(scripts).toContain(`'strict-dynamic'`)
    expect(scripts).not.toContain(`'unsafe-inline'`)
    expect(scripts).not.toContain(`'unsafe-eval'`)
  })

  test('aucun tiers n encadre une page, et rien ne s y encadre', () => {
    expect(d.get('frame-ancestors')).toBe(`'none'`)
    expect(d.get('frame-src')).toBe(`'none'`)
    expect(d.get('object-src')).toBe(`'none'`)
    expect(d.get('base-uri')).toBe(`'self'`)
  })

  test('les formulaires ne soumettent qu a nous, et au paiement', () => {
    expect(d.get('form-action')).toBe(`'self' https://checkout.stripe.com`)
  })

  test('rien ne part vers un autre hote', () => {
    expect(d.get('connect-src')).toBe(`'self'`)
    expect(d.get('default-src')).toBe(`'self'`)
    expect(d.get('upgrade-insecure-requests')).toBe('')
  })

  test('un bloc de style ne vient que de nos fichiers ou porte le nonce', () => {
    expect(d.get('style-src-elem')).toBe(`'self' 'nonce-${nonce}'`)
    expect(d.get('style-src-attr')).toBe(`'unsafe-inline'`)
  })

  test('les refus sont remontes a notre route', () => {
    expect(d.get('report-uri')).toBe(CHEMIN_RAPPORTS_CSP)
    expect(d.get('report-to')).toBe('csp')
    expect(enteteReportingEndpoints()).toBe(`csp="${CHEMIN_RAPPORTS_CSP}"`)
  })

  test('un nonce trop court ou mal forme est refuse', () => {
    for (const mauvais of ['', 'court', "abc'; script-src *", 'a'.repeat(15)]) {
      expect(() => politiqueAvecNonce(mauvais, true)).toThrow('Nonce CSP invalide')
    }
  })

  test('deux nonces ne se repetent pas', () => {
    const tires = new Set(Array.from({ length: 200 }, () => nouveauNonce()))
    expect(tires.size).toBe(200)
    for (const n of tires) expect(n).toMatch(/^[A-Za-z0-9+/=]{16,}$/)
  })
})

describe('la politique des pages prerendues', () => {
  const script = 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
  const style = 'sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='
  const d = directives(politiquePrerendue(true, { scripts: [script], styles: [style] }))

  test('seuls nos fichiers et les scripts releves au build s executent', () => {
    expect(d.get('script-src')).toBe(`'self' '${script}'`)
    expect(d.get('script-src')).not.toContain(`'unsafe-inline'`)
    expect(d.get('script-src')).not.toContain(`'unsafe-eval'`)
  })

  test('un bloc de style injecte est refuse, un attribut reste admis', () => {
    expect(d.get('style-src-elem')).toBe(`'self' '${style}'`)
    expect(d.get('style-src-elem')).not.toContain(`'unsafe-inline'`)
    expect(d.get('style-src-attr')).toBe(`'unsafe-inline'`)
  })

  test('sans empreintes, la valeur provisoire du build garde les scripts en ligne', () => {
    expect(directives(politiquePrerendue(true)).get('script-src')).toBe(`'self' 'unsafe-inline'`)
  })

  test('ce qui n est pas une page n admet aucun script en ligne', () => {
    const hors = directives(politiqueHorsPages(true))
    expect(hors.get('script-src')).toBe(`'self'`)
    expect(hors.get('style-src-elem')).toBe(`'self'`)
  })

  test('une empreinte mal formee n atteint jamais l en-tete', () => {
    for (const mauvaise of ["sha256-abc'; script-src *", 'sha1-abc', `${script};`]) {
      expect(() => politiquePrerendue(true, { scripts: [mauvaise], styles: [] })).toThrow()
      expect(() => politiquePrerendue(true, { scripts: [], styles: [mauvaise] })).toThrow()
    }
  })

  test('elle interdit la meme chose que l applicatif pour le reste', () => {
    expect(d.get('frame-ancestors')).toBe(`'none'`)
    expect(d.get('object-src')).toBe(`'none'`)
    expect(d.get('connect-src')).toBe(`'self'`)
    expect(d.get('form-action')).toBe(`'self'`)
    expect(d.get('report-uri')).toBe(CHEMIN_RAPPORTS_CSP)
    expect(d.get('report-to')).toBe('csp')
  })

  test('en developpement seulement, le rechargement a chaud passe', () => {
    const dev = directives(politiquePrerendue(false, { scripts: [script], styles: [] }))
    expect(dev.get('script-src')).toContain(`'unsafe-eval'`)
    expect(dev.get('script-src')).toContain(`'unsafe-inline'`)
    expect(dev.get('connect-src')).toContain('ws:')
    expect(dev.has('upgrade-insecure-requests')).toBe(false)
    expect(dev.has('style-src-elem')).toBe(false)
  })
})

describe('chaque chemin recoit une politique et une seule', () => {
  /** Les segments d'URL de premier niveau sous les groupes applicatifs. */
  function segmentsSurLeDisque(): string[] {
    return ['(agence)', '(porteur)']
      .flatMap((groupe) =>
        readdirSync(join(racine, 'app', groupe), { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name),
      )
      .sort()
  }

  /** Le `matcher` du proxy, tel que Next le lit : ecrit en clair. */
  function motifsDuProxy(): string[] {
    const source = readFileSync(join(racine, 'proxy.ts'), 'utf8')
    const bloc = /matcher:\s*\[([^\]]*)\]/.exec(source)
    expect(bloc, 'le matcher du proxy doit etre un tableau litteral').not.toBeNull()
    // `\\.` dans le source est `\.` dans la chaine que Next recoit.
    return [...bloc![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!.replaceAll('\\\\', '\\'))
  }

  /** Le proxy traite-t-il ce chemin ? Les motifs, lus comme Next les lit. */
  function sousLeProxy(chemin: string): boolean {
    return motifsDuProxy().some((motif) =>
      motif.endsWith('/:path*')
        ? chemin === motif.slice(0, -'/:path*'.length) ||
          chemin.startsWith(motif.slice(0, -':path*'.length))
        : new RegExp(`^${motif}$`).test(chemin),
    )
  }

  /** La configuration pose-t-elle une politique statique sur ce chemin ? */
  const horsPages = new RegExp(`^${sourceHorsPages()}$`)
  const statique = {
    test: (chemin: string) =>
      (PAGES_PRERENDUES as readonly string[]).includes(chemin) || horsPages.test(chemin),
  }

  test('la liste, le proxy et les dossiers disent la meme chose', () => {
    const attendus = [...SEGMENTS_APPLICATIFS].sort()
    const motifs = motifsDuProxy()
    const segments = motifs
      .filter((motif) => motif.endsWith('/:path*'))
      .map((motif) => motif.slice(1, motif.indexOf('/:path*')))
      .sort()
    expect(segmentsSurLeDisque()).toEqual(attendus)
    expect(segments).toEqual(attendus)
    expect(motifs.filter((motif) => !motif.endsWith('/:path*'))).toEqual([motifProxyReste()])
  })

  test('la configuration declare une regle par page prerendue, et une pour le reste', () => {
    const config = readFileSync(join(racine, 'next.config.ts'), 'utf8')
    expect(config).toContain('source: sourceHorsPages()')
    expect(config).toContain('...PAGES_PRERENDUES.map((page) => ({')
    for (const page of PAGES_PRERENDUES) expect(horsPages.test(page), page).toBe(false)
  })

  test('le build remplace la valeur provisoire par les empreintes', () => {
    const paquet = JSON.parse(readFileSync(join(racine, 'package.json'), 'utf8'))
    expect(paquet.scripts.build).toContain('next build && node scripts/empreintes-csp.mjs')
  })

  test('une page prerendue recoit les empreintes, jamais le nonce', () => {
    for (const page of PAGES_PRERENDUES) {
      expect(statique.test(page), page).toBe(true)
      expect(sousLeProxy(page), page).toBe(false)
    }
  })

  test('une page rendue a la requete recoit le nonce, jamais les empreintes', () => {
    const dynamiques = [
      ...SEGMENTS_APPLICATIFS.flatMap((s) => [`/${s}`, `/${s}/quelque-chose`, `/${s}/a.b.c`]),
      '/demarrer',
      '/en/demarrer',
      '/candidater/ABC123',
      '/en/candidater/ABC123',
      '/en/connexion',
      '/nulle-part',
      '/en/nulle-part',
      '/agences/nulle-part',
      '/garanties',
      '/lienvers',
      '/apis',
    ]
    for (const chemin of dynamiques) {
      expect(sousLeProxy(chemin), chemin).toBe(true)
      expect(statique.test(chemin), chemin).toBe(false)
    }
  })

  test('ce qui n est pas une page garde la politique statique, sans proxy', () => {
    for (const chemin of [
      '/api/securite/csp',
      '/api/paiement/webhook',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/accueil/photo.jpg',
      '/favicon.ico',
      '/robots.txt',
      '/sitemap.xml',
      '/manifest.webmanifest',
      '/opengraph-image',
      '/twitter-image',
    ]) {
      expect(statique.test(chemin), chemin).toBe(true)
      expect(sousLeProxy(chemin), chemin).toBe(false)
    }
  })

  test('seul l applicatif est ecarte des moteurs de recherche', () => {
    for (const segment of SEGMENTS_APPLICATIFS) {
      expect(estCheminApplicatif(`/${segment}`)).toBe(true)
      expect(estCheminApplicatif(`/${segment}/suite`)).toBe(true)
    }
    for (const publique of ['/', '/demarrer', '/candidater/ABC', '/en/connexion', '/lienvers']) {
      expect(estCheminApplicatif(publique), publique).toBe(false)
    }
  })
})
