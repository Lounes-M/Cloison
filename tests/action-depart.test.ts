import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const d = vi.hoisted(() => ({
  contexte: vi.fn(),
  revalider: vi.fn(),
  ouvrir: vi.fn(),
  livrer: vi.fn(),
  langue: vi.fn(),
  rpc: vi.fn(),
  colocation: null as unknown,
  membres: [] as unknown[],
  erreurMembres: null as unknown,
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: d.contexte }))
vi.mock('next/cache', () => ({ revalidatePath: d.revalider }))
vi.mock('@/lib/acces/session', () => ({ ouvrirDossierAvecLien: d.ouvrir }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: d.livrer }))
vi.mock('@/lib/langue-preferee', () => ({ reglerLangueDossier: d.langue }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: async () => 'fr' }))

import { annulerDepart, noterDepart, ouvrirRemplacant } from '@/lib/agences/action-depart'
import { colocation as t } from '@/lib/content/colocation'

/**
 * Ce que l'agence fait du depart d'un colocataire (0113). La base decide ;
 * ces actions relaient, n'ouvrent rien qui serait refuse ensuite, et disent
 * pourquoi quand c'est refuse.
 */
const COLOC = '99999999-9999-4999-8999-999999999999'
const SORTANT = '11111111-1111-4111-8111-111111111111'
const VOISIN = '22222222-2222-4222-8222-222222222222'
const NOUVEAU = '33333333-3333-4333-8333-333333333333'
const INACTIF = { statut: 'inactif' } as const

const depart = (champs: Record<string, unknown> = {}) => ({
  dossier: SORTANT,
  garantis: 1,
  actes: 1,
  signe_le: '2026-06-01',
  conge_le: '2027-03-31',
  remplace_le: null,
  fin_le: '2027-09-30',
  au_plus_tard: '2027-09-30',
  places: 1,
  remplacants: [],
  ...champs,
})
/** Ce que chaque fonction de la base rend, par son nom. */
let reponses: Record<string, unknown>
const lus = (...membres: unknown[]) => ({ data: { colocataires: 3, membres }, error: null })

function client() {
  return {
    rpc: d.rpc,
    from: (table: string) => {
      const chaine: Record<string, unknown> = {
        select: () => chaine,
        eq: () => chaine,
        limit: () => chaine,
        maybeSingle: async () => ({
          data: table === 'colocations' ? d.colocation : null,
          error: null,
        }),
        then: (r: (v: unknown) => unknown) => r({ data: d.membres, error: d.erreurMembres }),
      }
      return chaine
    },
  }
}

function form(valeurs: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(valeurs)) f.set(k, v)
  return f
}
const conge = (champs: Record<string, string> = {}) =>
  form({ colocation: COLOC, dossier: SORTANT, nature: 'conge', jour: '2027-03-31', ...champs })
const arrivee = (champs: Record<string, string> = {}) =>
  form({
    colocation: COLOC,
    dossier: SORTANT,
    nature: 'remplacement',
    jour: '2027-04-02',
    ...champs,
  })
const remplacant = (champs: Record<string, string> = {}) =>
  form({ colocation: COLOC, sortant: SORTANT, courriel: 'nouveau@x.fr', ...champs })
const appels = (nom: string) => d.rpc.mock.calls.filter((a) => a[0] === nom)
const membre = (champs: Record<string, unknown> = {}) => ({
  id: VOISIN,
  email_locataire: 'voisin@x.fr',
  email_garant: 'garant.voisin@x.fr',
  statut: 'signe',
  expire_le: new Date(Date.now() + 86_400_000).toISOString(),
  loyer_cents: 40_000,
  colocataires_garantis: 1,
  ...champs,
})

