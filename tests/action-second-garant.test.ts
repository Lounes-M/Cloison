import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  capacite: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  lecture: vi.fn(),
  debit: vi.fn(),
  serveur: vi.fn(),
  entetes: vi.fn(),
  langue: vi.fn(),
  livraison: vi.fn(),
  revalider: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('next/headers', () => ({ headers: h.entetes }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: h.debit }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.capacite,
  clientPorteurDeLien: h.client,
}))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: h.livraison }))
vi.mock('@/lib/langue-preferee', () => ({ reglerLangueDossier: h.langue }))

import { designerSecondGarant, retirerSecondGarant } from '@/lib/locataire/action-second-garant'
import { secondGarant as texte } from '@/lib/content/locataire'
import { sessionPorteur } from '@/lib/content/session-porteur'

/**
 * Le second garant : seul le locataire du dossier affiche le designe ou le
 * retire, avec son propre jeton, et la base tranche. Aucun detail d'erreur ne
 * revient a l'ecran.
 */
const id = '11111111-1111-4111-8111-111111111111',
  autre = '22222222-2222-4222-8222-222222222222',
  second = '33333333-3333-4333-8333-333333333333'
const serveur = { role: 'serveur' }
const lectures: unknown[][] = []

function form(champs: Record<string, string> = {}) {
  const f = new FormData()
  for (const [k, v] of Object.entries({
    dossier: id,
    courriel: 'second@exemple.fr',
    ...champs,
  }))
    f.set(k, v)
  return f
}
const designer = (f = form()) => designerSecondGarant({ statut: 'inactif' }, f)
const retirer = (f = form()) => retirerSecondGarant({ statut: 'inactif' }, f)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  lectures.length = 0
  h.capacite.mockResolvedValue({
    capacite: { dossierId: id, partie: 'locataire' },
    jeton: 'jeton-locataire',
  })
  h.lecture.mockResolvedValue({
    data: { email_locataire: 'Locataire@Exemple.fr', email_garant: 'Garant@Exemple.fr' },
    error: null,
  })
  h.client.mockImplementation(() => ({
    rpc: h.rpc,
    from: (table: string) => ({
      select: (colonnes: string) => ({
        eq: (colonne: string, valeur: unknown) => ({
          maybeSingle: () => {
            lectures.push([table, colonnes, colonne, valeur])
            return h.lecture()
          },
        }),
      }),
    }),
  }))
  h.rpc.mockResolvedValue({ data: [{ dossier: second, jti: 'jti' }], error: null })
  h.debit.mockResolvedValue(true)
  h.serveur.mockResolvedValue(serveur)
  h.entetes.mockResolvedValue(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))
})

test.each([
  ['absente', undefined],
  ['vide', ''],
  ['sans arobase', 'second.exemple.fr'],
  ['sans domaine', 'second@'],
  ['trop longue', `${'a'.repeat(170)}@exemple.fr`],
])('refuse une adresse %s avant toute lecture', async (_nom, courriel) => {
  const f = form()
  if (courriel === undefined) f.delete('courriel')
  else f.set('courriel', courriel)
  expect(await designer(f)).toEqual({
    statut: 'erreur',
    message: texte.erreurs.adresse,
    valeur: courriel ?? '',
  })
  expect(h.capacite).not.toHaveBeenCalled()
  expect(h.debit).not.toHaveBeenCalled()
})

test.each([
  ['sans session', null, texte.erreurs.expire],
  [
    'avec la session d un garant',
    { capacite: { dossierId: id, partie: 'garant' }, jeton: 'j' },
    texte.erreurs.expire,
  ],
  [
    'depuis la page d un autre dossier',
    { capacite: { dossierId: autre, partie: 'locataire' }, jeton: 'j' },
    sessionPorteur.autreDossier,
  ],
])('ne designe personne %s', async (_nom, porteur, message) => {
  h.capacite.mockResolvedValue(porteur)
  expect(await designer()).toEqual({ statut: 'erreur', message })
  expect(await retirer()).toEqual({ statut: 'erreur', message })
  expect(h.debit).not.toHaveBeenCalled()
  expect(h.client).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.revalider).not.toHaveBeenCalled()
})

