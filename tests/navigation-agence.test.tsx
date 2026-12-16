import { createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'
import type * as Navigation from 'next/navigation'

const h = vi.hoisted(() => ({ cookies: vi.fn(), chemin: '/espace' }))
vi.mock('next/server', () => ({ connection: async () => {} }))
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: h.cookies }) }))
// La police du document passe par un chargeur de Next, absent ici.
vi.mock('@/app/fonts', () => ({ fontVariables: '' }))
vi.mock('@/lib/agences/action-securite', () => ({ seDeconnecter: vi.fn() }))
vi.mock('@/lib/env', () => ({
  env: { emailSupport: null, supabaseUrl: 'https://fixture.supabase.co' },
}))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof Navigation>()),
  usePathname: () => h.chemin,
}))

import { deplier } from './doublures/deplier'
import LayoutAgence from '@/app/(agence)/layout'
import { CadreEspace } from '@/components/layout/CadreEspace'
import { DocumentRacine } from '@/components/layout/DocumentRacine'
import { NavigationAgence, type LienAgence } from '@/components/layout/NavigationAgence'
import { cautionnements } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'

type Proprietes = Parameters<typeof NavigationAgence>[0]

/** La navigation que le cadre de l'espace rend reellement a une session agence. */
async function navigationRendue(): Promise<Proprietes> {
  h.cookies.mockReturnValue([{ name: 'sb-fixture-auth-token.0', value: 'session-fictive' }])
  const rendu = await deplier(
    await LayoutAgence({ children: createElement('p', null, 'Espace fictif') }),
    [DocumentRacine, CadreEspace],
  )
  const trouver = (noeud: ReactNode): Proprietes | null => {
    if (Array.isArray(noeud)) {
      for (const n of noeud) {
        const t = trouver(n)
        if (t) return t
      }
      return null
    }
    if (!isValidElement<{ children?: ReactNode }>(noeud)) return null
    if (noeud.type === NavigationAgence) return noeud.props as Proprietes
    return trouver(noeud.props.children)
  }
  const proprietes = trouver(rendu)
  if (!proprietes) throw new Error('Navigation absente du cadre')
  return proprietes
}

/** Les entrees allumees de la rangee, pour une page donnee. */
function allumees(proprietes: Proprietes, chemin: string): string[] {
  h.chemin = chemin
  const html = renderToStaticMarkup(
    createElement(NavigationAgence, { ...proprietes, langue: null, sortie: null }),
  )
  // La rangee d'ordinateur, sans le menu replie qui la repete.
  const rangee = html.slice(0, html.indexOf('nav-agence-outils'))
  return [...rangee.matchAll(/<a aria-current="page"[^>]*href="([^"]+)"/g)].map((m) => m[1]!)
}

const ACTE = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  vi.resetAllMocks()
  h.chemin = '/espace'
})

test('le registre des cautionnements a son entree, sous un libelle court', async () => {
  const { liens } = await navigationRendue()
  const entree = liens.find((l: LienAgence) => l.href === '/espace/cautionnements')
  expect(entree?.libelle).toBe(cautionnements.lien)
  // Les archives n'ont plus d'entree a elles : on y vient depuis le registre.
  expect(liens.map((l: LienAgence) => l.href)).not.toContain('/espace/archives')
  // Mesure en navigateur : au-dela de la longueur d'« Archives », que ce
  // libelle remplace, l'en-tete de l'espace passe sur deux lignes des 1 440 px.
  for (const libelle of [cautionnements.lien, cautionnementsEn.lien])
    expect(libelle.length).toBeLessThanOrEqual('Archives'.length)
})

test.each([
  ['le registre', '/espace/cautionnements', '/espace/cautionnements'],
  ['les archives', '/espace/archives', '/espace/cautionnements'],
  ['le suivi d un acte', `/espace/actes/${ACTE}`, '/espace/cautionnements'],
  ['le renouvellement', `/espace/actes/${ACTE}/renouveler`, '/espace/cautionnements'],
  [
    'la preparation d un acte, encore dans son dossier',
    `/espace/dossiers/${ACTE}/signature`,
    '/espace',
  ],
  ['les reglements', '/espace/facturation', '/espace/facturation'],
])('%s allume une seule entree', async (_cas, chemin, attendue) => {
  expect(allumees(await navigationRendue(), chemin)).toEqual([attendue])
})
