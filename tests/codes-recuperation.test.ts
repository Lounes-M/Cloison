import { beforeEach, expect, test, vi } from 'vitest'
const h = vi.hoisted(() => ({
  user: vi.fn(),
  niveau: vi.fn(),
  liste: vi.fn(),
  rpc: vi.fn(),
  redirect: vi.fn((chemin: string) => {
    throw new Error(`REDIRECT:${chemin}`)
  }),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: h.redirect }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: async () => 'fr' }))
vi.mock('@/lib/acces/agence', () => ({
  utilisateurCourant: h.user,
  clientAgence: async () => ({
    rpc: h.rpc,
    auth: { mfa: { getAuthenticatorAssuranceLevel: h.niveau, listFactors: h.liste } },
  }),
}))
import {
  gererCodesRecuperation,
  utiliserCodeRecuperation,
} from '@/lib/agences/action-codes-recuperation'
import {
  empreinteCode,
  lireCodesRecuperation,
  normaliserCode,
  presenterCode,
  tirerCodes,
} from '@/lib/agences/codes-recuperation'
import { codesRecuperation as t } from '@/lib/content/codes-recuperation'

const facteur = { id: '11111111-1111-4111-8111-111111111111', status: 'verified' }
let jeu: { total: number; restant: number; cree_le: string | null }
let pose: string[] | null
let verdict: unknown

function formulaire(champs: Record<string, string>) {
  const form = new FormData()
  for (const [cle, valeur] of Object.entries(champs)) form.set(cle, valeur)
  return form
}

beforeEach(() => {
  vi.clearAllMocks()
  jeu = { total: 0, restant: 0, cree_le: null }
  pose = null
  verdict = 'ok'
  h.user.mockResolvedValue({ id: 'u' })
  h.niveau.mockResolvedValue({ data: { currentLevel: 'aal2' }, error: null })
  h.liste.mockResolvedValue({ data: { all: [facteur], totp: [facteur] }, error: null })
  h.rpc.mockImplementation(async (nom: string, args?: { empreintes?: string[] }) => {
    if (nom === 'etat_codes_recuperation') return { data: jeu, error: null }
    if (nom === 'remplacer_codes_recuperation') {
      pose = args?.empreintes ?? null
      return { data: true, error: null }
    }
    if (nom === 'utiliser_code_recuperation') return { data: verdict, error: null }
    return { data: null, error: { message: 'inconnue' } }
  })
})

test('les codes tires sont dix, distincts, lisibles, et leur empreinte ne les contient pas', () => {
  const codes = tirerCodes()
  expect(codes).toHaveLength(10)
  expect(new Set(codes).size).toBe(10)
  for (const code of codes) {
    expect(code).toMatch(/^[a-hjkmnp-z2-9]{16}$/)
    expect(empreinteCode(code)).toMatch(/^[0-9a-f]{64}$/)
    expect(empreinteCode(code)).not.toContain(code)
    expect(normaliserCode(presenterCode(code).toUpperCase())).toBe(code)
  }
  expect(tirerCodes()).not.toEqual(codes)
})

test('une saisie hors forme est ecartee avant tout appel', () => {
  for (const brut of [
    null,
    12,
    '',
    'abcd',
    'abcd-efgh-jkmn-pqr0',
    'a'.repeat(65),
    'abcdefghjkmnpqrsx',
  ]) {
    expect(normaliserCode(brut)).toBeNull()
  }
  expect(normaliserCode(' ABCD efgh-JKMN-pqrs ')).toBe('abcdefghjkmnpqrs')
})

test('la lecture distingue absent, pret et indisponible', async () => {
  expect(await lireCodesRecuperation()).toEqual({ etat: 'absent' })
  jeu = { total: 10, restant: 7, cree_le: '2026-12-09T10:00:00Z' }
  expect(await lireCodesRecuperation()).toEqual({
    etat: 'pret',
    restant: 7,
    creeLe: '2026-12-09T10:00:00Z',
  })
  // Session aal1 ou migration absente : la base rend null ou une erreur.
  h.rpc.mockResolvedValueOnce({ data: null, error: null })
  expect(await lireCodesRecuperation()).toEqual({ etat: 'indisponible' })
  h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
  expect(await lireCodesRecuperation()).toEqual({ etat: 'indisponible' })
  h.user.mockResolvedValue(null)
  expect(await lireCodesRecuperation()).toEqual({ etat: 'indisponible' })
  expect(h.rpc).toHaveBeenCalledTimes(4)
})