let journal: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  reponses = {
    noter_evenement_colocataire: { data: 1, error: null },
    annuler_evenement_colocataire: { data: 1, error: null },
    departs_de_la_colocation: lus(depart()),
    rattacher_remplacant: { data: true, error: null },
  }
  d.rpc.mockImplementation(async (nom: string) => {
    const r = reponses[nom]
    if (r instanceof Error) throw r
    return r ?? { data: null, error: null }
  })
  d.colocation = { id: COLOC, etendue: 'part' }
  d.membres = [
    membre({ id: SORTANT, email_locataire: 'sortant@x.fr', email_garant: 'garant.sortant@x.fr' }),
    membre(),
  ]
  d.erreurMembres = null
  d.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { id: 'agence', statut: 'verifiee' },
    supabase: client(),
  })
  d.ouvrir.mockResolvedValue({ dossierId: NOUVEAU })
  d.langue.mockResolvedValue(true)
  d.livrer.mockResolvedValue(undefined)
  journal = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.resetAllMocks()
  journal.mockRestore()
})

// --- Noter le conge, ou l'arrivee du remplacant -----------------------------

test('le conge est note par la fonction de la base, et les pages se rafraichissent', async () => {
  expect(await noterDepart(INACTIF, conge())).toEqual({
    statut: 'succes',
    message: t.departs.conge.succes,
  })
  expect(d.rpc.mock.calls).toEqual([
    [
      'noter_evenement_colocataire',
      { le_dossier: SORTANT, la_nature: 'conge', le_jour: '2027-03-31' },
    ],
  ])
  expect(d.revalider.mock.calls.map((a) => a[0])).toEqual([
    `/espace/colocations/${COLOC}`,
    `/espace/dossiers/${SORTANT}`,
    '/espace/cautionnements',
    '/espace',
  ])
})

test('l arrivee du remplacant se note de meme, deux actes ou un seul', async () => {
  reponses.noter_evenement_colocataire = { data: 2, error: null }
  expect(await noterDepart(INACTIF, arrivee())).toEqual({
    statut: 'succes',
    message: t.departs.arrivee.succes,
  })
  expect(d.rpc.mock.calls[0]).toEqual([
    'noter_evenement_colocataire',
    { le_dossier: SORTANT, la_nature: 'remplacement', le_jour: '2027-04-02' },
  ])
})

test.each([
  ['une date vide pour un conge', conge({ jour: '' }), t.departs.conge.refus],
  ['une date mal ecrite pour un conge', conge({ jour: '31/03/2027' }), t.departs.conge.refus],
  ['un jour qui n existe pas', arrivee({ jour: '2027-02-30' }), t.departs.arrivee.refus],
  ['une nature inconnue', conge({ nature: 'fin_bail' }), t.departs.erreur],
  ['un dossier qui n est pas un identifiant', conge({ dossier: 'x' }), t.departs.conge.refus],
])('%s ne va pas jusqu a la base', async (_nom, saisie, message) => {
  expect(await noterDepart(INACTIF, saisie)).toEqual({ statut: 'erreur', message })
  expect(d.contexte).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
})

test.each([
  ['sans session', { etat: 'anonyme' }],
  ['pour une agence non verifiee', { etat: 'rattache', agence: { statut: 'decouverte' } }],
])('rien ne se note %s', async (_nom, contexte) => {
  d.contexte.mockResolvedValue({ ...contexte, supabase: client() })
  for (const action of [noterDepart, annulerDepart])
    expect(await action(INACTIF, conge())).toEqual({ statut: 'erreur', message: t.departs.erreur })
  expect(d.rpc).not.toHaveBeenCalled()
  expect(d.revalider).not.toHaveBeenCalled()
})

test('un conge deja note se dit a part d une date refusee', async () => {
  reponses.noter_evenement_colocataire = { data: 0, error: null }
  expect(await noterDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.doublon,
  })
  expect(appels('departs_de_la_colocation')).toEqual([
    ['departs_de_la_colocation', { la_colocation: COLOC }],
  ])
  expect(d.revalider).not.toHaveBeenCalled()

  reponses.departs_de_la_colocation = lus(depart({ conge_le: null }))
  expect(await noterDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.conge.refus,
  })
})

test('une arrivee refusee : deja notee, ou date impossible', async () => {
  reponses.noter_evenement_colocataire = { data: 0, error: null }
  expect(await noterDepart(INACTIF, arrivee())).toEqual({
    statut: 'erreur',
    message: t.departs.arrivee.refus,
  })
  reponses.departs_de_la_colocation = lus(depart({ remplace_le: '2027-04-02' }))
  expect(await noterDepart(INACTIF, arrivee())).toEqual({
    statut: 'erreur',
    message: t.departs.doublon,
  })
})

