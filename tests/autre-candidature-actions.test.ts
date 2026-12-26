import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as Activation from '@/lib/acces/activation'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  porteur: vi.fn(),
  serveur: vi.fn(),
  debit: vi.fn(),
  rpc: vi.fn(),
  activer: vi.fn(),
  basculer: vi.fn(),
  livrer: vi.fn(),
  prevenir: vi.fn(),
  langue: vi.fn(),
  entetes: { valeur: new Headers() },
  ordre: [] as string[],
}))
vi.mock('@/lib/env', () => ({
  env: { supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets' },
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  clientPorteurDeLien: h.porteur,
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: h.debit }))
// La lecture du lien que la base rend est la vraie ; seule la pose des
// cookies est une doublure.
vi.mock('@/lib/acces/activation', async (origine) => ({
  ...(await origine<typeof Activation>()),
  preparerActivation: h.activer,
}))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: h.livrer }))
vi.mock('@/lib/courriels/notifications', () => ({ prevenirSiLeStatutAChange: h.prevenir }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: h.langue }))
vi.mock('next/headers', () => ({ headers: async () => h.entetes.valeur }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    h.ordre.push(`redirection:${url}`)
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import { autreCandidature } from '@/lib/content/autre-candidature'
import { autreCandidature as autreCandidatureEn } from '@/lib/content/en/autre-candidature'
import { sessionPorteur } from '@/lib/content/session-porteur'
import {
  demanderPresentationAuGarant,
  entrerDansCandidature,
  ouvrirAutreCandidature,
  retirerDemandePresentation,
  type EtatAutreCandidature,
} from '@/lib/locataire/action-autre-candidature'

/**
 * Candidater ailleurs, cote locataire (migration 0115). La base est une
 * doublure : ce qu'elle decide vraiment est eprouve dans
 * `autre-candidature-sql.test.ts`. Ici, ce que les actions lui demandent, ce
 * qu'elles font de ses reponses, et l'ordre de la bascule.
 */

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const NOUVEAU = '22222222-2222-4222-8222-222222222222'
const JTI = '0f0e0d0c-0b0a-4908-8706-050403020100'
const CODE = '0123456789abcdef0123456789abcdef'
const t = autreCandidature.locataire
const initial: EtatAutreCandidature = { statut: 'inactif' }
const demain = () => new Date(Date.now() + 86_400_000).toISOString()

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
const ouverte = (v: Record<string, unknown> = {}) => ({
  dossier: NOUVEAU,
  reference: 'CLO-BBBB-2222',
  jti: JTI,
  expire_le: demain(),
  agence: 'Autre Agence',
  demande: false,
  ...v,
})
const erreur = (message: string, valeur: string, champ?: 'cible' | 'accord') => ({
  statut: 'erreur',
  message,
  valeur,
  ...(champ ? { champ } : {}),
})
const refusBase = (message: string, code = '42501') => ({ data: null, error: { message, code } })
const journal = () => vi.mocked(console.error).mock.calls.map(([message]) => message)

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.ordre.length = 0
  h.langue.mockResolvedValue('fr')
  h.session.mockResolvedValue({
    jeton: 'jeton',
    capacite: { partie: 'locataire', dossierId: DOSSIER, jti: 'jti-courant' },
  })
  h.porteur.mockReturnValue({ rpc: h.rpc })
  h.serveur.mockResolvedValue({ serveur: true })
  h.debit.mockResolvedValue(true)
  h.livrer.mockResolvedValue(undefined)
  h.prevenir.mockResolvedValue(undefined)
  h.basculer.mockImplementation(() => void h.ordre.push('cookies'))
  h.activer.mockResolvedValue(h.basculer)
  h.entetes.valeur = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
})
afterEach(() => {
  // Aucun journal ne porte autre chose qu'un libelle constant.
  for (const [message, ...reste] of vi.mocked(console.error).mock.calls) {
    expect(message).toMatch(/^\[candidatures\] [a-z ]+$/)
    expect(reste).toEqual([])
  }
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe('ouvrir une autre candidature', () => {
  const ouvrir = (v: Record<string, string> = {}) =>
    ouvrirAutreCandidature(
      initial,
      form({ dossier: DOSSIER, cible: 'agence-exemple.fr', accord: 'on', ...v }),
    )

  test('aupres d une agence : la base ouvre, le navigateur bascule, le lien part', async () => {
    h.rpc.mockResolvedValue({ data: ouverte(), error: null })
    await expect(ouvrir({ cible: ' Agence-Exemple.FR ' })).rejects.toThrow(
      'REDIRECTION:/locataire?candidature=ouverte',
    )
    expect(h.porteur).toHaveBeenCalledExactlyOnceWith('jeton')
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('ouvrir_autre_candidature', {
      l_agence: 'agence-exemple.fr',
    })
    // Le lien de la nouvelle candidature part au locataire : il y reviendra
    // par la, meme depuis un autre appareil.
    expect(h.livrer).toHaveBeenCalledExactlyOnceWith(NOUVEAU)
    expect(h.prevenir).toHaveBeenCalledExactlyOnceWith(expect.anything(), NOUVEAU, null)
    // Le locataire n'emporte pas l'ancienne candidature dans son trousseau :
    // la liste de sa recherche y ramene.
    const [dossier, partie, emission, garder] = h.activer.mock.calls[0]!
    expect([dossier, partie, garder]).toEqual([NOUVEAU, 'locataire', false])
    expect(emission.jti).toBe(JTI)
    // Les cookies, puis la redirection, sans rien entre les deux.
    expect(h.ordre).toEqual(['cookies', 'redirection:/locataire?candidature=ouverte'])
    expect(journal()).toEqual([])
  })

  test('pour le logement d une annonce : le code de son lien, et sa marque d origine', async () => {
    h.rpc.mockResolvedValue({ data: ouverte(), error: null })
    await expect(ouvrir({ cible: `https://cloison.fr/candidater/${CODE}` })).rejects.toThrow(
      'REDIRECTION',
    )
    expect(h.rpc).toHaveBeenLastCalledWith('ouvrir_autre_candidature', { le_code: CODE })
    await expect(
      ouvrir({ cible: `https://cloison.fr/candidater/${CODE}?via=fiche` }),
    ).rejects.toThrow('REDIRECTION')
    expect(h.rpc).toHaveBeenLastCalledWith('ouvrir_autre_candidature', {
      le_code: CODE,
      l_origine: 'fiche',
    })
  })

  test('quand la demande part au garant, le lien de la candidature d origine repart aussi', async () => {
    h.rpc.mockResolvedValue({ data: ouverte({ demande: true }), error: null })
    await expect(ouvrir()).rejects.toThrow('REDIRECTION')
    expect(h.livrer.mock.calls).toEqual([[NOUVEAU], [DOSSIER]])
  })

  test('l ouverture est comptee comme celle d un dossier, par appelant', async () => {
    h.rpc.mockResolvedValue({ data: ouverte(), error: null })
    await expect(ouvrir()).rejects.toThrow('REDIRECTION')
    expect(h.debit).toHaveBeenCalledExactlyOnceWith(
      { serveur: true },
      'ouverture_dossier',
      '203.0.113.7',
    )
  })

  test('trop d ouvertures : rien n est demande a la base', async () => {
    h.debit.mockResolvedValue(false)
    expect(await ouvrir()).toEqual(erreur(t.erreurs.debit, 'agence-exemple.fr'))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['une saisie qui ne designe rien', { cible: 'agence dupont' }, t.erreurs.cible, 'cible'],
    ['une saisie vide', { cible: '' }, t.erreurs.cible, 'cible'],
  ] as const)('%s : le refus se rattache au champ', async (_cas, champs, message, champ) => {
    expect(await ouvrir(champs)).toEqual(erreur(message, champs.cible, champ))
    expect(h.debit).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('sans l accord, rien ne part : un rattachement ne se defait pas', async () => {
    const f = form({ dossier: DOSSIER, cible: 'agence-exemple.fr' })
    expect(await ouvrirAutreCandidature(initial, f)).toEqual(
      erreur(t.erreurs.accord, 'agence-exemple.fr', 'accord'),
    )
    expect(h.debit).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('le formulaire d un autre dossier ouvert dans ce navigateur est refuse', async () => {
    expect(await ouvrir({ dossier: NOUVEAU })).toEqual(
      erreur(sessionPorteur.autreDossier, 'agence-exemple.fr'),
    )
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['sans lien', null],
    ['avec un lien de garant', { jeton: 'j', capacite: { partie: 'garant', dossierId: DOSSIER } }],
  ])('%s, rien ne s ouvre', async (_cas, session) => {
    h.session.mockResolvedValue(session)
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['Agence verifiee introuvable.', t.erreurs.agence, 'cible'],
    ['Candidature deja en cours pour ce logement.', t.erreurs.deja, 'cible'],
  ] as const)('la base refuse : %s', async (refus, message, champ) => {
    h.rpc.mockResolvedValue(refusBase(refus))
    expect(await ouvrir()).toEqual(erreur(message, 'agence-exemple.fr', champ))
    expect(journal()).toEqual([])
    expect(h.activer).not.toHaveBeenCalled()
    expect(h.livrer).not.toHaveBeenCalled()
  })

  test('une candidature indisponible, ou une base d avant : un echec simple, sans bruit', async () => {
    h.rpc.mockResolvedValueOnce(refusBase('Candidature indisponible.'))
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    h.rpc.mockResolvedValueOnce(refusBase('introuvable', 'PGRST202'))
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    expect(journal()).toEqual([])
  })

  test('un refus inattendu se journalise sans detail', async () => {
    h.rpc.mockResolvedValue(refusBase('duplicate key value violates unique constraint'))
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    expect(journal()).toEqual(['[candidatures] ouverture refusee'])
  })

  test.each([
    ['un lien deja echu', ouverte({ expire_le: new Date(Date.now() - 1000).toISOString() })],
    ['un dossier qui n en est pas un', ouverte({ dossier: 'x' })],
    ['une demande absente', ouverte({ demande: undefined })],
    ['rien', null],
  ])('une reponse inattendue de la base : %s', async (_cas, data) => {
    h.rpc.mockResolvedValue({ data, error: null })
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    expect(journal()).toEqual(['[candidatures] reponse inattendue'])
    expect(h.activer).not.toHaveBeenCalled()
  })

  test('une panne avant l ouverture est un echec, et rien n est bascule', async () => {
    h.rpc.mockRejectedValue(new Error('reseau'))
    expect(await ouvrir()).toEqual(erreur(t.erreurs.echec, 'agence-exemple.fr'))
    expect(journal()).toEqual(['[candidatures] ouverture impossible'])
    expect(h.basculer).not.toHaveBeenCalled()
  })

  test('une fois la candidature ouverte, une panne de bascule ne la fait pas passer pour un echec', async () => {
    h.rpc.mockResolvedValue({ data: ouverte(), error: null })
    h.activer.mockRejectedValue(new Error('cookies'))
    // Sinon le locataire en ouvrirait une seconde : il la retrouve par le
    // lien parti par courriel.
    expect(await ouvrir()).toEqual({ statut: 'ouverte' })
    expect(h.livrer).toHaveBeenCalledExactlyOnceWith(NOUVEAU)
    expect(h.basculer).not.toHaveBeenCalled()
    expect(journal()).toEqual(['[candidatures] bascule impossible'])
  })

  test('les refus se disent dans la langue de l espace', async () => {
    h.langue.mockResolvedValue('en')
    h.rpc.mockResolvedValue(refusBase('Agence verifiee introuvable.'))
    expect(await ouvrir()).toEqual(
      erreur(autreCandidatureEn.locataire.erreurs.agence, 'agence-exemple.fr', 'cible'),
    )
  })

  test('la saisie rendue au formulaire est bornee', async () => {
    const longue = 'a'.repeat(500)
    const rendu = await ouvrir({ cible: longue })
    expect(rendu).toEqual(erreur(t.erreurs.cible, longue.slice(0, 300), 'cible'))
  })
})

describe('passer d une candidature a l autre', () => {
  const entrer = (v: Record<string, string> = {}) =>
    entrerDansCandidature(form({ dossier: DOSSIER, candidature: NOUVEAU, ...v }))

  test('la base rend le lien, le navigateur bascule', async () => {
    h.rpc.mockResolvedValue({ data: [{ jti: JTI, expire_le: demain() }], error: null })
    await expect(entrer()).rejects.toThrow('REDIRECTION:/locataire')
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('entrer_dans_candidature', {
      le_dossier: NOUVEAU,
    })
    const [dossier, partie, emission, garder] = h.activer.mock.calls[0]!
    expect([dossier, partie, garder]).toEqual([NOUVEAU, 'locataire', false])
    expect(emission.jti).toBe(JTI)
    expect(h.ordre).toEqual(['cookies', 'redirection:/locataire'])
    // Aucun courriel : le lien de cette candidature est deja parti a son
    // ouverture.
    expect(h.livrer).not.toHaveBeenCalled()
  })

  test.each([
    ['la base refuse', refusBase('Candidature indisponible.')],
    ['la base ne rend aucun lien', { data: [], error: null }],
  ])('%s : le locataire reste ou il est, et le lit', async (_cas, reponse) => {
    h.rpc.mockResolvedValue(reponse)
    await expect(entrer()).rejects.toThrow(
      'REDIRECTION:/locataire?candidature=indisponible#candidatures',
    )
    expect(h.basculer).not.toHaveBeenCalled()
  })

  test.each([
    ['sa propre candidature', DOSSIER],
    ['un identifiant qui n en est pas un', '../autre'],
  ])('%s : rien n est demande a la base', async (_cas, candidature) => {
    await expect(entrer({ candidature })).rejects.toThrow('candidature=indisponible')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('une panne de bascule se journalise et laisse le locataire ou il est', async () => {
    h.rpc.mockRejectedValue(new Error('reseau'))
    await expect(entrer()).rejects.toThrow('candidature=indisponible')
    expect(journal()).toEqual(['[candidatures] bascule impossible'])
  })

  test('le formulaire d un autre dossier est refuse avant toute lecture', async () => {
    await expect(entrer({ dossier: NOUVEAU })).rejects.toThrow('candidature=indisponible')
    expect(h.porteur).not.toHaveBeenCalled()
  })

  test('sans lien de locataire, le lien est dit invalide', async () => {
    h.session.mockResolvedValue(null)
    await expect(entrer()).rejects.toThrow('REDIRECTION:/lien-invalide')
    h.session.mockResolvedValue({
      jeton: 'j',
      capacite: { partie: 'garant', dossierId: DOSSIER },
    })
    await expect(entrer()).rejects.toThrow('REDIRECTION:/lien-invalide')
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('la demande faite au garant', () => {
  const demander = (v: Record<string, string> = {}) =>
    demanderPresentationAuGarant(form({ dossier: NOUVEAU, ...v }))
  const retirer = (v: Record<string, string> = {}) =>
    retirerDemandePresentation(form({ dossier: NOUVEAU, ...v }))

  beforeEach(() => {
    // Le locataire agit depuis sa nouvelle candidature.
    h.session.mockResolvedValue({
      jeton: 'jeton',
      capacite: { partie: 'locataire', dossierId: NOUVEAU, jti: 'jti-courant' },
    })
  })

  test('demandee : le lien de la candidature d origine repart, il porte la demande', async () => {
    h.rpc.mockResolvedValue({ data: DOSSIER, error: null })
    await expect(demander()).rejects.toThrow('REDIRECTION:/locataire?presentation=demandee#garant')
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('demander_presentation')
    expect(h.livrer).toHaveBeenCalledExactlyOnceWith(DOSSIER)
  })

  test('chaque demande est comptee comme un envoi de lien au garant', async () => {
    h.rpc.mockResolvedValue({ data: DOSSIER, error: null })
    await expect(demander()).rejects.toThrow('REDIRECTION')
    expect(h.debit).toHaveBeenCalledExactlyOnceWith({ serveur: true }, 'lien_garant', '203.0.113.7')
  })

  test('trop de demandes : rien ne part, et le locataire le lit', async () => {
    h.debit.mockResolvedValue(false)
    await expect(demander()).rejects.toThrow('REDIRECTION:/locataire?presentation=limite#garant')
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.livrer).not.toHaveBeenCalled()
  })

  test('une demande impossible, ou une base d avant : indisponible, sans bruit', async () => {
    h.rpc.mockResolvedValueOnce(refusBase('Presentation indisponible.'))
    await expect(demander()).rejects.toThrow('presentation=indisponible#garant')
    h.rpc.mockResolvedValueOnce(refusBase('introuvable', 'PGRST202'))
    await expect(demander()).rejects.toThrow('presentation=indisponible#garant')
    expect(h.livrer).not.toHaveBeenCalled()
    expect(journal()).toEqual([])
  })

  test('un refus inattendu, une panne : indisponible, et un libelle au journal', async () => {
    h.rpc.mockResolvedValueOnce(refusBase('deadlock detected', '40P01'))
    await expect(demander()).rejects.toThrow('presentation=indisponible#garant')
    h.rpc.mockRejectedValueOnce(new Error('reseau'))
    await expect(demander()).rejects.toThrow('presentation=indisponible#garant')
    expect(journal()).toEqual([
      '[candidatures] demande refusee',
      '[candidatures] demande impossible',
    ])
  })

  test('une reponse qui ne nomme aucune candidature d origine ne fait rien partir', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    await expect(demander()).rejects.toThrow('presentation=indisponible#garant')
    expect(h.livrer).not.toHaveBeenCalled()
  })

  test('retiree tant que le garant n a pas repondu', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    await expect(retirer()).rejects.toThrow('REDIRECTION:/locataire?presentation=retiree#garant')
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('retirer_demande_presentation')
    // Retirer n'envoie rien : le garant ne recoit pas de second courriel.
    expect(h.livrer).not.toHaveBeenCalled()
    expect(h.debit).not.toHaveBeenCalled()
  })

  test('sans le oui de la base, rien n est annonce comme retire', async () => {
    for (const data of [false, null, 'true', 1]) {
      h.rpc.mockResolvedValueOnce({ data, error: null })
      await expect(retirer(), String(data)).rejects.toThrow('presentation=indisponible#garant')
    }
    expect(journal()).toEqual([])
  })

  test('une demande deja repondue ne se retire plus', async () => {
    h.rpc.mockResolvedValueOnce(refusBase('Presentation indisponible.'))
    await expect(retirer()).rejects.toThrow('presentation=indisponible#garant')
    expect(journal()).toEqual([])
    h.rpc.mockResolvedValueOnce(refusBase('deadlock detected', '40P01'))
    await expect(retirer()).rejects.toThrow('presentation=indisponible#garant')
    h.rpc.mockRejectedValueOnce(new Error('reseau'))
    await expect(retirer()).rejects.toThrow('presentation=indisponible#garant')
    expect(journal()).toEqual([
      '[candidatures] retrait refuse',
      '[candidatures] retrait impossible',
    ])
  })

  test.each([
    ['demander', demander],
    ['retirer', retirer],
  ])(
    '%s depuis le formulaire d un autre dossier, ou sans lien de locataire',
    async (_cas, geste) => {
      await expect(geste({ dossier: DOSSIER })).rejects.toThrow('presentation=indisponible#garant')
      h.session.mockResolvedValue(null)
      await expect(geste()).rejects.toThrow('REDIRECTION:/lien-invalide')
      expect(h.rpc).not.toHaveBeenCalled()
      expect(h.debit).not.toHaveBeenCalled()
    },
  )
})
