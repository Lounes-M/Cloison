import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  capacite: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  revalider: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.capacite,
  clientPorteurDeLien: h.client,
}))

import { candidatureComplete } from '@/lib/content/candidature-complete'
import { sessionPorteur } from '@/lib/content/session-porteur'
import {
  declarerMaGarantie,
  partagerMonDossierFacile,
  retirerMaGarantie,
  retirerMonDossierFacile,
} from '@/lib/locataire/action-candidature-complete'
import { lireMaCandidature } from '@/lib/locataire/candidature'
import { HOTE_DOSSIERFACILE } from '@/lib/locataire/dossierfacile'
import { ouvrirLienDossierFacile } from '@/lib/locataire/scelle-dossierfacile'

/**
 * Ce que le locataire ajoute a sa candidature (0112) : seul le locataire du
 * dossier affiche ecrit, avec son propre jeton, et la base tranche. Le lien
 * part scelle, et aucun detail d'erreur ne revient a l'ecran.
 */
const id = '11111111-1111-4111-8111-111111111111',
  autre = '22222222-2222-4222-8222-222222222222'
const jeton = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const lien = `https://${HOTE_DOSSIERFACILE}/file/${jeton}`
const t = candidatureComplete.locataire

function form(champs: Record<string, string> = {}) {
  const f = new FormData()
  for (const [k, v] of Object.entries({ dossier: id, ...champs })) f.set(k, v)
  return f
}
const inactif = { statut: 'inactif' } as const
const partager = (f = form({ lien })) => partagerMonDossierFacile(inactif, f)
const retirerLien = (f = form()) => retirerMonDossierFacile(inactif, f)
const declarer = (f = form({ organisme: 'visale' })) => declarerMaGarantie(inactif, f)
const retirerGarantie = (f = form()) => retirerMaGarantie(inactif, f)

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
  h.capacite.mockResolvedValue({
    capacite: { dossierId: id, partie: 'locataire' },
    jeton: 'jeton-locataire',
  })
  h.client.mockImplementation(() => ({ rpc: h.rpc }))
  h.rpc.mockResolvedValue({ data: true, error: null })
})

test.each([
  ['sans session', null, 'expire'],
  [
    'avec la session d un garant',
    { capacite: { dossierId: id, partie: 'garant' }, jeton: 'j' },
    'expire',
  ],
  [
    'depuis la page d un autre dossier',
    { capacite: { dossierId: autre, partie: 'locataire' }, jeton: 'j' },
    'autre',
  ],
] as const)('rien ne s ecrit %s', async (_nom, porteur, motif) => {
  h.capacite.mockResolvedValue(porteur)
  const attendu = (expire: string) => ({
    statut: 'erreur',
    message: motif === 'autre' ? sessionPorteur.autreDossier : expire,
  })
  expect(await partager()).toEqual(attendu(t.dossierfacile.erreurs.expire))
  expect(await retirerLien()).toEqual(attendu(t.dossierfacile.erreurs.expire))
  expect(await declarer()).toEqual(attendu(t.garantie.erreurs.expire))
  expect(await retirerGarantie()).toEqual(attendu(t.garantie.erreurs.expire))
  expect(h.client).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.revalider).not.toHaveBeenCalled()
})

test('un formulaire sans champ dossier est refuse', async () => {
  for (const [action, champs] of [
    [partagerMonDossierFacile, { lien }],
    [retirerMonDossierFacile, {}],
    [declarerMaGarantie, { organisme: 'visale' }],
    [retirerMaGarantie, {}],
  ] as const) {
    const f = form(champs)
    f.delete('dossier')
    expect(await action(inactif, f)).toEqual({
      statut: 'erreur',
      message: sessionPorteur.autreDossier,
    })
  }
  expect(h.rpc).not.toHaveBeenCalled()
})

test('le lien part scelle, avec sa forme, sous le jeton du locataire', async () => {
  expect(await partager(form({ lien: `  ${lien}?mtm_campaign=x ` }))).toEqual({ statut: 'fait' })
  expect(h.client).toHaveBeenCalledWith('jeton-locataire')
  expect(h.rpc).toHaveBeenCalledTimes(1)
  const [fonction, arguments_] = h.rpc.mock.calls[0]!
  expect(fonction).toBe('partager_mon_dossierfacile')
  expect(Object.keys(arguments_)).toEqual(['le_scelle', 'la_sorte'])
  expect(arguments_.la_sorte).toBe('complet')
  // Ni l'adresse ni son identifiant ne voyagent en clair vers la base.
  expect(JSON.stringify(arguments_)).not.toContain(jeton)
  expect(JSON.stringify(arguments_)).not.toContain('dossierfacile.logement')
  // Le scelle porte le dossier du locataire : il ne s'ouvre que pour lui.
  expect(ouvrirLienDossierFacile(arguments_.le_scelle, id)).toBe(lien)
  expect(() => ouvrirLienDossierFacile(arguments_.le_scelle, autre)).toThrow()
  expect(h.revalider).toHaveBeenCalledWith('/locataire')
})