test('un formulaire sans champ dossier est refuse', async () => {
  const f = form()
  f.delete('dossier')
  expect(await designer(f)).toEqual({ statut: 'erreur', message: sessionPorteur.autreDossier })
  expect(await retirer(f)).toEqual({ statut: 'erreur', message: sessionPorteur.autreDossier })
  expect(h.rpc).not.toHaveBeenCalled()
})

test('designe le second garant avec le jeton du locataire et une adresse normalisee', async () => {
  expect(await designer(form({ courriel: '  Second@Exemple.FR ' }))).toEqual({
    statut: 'envoye',
    a: 'second@exemple.fr',
  })
  expect(h.client).toHaveBeenCalledWith('jeton-locataire')
  expect(lectures).toEqual([['dossiers', 'email_locataire, email_garant', 'id', id]])
  expect(h.rpc).toHaveBeenCalledWith('designer_second_garant', { courriel: 'second@exemple.fr' })
  // La livraison reprise est celle du dossier du second garant, pas du principal.
  expect(h.livraison).toHaveBeenCalledWith(second)
  expect(h.revalider).toHaveBeenCalledWith('/locataire')
})

test('le debit est compte par adresse d appelant, premiere de la chaine', async () => {
  await designer()
  expect(h.debit).toHaveBeenLastCalledWith(serveur, 'lien_garant', '203.0.113.7')
  h.entetes.mockResolvedValue(new Headers({ 'x-real-ip': '198.51.100.4' }))
  await designer()
  expect(h.debit).toHaveBeenLastCalledWith(serveur, 'lien_garant', '198.51.100.4')
  h.entetes.mockResolvedValue(new Headers())
  await designer()
  expect(h.debit).toHaveBeenLastCalledWith(serveur, 'lien_garant', 'inconnu')
})

test('un debit epuise arrete tout avant la base du porteur', async () => {
  h.debit.mockResolvedValue(false)
  expect(await designer()).toEqual({
    statut: 'erreur',
    message: texte.erreurs.debit,
    valeur: 'second@exemple.fr',
  })
  expect(h.client).not.toHaveBeenCalled()
  expect(h.rpc).not.toHaveBeenCalled()
})

test('un dossier illisible avec ce jeton est un lien expire', async () => {
  h.lecture.mockResolvedValue({ data: null, error: null })
  expect(await designer()).toEqual({ statut: 'erreur', message: texte.erreurs.expire })
  expect(h.rpc).not.toHaveBeenCalled()
})

test.each([
  ['le locataire', 'LOCATAIRE@exemple.fr'],
  ['le premier garant', ' garant@exemple.FR'],
])('refuse %s comme second garant, quelle que soit la casse', async (_nom, courriel) => {
  expect(await designer(form({ courriel }))).toEqual({
    statut: 'erreur',
    message: texte.erreurs.doublon,
    valeur: courriel,
  })
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.livraison).not.toHaveBeenCalled()
})

test('un dossier sans premier garant ne confond pas une adresse avec « null »', async () => {
  h.lecture.mockResolvedValue({
    data: { email_locataire: 'locataire@exemple.fr', email_garant: null },
    error: null,
  })
  expect(await designer()).toEqual({ statut: 'envoye', a: 'second@exemple.fr' })
})

