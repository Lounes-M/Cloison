import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as Activation from '@/lib/acces/activation'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  rpc: vi.fn(),
  lire: vi.fn(),
  signer: vi.fn(),
  copier: vi.fn(),
  debit: vi.fn(),
  prevenir: vi.fn(),
  activer: vi.fn(),
  basculer: vi.fn(),
  langue: vi.fn(),
  clients: new Map<string, unknown>(),
  ordre: [] as string[],
}))
vi.mock('@/lib/env', () => ({
  env: { supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets' },
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  // Un client par lien : celui de la candidature d'origine, puis celui que
  // l'action signe pour la nouvelle. Les lectures disent de quel cote elles
  // sont faites.
  clientPorteurDeLien: (jeton: string) => {
    if (!h.clients.has(jeton)) {
      const lecture = (table: string) => h.lire(jeton, table)
      h.clients.set(jeton, {
        jeton,
        rpc: (nom: string, args?: unknown) => h.rpc(jeton, nom, args),
        from: (table: string) => {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            limit: () => lecture(table),
            maybeSingle: () => lecture(table),
            then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
              Promise.resolve(lecture(table)).then(ok, ko),
          }
          return q
        },
      })
    }
    return h.clients.get(jeton)
  },
}))
vi.mock('@/lib/acces/jeton', () => ({ signerJeton: h.signer }))
// La lecture du lien que la base rend est la vraie ; seule la pose des
// cookies est une doublure.
vi.mock('@/lib/acces/activation', async (origine) => ({
  ...(await origine<typeof Activation>()),
  preparerActivation: h.activer,
}))
vi.mock('@/lib/garant/copie-piece', () => ({ copierPieceDuGarant: h.copier }))
vi.mock('@/lib/garant/debit-depot', () => ({ autoriserAnalyse: h.debit }))
vi.mock('@/lib/courriels/notifications', () => ({ prevenirSiLeStatutAChange: h.prevenir }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: h.langue }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    h.ordre.push(`redirection:${url}`)
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import { autreCandidature } from '@/lib/content/autre-candidature'
import { autreCandidature as autreCandidatureEn } from '@/lib/content/en/autre-candidature'
import { sessionPorteur } from '@/lib/content/session-porteur'
import { repondreALaPresentation, type EtatReponse } from '@/lib/garant/action-presentation'

/**
 * Le garant repond a une demande de presentation (migration 0115). La base et
 * le coffre sont des doublures : l'accord, la provenance et la fin de la copie
 * sont eprouves dans `autre-candidature-sql.test.ts`, le chemin d'une piece
 * dans `reutilisation-action.test.ts`. Ici, l'ordre des gestes, le budget de
 * chaque appel, et ce qui revient au formulaire.
 */

const ORIGINE = '11111111-1111-4111-8111-111111111111'
const CIBLE = '22222222-2222-4222-8222-222222222222'
const JTI = '0f0e0d0c-0b0a-4908-8706-050403020100'
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const P2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const P3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const t = autreCandidature.garant
const initial: EtatReponse = { statut: 'inactif' }
const erreur = (message: string) => ({ statut: 'erreur', message })
const refusBase = (message: string, code = '42501') => ({ data: null, error: { message, code } })
const journal = () => vi.mocked(console.error).mock.calls.map(([message]) => message)

/** Ce que la base contient, que chaque test ajuste avant d'agir. */
const base = {
  pieces: [P1, P2, P3],
  copiees: [] as string[],
  statut: 'ouvert',
  refus: {} as Record<string, { data: null; error: { message: string; code: string } }>,
}
const lien = () => ({
  data: [{ jti: JTI, expire_le: new Date(Date.now() + 86_400_000).toISOString() }],
  error: null,
})
const appels = () => h.rpc.mock.calls.map(([, nom]) => nom as string)

const repondre = (v: Record<string, string> = {}) => {
  const f = new FormData()
  const champs = { dossier: ORIGINE, presentation: CIBLE, intention: 'accepter', ...v }
  for (const [k, x] of Object.entries(champs)) f.set(k, x)
  if (champs.intention === 'accepter' && !('consentement' in v))
    f.set('consentement', 'presentation-v1')
  return repondreALaPresentation(initial, f)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.ordre.length = 0
  h.clients.clear()
  Object.assign(base, { pieces: [P1, P2, P3], copiees: [], statut: 'ouvert', refus: {} })
  h.langue.mockResolvedValue('fr')
  h.session.mockResolvedValue({
    jeton: 'jeton-origine',
    capacite: { partie: 'garant', dossierId: ORIGINE, jti: 'jti-origine' },
  })
  h.signer.mockResolvedValue('jeton-cible')
  h.rpc.mockImplementation(async (_jeton: string, nom: string) => {
    if (base.refus[nom]) return base.refus[nom]
    if (nom === 'ouvrir_presentation' || nom === 'terminer_presentation') return lien()
    return { data: true, error: null }
  })
  h.lire.mockImplementation(async (jeton: string, table: string) => {
    if (jeton === 'jeton-origine' && table === 'pieces')
      return { data: base.pieces.map((id) => ({ id })), error: null }
    if (jeton === 'jeton-cible' && table === 'provenances_pieces')
      return { data: base.copiees.map((id) => ({ source_piece_id: id })), error: null }
    if (jeton === 'jeton-cible' && table === 'dossiers')
      return { data: { statut: base.statut }, error: null }
    return { data: null, error: { message: 'lecture inattendue' } }
  })
  h.debit.mockResolvedValue(true)
  h.copier.mockResolvedValue(true)
  h.prevenir.mockResolvedValue(undefined)
  h.basculer.mockImplementation(() => void h.ordre.push('cookies'))
  h.activer.mockResolvedValue(h.basculer)
})
afterEach(() => {
  // Aucun journal ne porte autre chose qu'un libelle constant.
  for (const [message, ...reste] of vi.mocked(console.error).mock.calls) {
    expect(message).toMatch(/^\[candidatures\] [a-z ]+$/)
    expect(reste).toEqual([])
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe('le garant refuse', () => {
  test('la base note le refus, le locataire est prevenu, rien n est copie', async () => {
    await expect(repondre({ intention: 'refuser' })).rejects.toThrow(
      'REDIRECTION:/garant?presentation=refusee',
    )
    expect(h.rpc.mock.calls).toEqual([
      ['jeton-origine', 'refuser_presentation', { le_dossier: CIBLE }],
    ])
    expect(h.prevenir).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ jeton: 'jeton-origine' }),
      CIBLE,
      null,
    )
    expect(h.copier).not.toHaveBeenCalled()
    expect(h.signer).not.toHaveBeenCalled()
    expect(h.basculer).not.toHaveBeenCalled()
  })

  test('une demande retiree entre-temps : il le lit, sans plus', async () => {
    base.refus.refuser_presentation = refusBase('Presentation indisponible.')
    expect(await repondre({ intention: 'refuser' })).toEqual(erreur(t.messages.indisponible))
    expect(h.prevenir).not.toHaveBeenCalled()
  })

  test('un refus inattendu de la base, une panne : une erreur, et rien n est annonce', async () => {
    base.refus.refuser_presentation = refusBase('deadlock detected', '40P01')
    expect(await repondre({ intention: 'refuser' })).toEqual(erreur(t.messages.erreur))
    h.rpc.mockRejectedValueOnce(new Error('reseau'))
    expect(await repondre({ intention: 'refuser' })).toEqual(erreur(t.messages.erreur))
    expect(h.prevenir).not.toHaveBeenCalled()
  })
})

