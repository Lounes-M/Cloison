import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as StripeReleves from '@/lib/paiement/stripe-releves'

/**
 * Les gestes de l'agence sur sa facturation mensuelle, sur des doublures :
 * qui est arrete avant la base, ce que la base recoit, ce qui part chez le
 * prestataire, et ou l'administrateur est renvoye.
 *
 * La base reste le juge ; `facturation-mensuelle.test.ts` le montre sur la
 * vraie. Ici, on regarde les refus un par un.
 */

class Redirection extends Error {
  constructor(readonly vers: string) {
    super(`redirection vers ${vers}`)
  }
}

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  rpc: vi.fn(),
  revalider: vi.fn(),
  ouvrirSessionMandat: vi.fn(),
  creerSessionReleve: vi.fn(),
  presenterPrelevement: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('next/navigation', () => ({
  redirect: (vers: string) => {
    throw new Redirection(vers)
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('@/lib/env', () => ({ env: { stripeSecretKey: 'sk_test_fixture' } }))
vi.mock('@/lib/acces/serveur', () => ({
  clientServeur: async () => {
    throw new Error('Aucun client serveur dans cet essai')
  },
}))
vi.mock('@/lib/courriels/envoi', () => ({ adresseDuSite: () => 'https://www.cloison.immo' }))
vi.mock('@/lib/paiement/stripe-releves', async (original) => ({
  ...(await original<typeof StripeReleves>()),
  ouvrirSessionMandat: h.ouvrirSessionMandat,
  creerSessionReleve: h.creerSessionReleve,
  presenterPrelevement: h.presenterPrelevement,
}))

import {
  enregistrerFacturation,
  ouvrirMandat,
  payerReleve,
  retirerMandat,
} from '@/lib/paiement/action-facturation'

const AGENCE = '33333333-3333-4333-8333-333333333333'
const RELEVE = '11111111-1111-4111-8111-111111111111'
const PRIVE = 'DETAIL_PRIVE FR7630006000011234567890189'

type Contexte = { etat?: string; role?: string; statut?: string }
const contexte = ({ etat = 'rattache', role = 'admin', statut = 'verifiee' }: Contexte = {}) =>
  etat === 'rattache'
    ? {
        etat,
        role,
        email: 'marie@agence-lyon3.fr',
        agence: { id: AGENCE, statut },
        supabase: { rpc: h.rpc },
      }
    : { etat }
const AUTRES: [string, Contexte][] = [
  ['un visiteur', { etat: 'anonyme' }],
  ['un compte sans agence', { etat: 'non-rattache' }],
  ['un membre', { role: 'membre' }],
]
const NON_VERIFIEE: [string, Contexte][] = [
  ['une agence en attente', { statut: 'en_attente' }],
  ['une agence suspendue', { statut: 'suspendue' }],
]

const formulaire = (champs: Record<string, string | Blob>) => {
  const f = new FormData()
  for (const [nom, valeur] of Object.entries(champs)) f.set(nom, valeur)
  return f
}
async function destination(geste: () => Promise<unknown>): Promise<string> {
  try {
    await geste()
  } catch (e) {
    if (e instanceof Redirection) return e.vers
    throw e
  }
  throw new Error('Le geste n a redirige nulle part')
}
const journal = () => JSON.stringify(vi.mocked(console.error).mock.calls)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-01')
  h.contexte.mockResolvedValue(contexte())
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('enregistrer les coordonnees', () => {
  const SAISIE = {
    raison: 'Agence Lyon 3 SAS',
    adresse: '12 rue de la Charité',
    codePostal: '69002',
    ville: 'Lyon',
    tva: 'FR12552100554',
  }
  const enregistrer = (champs: Record<string, string | Blob> = SAISIE) =>
    enregistrerFacturation({ statut: 'inactif' }, formulaire(champs))

  test('la saisie part a la base sous les noms qu elle attend, et la page se rafraichit', async () => {
    h.rpc.mockResolvedValue({ data: 'enregistre', error: null })
    expect(await enregistrer()).toEqual({ statut: 'enregistre' })
    expect(h.rpc.mock.calls).toEqual([
      [
        'enregistrer_facturation',
        {
          la_raison: 'Agence Lyon 3 SAS',
          l_adresse: '12 rue de la Charité',
          le_code: '69002',
          la_ville: 'Lyon',
          la_tva: 'FR12552100554',
        },
      ],
    ])
    expect(h.revalider).toHaveBeenCalledExactlyOnceWith('/espace/facturation')
  })

  test.each(['refuse', 'siren', 'invalide', 'tva'] as const)(
    'le refus « %s » de la base revient avec la saisie, sans rafraichir',
    async (code) => {
      h.rpc.mockResolvedValue({ data: code, error: null })
      expect(await enregistrer()).toEqual({ statut: 'erreur', code, valeurs: SAISIE })
      expect(h.revalider).not.toHaveBeenCalled()
      expect(console.error).not.toHaveBeenCalled()
    },
  )

  test.each([...AUTRES, ...NON_VERIFIEE])('%s est refuse avant la base', async (_, c) => {
    h.contexte.mockResolvedValue(contexte(c))
    expect(await enregistrer()).toEqual({ statut: 'erreur', code: 'refuse', valeurs: SAISIE })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('drapeau ferme : indisponible, sans meme lire la session', async () => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
    expect(await enregistrer()).toMatchObject({ statut: 'erreur', code: 'indisponible' })
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    ['une erreur', async () => ({ data: null, error: { message: PRIVE } })],
    [
      'une exception',
      async () => {
        throw new Error(PRIVE)
      },
    ],
    ['une reponse inconnue', async () => ({ data: 'peut-etre', error: null })],
    ['une reponse vide', async () => ({ data: null, error: null })],
    // Une erreur l'emporte sur ce qui l'accompagne : rien n'est tenu pour enregistre.
    [
      'une erreur jointe a un succes',
      async () => ({ data: 'enregistre', error: { message: PRIVE } }),
    ],
  ])('%s de la base : indisponible, sous un libelle constant', async (_, reponse) => {
    h.rpc.mockImplementation(reponse)
    expect(await enregistrer()).toEqual({ statut: 'erreur', code: 'indisponible', valeurs: SAISIE })
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['[facturation] coordonnees non enregistrees'],
    ])
    expect(journal()).not.toContain('PRIVE')
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('une saisie demesuree est bornee, un champ absent ou un fichier devient vide', async () => {
    h.rpc.mockResolvedValue({ data: 'invalide', error: null })
    const etat = await enregistrer({
      raison: 'x'.repeat(5000),
      adresse: new Blob(['%PDF-']),
      ville: 'Lyon',
    })
    const attendu = { raison: 'x'.repeat(400), adresse: '', codePostal: '', ville: 'Lyon', tva: '' }
    expect(etat).toEqual({ statut: 'erreur', code: 'invalide', valeurs: attendu })
    expect(h.rpc.mock.calls[0]![1]).toEqual({
      la_raison: attendu.raison,
      l_adresse: '',
      le_code: '',
      la_ville: 'Lyon',
      la_tva: '',
    })
  })
})

describe('ouvrir le mandat', () => {
  const DEMANDE = {
    id: '22222222-2222-4222-8222-222222222222',
    agence: AGENCE,
    client: null,
    raison_sociale: 'Agence Lyon 3 SAS',
    session: null,
    cree_le: '2027-01-12T09:00:00+00:00',
  }
  const REFUS = '/espace/facturation?mandat=indisponible'

  test('la demande reservee part chez le prestataire, avec le signataire et le site', async () => {
    h.rpc.mockResolvedValue({ data: DEMANDE, error: null })
    h.ouvrirSessionMandat.mockResolvedValue('https://checkout.stripe.com/c/setup/x')
    expect(await destination(ouvrirMandat)).toBe('https://checkout.stripe.com/c/setup/x')
    expect(h.rpc.mock.calls).toEqual([['preparer_mandat']])
    expect(h.ouvrirSessionMandat.mock.calls).toEqual([
      [DEMANDE, 'marie@agence-lyon3.fr', 'https://www.cloison.immo'],
    ])
  })

  test('une demande deja conclue chez le prestataire ramene a la page, qui dit ou elle en est', async () => {
    h.rpc.mockResolvedValue({ data: DEMANDE, error: null })
    h.ouvrirSessionMandat.mockResolvedValue(null)
    expect(await destination(ouvrirMandat)).toBe('/espace/facturation?mandat=retour')
  })

  test.each([...AUTRES, ...NON_VERIFIEE])('%s est refuse avant la base', async (_, c) => {
    h.contexte.mockResolvedValue(contexte(c))
    expect(await destination(ouvrirMandat)).toBe(REFUS)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.ouvrirSessionMandat).not.toHaveBeenCalled()
  })

  test('drapeau ferme : refuse sans lire la session', async () => {
    vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '')
    expect(await destination(ouvrirMandat)).toBe(REFUS)
    expect(h.contexte).not.toHaveBeenCalled()
  })

  test.each([
    ['la base refuse (nul)', { data: null, error: null }],
    ['la base est en panne', { data: null, error: { message: PRIVE } }],
    ['une cle de trop', { data: { ...DEMANDE, iban: 'FR76' }, error: null }],
    ['une cle de moins', { data: { ...DEMANDE, cree_le: undefined }, error: null }],
    ['un client mal forme', { data: { ...DEMANDE, client: 'client-1' }, error: null }],
    ['une session mal formee', { data: { ...DEMANDE, session: 'pi_autre' }, error: null }],
    ['une panne jointe a une demande lisible', { data: DEMANDE, error: { message: PRIVE } }],
  ])('%s : rien ne part chez le prestataire', async (_, reponse) => {
    h.rpc.mockResolvedValue(reponse)
    expect(await destination(ouvrirMandat)).toBe(REFUS)
    expect(h.ouvrirSessionMandat).not.toHaveBeenCalled()
  })

  test('un prestataire en panne ramene a la page, sans rien journaliser de prive', async () => {
    h.rpc.mockResolvedValue({ data: DEMANDE, error: null })
    h.ouvrirSessionMandat.mockRejectedValue(new Error(PRIVE))
    expect(await destination(ouvrirMandat)).toBe(REFUS)
    expect(journal()).not.toContain('PRIVE')
  })
})

describe('retirer le mandat', () => {
  test.each([
    [true, '/espace/facturation?mandat=retire'],
    [false, '/espace/facturation'],
  ])('la base rend %j : %s', async (rendu, vers) => {
    h.rpc.mockResolvedValue({ data: rendu, error: null })
    expect(await destination(retirerMandat)).toBe(vers)
    expect(h.rpc.mock.calls).toEqual([['retirer_mandat']])
  })

  test('le geste reste possible drapeau ferme et agence non verifiee : il arrete des prelevements', async () => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
    h.contexte.mockResolvedValue(contexte({ statut: 'en_attente' }))
    h.rpc.mockResolvedValue({ data: true, error: null })
    expect(await destination(retirerMandat)).toBe('/espace/facturation?mandat=retire')
  })

  test.each(AUTRES)('%s est refuse avant la base', async (_, c) => {
    h.contexte.mockResolvedValue(contexte(c))
    expect(await destination(retirerMandat)).toBe('/espace/facturation?mandat=indisponible')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([
    [{ data: null, error: { message: PRIVE } }],
    [{ data: null, error: null }],
    [{ data: 'true', error: null }],
  ])('une reponse que la base ne confirme pas (%#) ne se dit pas retiree', async (reponse) => {
    h.rpc.mockResolvedValue(reponse)
    expect(await destination(retirerMandat)).toBe('/espace/facturation?mandat=indisponible')
  })
})

describe('regler une facture', () => {
  const reservation = (moyen: 'carte' | 'prelevement', o: Record<string, unknown> = {}) => ({
    id: '22222222-2222-4222-8222-222222222222',
    releve: RELEVE,
    numero: 'F2027-000001',
    montant: 8700,
    moyen,
    session: null,
    paiement: null,
    client: 'cus_agence',
    moyen_ref: moyen === 'prelevement' ? 'pm_compte' : null,
    mandat_ref: moyen === 'prelevement' ? 'mandate_signe' : null,
    cree_le: '2027-02-06T08:00:00+00:00',
    ...o,
  })
  const payer = (champs: Record<string, string> = {}) =>
    destination(() =>
      payerReleve(formulaire({ releve: RELEVE, moyen: 'carte', montant: '8700', ...champs })),
    )
  const REFUS = '/espace/facturation?paiement=indisponible'
  const rienNEstParti = () => {
    expect(h.creerSessionReleve).not.toHaveBeenCalled()
    expect(h.presenterPrelevement).not.toHaveBeenCalled()
  }

  test('par carte : la reservation part chez le prestataire, et sa page s ouvre', async () => {
    h.rpc.mockResolvedValue({ data: reservation('carte'), error: null })
    h.creerSessionReleve.mockResolvedValue('https://checkout.stripe.com/c/pay/x')
    expect(await payer()).toBe('https://checkout.stripe.com/c/pay/x')
    expect(h.rpc.mock.calls).toEqual([
      ['reserver_reglement_releve', { le_releve: RELEVE, le_moyen: 'carte' }],
    ])
    expect(h.creerSessionReleve.mock.calls).toEqual([
      [reservation('carte'), 'https://www.cloison.immo'],
    ])
    expect(h.presenterPrelevement).not.toHaveBeenCalled()
  })

  test('par carte, une session deja conclue ramene a la page', async () => {
    h.rpc.mockResolvedValue({ data: reservation('carte'), error: null })
    h.creerSessionReleve.mockResolvedValue(null)
    expect(await payer()).toBe('/espace/facturation')
  })

  test('par prelevement : la banque est saisie, et la page le confirme', async () => {
    h.rpc.mockResolvedValue({ data: reservation('prelevement'), error: null })
    expect(await payer({ moyen: 'prelevement' })).toBe('/espace/facturation?paiement=presente')
    expect(h.rpc.mock.calls[0]![1]).toEqual({ le_releve: RELEVE, le_moyen: 'prelevement' })
    expect(h.presenterPrelevement.mock.calls).toEqual([[reservation('prelevement')]])
    expect(h.creerSessionReleve).not.toHaveBeenCalled()
  })

  test.each([
    ['un autre releve', { releve: '99999999-9999-4999-8999-999999999999' }, 'carte'],
    ['un autre montant', { montant: 8600 }, 'carte'],
    ['un autre moyen', {}, 'prelevement'],
    ['une cle de trop', { iban: 'FR76' }, 'carte'],
    ['un montant nul', { montant: 0 }, 'carte'],
    ['un numero mal forme', { numero: 'F27-1' }, 'carte'],
  ] as const)('la base reserve %s que celui de l ecran : rien ne part', async (_, o, moyen) => {
    h.rpc.mockResolvedValue({ data: reservation(moyen, o), error: null })
    expect(await payer()).toBe(REFUS)
    rienNEstParti()
  })

  test.each([
    ['un montant que l ecran ne montrait pas', { montant: '100' }],
    ['un montant absent', { montant: '' }],
    ['un montant en euros', { montant: '87.00' }],
  ])('%s : rien ne part', async (_, champs) => {
    h.rpc.mockResolvedValue({ data: reservation('carte'), error: null })
    expect(await payer(champs)).toBe(REFUS)
    rienNEstParti()
  })

  test.each([
    ['un releve mal forme', { releve: 'F2027-000001' }],
    ['un moyen inconnu', { moyen: 'virement' }],
    ['un moyen vide', { moyen: '' }],
  ])('%s est refuse avant la session et la base', async (_, champs) => {
    expect(await payer(champs)).toBe(REFUS)
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test.each([...AUTRES, ...NON_VERIFIEE])('%s est refuse avant la base', async (_, c) => {
    h.contexte.mockResolvedValue(contexte(c))
    expect(await payer()).toBe(REFUS)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('drapeau ferme : rien ne se reserve', async () => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
    expect(await payer()).toBe(REFUS)
    expect(h.contexte).not.toHaveBeenCalled()
  })

  test.each([
    ['la base refuse (nul)', { data: null, error: null }],
    ['la base est en panne', { data: null, error: { message: PRIVE } }],
    [
      'une panne jointe a une reservation lisible',
      { data: reservation('carte'), error: { message: PRIVE } },
    ],
  ])('%s : rien ne part', async (_, reponse) => {
    h.rpc.mockResolvedValue(reponse)
    expect(await payer()).toBe(REFUS)
    rienNEstParti()
  })

  test.each(['carte', 'prelevement'] as const)(
    'un prestataire en panne (%s) ramene a la page, sans confirmer quoi que ce soit',
    async (moyen) => {
      h.rpc.mockResolvedValue({ data: reservation(moyen), error: null })
      h.creerSessionReleve.mockRejectedValue(new Error(PRIVE))
      h.presenterPrelevement.mockRejectedValue(new Error(PRIVE))
      expect(await payer({ moyen })).toBe(REFUS)
      expect(journal()).not.toContain('PRIVE')
    },
  )
})
