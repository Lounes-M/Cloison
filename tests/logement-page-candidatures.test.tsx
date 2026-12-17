import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ contexte: vi.fn(), langue: vi.fn(), rpc: vi.fn() }))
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
// Les formulaires de la page ont leurs propres essais.
vi.mock('@/lib/agences/action-logements', () => ({ reglerLaCandidature: async () => {} }))
vi.mock('@/components/forms/FormulaireAttributionLogement', () => ({
  FormulaireAttributionLogement: () => null,
}))
vi.mock('@/components/forms/FormulaireDescriptionLogement', () => ({
  FormulaireDescriptionLogement: () => null,
}))
vi.mock('@/components/forms/FormulaireColocation', () => ({ FormulaireColocation: () => null }))
vi.mock('@/components/forms/FormulaireNouveauDossier', () => ({
  FormulaireNouveauDossier: () => null,
}))
vi.mock('@/components/forms/BoutonCopierLien', () => ({ BoutonCopierLien: () => null }))

import PageLogement from '@/app/(agence)/espace/logements/[id]/page'
import { candidatureComplete as fr } from '@/lib/content/candidature-complete'
import { candidatureComplete as en } from '@/lib/content/en/candidature-complete'

/**
 * Le tableau des candidats d'un logement (0112) : la garantie de chacun, et
 * le DossierFacile qu'il a partage. Un candidat sans garant physique y figure
 * avec la garantie qu'il declare.
 */
const ID = '22222222-2222-4222-8222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const LOGEMENT = {
  id: ID,
  libelle: 'T2 Gerland',
  loyer_cents: 78000,
  archive: true,
  code_candidature: null,
  ville: null,
  surface_m2: null,
  pieces: null,
  meuble: null,
  disponible_le: null,
}
const DOSSIERS = [
  { id: A, reference: 'REF-A', statut: 'ouvert', email_garant: null, engagements: null },
  {
    id: B,
    reference: 'REF-B',
    statut: 'complet',
    email_garant: 'g@exemple.fr',
    engagements: { ratio: '3.50' },
  },
  { id: C, reference: 'REF-C', statut: 'ouvert', email_garant: null, engagements: null },
  {
    id: D,
    reference: 'REF-D',
    statut: 'depot_en_cours',
    email_garant: 'h@exemple.fr',
    engagements: [],
  },
]
const vide = { sorte: null, partage_le: null, ouvertures: null, ouvert_le: null }
const sans = { organisme: null, nom: null, declaree_le: null }
const CANDIDATURES = [
  {
    dossier_id: C,
    organisme: 'visale',
    nom: null,
    declaree_le: '2026-12-14T08:00:00+00:00',
    ...vide,
  },
  {
    dossier_id: B,
    ...sans,
    sorte: 'synthese',
    partage_le: '2026-12-15T08:00:00+00:00',
    ouvertures: 0,
    ouvert_le: null,
  },
]

let colonnes: string[]
function session(dossiers: unknown[] = DOSSIERS) {
  colonnes = []
  const table = (nom: string, data: unknown) => {
    const chaine = {
      select: (c: string) => {
        if (nom === 'dossiers') colonnes.push(c)
        return chaine
      },
      eq: () => chaine,
      order: () => chaine,
      limit: async () => ({ data, error: null }),
      maybeSingle: async () => ({ data, error: null }),
    }
    return chaine
  }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { nom: 'Logis Lyon', statut: 'verifiee', seuilRatio: 3 },
    supabase: {
      from: (nom: string) => table(nom, nom === 'logements' ? LOGEMENT : dossiers),
      rpc: h.rpc,
    },
  })
}
const rendre = async () =>
  renderToStaticMarkup(await PageLogement({ params: Promise.resolve({ id: ID }) }))
/** Les lignes du tableau, cellule par cellule, balises retirees. */
const lignes = (html: string) =>
  [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((ligne) =>
    [...ligne[1]!.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cellule) =>
      cellule[1]!
        .replace(/<[^>]+>/g, '')
        .replaceAll('&#x27;', "'")
        .trim(),
    ),
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.langue.mockResolvedValue('fr')
  h.rpc.mockResolvedValue({ data: CANDIDATURES, error: null })
  session()
})

