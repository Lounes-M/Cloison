import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { POST } from '@/app/api/securite/csp/route'
import {
  LIGNES_PAR_MINUTE,
  PLAFOND_CORPS_RAPPORT,
  admettreLigne,
  extraireRapports,
  reinitialiserPlafond,
} from '@/lib/securite/rapports-csp'

/**
 * La route qui recoit les refus de la Content-Security-Policy.
 *
 * Elle est ouverte a tous, puisque c'est un navigateur sans session qui y
 * poste. Ce qui se teste : rien de ce qui designe une personne ou un dossier
 * n'atteint le journal, et ni la taille d'un envoi ni leur nombre ne le font
 * grossir.
 */

const jeton = 'eyJhbGciOiJIUzI1NiJ9.SECRET-DU-PORTEUR.signature'

function ancien(champs: Record<string, unknown>): string {
  return JSON.stringify({ 'csp-report': champs })
}

function requete(corps: string, type = 'application/csp-report', entetes = {}): Request {
  return new Request('https://cloison.immo/api/securite/csp', {
    method: 'POST',
    headers: { 'content-type': type, ...entetes },
    body: corps,
  })
}

describe('la reduction d un rapport', () => {
  test('le jeton d un lien, l extrait et les parametres ne sont pas gardes', () => {
    const rapports = extraireRapports(
      ancien({
        'document-uri': `https://cloison.immo/lien/${jeton}?retour=secret`,
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://mechant.example/vol.js?victime=marie@exemple.fr',
        'source-file': `https://cloison.immo/lien/${jeton}`,
        'script-sample': 'alert("Marie Dupont")',
        'line-number': 12,
        referrer: 'https://cloison.immo/espace/dossiers/42',
      }),
    )
    expect(rapports).toEqual([
      {
        directive: 'script-src-elem',
        bloque: 'https://mechant.example',
        page: '/lien',
        source: 'page',
        ligne: 12,
        mode: 'enforce',
      },
    ])
    const ecrit = JSON.stringify(rapports)
    for (const interdit of ['SECRET', 'Marie', 'marie', 'retour', 'dossiers', 'vol.js']) {
      expect(ecrit).not.toContain(interdit)
    }
  })

  test('une page prerendue et un fichier de build gardent leur nom', () => {
    expect(
      extraireRapports(
        ancien({
          'document-uri': 'https://cloison.immo/en/agences',
          'violated-directive': "style-src-elem 'self'",
          'blocked-uri': 'inline',
          'source-file': 'https://cloison.immo/_next/static/chunks/abc-123.js',
          disposition: 'report',
        }),
      ),
    ).toEqual([
      {
        directive: 'style-src-elem',
        bloque: 'inline',
        page: '/en/agences',
        source: '/_next/static/chunks/abc-123.js',
        ligne: null,
        mode: 'report',
      },
    ])
  })

  test('une adresse inconnue devient autre, une directive inventee aussi', () => {
    const [rapport] = extraireRapports(
      ancien({
        'document-uri': 'https://cloison.immo/n-importe-quoi/prive',
        'effective-directive': 'ligne\ninjectee [csp] fausse',
        'blocked-uri': 'pas une adresse',
        'line-number': '12; drop',
      }),
    )!
    expect(rapport).toEqual({
      directive: 'autre',
      bloque: 'autre',
      page: 'autre',
      source: '',
      ligne: null,
      mode: 'enforce',
    })
  })

  test('la famille de page se lit sous l anglais aussi', () => {
    const page = (adresse: string) =>
      extraireRapports(ancien({ 'document-uri': adresse, 'blocked-uri': 'eval' }))![0]!.page
    expect(page('https://cloison.immo/')).toBe('/')
    expect(page('https://cloison.immo/en/demarrer')).toBe('/en/demarrer')
    expect(page('https://cloison.immo/en/candidater/ABC123')).toBe('/en/candidater')
    expect(page('https://cloison.immo/espace/dossiers/42/acte')).toBe('/espace')
    expect(page('https://cloison.immo/en/inconnu')).toBe('/en')
  })

  test('le refus d une extension du navigateur n est pas le notre', () => {
    for (const adresse of ['chrome-extension://abcdef/injecte.js', 'moz-extension://abc/x.js']) {
      expect(extraireRapports(ancien({ 'blocked-uri': adresse }))).toEqual([])
      expect(extraireRapports(ancien({ 'blocked-uri': 'inline', 'source-file': adresse }))).toEqual(
        [],
      )
    }
  })

  test('l API Reporting groupe les rapports, et seuls ceux de la CSP sont lus', () => {
    const rapports = extraireRapports(
      JSON.stringify([
        {
          type: 'csp-violation',
          url: 'https://cloison.immo/garant',
          body: {
            documentURL: `https://cloison.immo/garant?jeton=${jeton}`,
            effectiveDirective: 'connect-src',
            blockedURL: 'wss://tiers.example/socket',
            sourceFile: 'https://cdn.example/lib.js?cle=1',
            lineNumber: 3,
            disposition: 'enforce',
          },
        },
        { type: 'deprecation', body: { id: 'x' } },
        { type: 'csp-violation' },
      ]),
    )
    expect(rapports).toEqual([
      {
        directive: 'connect-src',
        bloque: 'wss:',
        page: '/garant',
        source: 'https://cdn.example',
        ligne: 3,
        mode: 'enforce',
      },
    ])
  })

  test('au plus dix rapports par envoi', () => {
    const un = { type: 'csp-violation', body: { blockedURL: 'inline' } }
    expect(extraireRapports(JSON.stringify(Array.from({ length: 50 }, () => un)))).toHaveLength(10)
  })

  test('un corps qui n est pas un rapport est refuse', () => {
    for (const corps of ['', 'pas du json', '42', '"texte"', 'null', '{"autre":1}']) {
      expect(extraireRapports(corps), corps).toBeNull()
    }
  })
})