test.each([
  ['les departs ne se lisent pas', { data: null, error: { code: '57014' } }],
  ['le colocataire n y figure pas', lus(depart({ dossier: VOISIN }))],
  ['la base ne rend rien', { data: null, error: null }],
])('un refus se dit par la date quand %s', async (_nom, lecture) => {
  reponses.noter_evenement_colocataire = { data: 0, error: null }
  reponses.departs_de_la_colocation = lecture
  expect(await noterDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.conge.refus,
  })
})

test.each([
  ['une erreur de la base', { data: null, error: { code: '42501' } }],
  ['une reponse qui n est pas un nombre', { data: true, error: null }],
  ['un appel qui leve', new Error('reseau')],
])('%s ne passe pas pour une saisie', async (_nom, reponse) => {
  reponses.noter_evenement_colocataire = reponse
  reponses.departs_de_la_colocation = { data: null, error: { code: '57014' } }
  const etat = await noterDepart(INACTIF, conge())
  expect(etat.statut).toBe('erreur')
  expect(d.revalider).not.toHaveBeenCalled()
})

// --- Annuler ------------------------------------------------------------------

test.each([
  ['conge', t.departs.conge.annule],
  ['remplacement', t.departs.arrivee.annule],
] as const)('annuler un %s passe par la base, sans date', async (nature, message) => {
  reponses.annuler_evenement_colocataire = { data: 2, error: null }
  expect(
    await annulerDepart(INACTIF, form({ colocation: COLOC, dossier: SORTANT, nature })),
  ).toEqual({ statut: 'succes', message })
  expect(d.rpc.mock.calls).toEqual([
    ['annuler_evenement_colocataire', { le_dossier: SORTANT, la_nature: nature }],
  ])
  expect(d.revalider).toHaveBeenCalledWith(`/espace/colocations/${COLOC}`)
  expect(d.revalider).toHaveBeenCalledWith('/espace/cautionnements')
})

test('un depart qu un dossier a suivi ne s annule plus, et l agence sait pourquoi', async () => {
  reponses.annuler_evenement_colocataire = { data: 0, error: null }
  reponses.departs_de_la_colocation = lus(depart({ places: 0, remplacants: [NOUVEAU] }))
  expect(await annulerDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.conge.fige,
  })
  expect(d.revalider).not.toHaveBeenCalled()
})

test('un autre refus d annuler reste une erreur simple', async () => {
  reponses.annuler_evenement_colocataire = { data: 0, error: null }
  // Rien a sa suite : le refus vient d ailleurs.
  expect(await annulerDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.erreur,
  })
  // L'arrivee ne depend d'aucun dossier : la lecture n'est pas refaite.
  d.rpc.mockClear()
  expect(await annulerDepart(INACTIF, arrivee())).toEqual({
    statut: 'erreur',
    message: t.departs.erreur,
  })
  expect(appels('departs_de_la_colocation')).toEqual([])
})

test.each([
  ['une erreur de la base', { data: null, error: { code: '42501' } }],
  ['un appel qui leve', new Error('reseau')],
])('annuler : %s est une erreur', async (_nom, reponse) => {
  reponses.annuler_evenement_colocataire = reponse
  expect(await annulerDepart(INACTIF, conge())).toEqual({
    statut: 'erreur',
    message: t.departs.erreur,
  })
  expect(d.revalider).not.toHaveBeenCalled()
})

test('annuler refuse une saisie mal formee avant toute session', async () => {
  expect(await annulerDepart(INACTIF, conge({ colocation: 'x' }))).toEqual({
    statut: 'erreur',
    message: t.departs.erreur,
  })
  expect(d.contexte).not.toHaveBeenCalled()
})

// --- Ouvrir le dossier du remplacant -------------------------------------------

