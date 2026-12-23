import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  dossier: vi.fn(),
  stripe: vi.fn(),
  livrer: vi.fn(),
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  clientPorteurDeLien: h.client,
  urlDuLien: vi.fn(),
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({}) }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: async () => true }))
vi.mock('@/lib/acces/jeton', () => ({ signerJeton: vi.fn() }))
vi.mock('@/lib/courriels/envoi', () => ({ adresseDuSite: () => 'https://cloison.test' }))
vi.mock('@/lib/courriels/liens', () => ({ envoyerLienGarant: vi.fn() }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: h.livrer }))
vi.mock('@/lib/langue-preferee', () => ({ reglerLangueDossier: vi.fn() }))
vi.mock('@/lib/paiement/stripe', () => ({ creerSessionLocataire: h.stripe }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))

import { verdictDePaiement } from '@/lib/candidatures/lecture'
import { versionConditions } from '@/lib/content/juridique'
import { designerMonGarant } from '@/lib/locataire/action-garant'
import { payerMonDossier } from '@/lib/locataire/action-paiement'

/**
 * Un paiement vaut pour toute la recherche (migration 0115) : les deux
 * actions qui s'appuient sur « reste-t-il a regler ? » suivent la base quand
 * elle connait la recherche, la regle de l'ecran avant la 0115, et ne
 * presument de rien quand la lecture echoue.
 */

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'

/** Un dossier que le locataire a rattache lui-meme, et pas regle : 9 euros selon l'ecran. */
const aReglerSelonLEcran = {
  reference: 'CLO-AAAA-1111',
  email_locataire: 'locataire@exemple.test',
  paye_le: null,
  agence_id: AUTRE,
  demonstration: false,
  rattache_par_locataire: true,
}
/** Le meme, ouvert par l'agence : gratuit selon l'ecran. */
const gratuitSelonLEcran = { ...aReglerSelonLEcran, rattache_par_locataire: false }

const recherche = (a_regler: boolean) => ({
  data: {
    a_regler,
    reglee: !a_regler,
    ouvrable: true,
    candidatures: [],
    presentation: null,
    proposable: false,
    garant_origine: null,
  },
  error: null,
})
const baseDAvant = { data: null, error: { code: 'PGRST202', message: 'introuvable' } }
const panne = { data: null, error: { code: '57014', message: 'delai depasse' } }

/** Ce que la base repond a `mes_candidatures`, les autres fonctions repondant sans erreur. */
const laBaseRepond = (reponse: unknown) =>
  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'mes_candidatures'
      ? reponse
      : { data: [{ jti: 'jti', expire_le: '2099-01-01T00:00:00Z' }], error: null },
  )
const appels = () => h.rpc.mock.calls.map(([nom]) => nom as string)

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.session.mockResolvedValue({
    jeton: 'jeton',
    capacite: { dossierId: DOSSIER, partie: 'locataire' },
  })
  h.dossier.mockResolvedValue({ data: aReglerSelonLEcran, error: null })
  h.client.mockReturnValue({
    rpc: h.rpc,
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: h.dossier }
      return q
    },
  })
  h.stripe.mockResolvedValue('https://checkout.example.invalid/1')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe('le verdict', () => {
  const base = { rpc: h.rpc } as never

  test('la base tranche, quelle que soit la regle de l ecran', async () => {
    laBaseRepond(recherche(false))
    expect(await verdictDePaiement(base, true)).toBe(false)
    laBaseRepond(recherche(true))
    expect(await verdictDePaiement(base, false)).toBe(true)
  })

  test('avant la 0115, ou hors du role du locataire : la regle de l ecran', async () => {
    laBaseRepond(baseDAvant)
    expect(await verdictDePaiement(base, true)).toBe(true)
    expect(await verdictDePaiement(base, false)).toBe(false)
    laBaseRepond({ data: null, error: null })
    expect(await verdictDePaiement(base, true)).toBe(true)
    expect(console.error).not.toHaveBeenCalled()
  })

  test.each([
    ['une panne', panne],
    ['une reponse inattendue', { data: { a_regler: 'non' }, error: null }],
  ])('%s : on ne sait pas, et on le dit', async (_cas, reponse) => {
    laBaseRepond(reponse)
    expect(await verdictDePaiement(base, true)).toBeNull()
    expect(await verdictDePaiement(base, false)).toBeNull()
  })

  test('une lecture qui leve : on ne sait pas non plus', async () => {
    h.rpc.mockRejectedValue(new Error('reseau'))
    expect(await verdictDePaiement(base, true)).toBeNull()
  })
})

