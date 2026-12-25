import { isValidElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type * as Departs from '@/lib/agences/departs'

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  langue: vi.fn(),
  lireDeparts: vi.fn(),
  colocation: null as unknown,
  dossiers: [] as unknown[],
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/langue-espace', () => ({
  langueEspace: h.langue,
  titreEspace: async (fr: string) => ({ title: fr }),
}))
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Error(`redirection ${chemin}`)
  },
  notFound: () => {
    throw new Error('introuvable')
  },
}))
vi.mock('@/lib/agences/departs', async (importOriginal) => ({
  ...(await importOriginal<typeof Departs>()),
  lireDeparts: h.lireDeparts,
}))
// Les formulaires ont leurs propres essais : ici, seules leurs actions sont neutralisees.
vi.mock('@/lib/agences/action-depart', () => ({
  noterDepart: vi.fn(),
  annulerDepart: vi.fn(),
  ouvrirRemplacant: vi.fn(),
}))
vi.mock('@/lib/agences/action-colocation', () => ({
  ouvrirUneColocation: vi.fn(),
  reglerSolvabilite: vi.fn(),
  reglerGarantCommun: vi.fn(),
}))

import PageColocation from '@/app/(agence)/espace/colocations/[id]/page'
import { DepartsColocation } from '@/components/forms/DepartsColocation'
import { FormulaireColocation } from '@/components/forms/FormulaireColocation'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { colocation as fr } from '@/lib/content/colocation'
import { colocation as en } from '@/lib/content/en/colocation'

// La fiche d'une colocation signee (0113) : ce qu'elle dit des departs, ce
// qu'elle confie au formulaire, et ce que les comptes en retiennent.
const COLOC = '99999999-9999-4999-8999-999999999999'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const K = '33333333-3333-4333-8333-333333333333'
const R = '44444444-4444-4444-8444-444444444444'
// Le 10 avril 2027 a Paris.
const MAINTENANT = new Date('2027-04-09T22:30:00.000Z')

const dossier = (id: string, reference: string, champs: Record<string, unknown> = {}) => ({
  id,
  reference,
  statut: 'signe',
  email_locataire: `${reference.toLowerCase()}@x.fr`,
  loyer_cents: 40_000,
  expire_le: '2027-12-31T00:00:00+00:00',
  colocataires_garantis: 1,
  engagements: { ratio: '3.20', mention_saisie_le: '2026-05-20T10:00:00+00:00' },
  ...champs,
})
const membre = (dossierId: string, champs: Record<string, unknown> = {}) => ({
  dossier: dossierId,
  garantis: 1,
  actes: 1,
  signe_le: '2026-06-01',
  conge_le: null,
  remplace_le: null,
  fin_le: null,
  au_plus_tard: null,
  places: 0,
  remplacants: [],
  ...champs,
})
const sorti = (dossierId: string, champs: Record<string, unknown> = {}) =>
  membre(dossierId, {
    conge_le: '2027-03-31',
    fin_le: '2027-09-30',
    au_plus_tard: '2027-09-30',
    places: 1,
    ...champs,
  })
const lus = (...membres: unknown[]) =>
  h.lireDeparts.mockResolvedValue({ etat: 'lu', departs: { colocataires: 3, membres } })

function client() {
  return {
    rpc: vi.fn(async () => ({ data: '3.10', error: null })),
    from: (table: string) => {
      const chaine: Record<string, unknown> = {
        select: () => chaine,
        eq: () => chaine,
        order: () => chaine,
        limit: () => chaine,
        maybeSingle: async () => ({ data: h.colocation, error: null }),
        then: (r: (v: unknown) => unknown) =>
          r(
            table === 'dossiers'
              ? { data: h.dossiers, error: null }
              : { data: h.colocation, error: null },
          ),
      }
      return chaine
    },
  }
}