describe('le garant accepte', () => {
  test('l accord, le lien de la nouvelle candidature, chaque piece, puis la fin', async () => {
    await expect(repondre()).rejects.toThrow('REDIRECTION:/garant?presentation=faite')
    expect(h.rpc.mock.calls).toEqual([
      ['jeton-origine', 'accepter_presentation', { le_dossier: CIBLE }],
      ['jeton-origine', 'ouvrir_presentation', { le_dossier: CIBLE }],
      ['jeton-origine', 'terminer_presentation', { le_dossier: CIBLE, les_echecs: 0 }],
    ])
    // La base a tire le jti ; l'application signe le lien de la nouvelle
    // candidature, au nom du garant.
    expect(h.signer).toHaveBeenCalledExactlyOnceWith(CIBLE, 'garant', JTI, expect.any(Date))
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P1, P2, P3])
    for (const [copie] of h.copier.mock.calls) {
      expect(copie).toMatchObject({
        source: { dossierId: ORIGINE, partie: 'garant', jti: 'jti-origine' },
        cible: { dossierId: CIBLE, partie: 'garant', jti: JTI },
        // Chaque piece est signee sous le consentement de la presentation.
        version: 'presentation-v1',
      })
      expect(copie.dbSource).toMatchObject({ jeton: 'jeton-origine' })
      expect(copie.dbCible).toMatchObject({ jeton: 'jeton-cible' })
    }
    // Chaque copie compte comme un depot dans la nouvelle candidature.
    expect(h.debit.mock.calls).toEqual([[CIBLE], [CIBLE], [CIBLE]])
    // L'agence apprend l'arrivee du dossier comme pour tout depot.
    expect(h.prevenir).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ jeton: 'jeton-cible' }),
      CIBLE,
      null,
    )
    // Le garant continue dans la nouvelle candidature, et garde l'ancienne.
    const [dossier, partie, emission, garder] = h.activer.mock.calls[0]!
    expect([dossier, partie, garder]).toEqual([CIBLE, 'garant', true])
    expect(emission.jti).toBe(JTI)
    expect(h.ordre).toEqual(['cookies', 'redirection:/garant?presentation=faite'])
    expect(journal()).toEqual([])
  })

  test('sans le consentement affiche au-dessus du bouton, rien ne part', async () => {
    expect(await repondre({ consentement: 'copie-v1' })).toEqual(erreur(t.messages.erreur))
    expect(await repondre({ consentement: '' })).toEqual(erreur(t.messages.erreur))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.copier).not.toHaveBeenCalled()
  })

  test('la base refuse l accord : rien n est signe ni copie', async () => {
    base.refus.accepter_presentation = refusBase('Presentation indisponible.')
    expect(await repondre()).toEqual(erreur(t.messages.indisponible))
    expect(appels()).toEqual(['accepter_presentation'])
    expect(h.signer).not.toHaveBeenCalled()
    expect(h.copier).not.toHaveBeenCalled()
  })

  test('un dossier sans piece se presente quand meme : l accord vaut, la copie est vide', async () => {
    base.pieces = []
    await expect(repondre()).rejects.toThrow('REDIRECTION:/garant?presentation=faite')
    expect(h.copier).not.toHaveBeenCalled()
    expect(appels()).toEqual([
      'accepter_presentation',
      'ouvrir_presentation',
      'terminer_presentation',
    ])
  })
})