describe('le locataire regle', () => {
  const payer = () => {
    const f = new FormData()
    Object.entries({
      dossier: DOSSIER,
      tarif_version: 'locataire-2026-09-04',
      montant_cents: '900',
      accord_conditions: 'on',
      execution_immediate: 'on',
      conditions_version: versionConditions,
    }).forEach(([k, v]) => f.set(k, v))
    return payerMonDossier(f)
  }

  test('une candidature que la recherche couvre deja ne s encaisse pas', async () => {
    laBaseRepond(recherche(false))
    await expect(payer()).rejects.toThrow('REDIRECT:/locataire')
    expect(h.stripe).not.toHaveBeenCalled()
  })

  test('la base dit a regler : la session Stripe se cree', async () => {
    laBaseRepond(recherche(true))
    await expect(payer()).rejects.toThrow('REDIRECT:https://checkout.example.invalid/1')
    expect(h.stripe).toHaveBeenCalledOnce()
  })

  test('avant la 0115, la regle de l ecran vaut, comme toujours', async () => {
    laBaseRepond(baseDAvant)
    await expect(payer()).rejects.toThrow('REDIRECT:https://checkout.example.invalid/1')
    h.stripe.mockClear()
    h.dossier.mockResolvedValue({ data: gratuitSelonLEcran, error: null })
    await expect(payer()).rejects.toThrow('REDIRECT:/locataire')
    expect(h.stripe).not.toHaveBeenCalled()
  })

  test('si la lecture echoue, rien ne s encaisse a l aveugle', async () => {
    // La regle de l'ecran dirait 9 euros ; la recherche couvre peut-etre deja
    // cette candidature.
    laBaseRepond(panne)
    await expect(payer()).rejects.toThrow('REDIRECT:/locataire?paiement=indisponible')
    expect(h.stripe).not.toHaveBeenCalled()
  })

  test('un dossier de demonstration ne lit aucune recherche et ne s encaisse pas', async () => {
    h.dossier.mockResolvedValue({
      data: { ...aReglerSelonLEcran, demonstration: true },
      error: null,
    })
    await expect(payer()).rejects.toThrow('REDIRECT:/locataire')
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.stripe).not.toHaveBeenCalled()
  })
})

describe('le locataire designe son garant', () => {
  const designer = () => {
    const f = new FormData()
    f.set('dossier', DOSSIER)
    f.set('courriel', 'garant@exemple.test')
    return designerMonGarant({ statut: 'inactif' }, f)
  }
  const reglerDAbord =
    'Règle d’abord ton dossier, plus haut : le lien de ton garant partira ensuite.'

  test('une candidature a regler : il le lit avant toute designation', async () => {
    laBaseRepond(recherche(true))
    expect(await designer()).toMatchObject({ statut: 'erreur', message: reglerDAbord })
    expect(appels()).toEqual(['mes_candidatures'])
  })

  test('une candidature que la recherche couvre : le lien du garant part', async () => {
    // L'ecran, qui ne voit que ce dossier, la croirait a regler.
    laBaseRepond(recherche(false))
    expect(await designer()).toEqual({ statut: 'envoye', a: 'garant@exemple.test' })
    expect(appels()).toEqual(['mes_candidatures', 'designer_garant_avec_lien'])
    expect(h.livrer).toHaveBeenCalledExactlyOnceWith(DOSSIER)
  })

  test('avant la 0115, la regle de l ecran vaut', async () => {
    laBaseRepond(baseDAvant)
    expect(await designer()).toMatchObject({ statut: 'erreur', message: reglerDAbord })
    h.dossier.mockResolvedValue({ data: gratuitSelonLEcran, error: null })
    expect(await designer()).toEqual({ statut: 'envoye', a: 'garant@exemple.test' })
  })

  test('si la lecture echoue, la base tranchera a l emission du lien', async () => {
    // On ne presume pas d'un paiement du : la base refuse d'elle-meme
    // d'emettre le lien d'un dossier a regler.
    laBaseRepond(panne)
    expect(await designer()).toEqual({ statut: 'envoye', a: 'garant@exemple.test' })
    expect(appels()).toEqual(['mes_candidatures', 'designer_garant_avec_lien'])
  })
})
