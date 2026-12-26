import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const doubles = vi.hoisted(() => ({
  contexte: vi.fn(),
  reserver: vi.fn(),
  lire: vi.fn(),
  piece: vi.fn(),
  employeur: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: doubles.contexte }))
vi.mock('@/lib/coffre/ouverture-supabase', () => ({
  baseOuvertureSupabase: () => ({ piece: doubles.piece }),
}))
vi.mock('@/lib/coffre/ouverture', () => ({ lireProprietesPourLAgence: doubles.lire }))
vi.mock('@/lib/indices/employeur', () => ({ controlerEmployeur: doubles.employeur }))
import { controlerEmployeurPour, lireProprietesPour } from '@/lib/indices/acces'

/**
 * Les deux points d'entree des indices sur un bulletin de paie.
 *
 * L'ordre est la regle : demande explicite, activation, session, forme du
 * numero, reservation en base, et seulement ensuite l'annuaire ou le coffre.
 * Chaque refus doit arriver avant l'etape qu'il protege.
 */

const id = '11111111-1111-4111-8111-111111111111'
const SIRET = '12345678200010'
const TROUVE = {
  etat: 'trouve',
  denomination: 'ATELIER FICTIF DU PARC',
  enActivite: true,
  creeeLe: '2011-04-01',
  cesseeLe: null,
  activite: '25.62B',
  etablissement: null,
}
const PROPRIETES = {
  producteur: 'Moteur PDF fictif 3.2',
  createur: 'Paie fictive 12',
  creeLe: '2026-11-28T09:30:00Z',
  modifieLe: '2026-11-28T09:30:00Z',
  xmpProducteur: null,
  xmpOutil: null,
  xmpCreeLe: null,
  xmpModifieLe: null,
  enregistrements: 1,
  signe: false,
}

type Options = { origine?: string; explicite?: string; corps?: string; taille?: string }
const requete = (
  indice: 'employeur' | 'proprietes',
  {
    origine = 'https://cloison.invalid',
    explicite = 'demande-explicite',
    corps,
    taille,
  }: Options = {},
) =>
  new Request(`https://cloison.invalid/espace/pieces/${id}/${indice}`, {
    method: 'POST',
    headers: {
      origin: origine,
      'x-cloison-indice': explicite,
      ...(taille === undefined ? {} : { 'content-length': taille }),
    },
    body: corps,
  })
const saisie = (siret: unknown = SIRET) => JSON.stringify({ siret })

