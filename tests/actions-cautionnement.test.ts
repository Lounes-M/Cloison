import { beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  langue: vi.fn(),
  rpc: vi.fn(),
  revalider: vi.fn(),
  chercher: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: h.langue }))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('@/lib/agences/cautionnements', () => ({
  FILTRES: ['en_cours', 'fin_proche', 'termines', 'tous'],
  chercherRegistre: h.chercher,
}))

import {
  annulerEvenement,
  chercherCautionnements,
  noterEvenement,
} from '@/lib/agences/action-cautionnement'
import { cautionnements as en } from '@/lib/content/en/cautionnements'
import { cautionnements as fr } from '@/lib/content/cautionnements'

// Ce que l'agence fait depuis le registre des cautionnements (0111) : noter un
// evenement, l'annuler, chercher un nom. La base decide ; l'action relaie.
const ACTE = '11111111-1111-4111-8111-111111111111'
const EVENEMENT = '33333333-3333-4333-8333-333333333333'
const INACTIF = { statut: 'inactif' } as const
const session = (statut = 'verifiee') => ({
  etat: 'rattache',
  agence: { id: 'a', statut },
  utilisateurId: 'u',
  supabase: { rpc: h.rpc },
})
function formulaire(champs: Record<string, string>) {
  const form = new FormData()
  for (const [k, v] of Object.entries(champs)) form.set(k, v)
  return form
}
const finBail = (o: Record<string, string> = {}) =>
  formulaire({ acte: ACTE, nature: 'fin_bail', effet: '2027-06-30', ...o })
const resiliation = (o: Record<string, string> = {}) =>
  formulaire({ acte: ACTE, nature: 'resiliation', effet: '2027-08-31', recu: '2027-01-10', ...o })

beforeEach(() => {
  vi.resetAllMocks()
  h.langue.mockResolvedValue('fr')
  h.contexte.mockResolvedValue(session())
  h.rpc.mockResolvedValue({ data: EVENEMENT, error: null })
})

describe('noter un evenement', () => {
  test('la fin du bail part a la base, sans date de reception', async () => {
    expect(await noterEvenement(INACTIF, finBail())).toEqual({
      statut: 'succes',
      message: fr.acte.noter.succes,
    })
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('noter_evenement_cautionnement', {
      le_id: ACTE,
      la_nature: 'fin_bail',
      l_effet: '2027-06-30',
      la_reception: null,
    })
    expect(h.revalider.mock.calls.map(([chemin]) => chemin)).toEqual([
      `/espace/actes/${ACTE}`,
      '/espace/cautionnements',
      '/espace',
    ])
    // Une date de reception glissee dans ce formulaire n'atteint pas la base.
    h.rpc.mockClear()
    await noterEvenement(INACTIF, finBail({ recu: '2027-01-10' }))
    expect(h.rpc.mock.calls[0]![1]).toEqual({
      le_id: ACTE,
      la_nature: 'fin_bail',
      l_effet: '2027-06-30',
      la_reception: null,
    })
  })

  test('la resiliation part avec sa date de reception', async () => {
    expect(await noterEvenement(INACTIF, resiliation())).toMatchObject({ statut: 'succes' })
    expect(h.rpc.mock.calls[0]![1]).toEqual({
      le_id: ACTE,
      la_nature: 'resiliation',
      l_effet: '2027-08-31',
      la_reception: '2027-01-10',
    })
  })

  test.each([
    ['un acte qui n est pas un identifiant', finBail({ acte: 'acte-1' })],
    ['une nature inconnue', finBail({ nature: 'deces' })],
    ['une date d effet absente', formulaire({ acte: ACTE, nature: 'fin_bail' })],
    ['une date qui n en est pas une', finBail({ effet: '30/06/2027' })],
    ['un jour qui n existe pas', finBail({ effet: '2027-02-30' })],
    [
      'une resiliation sans reception',
      formulaire({ acte: ACTE, nature: 'resiliation', effet: '2027-08-31' }),
    ],
    ['une reception mal ecrite', resiliation({ recu: 'hier' })],
  ])('%s est refuse avant la session et la base', async (_, form) => {
    expect(await noterEvenement(INACTIF, form)).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.refus,
    })
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['une session anonyme', { etat: 'anonyme' }],
    ['un compte sans agence', { etat: 'non-rattache' }],
    ['une agence en decouverte', session('decouverte')],
  ])('%s ne note rien', async (_, contexte) => {
    h.contexte.mockResolvedValue(contexte)
    expect(await noterEvenement(INACTIF, finBail())).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.erreur,
    })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('une session a renouveler redirige : l action ne la rattrape pas', async () => {
    const redirection = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;/x' })
    h.contexte.mockRejectedValue(redirection)
    await expect(noterEvenement(INACTIF, finBail())).rejects.toBe(redirection)
    await expect(annulerEvenement(INACTIF, annulation())).rejects.toBe(redirection)
  })

  test('un refus de la base se dit par les dates, sans rien revalider', async () => {
    h.rpc.mockImplementation(async (nom: string) =>
      nom === 'noter_evenement_cautionnement'
        ? { data: null, error: null }
        : { data: { evenements: [] }, error: null },
    )
    expect(await noterEvenement(INACTIF, finBail())).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.refus,
    })
    expect(h.rpc.mock.calls.map(([nom]) => nom)).toEqual([
      'noter_evenement_cautionnement',
      'cautionnement_de_l_acte',
    ])
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('un evenement de meme nature deja note se dit a part', async () => {
    h.rpc.mockImplementation(async (nom: string) =>
      nom === 'noter_evenement_cautionnement'
        ? { data: null, error: null }
        : { data: { evenements: [{ nature: 'fin_bail' }] }, error: null },
    )
    expect(await noterEvenement(INACTIF, finBail())).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.doublon,
    })
    // L'autre nature, elle, n'est pas un doublon : ce sont ses dates qui sont refusees.
    expect(await noterEvenement(INACTIF, resiliation())).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.refus,
    })
  })

  test('une panne de la base, ou une reponse qui leve, ne passe pas pour un refus de dates', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'SECRET' } })
    const panne = await noterEvenement(INACTIF, finBail())
    expect(panne).toEqual({ statut: 'erreur', message: fr.acte.noter.erreur })
    h.rpc.mockRejectedValue(new Error('SECRET'))
    expect(await noterEvenement(INACTIF, finBail())).toEqual(panne)
    expect(JSON.stringify(panne)).not.toContain('SECRET')
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('les messages suivent la langue de l espace', async () => {
    h.langue.mockResolvedValue('en')
    expect(await noterEvenement(INACTIF, finBail())).toEqual({
      statut: 'succes',
      message: en.acte.noter.succes,
    })
  })
})