test('la synthese est partagee comme telle', async () => {
  await partager(form({ lien: lien.replace('/file/', '/public-file/') }))
  expect(h.rpc.mock.calls[0]![1].la_sorte).toBe('synthese')
})

test.each([
  ['absent', undefined],
  ['vide', ''],
  ['un autre site', `https://exemple.fr/file/${jeton}`],
  ['le site sans partage', 'https://www.dossierfacile.logement.gouv.fr/'],
])('un lien %s est refuse avant toute lecture de session', async (_nom, saisie) => {
  const f = form()
  if (saisie !== undefined) f.set('lien', saisie)
  expect(await partager(f)).toEqual({
    statut: 'erreur',
    message: t.dossierfacile.erreurs.lien,
    valeur: saisie ?? '',
  })
  expect(h.capacite).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
})

test('une saisie demesuree n est rendue que tronquee', async () => {
  const retour = await partager(form({ lien: 'x'.repeat(5000) }))
  expect(retour).toMatchObject({ statut: 'erreur', message: t.dossierfacile.erreurs.lien })
  expect((retour as { valeur: string }).valeur).toHaveLength(300)
})

test.each([
  ['un refus de la base', { data: false, error: null }],
  ['une reponse vide', { data: null, error: null }],
  ['une erreur', { data: null, error: { message: 'detail interne', code: '42501' } }],
])('le partage echoue sur %s sans rien reveler ni rendre le lien', async (_nom, reponse) => {
  h.rpc.mockResolvedValue(reponse)
  expect(await partager()).toEqual({ statut: 'erreur', message: t.dossierfacile.erreurs.refus })
  expect(h.revalider).not.toHaveBeenCalled()
})

test('une panne pendant le partage ne journalise ni le lien ni la cause', async () => {
  h.rpc.mockRejectedValue(new Error(`reseau ${lien}`))
  expect(await partager()).toEqual({ statut: 'erreur', message: t.dossierfacile.erreurs.refus })
  expect(erreurs.mock.calls).toEqual([['[locataire] partage du DossierFacile impossible']])
})

test('sans cle maitresse, rien ne part vers la base', async () => {
  const cle = process.env.CLE_MAITRESSE
  delete process.env.CLE_MAITRESSE
  try {
    expect(await partager()).toEqual({ statut: 'erreur', message: t.dossierfacile.erreurs.refus })
    expect(h.rpc).not.toHaveBeenCalled()
  } finally {
    process.env.CLE_MAITRESSE = cle
  }
})

test('le lien se retire, et un refus de la base se dit sans detail', async () => {
  expect(await retirerLien()).toEqual({ statut: 'fait' })
  expect(h.rpc).toHaveBeenCalledWith('retirer_mon_dossierfacile')
  expect(h.revalider).toHaveBeenCalledWith('/locataire')

  h.revalider.mockClear()
  h.rpc.mockResolvedValue({ data: false, error: null })
  expect(await retirerLien()).toEqual({
    statut: 'erreur',
    message: t.dossierfacile.erreurs.retrait,
  })
  h.rpc.mockRejectedValue(new Error('reseau'))
  expect(await retirerLien()).toEqual({
    statut: 'erreur',
    message: t.dossierfacile.erreurs.retrait,
  })
  expect(erreurs.mock.calls).toEqual([['[locataire] retrait du DossierFacile impossible']])
  expect(h.revalider).not.toHaveBeenCalled()
})

test('Visale se declare sans nom, meme si un nom traine dans le formulaire', async () => {
  expect(await declarer(form({ organisme: 'visale', nom: 'Reste d une saisie' }))).toEqual({
    statut: 'fait',
  })
  expect(h.client).toHaveBeenCalledWith('jeton-locataire')
  expect(h.rpc).toHaveBeenCalledWith('declarer_ma_garantie', {
    l_organisme: 'visale',
    le_nom: null,
  })
  expect(h.revalider).toHaveBeenCalledWith('/locataire')
})

test('un autre organisme est declare avec son nom nettoye', async () => {
  expect(await declarer(form({ organisme: 'autre', nom: '  Garant   Étudiant ' }))).toEqual({
    statut: 'fait',
  })
  expect(h.rpc).toHaveBeenCalledWith('declarer_ma_garantie', {
    l_organisme: 'autre',
    le_nom: 'Garant Étudiant',
  })
})

test('un choix inconnu ou un nom illisible sont refuses avant toute lecture de session', async () => {
  expect(await declarer(form({ organisme: 'physique' }))).toEqual({
    statut: 'erreur',
    message: t.garantie.erreurs.organisme,
  })
  expect(await declarer(form())).toEqual({
    statut: 'erreur',
    message: t.garantie.erreurs.organisme,
  })
  expect(await declarer(form({ organisme: 'autre', nom: ' <b>x</b> ' }))).toEqual({
    statut: 'erreur',
    message: t.garantie.erreurs.nom,
    valeur: '<b>x</b>',
  })
  expect(await declarer(form({ organisme: 'autre' }))).toEqual({
    statut: 'erreur',
    message: t.garantie.erreurs.nom,
    valeur: '',
  })
  expect(h.capacite).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
})

