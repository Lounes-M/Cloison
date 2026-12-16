import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest'

const d = vi.hoisted(() => ({
  contexte: vi.fn(),
  revalider: vi.fn(),
  ouvrir: vi.fn(),
  livrer: vi.fn(),
  langue: vi.fn(),
  reglerLangue: vi.fn(),
  rpc: vi.fn(),
  ordre: [] as string[],
  ecritures: [] as { table: string; valeurs: unknown; filtres: unknown[][] }[],
  logement: null as unknown,
  ecriture: { error: null as unknown },
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: d.contexte }))
vi.mock('next/cache', () => ({ revalidatePath: d.revalider }))
vi.mock('@/lib/acces/session', () => ({ ouvrirDossierAvecLien: d.ouvrir }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: d.livrer }))
vi.mock('@/lib/courriels/notifications', () => ({
  prevenirSiLeStatutAChange: vi.fn(),
  statutActuel: vi.fn(),
}))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: d.langue, langueAction: d.langue }))
vi.mock('@/lib/langue-preferee', () => ({ reglerLangueDossier: d.reglerLangue }))

import { ouvrirUnDossier } from '@/lib/agences/action-dossier'
import { cautionnements as fr } from '@/lib/content/cautionnements'
import { cautionnements as en } from '@/lib/content/en/cautionnements'

// Le dossier d'un renouvellement (0111) : l'agence l'ouvre depuis l'acte qui
// arrive a terme. Rien ne s'ouvre, et aucun lien ne part au locataire, tant
// que l'acte ne peut pas se renouveler ; une fois le dossier ouvert, son lien
// avec l'acte precedent se note, ou l'agence apprend qu'il ne l'a pas ete.
const ACTE = '11111111-1111-4111-8111-111111111111'
const DOSSIER = '22222222-2222-4222-8222-222222222222'
const LOGEMENT = '33333333-3333-4333-8333-333333333333'
const COURRIEL = 'locataire@example.invalid'

let ligne: { data: unknown; error: unknown }
let lien: { data: unknown; error: unknown }
const renouvelable = {
  id: ACTE,
  environnement: 'production',
  duree: 'determinee',
  renouvele_par: null,
  dossier_renouvellement: null,
}

function client() {
  return {
    rpc: d.rpc,
    from: (table: string) => ({
      select: () => {
        const chaine = {
          eq: () => chaine,
          maybeSingle: async () => ({ data: d.logement, error: null }),
        }
        return chaine
      },
      update: (valeurs: unknown) => {
        const ecriture = { table, valeurs, filtres: [] as unknown[][] }
        d.ecritures.push(ecriture)
        const chaine = {
          eq: (...a: unknown[]) => (ecriture.filtres.push(['eq', ...a]), chaine),
          then: (r: (v: unknown) => unknown) => r(d.ecriture),
        }
        return chaine
      },
    }),
  }
}

function form(valeurs: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(valeurs)) f.set(k, v)
  return f
}
const ouvrir = (valeurs: Record<string, string> = {}) =>
  ouvrirUnDossier({ statut: 'inactif' }, form({ courriel: COURRIEL, ...valeurs }))
const appels = (nom: string) => d.rpc.mock.calls.filter((appel) => appel[0] === nom)

let journal: MockInstance<typeof console.error>
beforeEach(() => {
  d.ordre.length = 0
  d.ecritures.length = 0
  d.logement = null
  d.ecriture = { error: null }
  ligne = { data: renouvelable, error: null }
  lien = { data: true, error: null }
  d.langue.mockResolvedValue('fr')
  d.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { statut: 'verifiee' },
    supabase: client(),
  })
  d.ouvrir.mockImplementation(async () => {
    d.ordre.push('ouverture')
    return { dossierId: DOSSIER }
  })
  d.rpc.mockImplementation(async (nom: string) => {
    d.ordre.push(nom)
    if (nom === 'cautionnement_de_l_acte') return ligne
    if (nom === 'designer_renouvellement') return lien
    return { data: null, error: { message: 'inattendu' } }
  })
  journal = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  journal.mockRestore()
  vi.resetAllMocks()
})