function elements(noeud: ReactNode, type: unknown): Record<string, unknown>[] {
  if (Array.isArray(noeud)) return noeud.flatMap((n) => elements(n, type))
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return []
  return [
    ...(noeud.type === type ? [noeud.props as Record<string, unknown>] : []),
    ...elements(noeud.props.children, type),
  ]
}
function texte(noeud: ReactNode): string {
  if (typeof noeud === 'string' || typeof noeud === 'number') return String(noeud)
  if (Array.isArray(noeud)) return noeud.map(texte).join(' ')
  return isValidElement<{ children?: ReactNode }>(noeud) ? texte(noeud.props.children) : ''
}
const page = () => PageColocation({ params: Promise.resolve({ id: COLOC }) })
const entete = (rendu: ReactNode) => elements(rendu, EnteteEspace)[0]!.etiquette

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: MAINTENANT, toFake: ['Date'] })
  h.langue.mockResolvedValue('fr')
  h.colocation = {
    id: COLOC,
    loyer_total_cents: 120_000,
    etendue: 'part',
    solvabilite: 'individuelle',
    logement_id: null,
    logements: null,
  }
  h.dossiers = [dossier(A, 'CLO-AAAA'), dossier(B, 'CLO-BBBB'), dossier(K, 'CLO-KKKK')]
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { id: 'agence', statut: 'verifiee', seuilRatio: 3 },
    supabase: client(),
  })
  lus(membre(A), membre(B), membre(K))
})
afterEach(() => {
  vi.useRealTimers()
})

test('une colocation signee propose de noter un depart pour chacun de ses colocataires', async () => {
  const rendu = await page()
  expect(h.lireDeparts).toHaveBeenCalledExactlyOnceWith(expect.anything(), COLOC)
  expect(entete(rendu)).toBe(fr.entete(120_000, 3))
  const lu = texte(rendu)
  expect(lu).toContain(fr.departs.titre)
  expect(lu).toContain(fr.departs.aide)
  // La regle de la loi est citee, avec ce que vaut le calcul de Cloison.
  expect(lu).toContain(fr.departs.loi)
  expect(fr.departs.loi).toContain('VI de l’article 8-1 de la loi du 6 juillet 1989')
  expect(fr.departs.loi).toContain('seuls le bail, le congé et la loi font foi')
  expect(elements(rendu, DepartsColocation)).toEqual([
    {
      colocationId: COLOC,
      solidaire: false,
      // Des jours de Paris : il est deja le 10 la-bas.
      aujourdHui: '2027-04-10',
      dansDeuxAns: '2029-04-10',
      membres: [A, B, K].map((id, i) => ({
        dossier: id,
        libelle: `${['CLO-AAAA', 'CLO-BBBB', 'CLO-KKKK'][i]} · ${['clo-aaaa', 'clo-bbbb', 'clo-kkkk'][i]}@x.fr`,
        garantis: 1,
        actes: 1,
        signeLe: '2026-06-01',
        congeLe: null,
        remplaceLe: null,
        finLe: null,
        auPlusTard: null,
        places: 0,
        remplacants: [],
      })),
    },
  ])
  // Une colocation signee reste fermee a tout autre ajout.
  expect(elements(rendu, FormulaireColocation)).toEqual([])
})

test('en engagement sur la part, la fiche dit ce que Cloison ignore du bail ; pas en bail solidaire', async () => {
  expect(texte(await page())).toContain(fr.departs.sansClause)
  expect(fr.departs.sansClause).toContain('clause de solidarité')
  expect(fr.departs.sansClause).toContain('un maximum')

  h.colocation = { ...(h.colocation as object), etendue: 'loyer_entier' }
  const solidaire = await page()
  expect(texte(solidaire)).not.toContain(fr.departs.sansClause)
  expect(elements(solidaire, DepartsColocation)[0]).toMatchObject({ solidaire: true })
})

test('le colocataire dont le depart est note ne compte plus, et le tableau le dit', async () => {
  h.dossiers = [
    ...h.dossiers,
    dossier(R, 'CLO-RRRR', { statut: 'depot_en_cours', engagements: null }),
  ]
  lus(sorti(A, { places: 0, remplacants: [R] }), membre(B), membre(K))
  const rendu = await page()
  // Trois colocataires au bail : B, K, et le remplacant d'A.
  expect(entete(rendu)).toBe(fr.entete(120_000, 3))
  const lu = texte(rendu)
  expect(lu).toContain('Départ noté : congé à effet du 31 mars 2027')
  expect(lu).toContain('Remplace le colocataire du dossier CLO-AAAA')
  expect(elements(rendu, DepartsColocation)[0]!.membres).toMatchObject([
    {
      dossier: A,
      congeLe: '2027-03-31',
      finLe: '2027-09-30',
      auPlusTard: '2027-09-30',
      places: 0,
      remplacants: [{ id: R, libelle: 'CLO-RRRR · clo-rrrr@x.fr' }],
    },
    { dossier: B, congeLe: null },
    { dossier: K, congeLe: null },
  ])
})