test('la base refuse la declaration : le nom saisi revient, pas le detail', async () => {
  h.rpc.mockResolvedValue({ data: false, error: null })
  expect(await declarer(form({ organisme: 'autre', nom: 'Garantme' }))).toEqual({
    statut: 'erreur',
    message: t.garantie.erreurs.refus,
    valeur: 'Garantme',
  })
  h.rpc.mockResolvedValue({ data: null, error: { message: 'detail interne' } })
  expect(await declarer()).toEqual({ statut: 'erreur', message: t.garantie.erreurs.refus })
  h.rpc.mockRejectedValue(new Error('reseau'))
  expect(await declarer()).toEqual({ statut: 'erreur', message: t.garantie.erreurs.refus })
  expect(erreurs.mock.calls).toEqual([['[locataire] declaration de garantie impossible']])
  expect(h.revalider).not.toHaveBeenCalled()
})

test('la declaration se retire, et un refus de la base se dit sans detail', async () => {
  expect(await retirerGarantie()).toEqual({ statut: 'fait' })
  expect(h.rpc).toHaveBeenCalledWith('retirer_ma_garantie')
  expect(h.revalider).toHaveBeenCalledWith('/locataire')

  h.revalider.mockClear()
  h.rpc.mockResolvedValue({ data: false, error: null })
  expect(await retirerGarantie()).toEqual({ statut: 'erreur', message: t.garantie.erreurs.retrait })
  h.rpc.mockRejectedValue(new Error('reseau'))
  expect(await retirerGarantie()).toEqual({ statut: 'erreur', message: t.garantie.erreurs.retrait })
  expect(erreurs.mock.calls).toEqual([['[locataire] retrait de la garantie impossible']])
  expect(h.revalider).not.toHaveBeenCalled()
})

/** La lecture d'appoint de l'espace du locataire. */
const lue = {
  partageable: true,
  declarable: false,
  dossierfacile: {
    sorte: 'complet',
    partage_le: '2026-12-16T10:00:00+00:00',
    ouvertures: 2,
    ouvert_le: '2026-12-16T11:30:00+00:00',
  },
  garantie: { organisme: 'autre', nom: 'Garantme', declaree_le: '2026-12-15T09:00:00+00:00' },
}
const lire = (reponse: unknown) =>
  lireMaCandidature({ rpc: vi.fn().mockResolvedValue(reponse) } as never)

test('la candidature se lit telle que la base la rend', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: lue, error: null })
  expect(await lireMaCandidature({ rpc } as never)).toEqual(lue)
  expect(rpc).toHaveBeenCalledWith('ma_candidature')
  const vide = { partageable: true, declarable: true, dossierfacile: null, garantie: null }
  expect(await lire({ data: vide, error: null })).toEqual(vide)
})

test('un champ en trop, un scelle par exemple, ne traverse pas la lecture', async () => {
  const bavarde = { ...lue, dossierfacile: { ...lue.dossierfacile, scelle: 'AAAA' }, autre: 1 }
  expect(await lire({ data: bavarde, error: null })).toEqual(lue)
})

test.each([
  ['un dossier que la base ne rend pas', { data: null, error: null }],
  ['une forme inattendue', { data: { ...lue, partageable: 'oui' }, error: null }],
  [
    'une sorte inconnue',
    { data: { ...lue, dossierfacile: { ...lue.dossierfacile, sorte: 'x' } }, error: null },
  ],
  [
    'un organisme inconnu',
    { data: { ...lue, garantie: { ...lue.garantie, organisme: 'x' } }, error: null },
  ],
  [
    'un compte negatif',
    { data: { ...lue, dossierfacile: { ...lue.dossierfacile, ouvertures: -1 } }, error: null },
  ],
])('%s ne rend rien, sans bruit', async (_nom, reponse) => {
  expect(await lire(reponse)).toBeNull()
  expect(erreurs).not.toHaveBeenCalled()
})

test('une base qui ne connait pas encore la fonction se tait, une panne se signale d un mot', async () => {
  expect(await lire({ data: null, error: { code: 'PGRST202', message: 'introuvable' } })).toBeNull()
  expect(erreurs).not.toHaveBeenCalled()
  expect(await lire({ data: null, error: { code: '57014', message: 'detail interne' } })).toBeNull()
  expect(
    await lireMaCandidature({ rpc: vi.fn().mockRejectedValue(new Error('reseau')) } as never),
  ).toBeNull()
  expect(erreurs.mock.calls).toEqual([
    ['[locataire] candidature illisible'],
    ['[locataire] candidature illisible'],
  ])
})