test.each([
  ['une erreur de la base', { data: null, error: { message: 'detail prive' } }],
  ['une reponse qui n est pas une liste', { data: { dossier: second, jti: 'jti' }, error: null }],
  ['une liste vide', { data: [], error: null }],
  ['une emission sans dossier', { data: [{ jti: 'jti' }], error: null }],
  ['une emission sans jti', { data: [{ dossier: second }], error: null }],
])('%s est un refus sans detail ni livraison', async (_nom, reponse) => {
  h.rpc.mockResolvedValue(reponse)
  const etat = await designer()
  expect(etat).toEqual({
    statut: 'erreur',
    message: texte.erreurs.refus,
    valeur: 'second@exemple.fr',
  })
  expect(JSON.stringify(etat)).not.toContain('prive')
  expect(h.langue).not.toHaveBeenCalled()
  expect(h.livraison).not.toHaveBeenCalled()
  expect(h.revalider).not.toHaveBeenCalled()
})

test('un second garant qui a commence ne se remplace plus', async () => {
  h.rpc.mockResolvedValue({
    data: null,
    error: { message: 'Le second garant ne peut pas etre remplace.' },
  })
  expect(await designer()).toEqual({
    statut: 'erreur',
    message: texte.erreurs.fige,
    valeur: 'second@exemple.fr',
  })
})

test('les langues du nouveau dossier : celle de l ecran, et celle choisie pour le garant', async () => {
  await designer(form({ langueGarant: 'en' }))
  expect(h.langue.mock.calls).toEqual([
    [second, 'locataire', 'fr'],
    [second, 'garant', 'en'],
  ])
  h.langue.mockClear()
  await designer()
  expect(h.langue.mock.calls).toEqual([
    [second, 'locataire', 'fr'],
    [second, 'garant', 'fr'],
  ])
  h.langue.mockClear()
  await designer(form({ langueGarant: 'de' }))
  expect(h.langue.mock.calls[1]).toEqual([second, 'garant', 'fr'])
})

test.each([
  ['le debit', () => h.debit.mockRejectedValue(new Error('detail prive'))],
  ['la lecture du dossier', () => h.lecture.mockRejectedValue(new Error('detail prive'))],
  ['la designation', () => h.rpc.mockRejectedValue(new Error('detail prive'))],
  ['la langue', () => h.langue.mockRejectedValue(new Error('detail prive'))],
  ['la livraison', () => h.livraison.mockRejectedValue(new Error('detail prive'))],
])('une panne pendant %s reste privee', async (_nom, casser) => {
  casser()
  const etat = await designer()
  expect(etat).toEqual({
    statut: 'erreur',
    message: texte.erreurs.refus,
    valeur: 'second@exemple.fr',
  })
  expect(console.error).toHaveBeenCalledWith('[locataire] second garant impossible')
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('prive')
  expect(h.revalider).not.toHaveBeenCalled()
})

test('retire le second garant avec le jeton du locataire', async () => {
  h.rpc.mockResolvedValue({ data: true, error: null })
  expect(await retirer()).toEqual({ statut: 'retire' })
  expect(h.client).toHaveBeenCalledWith('jeton-locataire')
  expect(h.rpc).toHaveBeenCalledWith('retirer_second_garant')
  expect(h.revalider).toHaveBeenCalledWith('/locataire')
})

test('seul un vrai de la base vaut retrait', async () => {
  for (const reponse of [
    { data: false, error: null },
    { data: null, error: null },
    { data: 'true', error: null },
    { data: 1, error: null },
    { data: true, error: { message: 'detail prive' } },
  ]) {
    h.rpc.mockResolvedValue(reponse)
    expect(await retirer()).toEqual({ statut: 'erreur', message: texte.erreurs.retrait })
  }
  expect(h.revalider).not.toHaveBeenCalled()
})

test('une panne au retrait reste privee', async () => {
  h.rpc.mockRejectedValue(new Error('detail prive'))
  expect(await retirer()).toEqual({ statut: 'erreur', message: texte.erreurs.retrait })
  expect(console.error).toHaveBeenCalledWith('[locataire] retrait du second garant impossible')
  expect(h.revalider).not.toHaveBeenCalled()
})