test('sans remplacant, la place libre ne se compte pas comme un ecart de parts', async () => {
  lus(sorti(A), membre(B), membre(K))
  const libre = await page()
  expect(entete(libre)).toBe(fr.entete(120_000, 2))
  // 800 euros de parts pour 1 200 de loyer : c'est le depart, pas une erreur de saisie.
  expect(texte(libre)).not.toContain(fr.parts.ecart(80_000, 120_000))

  // La place prise, les parts de ceux qui restent doivent refaire le loyer.
  h.dossiers = [...h.dossiers, dossier(R, 'CLO-RRRR', { statut: 'complet', loyer_cents: 35_000 })]
  lus(sorti(A, { places: 0, remplacants: [R] }), membre(B), membre(K))
  expect(texte(await page())).toContain(fr.parts.ecart(115_000, 120_000))

  h.dossiers = [h.dossiers[0], h.dossiers[1], h.dossiers[2], dossier(R, 'CLO-RRRR')]
  const juste = texte(await page())
  expect(juste).not.toContain('Les parts font')
  expect(juste).not.toContain(fr.parts.incompletes)
})

test('une colocation qui n est pas signee ne lit pas les departs', async () => {
  h.dossiers = [
    dossier(A, 'CLO-AAAA', { statut: 'transmis' }),
    dossier(B, 'CLO-BBBB', { statut: 'complet' }),
  ]
  const rendu = await page()
  expect(h.lireDeparts).not.toHaveBeenCalled()
  expect(elements(rendu, DepartsColocation)).toEqual([])
  expect(texte(rendu)).not.toContain(fr.departs.titre)
  expect(entete(rendu)).toBe(fr.entete(120_000, 2))
})

test.each([
  ['la base d avant la 0113', { etat: 'absent' }, false],
  ['une agence qui n est pas verifiee', { etat: 'ferme' }, false],
  ['une panne', { etat: 'panne' }, true],
])('%s ne casse pas la fiche', async (_nom, lecture, dit) => {
  h.lireDeparts.mockResolvedValue(lecture)
  const rendu = await page()
  expect(elements(rendu, DepartsColocation)).toEqual([])
  expect(texte(rendu).includes(fr.departs.indisponible)).toBe(dit)
  // Le reste de la fiche tient : ses trois colocataires, son tableau.
  expect(entete(rendu)).toBe(fr.entete(120_000, 3))
  expect(texte(rendu)).toContain('CLO-BBBB')
})

test('un colocataire que le tableau ne connait pas n entre pas dans la section', async () => {
  lus(membre(A), membre('55555555-5555-4555-8555-555555555555'))
  const membres = elements(await page(), DepartsColocation)[0]!.membres as { dossier: string }[]
  expect(membres.map((m) => m.dossier)).toEqual([A])
})

test('les colocataires de la section suivent l ordre du tableau, pas celui de la base', async () => {
  // Le tableau suit l'ouverture des dossiers ; la base rend ses membres par identifiant.
  h.dossiers = [dossier(K, 'CLO-KKKK'), dossier(A, 'CLO-AAAA'), dossier(B, 'CLO-BBBB')]
  lus(membre(A), sorti(B), membre(K))
  const membres = elements(await page(), DepartsColocation)[0]!.membres as { dossier: string }[]
  expect(membres.map((m) => m.dossier)).toEqual([K, A, B])
})

test('le garant commun qui sort libere toutes ses places dans le compte', async () => {
  h.dossiers = [
    dossier(A, 'CLO-AAAA', { colocataires_garantis: 2, loyer_cents: 80_000 }),
    dossier(B, 'CLO-BBBB'),
  ]
  lus(sorti(A, { garantis: 2, places: 2 }), membre(B))
  const rendu = await page()
  expect(entete(rendu)).toBe(fr.entete(120_000, 1))
  expect(elements(rendu, DepartsColocation)[0]!.membres).toMatchObject([
    { dossier: A, garantis: 2, places: 2 },
    { dossier: B },
  ])
})

test('en anglais, la section suit la langue de l espace', async () => {
  h.langue.mockResolvedValue('en')
  lus(sorti(A), membre(B), membre(K))
  const lu = texte(await page())
  expect(lu).toContain(en.departs.titre)
  expect(lu).toContain(en.departs.loi)
  expect(lu).toContain(en.departs.sansClause)
  expect(lu).toContain('Departure recorded: notice effective on 31 March 2027')
  expect(lu).not.toContain(fr.departs.titre)
})