test('le dossier s ouvre, puis son lien avec l acte precedent se note', async () => {
  expect(await ouvrir({ renouvelle: ACTE })).toEqual({
    statut: 'ouvert',
    email: COURRIEL,
    renouvellement: 'note',
  })
  // L'acte est verifie avant l'ouverture, le lien pose apres : jamais l'inverse.
  expect(d.ordre).toEqual(['cautionnement_de_l_acte', 'ouverture', 'designer_renouvellement'])
  expect(appels('cautionnement_de_l_acte')).toEqual([['cautionnement_de_l_acte', { le_id: ACTE }]])
  expect(appels('designer_renouvellement')).toEqual([
    ['designer_renouvellement', { le_dossier: DOSSIER, l_acte: ACTE }],
  ])
  expect(d.livrer).toHaveBeenCalledWith(DOSSIER)
  // L'acte, sa page de renouvellement et le registre montrent aussitot le dossier.
  expect(d.revalider.mock.calls.map((appel) => appel[0])).toEqual([
    '/espace',
    `/espace/actes/${ACTE}`,
    `/espace/actes/${ACTE}/renouveler`,
    '/espace/cautionnements',
  ])
  expect(journal).not.toHaveBeenCalled()
})

test('une duree que le registre ne connait pas se renouvelle aussi', async () => {
  ligne = { data: { ...renouvelable, duree: 'inconnue' }, error: null }
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({
    statut: 'ouvert',
    renouvellement: 'note',
  })
})

test.each([
  ['un acte de test', { ...renouvelable, environnement: 'sandbox' }],
  ['un engagement sans terme', { ...renouvelable, duree: 'indeterminee' }],
  ['un acte deja renouvele', { ...renouvelable, renouvele_par: DOSSIER }],
  ['un renouvellement deja ouvert', { ...renouvelable, dossier_renouvellement: DOSSIER }],
  ['un acte que la base ne rend pas', null],
  ['une ligne sans ses champs', { id: ACTE }],
  ['une reponse qui n est pas une ligne', 'oui'],
])('%s : rien ne s ouvre, et aucun lien ne part', async (_cas, data) => {
  ligne = { data, error: null }
  expect(await ouvrir({ renouvelle: ACTE })).toEqual({
    statut: 'erreur',
    message: fr.renouvellement.impossible,
    valeur: COURRIEL,
  })
  expect(d.ouvrir).not.toHaveBeenCalled()
  expect(d.livrer).not.toHaveBeenCalled()
  expect(appels('designer_renouvellement')).toEqual([])
  expect(d.revalider).not.toHaveBeenCalled()
})

test('un registre en panne, ou la base d avant la 0111, n ouvre rien non plus', async () => {
  for (const error of [{ message: 'panne' }, { code: 'PGRST202' }]) {
    ligne = { data: null, error }
    expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({
      statut: 'erreur',
      message: fr.renouvellement.impossible,
    })
  }
  // Meme une ligne valable ne suffit pas quand la base signale une erreur.
  ligne = { data: renouvelable, error: { message: 'panne' } }
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({ statut: 'erreur' })
  expect(d.ouvrir).not.toHaveBeenCalled()
})

test('le refus se lit dans la langue de l espace', async () => {
  d.langue.mockResolvedValue('en')
  ligne = { data: { ...renouvelable, environnement: 'sandbox' }, error: null }
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({
    message: en.renouvellement.impossible,
  })
  expect(en.renouvellement.impossible).not.toBe(fr.renouvellement.impossible)
})