test('le tableau dit la garantie de chaque candidat et son DossierFacile', async () => {
  const html = await rendre()
  const t = fr.agence.logement
  expect(h.rpc).toHaveBeenCalledWith('candidatures_des_dossiers', { les_dossiers: [A, B, C, D] })
  expect(colonnes).toEqual(['id, reference, statut, email_garant, engagements(ratio)'])
  const [entete, ...corps] = lignes(html)
  expect(entete).toEqual(['Référence', 'Statut', t.garantie, t.dossierLocataire, 'Ratio'])
  // Du plus solvable au moins solvable ; sans ratio, la garantie declaree
  // passe devant les dossiers qui attendent encore leur garant.
  expect(corps.map((cellules) => cellules[0])).toEqual(['REF-B', 'REF-C', 'REF-A', 'REF-D'])
  expect(corps[0]!.slice(2)).toEqual([t.garant, t.partage.synthese, '3,50×'])
  // Une garantie declaree n'attend aucun ratio : la colonne le dit.
  expect(corps[1]!.slice(2)).toEqual([t.declaree.visale, t.aucun, t.sansRatio])
  expect(corps[2]!.slice(2)).toEqual([t.garantADesigner, t.aucun, 'En attente'])
  expect(corps[3]!.slice(2)).toEqual([t.garant, t.aucun, 'En attente'])
  // Le partage mene a la fiche du dossier, pas au lien : il ne s'ouvre que la.
  expect(html).toContain(`href="/espace/dossiers/${B}#candidature"`)
  expect(html).not.toContain('dossierfacile.logement.gouv.fr')
  expect(html).not.toContain(`/espace/dossiers/${B}/dossierfacile`)
  expect(html).toContain(t.note)
})

test('un autre organisme est nomme tel que le locataire l a declare, echappe', async () => {
  h.rpc.mockResolvedValue({
    data: [
      {
        dossier_id: A,
        organisme: 'autre',
        nom: 'Dupont & Fils',
        declaree_le: '2026-12-14T08:00:00+00:00',
        ...vide,
      },
    ],
    error: null,
  })
  const html = await rendre()
  expect(html).toContain('Dupont &amp; Fils, déclarée')
  expect(lignes(html)[1]![0]).toBe('REF-B')
  expect(lignes(html)[2]![0]).toBe('REF-A')
})

test.each([
  ['une panne de la lecture', { data: null, error: { message: 'prive' } }],
  ['une base qui ne connait pas encore la fonction', { data: null, error: { code: 'PGRST202' } }],
  ['aucune candidature', { data: [], error: null }],
])('%s : le tableau garde ses colonnes, sans garantie ni note', async (_cas, reponse) => {
  h.rpc.mockResolvedValue(reponse)
  const html = await rendre()
  const t = fr.agence.logement
  const [entete, ...corps] = lignes(html)
  expect(entete).toHaveLength(5)
  expect(corps.map((cellules) => cellules[0])).toEqual(['REF-B', 'REF-A', 'REF-C', 'REF-D'])
  expect(corps.map((cellules) => cellules[2])).toEqual([
    t.garant,
    t.garantADesigner,
    t.garantADesigner,
    t.garant,
  ])
  expect(html).not.toContain(t.note)
  expect(html).not.toContain('#candidature')
})

test('sans candidat, rien n est demande', async () => {
  session([])
  const html = await rendre()
  expect(h.rpc).not.toHaveBeenCalled()
  expect(html).not.toContain('<table')
})

test('en anglais, les colonnes et la note suivent', async () => {
  h.langue.mockResolvedValue('en')
  const html = await rendre()
  const t = en.agence.logement
  expect(lignes(html)[0]!.slice(2, 4)).toEqual([t.garantie, t.dossierLocataire])
  expect(html).toContain(t.declaree.visale)
  expect(html).toContain(t.partage.synthese)
})
