import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ contexte: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))

import {
  horsGarantiesDeclarees,
  lireCandidatures,
  lireGarantiesDeclarees,
} from '@/lib/agences/candidatures'
import { ouvrirDossierFacilePourLAgence } from '@/lib/agences/ouverture-dossierfacile'
import { HOTE_DOSSIERFACILE } from '@/lib/locataire/dossierfacile'
import { scellerLienDossierFacile } from '@/lib/locataire/scelle-dossierfacile'

/**
 * Ce que l'agence lit de la candidature d'un locataire (0112), et la route par
 * laquelle elle ouvre son DossierFacile. Les lectures sont d'appoint : une
 * panne ne casse aucun ecran. L'ouverture compte, donc elle ne se declenche
 * que d'un clic dans l'espace, et ne suit que l'adresse reconstruite.
 */
const id = '11111111-1111-4111-8111-111111111111',
  autre = '22222222-2222-4222-8222-222222222222',
  troisieme = '33333333-3333-4333-8333-333333333333'
const jeton = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const base = (reponse: unknown) => ({ rpc: vi.fn().mockResolvedValue(reponse) }) as never

const cleAvant = process.env.CLE_MAITRESSE
beforeAll(() => {
  process.env.CLE_MAITRESSE = randomBytes(32).toString('base64')
})
afterAll(() => {
  if (cleAvant === undefined) delete process.env.CLE_MAITRESSE
  else process.env.CLE_MAITRESSE = cleAvant
})

let erreurs: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.resetAllMocks()
  erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.contexte.mockResolvedValue({ etat: 'rattache', supabase: { rpc: h.rpc } })
})