describe('la copie tient en appels courts', () => {
  const lente = (ms: number) =>
    h.copier.mockImplementation(async () => {
      vi.advanceTimersByTime(ms)
      return true
    })

  test('un appel s arrete a son budget et dit ou il en est', async () => {
    lente(2000)
    // Deux pieces tiennent dans le budget ; la troisieme attend l'appel suivant.
    expect(await repondre()).toEqual({ statut: 'copie', faites: 2, total: 3, echecs: [] })
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P1, P2])
    // La copie n'est pas declaree finie, et le navigateur ne bascule pas.
    expect(appels()).toEqual(['accepter_presentation', 'ouvrir_presentation'])
    expect(h.basculer).not.toHaveBeenCalled()
    expect(h.prevenir).not.toHaveBeenCalled()
  })

  test('l appel suivant reprend ou la provenance dit qu on en est', async () => {
    base.copiees = [P1, P2]
    await expect(repondre({ intention: 'continuer' })).rejects.toThrow(
      'REDIRECTION:/garant?presentation=faite',
    )
    // L'accord est deja note : il ne se redonne pas.
    expect(appels()).toEqual(['ouvrir_presentation', 'terminer_presentation'])
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P3])
  })

  test('une base lente n empeche pas d avancer : au moins une piece par appel', async () => {
    h.rpc.mockImplementation(async (_jeton: string, nom: string) => {
      if (nom === 'ouvrir_presentation') {
        const rendu = lien()
        vi.advanceTimersByTime(10_000)
        return rendu
      }
      return { data: true, error: null }
    })
    expect(await repondre()).toEqual({ statut: 'copie', faites: 1, total: 3, echecs: [] })
    expect(h.copier).toHaveBeenCalledTimes(1)
  })

  test('une piece qui echoue n arrete pas les autres, et le bilan le dit', async () => {
    h.copier.mockImplementation(async ({ piece }: { piece: string }) => piece !== P2)
    await expect(repondre()).rejects.toThrow('REDIRECTION:/garant?presentation=partielle')
    expect(h.copier).toHaveBeenCalledTimes(3)
    expect(h.rpc).toHaveBeenLastCalledWith('jeton-origine', 'terminer_presentation', {
      le_dossier: CIBLE,
      les_echecs: 1,
    })
  })

  test('les echecs reviennent au formulaire, et ne sont pas retentes indefiniment', async () => {
    h.copier.mockImplementation(async ({ piece }: { piece: string }) => {
      vi.advanceTimersByTime(2000)
      return piece !== P1
    })
    expect(await repondre()).toEqual({ statut: 'copie', faites: 1, total: 3, echecs: [P1] })

    h.copier.mockClear()
    base.copiees = [P2]
    await expect(repondre({ intention: 'continuer', echecs: P1 })).rejects.toThrow(
      'REDIRECTION:/garant?presentation=partielle',
    )
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P3])
    expect(h.rpc).toHaveBeenLastCalledWith('jeton-origine', 'terminer_presentation', {
      le_dossier: CIBLE,
      les_echecs: 1,
    })
  })

  test('un echec annonce pour une piece inconnue, ou mal forme, ne compte pas', async () => {
    const inconnue = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    await expect(
      repondre({ intention: 'continuer', echecs: `${inconnue},pas-un-identifiant,` }),
    ).rejects.toThrow('REDIRECTION:/garant?presentation=faite')
    expect(h.copier).toHaveBeenCalledTimes(3)
    expect(h.rpc).toHaveBeenLastCalledWith('jeton-origine', 'terminer_presentation', {
      le_dossier: CIBLE,
      les_echecs: 0,
    })
  })

  test('une liste d echecs demesuree est ignoree, pas triee', async () => {
    // Le champ vient du navigateur : au-dela de sa taille utile, il ne dit rien.
    const demesuree = `${P2},`.repeat(120)
    expect(demesuree.length).toBeGreaterThan(4000)
    await expect(repondre({ intention: 'continuer', echecs: demesuree })).rejects.toThrow(
      'REDIRECTION:/garant?presentation=faite',
    )
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P1, P2, P3])
  })

  test('l avancement ne compte que les pieces de cette candidature d origine', async () => {
    // La nouvelle candidature porte aussi une copie venue d'ailleurs (0056) :
    // elle n'est ni a copier, ni comptee.
    base.copiees = [P1, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc']
    h.rpc.mockImplementation(async (_jeton: string, nom: string) => {
      if (nom === 'ouvrir_presentation') {
        const rendu = lien()
        vi.advanceTimersByTime(10_000)
        return rendu
      }
      return { data: true, error: null }
    })
    expect(await repondre({ intention: 'continuer' })).toEqual({
      statut: 'copie',
      faites: 2,
      total: 3,
      echecs: [],
    })
    expect(h.copier.mock.calls.map(([copie]) => copie.piece)).toEqual([P2])
  })

  test('le plafond de depots de la candidature compte la piece en echec, sans la lire', async () => {
    h.debit.mockResolvedValueOnce(true).mockResolvedValue(false)
    await expect(repondre()).rejects.toThrow('REDIRECTION:/garant?presentation=partielle')
    expect(h.copier).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenLastCalledWith('jeton-origine', 'terminer_presentation', {
      le_dossier: CIBLE,
      les_echecs: 2,
    })
  })

  test('le nombre d echecs annonce a la base reste dans ses bornes', async () => {
    base.pieces = Array.from(
      { length: 25 },
      (_, i) => `cccccccc-cccc-4ccc-8ccc-${String(i).padStart(12, '0')}`,
    )
    h.copier.mockResolvedValue(false)
    await expect(repondre()).rejects.toThrow('REDIRECTION:/garant?presentation=partielle')
    expect(h.rpc).toHaveBeenLastCalledWith('jeton-origine', 'terminer_presentation', {
      le_dossier: CIBLE,
      les_echecs: 20,
    })
  })
})