test('le premier jeu est remis une fois, la base ne recoit que des empreintes', async () => {
  const r = await gererCodesRecuperation({}, formulaire({}))
  expect(r.erreur).toBeUndefined()
  expect(r.codes).toHaveLength(10)
  expect(pose).toHaveLength(10)
  const codes = r.codes!.map((c) => normaliserCode(c)!)
  expect(pose).toEqual(codes.map(empreinteCode))
  expect(JSON.stringify(h.rpc.mock.calls)).not.toContain(codes[0])
})

test('le remplacement exige la confirmation', async () => {
  jeu = { total: 10, restant: 4, cree_le: '2026-12-09T10:00:00Z' }
  expect(await gererCodesRecuperation({}, formulaire({}))).toEqual({ erreur: t.accordRequis })
  expect(pose).toBeNull()
  const r = await gererCodesRecuperation({}, formulaire({ accord: 'on' }))
  expect(r.codes).toHaveLength(10)
})

test('sans aal2, sans application verifiee ou sur refus de la base, aucun code n est remis', async () => {
  h.niveau.mockResolvedValueOnce({ data: { currentLevel: 'aal1' }, error: null })
  expect(await gererCodesRecuperation({}, formulaire({}))).toEqual({ erreur: t.erreur })
  h.liste.mockResolvedValueOnce({ data: { all: [], totp: [] }, error: null })
  expect(await gererCodesRecuperation({}, formulaire({}))).toEqual({ erreur: t.erreur })
  expect(pose).toBeNull()

  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'etat_codes_recuperation' ? { data: jeu, error: null } : { data: false, error: null },
  )
  expect(await gererCodesRecuperation({}, formulaire({}))).toEqual({ erreur: t.erreur })
  h.rpc.mockRejectedValue(new Error('reseau'))
  expect(await gererCodesRecuperation({}, formulaire({}))).toEqual({ erreur: t.erreur })
})

test('a la connexion, un code accepte renvoie vers la configuration', async () => {
  h.niveau.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null })
  await expect(
    utiliserCodeRecuperation({}, formulaire({ code: 'ABCD-EFGH-JKMN-PQRS' })),
  ).rejects.toThrow('REDIRECT:/connexion/securite?recuperation=ok')
  expect(h.rpc).toHaveBeenCalledWith('utiliser_code_recuperation', {
    empreinte: empreinteCode('abcdefghjkmnpqrs'),
  })
})

test('a la connexion, refus, verrou et panne ont chacun leur message', async () => {
  h.niveau.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null })
  const code = { code: 'abcdefghjkmnpqrs' }
  verdict = 'refuse'
  expect(await utiliserCodeRecuperation({}, formulaire(code))).toEqual({ erreur: t.invalide })
  verdict = 'verrouille'
  expect(await utiliserCodeRecuperation({}, formulaire(code))).toEqual({ erreur: t.limite })
  verdict = null
  expect(await utiliserCodeRecuperation({}, formulaire(code))).toEqual({ erreur: t.invalide })
  h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
  expect(await utiliserCodeRecuperation({}, formulaire(code))).toEqual({ erreur: t.indisponible })
  expect(h.redirect).not.toHaveBeenCalled()
})

test('a la connexion, une saisie hors forme ou une session deja aal2 n atteint pas la base', async () => {
  h.niveau.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null })
  expect(await utiliserCodeRecuperation({}, formulaire({ code: '123456' }))).toEqual({
    erreur: t.invalide,
  })
  h.niveau.mockResolvedValue({ data: { currentLevel: 'aal2' }, error: null })
  expect(await utiliserCodeRecuperation({}, formulaire({ code: 'abcdefghjkmnpqrs' }))).toEqual({
    erreur: t.invalide,
  })
  expect(h.rpc).not.toHaveBeenCalled()

  h.user.mockResolvedValue(null)
  await expect(
    utiliserCodeRecuperation({}, formulaire({ code: 'abcdefghjkmnpqrs' })),
  ).rejects.toThrow('REDIRECT:/connexion')
})