const annulation = (o: Record<string, string> = {}) =>
  formulaire({ acte: ACTE, evenement: EVENEMENT, ...o })

describe('annuler un evenement', () => {
  test('la base annule, et les trois pages se relisent', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    expect(await annulerEvenement(INACTIF, annulation())).toEqual({
      statut: 'succes',
      message: fr.acte.annule,
    })
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('annuler_evenement_cautionnement', {
      l_evenement: EVENEMENT,
    })
    expect(h.revalider).toHaveBeenCalledTimes(3)
  })

  test.each([
    ['un evenement inconnu de la base', { data: false, error: null }],
    ['une reponse vide', { data: null, error: null }],
    ['une panne', { data: null, error: { message: 'x' } }],
  ])('%s : rien n est annonce annule', async (_, reponse) => {
    h.rpc.mockResolvedValue(reponse)
    expect(await annulerEvenement(INACTIF, annulation())).toEqual({
      statut: 'erreur',
      message: fr.acte.noter.erreur,
    })
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('des identifiants mal formes, ou une agence non verifiee, n atteignent pas la base', async () => {
    for (const form of [annulation({ evenement: 'x' }), annulation({ acte: '' })])
      expect(await annulerEvenement(INACTIF, form)).toMatchObject({ statut: 'erreur' })
    expect(h.contexte).not.toHaveBeenCalled()
    h.contexte.mockResolvedValue(session('decouverte'))
    expect(await annulerEvenement(INACTIF, annulation())).toMatchObject({ statut: 'erreur' })
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('chercher dans le registre', () => {
  const trouve = { etat: 'lu', lignes: [{ id: ACTE }], total: 1, complet: true }
  const recherche = (o: Record<string, string> = {}) =>
    formulaire({ filtre: 'en_cours', q: '  Martin ', ...o })

  test('la recherche se fait sous la session de l agence, sur l affichage choisi', async () => {
    h.chercher.mockResolvedValue(trouve)
    expect(await chercherCautionnements(INACTIF, recherche({ filtre: 'termines' }))).toEqual({
      statut: 'trouve',
      recherche: 'Martin',
      lignes: [{ id: ACTE }],
      total: 1,
      complet: true,
    })
    expect(h.chercher).toHaveBeenCalledExactlyOnceWith(
      session().supabase,
      'termines',
      'Martin',
      expect.any(AbortSignal),
    )
  })

  test.each([
    ['une recherche vide', recherche({ q: '' })],
    ['une seule lettre', recherche({ q: ' a ' })],
    ['plus de quatre-vingts caracteres', recherche({ q: 'x'.repeat(81) })],
    ['un affichage inconnu', recherche({ filtre: 'archives' })],
    [
      'un fichier a la place du texte',
      (() => {
        const form = recherche()
        form.set('q', new File(['x'], 'q.txt'))
        return form
      })(),
    ],
  ])('%s ne lit pas le registre', async (_, form) => {
    expect(await chercherCautionnements(INACTIF, form)).toEqual({
      statut: 'erreur',
      message: fr.recherche.court,
    })
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.chercher).not.toHaveBeenCalled()
  })

  test('sans agence, la recherche ne part pas', async () => {
    h.contexte.mockResolvedValue({ etat: 'anonyme' })
    expect(await chercherCautionnements(INACTIF, recherche())).toEqual({
      statut: 'erreur',
      message: fr.recherche.erreur,
    })
    expect(h.chercher).not.toHaveBeenCalled()
  })

  test('une base d avant la 0111 se dit indisponible, une panne se dit sans son motif', async () => {
    h.chercher.mockResolvedValue({ etat: 'absent' })
    expect(await chercherCautionnements(INACTIF, recherche())).toEqual({
      statut: 'erreur',
      message: fr.indisponible,
    })
    h.chercher.mockRejectedValue(new Error('SECRET'))
    const panne = await chercherCautionnements(INACTIF, recherche())
    expect(panne).toEqual({ statut: 'erreur', message: fr.recherche.erreur })
    expect(JSON.stringify(panne)).not.toContain('SECRET')
  })
})