test.each([
  'pas-un-uuid',
  `${ACTE} `,
  'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
  `${ACTE}/renouveler`,
  'null',
])('un acte mal designe (%s) n interroge ni la session ni la base', async (renouvelle) => {
  expect(await ouvrir({ renouvelle })).toEqual({
    statut: 'erreur',
    message: "Le dossier n'a pas pu être ouvert. Réessayez dans un instant.",
    valeur: COURRIEL,
  })
  expect(d.contexte).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
  expect(d.ouvrir).not.toHaveBeenCalled()
})

test('un lien que la base refuse ne defait pas le dossier : l agence l apprend', async () => {
  for (const reponse of [
    { data: false, error: null },
    { data: null, error: null },
    { data: null, error: { message: 'refus' } },
    { data: 'true', error: null },
    // Une erreur l'emporte, meme accompagnee d'un « oui ».
    { data: true, error: { message: 'refus' } },
  ]) {
    lien = reponse
    d.livrer.mockClear()
    expect(await ouvrir({ renouvelle: ACTE })).toEqual({
      statut: 'ouvert',
      email: COURRIEL,
      renouvellement: 'perdu',
    })
    // Le locataire recoit quand meme son lien : le dossier existe.
    expect(d.livrer).toHaveBeenCalledWith(DOSSIER)
  }
  // Le journal applicatif ne dit que ce qui s'est passe, sans identifiant ni adresse.
  expect(journal.mock.calls.every((appel) => appel.length === 1)).toBe(true)
  expect(new Set(journal.mock.calls.map((appel) => appel[0]))).toEqual(
    new Set(['[agence] renouvellement non note']),
  )
})

test('un dossier ordinaire ne touche pas au registre', async () => {
  expect(await ouvrir()).toEqual({ statut: 'ouvert', email: COURRIEL })
  expect(await ouvrir({ renouvelle: '' })).toEqual({ statut: 'ouvert', email: COURRIEL })
  expect(d.rpc).not.toHaveBeenCalled()
  expect(d.revalider.mock.calls.map((appel) => appel[0])).toEqual(['/espace', '/espace'])
})

test('le renouvellement garde le logement de l acte precedent', async () => {
  d.logement = { id: LOGEMENT, loyer_cents: 85000 }
  expect(await ouvrir({ renouvelle: ACTE, logement: LOGEMENT })).toEqual({
    statut: 'ouvert',
    email: COURRIEL,
    renouvellement: 'note',
  })
  expect(d.ecritures).toEqual([
    {
      table: 'dossiers',
      valeurs: { loyer_cents: 85000, logement_id: LOGEMENT },
      filtres: [['eq', 'id', DOSSIER]],
    },
  ])
  // Un complement perdu et un lien note se disent tous les deux.
  d.ecriture = { error: { message: 'refus' } }
  expect(await ouvrir({ renouvelle: ACTE, logement: LOGEMENT })).toEqual({
    statut: 'ouvert',
    email: COURRIEL,
    incomplet: true,
    renouvellement: 'note',
  })
})

test('une agence non verifiee ou une session perdue ne lisent pas le registre', async () => {
  d.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { statut: 'decouverte' },
    supabase: client(),
  })
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({ statut: 'erreur', valeur: COURRIEL })
  d.contexte.mockResolvedValue({ etat: 'anonyme' })
  expect(await ouvrir({ renouvelle: ACTE })).toEqual({
    statut: 'erreur',
    message: 'Session expirée.',
  })
  expect(d.rpc).not.toHaveBeenCalled()
  expect(d.ouvrir).not.toHaveBeenCalled()
})

test('une ouverture qui echoue ne pose aucun lien', async () => {
  d.ouvrir.mockResolvedValue(null)
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({ statut: 'erreur', valeur: COURRIEL })
  d.ouvrir.mockRejectedValue(new Error('panne'))
  expect(await ouvrir({ renouvelle: ACTE })).toMatchObject({ statut: 'erreur', valeur: COURRIEL })
  expect(appels('designer_renouvellement')).toEqual([])
  expect(d.revalider).not.toHaveBeenCalled()
})