test('le dossier du remplacant s ouvre, entre dans la colocation, puis son lien part', async () => {
  expect(await ouvrirRemplacant(INACTIF, remplacant({ langueLocataire: 'en' }))).toEqual({
    statut: 'ouvert',
    dossier: NOUVEAU,
    rattache: true,
  })
  // Avec le client de l'agence : c'est ce qui rattache le dossier a l'agence.
  expect(d.ouvrir).toHaveBeenCalledTimes(1)
  expect(d.ouvrir.mock.calls[0]![0]).toBe('nouveau@x.fr')
  expect(d.ouvrir.mock.calls[0]![1]).toHaveProperty('rpc')
  // En engagement sur la part, le remplacant reprend la part du sortant.
  expect(appels('rattacher_remplacant')).toEqual([
    ['rattacher_remplacant', { le_dossier: NOUVEAU, le_sortant: SORTANT, le_loyer: 40_000 }],
  ])
  expect(d.langue).toHaveBeenCalledWith(NOUVEAU, 'locataire', 'en')
  expect(d.livrer).toHaveBeenCalledWith(NOUVEAU)
  // Le lien ne part qu'une fois le dossier dans sa colocation.
  const entree = d.rpc.mock.invocationCallOrder[d.rpc.mock.calls.length - 1]!
  expect(entree).toBeLessThan(d.livrer.mock.invocationCallOrder[0]!)
  expect(d.revalider.mock.calls.map((a) => a[0])).toEqual([
    '/espace',
    `/espace/colocations/${COLOC}`,
    `/espace/dossiers/${SORTANT}`,
  ])
})

test('le garant commun sorti laisse une part par colocataire couvert', async () => {
  d.membres = [membre({ id: SORTANT, loyer_cents: 80_000, colocataires_garantis: 2 }), membre()]
  reponses.departs_de_la_colocation = lus(depart({ garantis: 2, places: 2 }))
  await ouvrirRemplacant(INACTIF, remplacant())
  expect(appels('rattacher_remplacant')[0]![1]).toMatchObject({ le_loyer: 40_000 })
})

test.each([
  ['un bail solidaire', { id: COLOC, etendue: 'loyer_entier' }, 40_000],
  ['un sortant sans loyer', { id: COLOC, etendue: 'part' }, null],
])('aucune part n est proposee pour %s', async (_nom, colocation, loyer) => {
  d.colocation = colocation
  d.membres = [membre({ id: SORTANT, loyer_cents: loyer }), membre()]
  await ouvrirRemplacant(INACTIF, remplacant())
  expect(appels('rattacher_remplacant')[0]![1]).toMatchObject({ le_loyer: null })
})

test('la langue de l agence vaut pour le remplacant quand aucune n est choisie', async () => {
  await ouvrirRemplacant(INACTIF, remplacant())
  expect(d.langue).toHaveBeenCalledWith(NOUVEAU, 'locataire', 'fr')
})

test.each([
  ['une colocation mal ecrite', remplacant({ colocation: 'x' }), t.departs.remplacant.impossible],
  ['un sortant mal ecrit', remplacant({ sortant: '' }), t.departs.remplacant.impossible],
  ['aucune adresse', remplacant({ courriel: '' }), t.departs.remplacant.adresse],
  ['une adresse mal ecrite', remplacant({ courriel: 'nouveau' }), t.departs.remplacant.adresse],
  ['deux adresses', remplacant({ courriel: 'a@x.fr\nb@x.fr' }), t.departs.remplacant.adresse],
])('%s : rien ne s ouvre, et la saisie est rendue', async (_nom, saisie, message) => {
  expect(await ouvrirRemplacant(INACTIF, saisie)).toEqual({
    statut: 'erreur',
    message,
    courriel: String(saisie.get('courriel')),
  })
  expect(d.contexte).not.toHaveBeenCalled()
  expect(d.ouvrir).not.toHaveBeenCalled()
})

test.each([
  ['sans session', { etat: 'anonyme' }, t.erreurs.session],
  [
    'pour une agence non verifiee',
    { etat: 'rattache', agence: { statut: 'decouverte' } },
    t.erreurs.nonVerifiee,
  ],
])('aucun dossier ne s ouvre %s', async (_nom, contexte, message) => {
  d.contexte.mockResolvedValue({ ...contexte, supabase: client() })
  expect(await ouvrirRemplacant(INACTIF, remplacant())).toMatchObject({ statut: 'erreur', message })
  expect(d.ouvrir).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
})

