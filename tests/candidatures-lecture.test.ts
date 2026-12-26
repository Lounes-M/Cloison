import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { lireCibleDeCandidature } from '@/lib/candidatures/cible'
import {
  aReglerSelon,
  lireMesCandidatures,
  lireMesPresentations,
  type MesCandidatures,
} from '@/lib/candidatures/lecture'

/**
 * Candidater ailleurs (migration 0115) : ce que l'application reconnait de la
 * saisie du locataire, et ce qu'elle accepte de lire de la base. Les regles
 * elles-memes sont eprouvees dans `autre-candidature-sql.test.ts`.
 */

const CODE = '0123456789abcdef0123456789abcdef'
const DOSSIER = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'
const INSTANT = '2026-12-23T08:00:00.123456+00:00'

const rpc = vi.fn()
const base = { rpc } as never

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  // Aucun journal ne porte autre chose qu'un libelle constant.
  for (const [message, ...reste] of vi.mocked(console.error).mock.calls) {
    expect(message).toMatch(/^\[candidatures\] [a-z ]+$/)
    expect(reste).toEqual([])
  }
  vi.restoreAllMocks()
  rpc.mockReset()
})
const journal = () => vi.mocked(console.error).mock.calls.map(([message]) => message)

describe('ce que le locataire designe', () => {
  test('le lien de candidature d une annonce, ou son code seul', () => {
    expect(lireCibleDeCandidature(`https://cloison.fr/candidater/${CODE}`)).toEqual({
      sorte: 'logement',
      code: CODE,
      origine: null,
    })
    expect(lireCibleDeCandidature(`  ${CODE.toUpperCase()} `)).toEqual({
      sorte: 'logement',
      code: CODE,
      origine: null,
    })
    // La version anglaise de la page mene au meme logement.
    expect(lireCibleDeCandidature(`https://cloison.fr/en/candidater/${CODE}`)).toMatchObject({
      sorte: 'logement',
      code: CODE,
    })
  })

  test('le lien d une fiche de visite garde sa marque d origine', () => {
    expect(lireCibleDeCandidature(`https://cloison.fr/candidater/${CODE}?via=fiche`)).toEqual({
      sorte: 'logement',
      code: CODE,
      origine: 'fiche',
    })
    // Une marque inconnue ne compte pas, et n'empeche rien.
    expect(lireCibleDeCandidature(`https://cloison.fr/candidater/${CODE}?via=autre`)).toEqual({
      sorte: 'logement',
      code: CODE,
      origine: null,
    })
  })

  test('une agence par son domaine ou par son adresse entiere', () => {
    expect(lireCibleDeCandidature(' Agence-Exemple.FR ')).toEqual({
      sorte: 'agence',
      designation: 'agence-exemple.fr',
    })
    expect(lireCibleDeCandidature('Marie.Dupont@gmail.com')).toEqual({
      sorte: 'agence',
      designation: 'marie.dupont@gmail.com',
    })
  })

  test('l adresse du site de l agence se reduit a son domaine', () => {
    expect(lireCibleDeCandidature('https://www.agence-exemple.fr/nos-biens?ville=lyon')).toEqual({
      sorte: 'agence',
      designation: 'agence-exemple.fr',
    })
    expect(lireCibleDeCandidature('HTTP://Agence-Exemple.fr')).toEqual({
      sorte: 'agence',
      designation: 'agence-exemple.fr',
    })
  })

  test.each([
    ['rien', ''],
    ['trois caracteres', 'a.b'],
    ['un nom sans domaine', 'agence dupont'],
    ['une adresse sans domaine', 'marie@'],
    ['deux adresses', 'a@b.fr, c@d.fr'],
    ['une adresse web sans hote', 'https://'],
    ['un hote sans extension', 'https://localhost/candidater'],
    ['un code trop court', CODE.slice(1)],
    ['une saisie demesuree', `${'a'.repeat(300)}.fr`],
    ['une designation trop longue', `${'a'.repeat(180)}.fr`],
  ])('ne reconnait pas %s', (_cas, saisie) => {
    expect(lireCibleDeCandidature(saisie)).toBeNull()
  })

  test('autre chose qu un texte ne designe rien', () => {
    for (const saisie of [null, undefined, 42, {}, ['agence.fr']])
      expect(lireCibleDeCandidature(saisie)).toBeNull()
  })
})

const recherche = (v: Record<string, unknown> = {}) => ({
  a_regler: false,
  reglee: true,
  ouvrable: true,
  candidatures: [
    {
      dossier: DOSSIER,
      reference: 'CLO-AAAA-1111',
      agence: 'Agence Exemple',
      logement: null,
      statut: 'refuse',
      ouverte_le: INSTANT,
      courante: false,
    },
    {
      dossier: AUTRE,
      reference: 'CLO-BBBB-2222',
      agence: 'Autre Agence',
      logement: 'T2 rue des Lilas',
      statut: 'ouvert',
      ouverte_le: INSTANT,
      courante: true,
    },
  ],
  presentation: {
    etat: 'demandee',
    demandee_le: INSTANT,
    repondue_le: null,
    agence: 'Autre Agence',
    garant: 'garant@exemple.test',
  },
  proposable: false,
  garant_origine: null,
  ...v,
})