beforeEach(() => {
  vi.stubEnv('CONTROLE_EMPLOYEUR_ACTIF', 'true')
  vi.stubEnv('LECTURE_PROPRIETES_PDF_ACTIVE', 'true')
  vi.stubEnv('LOGICIELS_DE_PAIE_RECONNUS', 'Paie fictive|Moteur PDF fictif')
  doubles.contexte.mockResolvedValue({
    etat: 'rattache',
    email: 'agence@example.invalid',
    supabase: { rpc: doubles.reserver },
  })
  doubles.reserver.mockResolvedValue({ data: true, error: null })
  doubles.lire.mockResolvedValue(PROPRIETES)
  doubles.piece.mockResolvedValue({ dossierId: id })
  doubles.employeur.mockResolvedValue(TROUVE)
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

describe('le controle de l employeur', () => {
  test('une demande reservee rend ce que l annuaire dit, sans cache', async () => {
    const reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(200)
    expect(reponse.headers.get('cache-control')).toBe('no-store')
    expect(await reponse.json()).toEqual(TROUVE)
    expect(doubles.reserver).toHaveBeenCalledExactlyOnceWith('reserver_indice_bulletin', {
      la_piece: id,
      l_indice: 'employeur',
    })
    expect(doubles.employeur).toHaveBeenCalledExactlyOnceWith(SIRET)
    // La piece n'est pas ouverte pour ce controle.
    expect(doubles.lire).not.toHaveBeenCalled()
    expect(doubles.piece).not.toHaveBeenCalled()
  })

  test('le numero est accepte avec ses espaces, et part sans eux', async () => {
    const reponse = await controlerEmployeurPour(
      requete('employeur', { corps: saisie('123 456 782 00010') }),
      id,
    )
    expect(reponse.status).toBe(200)
    expect(doubles.employeur).toHaveBeenCalledExactlyOnceWith(SIRET)
  })

  test.each([
    ['https://tiers.invalid', 'demande-explicite'],
    ['null', 'demande-explicite'],
    ['https://cloison.invalid', ''],
    ['https://cloison.invalid', 'verification-explicite'],
  ])('refuse une requete non explicite de meme origine', async (origine, explicite) => {
    const reponse = await controlerEmployeurPour(
      requete('employeur', { origine, explicite, corps: saisie() }),
      id,
    )
    expect(reponse.status).toBe(403)
    expect(doubles.contexte).not.toHaveBeenCalled()
  })

  test('sans activation explicite, rien n est reserve ni demande', async () => {
    vi.stubEnv('CONTROLE_EMPLOYEUR_ACTIF', '')
    const reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(503)
    expect(doubles.contexte).not.toHaveBeenCalled()
    expect(doubles.employeur).not.toHaveBeenCalled()
  })

  test('l activation de l autre indice n ouvre pas celui-ci', async () => {
    vi.stubEnv('CONTROLE_EMPLOYEUR_ACTIF', 'false')
    expect(
      (await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)).status,
    ).toBe(503)
  })

  test('un identifiant qui n est pas un UUID ne touche a rien', async () => {
    const reponse = await controlerEmployeurPour(
      requete('employeur', { corps: saisie() }),
      'pas-un-uuid',
    )
    expect(reponse.status).toBe(404)
    expect(doubles.contexte).not.toHaveBeenCalled()
  })

  test.each(['anonyme', 'non-rattache'])('aucun controle pour %s', async (etat) => {
    doubles.contexte.mockResolvedValue({ etat })
    expect(
      (await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)).status,
    ).toBe(401)
    expect(doubles.reserver).not.toHaveBeenCalled()
    expect(doubles.employeur).not.toHaveBeenCalled()
  })

  test.each([
    ['sans corps', undefined],
    ['un corps vide', ''],
    ['un corps qui n est pas du JSON', 'siret=12345678200010'],
    ['un tableau', JSON.stringify([SIRET])],
    ['un numero trop court', saisie('1234567820001')],
    ['une cle fausse', saisie('12345678200011')],
    ['un nombre', saisie(12345678200010)],
    ['un champ de trop', JSON.stringify({ siret: SIRET, piece: id })],
    ['une saisie demesuree', saisie('1'.repeat(41))],
    ['un corps demesure', JSON.stringify({ siret: SIRET, bourrage: 'x'.repeat(300) })],
  ])('%s ne reserve rien et n inscrit rien au journal', async (_nom, corps) => {
    const reponse = await controlerEmployeurPour(requete('employeur', { corps }), id)
    expect(reponse.status).toBe(400)
    expect(await reponse.json()).toBeNull()
    expect(doubles.reserver).not.toHaveBeenCalled()
    expect(doubles.employeur).not.toHaveBeenCalled()
  })

  test('une taille annoncee demesuree est refusee sans lire le corps', async () => {
    for (const taille of ['201', '99999999999']) {
      const demande = requete('employeur', { corps: saisie(), taille })
      expect((await controlerEmployeurPour(demande, id)).status).toBe(400)
      // Le flux est abandonne, pas lu : il n'est plus disponible ensuite.
      await expect(demande.text()).rejects.toThrow()
    }
    expect(doubles.reserver).not.toHaveBeenCalled()
  })

  test('la taille reelle fait foi, quelle que soit celle annoncee', async () => {
    const demesure = JSON.stringify({ siret: SIRET, bourrage: 'x'.repeat(300) })
    expect(
      (await controlerEmployeurPour(requete('employeur', { corps: demesure, taille: '20' }), id))
        .status,
    ).toBe(400)
    expect(doubles.reserver).not.toHaveBeenCalled()
    // Deux cents octets au plus : un corps juste a la borne est lu.
    const juste = JSON.stringify({ siret: SIRET.padEnd(40, ' ') }).padEnd(200, ' ')
    expect(Buffer.byteLength(juste)).toBe(200)
    expect((await controlerEmployeurPour(requete('employeur', { corps: juste }), id)).status).toBe(
      200,
    )
    expect(
      (await controlerEmployeurPour(requete('employeur', { corps: juste + ' ' }), id)).status,
    ).toBe(400)
  })

  test.each([
    { data: false, error: null },
    { data: null, error: null },
    { data: true, error: {} },
  ])('droits, nature, quota et journal doivent etre confirmes avant l annuaire', async (r) => {
    doubles.reserver.mockResolvedValue(r)
    const reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(404)
    expect(doubles.employeur).not.toHaveBeenCalled()
  })

  test('une panne de l annuaire est une reponse, pas une erreur', async () => {
    doubles.employeur.mockResolvedValue({ etat: 'indisponible' })
    const reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(200)
    expect(await reponse.json()).toEqual({ etat: 'indisponible' })
  })

  test('une reponse hors schema ou une panne interne ne laisse sortir aucun detail', async () => {
    doubles.employeur.mockResolvedValue({ ...TROUVE, dirigeant: 'Nom prive fictif' })
    let reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(503)
    expect(await reponse.text()).toBe('null')
    doubles.employeur.mockRejectedValue(new Error('contenu prive fictif'))
    reponse = await controlerEmployeurPour(requete('employeur', { corps: saisie() }), id)
    expect(reponse.status).toBe(503)
    expect(await reponse.text()).toBe('null')
  })
})