describe('ce qui arrete la copie', () => {
  test('la demande n est plus ouverte : il le lit', async () => {
    base.refus.ouvrir_presentation = refusBase('Presentation indisponible.')
    expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.indisponible))
    expect(h.copier).not.toHaveBeenCalled()
  })

  test('la base ne rend aucun lien : une erreur, sans copie', async () => {
    h.rpc.mockResolvedValue({ data: [], error: null })
    expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.erreur))
    expect(h.signer).not.toHaveBeenCalled()
  })

  test.each(['transmis', 'signe', 'refuse', 'expire'])(
    'la nouvelle candidature n attend plus de pieces (%s)',
    async (statut) => {
      base.statut = statut
      expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.erreur))
      expect(h.copier).not.toHaveBeenCalled()
      expect(appels()).toEqual(['ouvrir_presentation'])
    },
  )

  test.each(['pieces', 'provenances_pieces', 'dossiers'])(
    'une lecture en panne (%s) : rien n est copie a l aveugle',
    async (table) => {
      const lecture = h.lire.getMockImplementation()!
      h.lire.mockImplementation(async (jeton: string, lue: string) =>
        lue === table ? { data: null, error: { message: 'panne' } } : lecture(jeton, lue),
      )
      expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.erreur))
      expect(h.copier).not.toHaveBeenCalled()
    },
  )

  test('la base refuse de clore : le garant reste dans sa candidature d origine', async () => {
    base.refus.terminer_presentation = refusBase('Presentation indisponible.')
    expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.indisponible))
    expect(h.basculer).not.toHaveBeenCalled()
    expect(h.prevenir).not.toHaveBeenCalled()
  })

  test('une panne en cours de route se journalise sans detail, et se reprend', async () => {
    h.signer.mockRejectedValue(new Error('cle'))
    expect(await repondre({ intention: 'continuer' })).toEqual(erreur(t.messages.erreur))
    expect(journal()).toEqual(['[candidatures] presentation interrompue'])
    expect(h.basculer).not.toHaveBeenCalled()
  })
})

