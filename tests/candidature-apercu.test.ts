import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({ rpc: h.rpc }) }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('introuvable')
  },
}))

import { renderToStaticMarkup } from 'react-dom/server'

import PageAnglaise from '@/app/(marketing-en)/en/candidater/[code]/page'
import PageFrancaise, { generateMetadata } from '@/app/(marketing)/candidater/[code]/page'
import { PageCandidater } from '@/components/pages/PageCandidater'

const CODE = 'c'.repeat(32)
const avec = (code: string) => generateMetadata({ params: Promise.resolve({ code }) })

beforeEach(() => {
  h.rpc.mockReset()
})

test('l apercu partage nomme le bien et l agence, sans indexation', async () => {
  h.rpc.mockResolvedValue({
    data: [{ libelle: 'T2 Gerland', loyer_cents: 78000, agence: 'Logis Lyon' }],
    error: null,
  })
  const meta = await avec(CODE)
  expect(meta.title).toBe('T2 Gerland, avec Logis Lyon')
  expect(meta.openGraph?.title).toBe('T2 Gerland, avec Logis Lyon')
  expect(String(meta.description)).toContain('Logis Lyon')
  expect(meta.robots).toEqual({ index: false, follow: false })
  expect(h.rpc).toHaveBeenCalledWith('logement_par_code', { le_code: CODE })
})

test('un code invalide ou ferme repond introuvable', async () => {
  await expect(
    PageCandidater({ params: Promise.resolve({ code: 'pas-un-code' }), langue: 'fr' }),
  ).rejects.toThrow('introuvable')
  h.rpc.mockResolvedValue({ data: [], error: null })
  await expect(
    PageCandidater({ params: Promise.resolve({ code: 'a'.repeat(32) }), langue: 'fr' }),
  ).rejects.toThrow('introuvable')
})

test('un lien ferme ou mal forme ne dit rien du bien', async () => {
  h.rpc.mockResolvedValue({ data: [], error: null })
  expect((await avec(CODE)).title).toBe('Ce lien ne fonctionne plus')
  h.rpc.mockClear()
  expect((await avec('pas-un-code')).openGraph).toBeUndefined()
  expect(h.rpc).not.toHaveBeenCalled()
})

test('les deux pages passent la requete a la page commune, chacune dans sa langue', () => {
  const params = Promise.resolve({ code: CODE })
  const searchParams = Promise.resolve({ via: 'fiche' })
  for (const [Page, langue] of [
    [PageFrancaise, 'fr'],
    [PageAnglaise, 'en'],
  ] as const) {
    const element = Page({ params, searchParams })
    expect(element.type).toBe(PageCandidater)
    expect(element.props).toEqual({ langue, params, searchParams })
  }
})

test('la page d un lien scanne transmet son origine au formulaire, et elle seule', async () => {
  const logement = { libelle: 'T2 Gerland', loyer_cents: 78000, agence: 'Logis Lyon' }
  h.rpc.mockResolvedValue({ data: [logement], error: null })
  const rendre = async (
    langue: 'fr' | 'en',
    requete?: Record<string, string | string[] | undefined>,
  ) =>
    renderToStaticMarkup(
      await PageCandidater({
        params: Promise.resolve({ code: CODE }),
        searchParams: requete && Promise.resolve(requete),
        langue,
      }),
    )
  const origine = '<input type="hidden" name="origine" value="fiche"/>'
  const code = `<input type="hidden" name="candidature" value="${CODE}"/>`

  for (const langue of ['fr', 'en'] as const) {
    const marquee = await rendre(langue, { via: 'fiche' })
    expect(marquee).toContain(code)
    expect(marquee).toContain(origine)
    // Le lien colle dans une annonce, une marque inconnue ou repetee, ou pas de
    // requete du tout comme dans les essais d'avant : pas de champ.
    for (const requete of [
      undefined,
      {},
      { via: 'autre' },
      { via: ['fiche', 'fiche'] },
      { VIA: 'fiche' },
    ]) {
      const nue = await rendre(langue, requete)
      expect(nue, JSON.stringify(requete)).toContain(code)
      expect(nue, JSON.stringify(requete)).not.toContain('name="origine"')
    }
  }
  // La marque ne change rien a ce que la page lit en base.
  expect(new Set(h.rpc.mock.calls.map((a) => JSON.stringify(a)))).toEqual(
    new Set([JSON.stringify(['logement_par_code', { le_code: CODE }])]),
  )
})