describe('la lecture des proprietes du fichier', () => {
  test('une lecture reservee rend l une des deux reponses, sans cache', async () => {
    const reponse = await lireProprietesPour(requete('proprietes'), id)
    expect(reponse.status).toBe(200)
    expect(reponse.headers.get('cache-control')).toBe('no-store')
    expect(await reponse.json()).toEqual({
      etat: 'origine',
      reconnu: 'Paie fictive',
      logiciel: 'Paie fictive 12 · Moteur PDF fictif 3.2',
      creeLe: '2026-11-28T09:30:00Z',
    })
    expect(doubles.reserver).toHaveBeenCalledExactlyOnceWith('reserver_indice_bulletin', {
      la_piece: id,
      l_indice: 'proprietes',
    })
    expect(doubles.lire).toHaveBeenCalledExactlyOnceWith(expect.anything(), id)
    expect(doubles.employeur).not.toHaveBeenCalled()
  })

  test('sans logiciel reconnu au reglage, la reponse est « non verifiable », avec ses constats', async () => {
    vi.stubEnv('LOGICIELS_DE_PAIE_RECONNUS', '')
    doubles.lire.mockResolvedValue({ ...PROPRIETES, enregistrements: 2 })
    const reponse = await lireProprietesPour(requete('proprietes'), id)
    expect(reponse.status).toBe(200)
    expect(await reponse.json()).toEqual({
      etat: 'non_verifiable',
      constats: ['logiciel_non_reconnu', 'plusieurs_enregistrements'],
      logiciel: 'Paie fictive 12 · Moteur PDF fictif 3.2',
      creeLe: '2026-11-28T09:30:00Z',
      modifieLe: null,
      enregistrements: 2,
    })
  })

  test.each([
    ['https://tiers.invalid', 'demande-explicite'],
    ['null', 'demande-explicite'],
    ['https://cloison.invalid', ''],
  ])('refuse une requete non explicite de meme origine', async (origine, explicite) => {
    expect(
      (await lireProprietesPour(requete('proprietes', { origine, explicite }), id)).status,
    ).toBe(403)
    expect(doubles.contexte).not.toHaveBeenCalled()
  })

  test('sans activation explicite, rien n est reserve ni lu', async () => {
    vi.stubEnv('LECTURE_PROPRIETES_PDF_ACTIVE', '')
    expect((await lireProprietesPour(requete('proprietes'), id)).status).toBe(503)
    expect(doubles.contexte).not.toHaveBeenCalled()
    expect(doubles.lire).not.toHaveBeenCalled()
  })

  test('un identifiant qui n est pas un UUID ne touche a rien', async () => {
    expect((await lireProprietesPour(requete('proprietes'), 'pas-un-uuid')).status).toBe(404)
    expect(doubles.contexte).not.toHaveBeenCalled()
  })

  test.each(['anonyme', 'non-rattache'])('aucune lecture pour %s', async (etat) => {
    doubles.contexte.mockResolvedValue({ etat })
    expect((await lireProprietesPour(requete('proprietes'), id)).status).toBe(401)
    expect(doubles.reserver).not.toHaveBeenCalled()
    expect(doubles.lire).not.toHaveBeenCalled()
  })

  test.each([
    { data: false, error: null },
    { data: null, error: null },
    { data: true, error: {} },
  ])('droits, nature, quota et journal doivent etre confirmes avant dechiffrement', async (r) => {
    doubles.reserver.mockResolvedValue(r)
    expect((await lireProprietesPour(requete('proprietes'), id)).status).toBe(404)
    expect(doubles.lire).not.toHaveBeenCalled()
  })

  test.each([null, 'image'])(
    'une piece rendue %j est une indisponibilite, pas une reponse',
    async (lu) => {
      doubles.lire.mockResolvedValue(lu)
      const reponse = await lireProprietesPour(requete('proprietes'), id)
      expect(reponse.status).toBe(503)
      expect(await reponse.json()).toBeNull()
    },
  )

  test('une reponse qui ne passerait pas la relecture du navigateur ne sort pas', async () => {
    // Le moteur ne rend jamais une telle date : si elle arrivait, rien ne partirait.
    doubles.lire.mockResolvedValue({ ...PROPRIETES, creeLe: 'hier', modifieLe: null })
    const reponse = await lireProprietesPour(requete('proprietes'), id)
    expect(reponse.status).toBe(503)
    expect(await reponse.json()).toBeNull()
  })

  test('un acces retire pendant la lecture ne recoit pas le resultat', async () => {
    doubles.piece.mockResolvedValue(null)
    const reponse = await lireProprietesPour(requete('proprietes'), id)
    expect(reponse.status).toBe(404)
    expect(await reponse.json()).toBeNull()
  })

  test('une panne interne ne laisse sortir aucun detail', async () => {
    doubles.lire.mockRejectedValue(new Error('contenu prive fictif'))
    const reponse = await lireProprietesPour(requete('proprietes'), id)
    expect(reponse.status).toBe(503)
    expect(await reponse.text()).toBe('null')
  })
})