test('les garanties declarees se lisent par leur fonction, identifiants verifies', async () => {
  const supabase = base({ data: [id, 'pas-un-identifiant', autre, 12, null], error: null })
  expect(await lireGarantiesDeclarees(supabase)).toEqual({ panne: false, ids: [id, autre] })
  expect((supabase as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
    'dossiers_a_garantie_declaree',
  )
  expect(await lireGarantiesDeclarees(base({ data: null, error: null }))).toEqual({
    panne: false,
    ids: [],
  })
})

test('une base qui ne connait pas encore la fonction se tait, une panne se signale d un mot', async () => {
  expect(await lireGarantiesDeclarees(base({ data: null, error: { code: 'PGRST202' } }))).toEqual({
    panne: true,
    ids: [],
  })
  expect(erreurs).not.toHaveBeenCalled()
  expect(
    await lireGarantiesDeclarees(base({ data: null, error: { code: '57014', message: 'prive' } })),
  ).toEqual({ panne: true, ids: [] })
  expect(
    await lireGarantiesDeclarees({ rpc: vi.fn().mockRejectedValue(new Error('reseau')) } as never),
  ).toEqual({ panne: true, ids: [] })
  expect(erreurs.mock.calls).toEqual([
    ['[agence] garanties declarees illisibles'],
    ['[agence] garanties declarees illisibles'],
  ])
})

test('le filtre d exclusion ne porte que des identifiants, et se borne', () => {
  expect(horsGarantiesDeclarees([])).toBeNull()
  expect(horsGarantiesDeclarees(['x', '1); drop table dossiers; --'])).toBeNull()
  expect(horsGarantiesDeclarees([id, 'x,y', autre])).toBe(`(${id},${autre})`)
  const nombreux = Array.from(
    { length: 400 },
    (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
  )
  const filtre = horsGarantiesDeclarees(nombreux)!
  expect(filtre.split(',')).toHaveLength(300)
  // L'adresse d'une requete reste sous ce qu'un relais accepte.
  expect(filtre.length).toBeLessThan(12000)
  expect(filtre.startsWith(`(${nombreux[0]},`)).toBe(true)
})

const ligne = {
  dossier_id: id,
  organisme: 'autre',
  nom: 'Garantme',
  declaree_le: '2026-12-15T09:00:00+00:00',
  sorte: 'complet',
  partage_le: '2026-12-16T10:00:00+00:00',
  ouvertures: 2,
  ouvert_le: '2026-12-16T11:30:00+00:00',
}

test('la candidature de chaque dossier se lit sans jamais porter de lien', async () => {
  const supabase = base({
    data: [
      { ...ligne, scelle: 'AAAA' },
      {
        dossier_id: autre,
        organisme: 'visale',
        nom: null,
        declaree_le: '2026-12-14T08:00:00+00:00',
        sorte: null,
        partage_le: null,
        ouvertures: null,
        ouvert_le: null,
      },
    ],
    error: null,
  })
  const lues = await lireCandidatures(supabase, [id, autre, troisieme, 'pas-un-identifiant'])
  expect((supabase as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
    'candidatures_des_dossiers',
    { les_dossiers: [id, autre, troisieme] },
  )
  expect([...lues.keys()]).toEqual([id, autre])
  expect(lues.get(id)).toEqual({
    garantie: { organisme: 'autre', nom: 'Garantme', declareeLe: '2026-12-15T09:00:00+00:00' },
    dossierfacile: {
      sorte: 'complet',
      partageLe: '2026-12-16T10:00:00+00:00',
      ouvertures: 2,
      ouvertLe: '2026-12-16T11:30:00+00:00',
    },
  })
  expect(lues.get(autre)).toEqual({
    garantie: { organisme: 'visale', nom: null, declareeLe: '2026-12-14T08:00:00+00:00' },
    dossierfacile: null,
  })
  expect(JSON.stringify([...lues])).not.toContain('AAAA')
})

test('une ligne mal formee, ou d un dossier non demande, est ecartee sans toucher aux autres', async () => {
  const lues = await lireCandidatures(
    base({
      data: [
        { ...ligne, organisme: 'inconnu' },
        { ...ligne, dossier_id: troisieme },
        { ...ligne, dossier_id: autre, ouvertures: -3 },
        'du bruit',
        { ...ligne, organisme: null, nom: null, declaree_le: null },
      ],
      error: null,
    }),
    [id, autre],
  )
  expect([...lues.keys()]).toEqual([id])
  expect(lues.get(id)!.garantie).toBeNull()
  expect(lues.get(id)!.dossierfacile!.sorte).toBe('complet')
})

test('sans dossier, rien n est demande ; au-dela de deux cents, la lecture se borne', async () => {
  const vide = base({ data: [], error: null })
  expect((await lireCandidatures(vide, [])).size).toBe(0)
  expect((await lireCandidatures(vide, ['x'])).size).toBe(0)
  expect((vide as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  const nombreux = Array.from(
    { length: 250 },
    (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
  )
  const supabase = base({ data: [], error: null })
  await lireCandidatures(supabase, nombreux)
  expect(
    (supabase as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls[0]![1].les_dossiers,
  ).toHaveLength(200)
})

test('une lecture en panne rend une carte vide, sans detail', async () => {
  expect(
    (await lireCandidatures(base({ data: null, error: { code: 'PGRST202' } }), [id])).size,
  ).toBe(0)
  expect(erreurs).not.toHaveBeenCalled()
  expect(
    (await lireCandidatures(base({ data: null, error: { message: 'prive' } }), [id])).size,
  ).toBe(0)
  expect(
    (await lireCandidatures({ rpc: vi.fn().mockRejectedValue(new Error('x')) } as never, [id]))
      .size,
  ).toBe(0)
  expect(erreurs.mock.calls).toEqual([
    ['[agence] candidatures illisibles'],
    ['[agence] candidatures illisibles'],
  ])
})

/** La route d'ouverture. */
const adresse = `https://cloison.test/espace/dossiers/${id}/dossierfacile`
const demande = (entetes: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  new Request(adresse, { headers: entetes })
const ouvrir = (requete = demande(), dossier = id) =>
  ouvrirDossierFacilePourLAgence(requete, dossier)
// Un renvoi dans le site est un chemin, quelle que soit l'origine annoncee.
const retour = `/espace/dossiers/${id}?dossierfacile=indisponible#candidature`

test('un clic dans l espace ouvre le DossierFacile : la base compte, l adresse est reconstruite', async () => {
  h.rpc.mockResolvedValue({
    data: scellerLienDossierFacile(id, { sorte: 'complet', jeton }),
    error: null,
  })
  const reponse = await ouvrir()
  expect(reponse.status).toBe(303)
  expect(reponse.headers.get('location')).toBe(`https://${HOTE_DOSSIERFACILE}/file/${jeton}`)
  expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  expect(reponse.headers.get('referrer-policy')).toBe('no-referrer')
  expect(h.rpc).toHaveBeenCalledTimes(1)
  expect(h.rpc).toHaveBeenCalledWith('ouvrir_dossierfacile', { le_dossier: id })
  expect(erreurs).not.toHaveBeenCalled()
})

test('l adresse saisie a la main et un navigateur sans en-tetes de provenance passent aussi', async () => {
  h.rpc.mockResolvedValue({
    data: scellerLienDossierFacile(id, { sorte: 'synthese', jeton }),
    error: null,
  })
  for (const entetes of [{ 'sec-fetch-site': 'none' }, {}] as Record<string, string>[]) {
    const reponse = await ouvrir(demande(entetes))
    expect(reponse.headers.get('location')).toBe(
      `https://${HOTE_DOSSIERFACILE}/public-file/${jeton}`,
    )
  }
})

test.each(['cross-site', 'same-site'])(
  'une demande venue d ailleurs (%s) est refusee avant toute lecture',
  async (provenance) => {
    const reponse = await ouvrir(demande({ 'sec-fetch-site': provenance }))
    expect(reponse.status).toBe(403)
    expect(reponse.headers.get('location')).toBeNull()
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  },
)

test.each([
  ['sec-purpose', 'prefetch'],
  ['sec-purpose', 'prefetch;prerender'],
  ['purpose', 'prefetch'],
  ['purpose', 'preview'],
])('un prechargement (%s: %s) ne compte pas une ouverture', async (entete, valeur) => {
  const reponse = await ouvrir(demande({ 'sec-fetch-site': 'same-origin', [entete]: valeur }))
  expect(reponse.status).toBe(204)
  expect(h.contexte).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
})

test('un identifiant mal forme ne lit rien', async () => {
  for (const mauvais of ['x', 'AAAAAAAA-1111-4111-8111-111111111111', `${id}/..`, '']) {
    const reponse = await ouvrir(demande(), mauvais)
    expect(reponse.status).toBe(404)
  }
  expect(h.contexte).not.toHaveBeenCalled()
})

test('sans session d agence, la route renvoie a la connexion sans rien lire', async () => {
  for (const etat of ['anonyme', 'non-rattache']) {
    h.contexte.mockResolvedValue({ etat })
    const reponse = await ouvrir()
    expect(reponse.status).toBe(303)
    expect(reponse.headers.get('location')).toBe('/connexion')
  }
  expect(h.rpc).not.toHaveBeenCalled()
})

test('un lien retire, un dossier clos ou celui d une autre agence : la fiche le dit, sans bruit', async () => {
  for (const data of [null, undefined, [], 12]) {
    h.rpc.mockResolvedValue({ data, error: null })
    const reponse = await ouvrir()
    expect(reponse.status).toBe(303)
    expect(reponse.headers.get('location')).toBe(retour)
    expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  }
  expect(erreurs).not.toHaveBeenCalled()
})

test('derriere un relais qui annonce une autre origine, le renvoi reste dans le site joint', async () => {
  // Le relais parle en http a l'application : l'origine de la requete n'est
  // pas celle du navigateur, et un renvoi absolu le sortirait du site.
  h.rpc.mockResolvedValue({ data: null, error: null })
  const reponse = await ouvrir(
    new Request(`http://127.0.0.1:3000/espace/dossiers/${id}/dossierfacile`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    }),
  )
  expect(reponse.status).toBe(303)
  expect(reponse.headers.get('location')).toBe(retour)
  expect(reponse.headers.get('location')).not.toContain('127.0.0.1')
})

test('une panne de la base renvoie a la fiche, et ne journalise qu un libelle', async () => {
  h.rpc.mockResolvedValue({ data: null, error: { message: `detail ${jeton}` } })
  expect((await ouvrir()).headers.get('location')).toBe(retour)
  h.rpc.mockRejectedValue(new Error(`reseau ${jeton}`))
  expect((await ouvrir()).headers.get('location')).toBe(retour)
  expect(erreurs.mock.calls).toEqual([
    ['[agence] ouverture du DossierFacile impossible'],
    ['[agence] ouverture du DossierFacile impossible'],
  ])
})

test.each([
  [
    'le scelle d un autre dossier',
    () => scellerLienDossierFacile(autre, { sorte: 'complet', jeton }),
  ],
  ['un scelle altere', () => 'A'.repeat(120)],
  ['une adresse en clair', () => `https://exemple.fr/${'a'.repeat(60)}`],
])('%s ne redirige nulle part ailleurs que vers la fiche', async (_cas, scelle) => {
  h.rpc.mockResolvedValue({ data: scelle(), error: null })
  const reponse = await ouvrir()
  expect(reponse.headers.get('location')).toBe(retour)
  expect(erreurs.mock.calls).toEqual([['[agence] lien DossierFacile illisible']])
})