describe('la recherche du locataire', () => {
  test('se lit telle que la base la rend', async () => {
    rpc.mockResolvedValue({ data: recherche(), error: null })
    expect(await lireMesCandidatures(base)).toEqual(recherche())
    expect(rpc).toHaveBeenCalledExactlyOnceWith('mes_candidatures')
    expect(journal()).toEqual([])
  })

  test('une candidature seule, sans recherche ni demande', async () => {
    const seule = recherche({ candidatures: [], presentation: null, reglee: false })
    rpc.mockResolvedValue({ data: seule, error: null })
    expect(await lireMesCandidatures(base)).toEqual(seule)
  })

  test('une base qui ne connait pas encore la fonction : rien, sans bruit', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'introuvable' } })
    expect(await lireMesCandidatures(base)).toBeNull()
    expect(journal()).toEqual([])
  })

  test('une lecture hors du role du locataire ne rend rien, sans bruit', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await lireMesCandidatures(base)).toBeNull()
    expect(journal()).toEqual([])
  })

  test('une panne se journalise sans detail, et l ecran s affiche sans elle', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'delai depasse' } })
    expect(await lireMesCandidatures(base)).toBeNull()
    rpc.mockRejectedValueOnce(new Error('reseau'))
    expect(await lireMesCandidatures(base)).toBeNull()
    expect(journal()).toEqual([
      '[candidatures] lecture impossible',
      '[candidatures] lecture impossible',
    ])
  })

  test.each([
    ['un etat inconnu', { presentation: { ...recherche().presentation, etat: 'perdue' } }],
    ['un verdict de paiement absent', { a_regler: undefined }],
    ['un identifiant qui n en est pas un', { candidatures: [{ dossier: 'x' }] }],
    ['une liste qui n en est pas une', { candidatures: 'aucune' }],
  ])('une reponse inattendue est ecartee : %s', async (_cas, defaut) => {
    rpc.mockResolvedValue({ data: recherche(defaut), error: null })
    expect(await lireMesCandidatures(base)).toBeNull()
    expect(journal()).toEqual(['[candidatures] reponse inattendue'])
  })
})

const demandes = (v: Record<string, unknown> = {}) => ({
  demandes: [
    {
      dossier: AUTRE,
      agence: 'Autre Agence',
      logement: null,
      locataire: 'locataire@exemple.test',
      etat: 'demandee',
      demandee_le: INSTANT,
      repondue_le: null,
      terminee_le: null,
      copiees: 0,
      echecs: null,
      a_copier: 3,
    },
  ],
  recue: null,
  attendue: null,
  ...v,
})

describe('les demandes faites au garant', () => {
  test('se lisent telles que la base les rend', async () => {
    rpc.mockResolvedValue({ data: demandes(), error: null })
    expect(await lireMesPresentations(base)).toEqual(demandes())
    expect(rpc).toHaveBeenCalledExactlyOnceWith('mes_presentations')
  })

  test('dans la candidature qui a recu le dossier : d ou viennent les pieces', async () => {
    const recue = demandes({
      demandes: [],
      recue: {
        agence: 'Autre Agence',
        acceptee_le: INSTANT,
        terminee_le: INSTANT,
        copiees: 3,
        echecs: 1,
        origine: 'CLO-AAAA-1111',
      },
    })
    rpc.mockResolvedValue({ data: recue, error: null })
    expect(await lireMesPresentations(base)).toEqual(recue)
  })

  test('dans la nouvelle candidature, avant sa reponse : la demande qui l attend ailleurs', async () => {
    const attendue = demandes({ demandes: [], attendue: 'Autre Agence' })
    rpc.mockResolvedValue({ data: attendue, error: null })
    expect(await lireMesPresentations(base)).toEqual(attendue)
  })

  test('une base d avant, un autre role, une panne : rien, et l espace s affiche', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
    expect(await lireMesPresentations(base)).toBeNull()
    rpc.mockResolvedValueOnce({ data: null, error: null })
    expect(await lireMesPresentations(base)).toBeNull()
    expect(journal()).toEqual([])
    rpc.mockResolvedValueOnce({ data: null, error: { code: '57014' } })
    expect(await lireMesPresentations(base)).toBeNull()
    rpc.mockRejectedValueOnce(new Error('reseau'))
    expect(await lireMesPresentations(base)).toBeNull()
    expect(journal()).toEqual([
      '[candidatures] demandes illisibles',
      '[candidatures] demandes illisibles',
    ])
  })

  test('une reponse inattendue est ecartee', async () => {
    rpc.mockResolvedValue({
      data: demandes({ demandes: [{ ...demandes().demandes[0], a_copier: -1 }] }),
      error: null,
    })
    expect(await lireMesPresentations(base)).toBeNull()
    expect(journal()).toEqual(['[candidatures] reponse inattendue'])
  })
})

describe('le paiement, selon la base quand elle connait la recherche', () => {
  const lue = (a_regler: boolean) => recherche({ a_regler }) as MesCandidatures

  test('la base tranche, dans les deux sens', () => {
    // Une candidature de plus dans une recherche deja reglee : rien a payer,
    // meme si la regle de l'ecran, qui ne voit que ce dossier, dit le contraire.
    expect(aReglerSelon(lue(false), true)).toBe(false)
    expect(aReglerSelon(lue(true), false)).toBe(true)
  })

  test('sans elle, la regle de l ecran, celle d avant', () => {
    expect(aReglerSelon(null, true)).toBe(true)
    expect(aReglerSelon(null, false)).toBe(false)
  })
})