describe('qui peut repondre', () => {
  test('le formulaire d un autre dossier ouvert dans ce navigateur est refuse', async () => {
    expect(await repondre({ dossier: CIBLE })).toEqual(erreur(sessionPorteur.autreDossier))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['sans lien', null, {}],
    [
      'avec un lien de locataire',
      { jeton: 'j', capacite: { partie: 'locataire', dossierId: ORIGINE } },
      {},
    ],
    ['a sa propre candidature', undefined, { presentation: ORIGINE }],
    ['a une demande qui ne designe rien', undefined, { presentation: '../autre' }],
  ])('%s, rien ne part', async (_cas, session, champs) => {
    if (session !== undefined) h.session.mockResolvedValue(session)
    expect(await repondre(champs)).toEqual(erreur(t.messages.indisponible))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.copier).not.toHaveBeenCalled()
  })

  test('une intention inconnue ne fait rien', async () => {
    expect(await repondre({ intention: 'tout-copier' })).toEqual(erreur(t.messages.erreur))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('les refus se disent dans la langue de l espace', async () => {
    h.langue.mockResolvedValue('en')
    base.refus.accepter_presentation = refusBase('Presentation indisponible.')
    expect(await repondre()).toEqual(erreur(autreCandidatureEn.garant.messages.indisponible))
  })
})