describe('la route', () => {
  let journal: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    reinitialiserPlafond()
    journal = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    journal.mockRestore()
  })

  test('un rapport est journalise sous sa forme reduite, et rien d autre', async () => {
    const reponse = await POST(
      requete(
        ancien({
          'document-uri': `https://cloison.immo/lien/${jeton}`,
          'effective-directive': 'script-src',
          'blocked-uri': 'inline',
        }),
        'application/csp-report',
        {
          cookie: 'session=secret-de-session',
          'x-forwarded-for': '203.0.113.7',
          'user-agent': 'NavigateurReconnaissable/1.0',
        },
      ),
    )
    expect(reponse.status).toBe(204)
    expect(reponse.headers.get('cache-control')).toBe('no-store')
    expect(journal).toHaveBeenCalledTimes(1)
    const ligne = String(journal.mock.calls[0]![0])
    expect(ligne).toBe('[csp] refus script en ligne, page a nonce')
    for (const interdit of ['SECRET', 'secret-de-session', '203.0.113.7', 'Reconnaissable']) {
      expect(ligne).not.toContain(interdit)
    }
  })

  test('le libelle dit la directive, la nature et la politique, rien de plus', async () => {
    const corps = ancien({
      'document-uri': 'https://cloison.immo/en/agences',
      'effective-directive': 'style-src-elem',
      'blocked-uri': 'https://tiers.example/feuille.css',
    })
    await POST(requete(corps))
    expect(journal.mock.calls[0]).toEqual(['[csp] refus style par adresse, page prerendue'])
  })

  test('l API Reporting est acceptee', async () => {
    const corps = JSON.stringify([{ type: 'csp-violation', body: { blockedURL: 'eval' } }])
    expect((await POST(requete(corps, 'application/reports+json'))).status).toBe(204)
    expect(journal).toHaveBeenCalledTimes(1)
  })

  test('un autre type de corps est refuse sans etre lu', async () => {
    const reponse = await POST(requete(ancien({ 'blocked-uri': 'inline' }), 'text/plain'))
    expect(reponse.status).toBe(415)
    expect(journal).not.toHaveBeenCalled()
  })

  test('un corps trop gros est refuse, annonce ou non', async () => {
    const gros = ancien({
      'blocked-uri': 'inline',
      'script-sample': 'x'.repeat(PLAFOND_CORPS_RAPPORT),
    })
    expect((await POST(requete(gros))).status).toBe(413)
    const flux = new Request('https://cloison.immo/api/securite/csp', {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: new Blob([gros]).stream(),
      duplex: 'half',
    } as RequestInit)
    expect((await POST(flux)).status).toBe(413)
    expect(journal).not.toHaveBeenCalled()
  })

  test('un corps illisible est refuse', async () => {
    expect((await POST(requete('{pas du json'))).status).toBe(400)
    expect(journal).not.toHaveBeenCalled()
  })

  test('le journal ne grossit pas au rythme de qui poste', async () => {
    const corps = ancien({ 'blocked-uri': 'inline' })
    const statuts: number[] = []
    for (let i = 0; i < LIGNES_PAR_MINUTE + 20; i++)
      statuts.push((await POST(requete(corps))).status)
    expect(statuts.filter((s) => s === 204)).toHaveLength(LIGNES_PAR_MINUTE)
    expect(statuts.filter((s) => s === 429)).toHaveLength(20)
    expect(journal).toHaveBeenCalledTimes(LIGNES_PAR_MINUTE)
  })

  test('le plafond se releve a la minute suivante', () => {
    const depart = 1_000_000
    for (let i = 0; i < LIGNES_PAR_MINUTE; i++) expect(admettreLigne(depart + i)).toBe(true)
    expect(admettreLigne(depart + 59_999)).toBe(false)
    expect(admettreLigne(depart + 60_000)).toBe(true)
  })
})