test.each([
  [
    'les departs ne se lisent pas',
    () => (reponses.departs_de_la_colocation = { data: null, error: { code: '57014' } }),
  ],
  [
    'la base d avant la 0113',
    () => (reponses.departs_de_la_colocation = { data: null, error: { code: 'PGRST202' } }),
  ],
  [
    'le colocataire n a pas donne conge',
    // Une structure incoherente : une place sans conge ne suffit pas.
    () => (reponses.departs_de_la_colocation = lus(depart({ conge_le: null, places: 1 }))),
  ],
  [
    'sa place est deja prise',
    () => (reponses.departs_de_la_colocation = lus(depart({ places: 0, remplacants: [NOUVEAU] }))),
  ],
  [
    'le sortant n est pas de cette colocation',
    () => (reponses.departs_de_la_colocation = lus(depart({ dossier: VOISIN }))),
  ],
  ['la colocation est celle d une autre agence', () => (d.colocation = null)],
  ['les dossiers ne se lisent pas', () => (d.erreurMembres = { message: 'prive' })],
])('rien ne s ouvre quand %s', async (_nom, preparer) => {
  preparer()
  expect(await ouvrirRemplacant(INACTIF, remplacant())).toEqual({
    statut: 'erreur',
    message: t.departs.remplacant.impossible,
    courriel: 'nouveau@x.fr',
  })
  expect(d.ouvrir).not.toHaveBeenCalled()
  expect(appels('rattacher_remplacant')).toEqual([])
})

test.each([
  ['un colocataire en place', 'voisin@x.fr'],
  ['le garant d un colocataire', 'garant.voisin@x.fr'],
  ['le sortant lui-meme', 'SORTANT@x.fr'],
])('l adresse de %s ne s ouvre pas une seconde fois', async (_nom, courriel) => {
  expect(await ouvrirRemplacant(INACTIF, remplacant({ courriel }))).toEqual({
    statut: 'erreur',
    message: t.erreurs.dejaPresente,
    courriel,
  })
  expect(d.ouvrir).not.toHaveBeenCalled()
})

test.each([
  ['refuse', { statut: 'refuse' }],
  ['purge', { statut: 'expire' }],
  ['echu', { expire_le: new Date(Date.now() - 1000).toISOString() }],
])('l adresse d un dossier %s ne bloque pas, comme en base', async (_nom, champs) => {
  d.membres = [membre({ id: SORTANT, email_locataire: 'sortant@x.fr' }), membre(champs)]
  expect(await ouvrirRemplacant(INACTIF, remplacant({ courriel: 'voisin@x.fr' }))).toMatchObject({
    statut: 'ouvert',
  })
})

test.each([
  ['rend rien', async () => null],
  [
    'leve',
    async () => {
      throw new Error('reseau')
    },
  ],
])('une ouverture qui %s n appelle pas le rattachement', async (_nom, ouvrir) => {
  d.ouvrir.mockImplementation(ouvrir)
  expect(await ouvrirRemplacant(INACTIF, remplacant())).toEqual({
    statut: 'erreur',
    message: t.departs.remplacant.echec,
    courriel: 'nouveau@x.fr',
  })
  expect(appels('rattacher_remplacant')).toEqual([])
  expect(d.livrer).not.toHaveBeenCalled()
})

test.each([
  ['la base refuse', { data: false, error: null }],
  ['le declencheur leve', { data: null, error: { code: '42501', message: 'deja remplace' } }],
  ['l appel leve', new Error('reseau')],
])('quand %s, le dossier reste seul et l agence le sait', async (_nom, reponse) => {
  reponses.rattacher_remplacant = reponse
  expect(await ouvrirRemplacant(INACTIF, remplacant())).toEqual({
    statut: 'ouvert',
    dossier: NOUVEAU,
    rattache: false,
  })
  // Le locataire attend son lien : il part quand meme.
  expect(d.livrer).toHaveBeenCalledWith(NOUVEAU)
  // Un libelle constant, sans adresse ni identifiant.
  expect(journal.mock.calls).toEqual([['[agence] dossier ouvert hors colocation']])
})
