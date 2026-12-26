import { isValidElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { deplier } from './doublures/deplier'

/**
 * La page de facturation quand la facturation mensuelle est ouverte : ce
 * qu'elle montre, a qui, et quels gestes elle propose. On parcourt l'arbre
 * rendu, sans navigateur.
 */

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  payerActe: vi.fn(),
  ouvrirMandat: vi.fn(),
  retirerMandat: vi.fn(),
  payerReleve: vi.fn(),
  enregistrer: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/paiement/action-acte', () => ({ payerActe: h.payerActe }))
vi.mock('@/lib/paiement/action-facturation', () => ({
  ouvrirMandat: h.ouvrirMandat,
  retirerMandat: h.retirerMandat,
  payerReleve: h.payerReleve,
  enregistrerFacturation: h.enregistrer,
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('introuvable')
  },
}))

import PageFacturation from '@/app/(agence)/espace/facturation/page'
import { FacturationMensuelle, Releve } from '@/components/agences/FacturationMensuelle'
import { FormulaireFacturation } from '@/components/agences/FormulaireFacturation'
import { facturation as t } from '@/lib/content/facturation'

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`

const ETAT = {
  admin: true,
  siren: '552100554',
  coordonnees: {
    raison_sociale: 'Agence Lyon 3 SAS',
    adresse: '12 rue de la Charité',
    code_postal: '69002',
    ville: 'Lyon',
    tva: 'FR12552100554',
  },
  mandat: {
    reference: 'CLOISON-1',
    iban_fin: '2606',
    pays: 'FR',
    actif_le: '2027-01-12T09:00:00Z',
  },
  mandat_en_cours: false,
  mois: { mois: '2027-03-01', actes: 2, total_cents: 5800, regle_cents: 2900 },
  attente: { actes: 0, total_cents: 0 },
}
const releve = (n: number, o: Record<string, unknown> = {}) => ({
  id: id(n),
  numero: `F2027-00000${n}`,
  mois: '2027-02-01',
  rang: 1,
  emis_le: '2027-03-01T00:20:00+00:00',
  actes: 3,
  total_ttc_cents: 8700,
  deja_regle_cents: 0,
  net_cents: 8700,
  echeance_le: '2027-03-31',
  prelevement_prevu_le: null,
  paye_le: null,
  document: true,
  moyen: null,
  reglement: null,
  anomalie: false,
  dernier_echec: null,
  prelevements: 0,
  ...o,
})
const acte = (n: number, cree_le: string, o: Record<string, unknown> = {}) => ({
  id: id(100 + n),
  montant_cents: 2900,
  cree_le,
  paye_le: null,
  tarif_version: 'acte-2026-09-04',
  etat: 'a_regler',
  anomalie: false,
  releve: null,
  ...o,
})

type Formulaire = { action: unknown; champs: string[]; boutons: string[] }
type Rendu = { formulaires: Formulaire[]; textes: string[]; liens: string[]; types: unknown[] }

function parcourir(noeud: ReactNode, r: Rendu, formulaire?: Formulaire) {
  if (Array.isArray(noeud)) noeud.forEach((n) => parcourir(n, r, formulaire))
  else if (typeof noeud === 'string' || typeof noeud === 'number') r.textes.push(String(noeud))
  else if (
    isValidElement<{
      children?: ReactNode
      action?: unknown
      name?: string
      value?: unknown
      href?: string
    }>(noeud)
  ) {
    r.types.push(noeud.type)
    const p = noeud.props
    if (p.href) r.liens.push(p.href)
    if (noeud.type === 'form') {
      const f = { action: p.action, champs: [], boutons: [] }
      r.formulaires.push(f)
      parcourir(p.children, r, f)
      return
    }
    if (formulaire && noeud.type === 'input') formulaire.champs.push(`${p.name}=${p.value}`)
    if (formulaire && noeud.type === 'button')
      formulaire.boutons.push(p.name ? `${p.name}=${p.value}` : '')
    parcourir(p.children, r, formulaire)
  }
}

type Options = {
  etat?: unknown
  releves?: unknown
  actes?: unknown[]
  statut?: string
  recherche?: Record<string, string>
}
let appels: [string, unknown][]

async function rendre(o: Options = {}): Promise<Rendu> {
  appels = []
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { statut: o.statut ?? 'verifiee' },
    supabase: {
      rpc: async (nom: string, args: unknown) => {
        appels.push([nom, args])
        const rendu =
          nom === 'factures_de_mon_agence'
            ? (o.actes ?? [])
            : nom === 'ma_facturation'
              ? 'etat' in o
                ? o.etat
                : ETAT
              : 'releves' in o
                ? o.releves
                : []
        return rendu && typeof rendu === 'object' && 'code' in rendu
          ? { data: null, error: rendu }
          : { data: rendu, error: null }
      },
    },
  })
  const page = await PageFacturation({ searchParams: Promise.resolve(o.recherche ?? {}) })
  const r: Rendu = { formulaires: [], textes: [], liens: [], types: [] }
  parcourir(await deplier(page, [FacturationMensuelle, Releve]), r)
  return r
}
const de = (r: Rendu, action: unknown) => r.formulaires.filter((f) => f.action === action)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('FACTURATION_ACTES_ENABLED', 'false')
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', '2027-01')
})
afterEach(() => vi.unstubAllEnvs())

describe('ce que la page lit', () => {
  test('l etat depuis le premier mois releve, et la premiere page de factures', async () => {
    await rendre()
    expect(appels).toEqual([
      ['factures_de_mon_agence', { avant: null }],
      ['ma_facturation', { depuis: '2027-01-01' }],
      ['releves_de_mon_agence', { avant: null }],
    ])
  })

  test('le curseur des factures suit son propre parametre, celui des actes le sien', async () => {
    await rendre({ recherche: { releves: id(7), avant: id(8) } })
    expect(appels).toContainEqual(['releves_de_mon_agence', { avant: id(7) }])
    expect(appels).toContainEqual(['factures_de_mon_agence', { avant: id(8) }])
  })

  test.each(['x', '123', `${id(1)}0`])(
    'un curseur de factures mal forme (%s) : introuvable',
    async (releves) => {
      await expect(rendre({ recherche: { releves } })).rejects.toThrow('introuvable')
    },
  )

  test('une page pleine propose la suivante, depuis la derniere facture lue', async () => {
    const pleine = Array.from({ length: 12 }, (_, i) => releve(i + 1, { numero: 'F2027-000001' }))
    const r = await rendre({ releves: pleine })
    expect(r.liens).toContain(`/espace/facturation?releves=${id(12)}`)
    expect(r.textes).toContain(t.mensuel.releves.suite)
    const courte = await rendre({ releves: pleine.slice(0, 11) })
    expect(courte.liens.filter((l) => l.includes('?releves='))).toEqual([])
  })

  test('drapeau ferme : la page d avant, sans une lecture de plus', async () => {
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
    const r = await rendre({ releves: [releve(1)] })
    expect(appels.map(([nom]) => nom)).toEqual(['factures_de_mon_agence'])
    expect(r.types).not.toContain(FormulaireFacturation)
    expect(r.textes).toContain(t.suspendu)
    expect(r.textes).not.toContain(t.mensuel.releves.titre)
  })

  test.each([
    ['l etat', { etat: { code: 'PGRST202' } }],
    ['la liste', { releves: { code: 'PGRST202' } }],
    ['aucune agence', { etat: null }],
  ])(
    'une base qui ne connait pas la facturation mensuelle (%s) : la page d avant',
    async (_, o) => {
      const r = await rendre({ ...o, recherche: { paiement: 'presente', mandat: 'retire' } })
      expect(r.textes).toContain(t.suspendu)
      expect(r.textes).not.toContain(t.mensuel.explication)
      // Les messages de la facturation mensuelle ne s'affichent pas sans elle.
      expect(r.textes).not.toContain(t.mensuel.releves.prelevementPresente)
      expect(r.textes).not.toContain(t.mensuel.mandat.retire)
    },
  )

  test('une panne de lecture ne se maquille pas en page vide', async () => {
    await expect(rendre({ etat: { code: '57014' } })).rejects.toThrow('Facturation indisponible')
  })
})

describe('l administrateur d une agence verifiee', () => {
  test('voit ses coordonnees a modifier, son mandat, le mois en cours et ses factures', async () => {
    const r = await rendre({
      releves: [
        releve(1, { prelevement_prevu_le: '2027-03-06' }),
        releve(2, {
          mois: '2027-01-01',
          paye_le: '2027-02-12T08:00:00Z',
          reglement: 'paye',
          moyen: 'prelevement',
          prelevements: 1,
        }),
      ],
    })
    // Le reglement a l'acte est ferme, mais la page ne se dit pas indisponible.
    expect(r.textes).not.toContain(t.suspendu)
    expect(r.textes).toContain(t.mensuel.explication)
    expect(r.textes).not.toContain(t.mensuel.reserveAdmin)
    expect(r.types).toContain(FormulaireFacturation)
    expect(r.textes).toContain(
      'Mandat signé le 12 janvier 2027, sur le compte se terminant par 2606. Référence du mandat : CLOISON-1.',
    )
    expect(r.textes).toContain('2 actes signés ce mois-ci, pour 58,00\u00a0€.')
    expect(r.textes.join('')).toContain('Dont 29,00\u00a0€ déjà réglés par carte.')
    expect(r.textes).toContain('Facture n° F2027-000001')
    expect(r.textes).toContain('Prélèvement prévu à partir du 6 mars 2027')
    expect(r.textes).toContain('Échéance le 31 mars 2027')
    expect(r.textes).toContain('Réglée')
    expect(r.textes.join('')).toContain(
      'Actes signés en février 2027 · 3 actes · Émise le 1 mars 2027',
    )
    expect(r.liens).toEqual(
      expect.arrayContaining([
        `/espace/facturation/releves/${id(1)}/facture`,
        `/espace/facturation/releves/${id(2)}/facture`,
      ]),
    )
    // Le mandat se remplace ou se retire ; la facture annoncee ne se regle d'avance que par carte.
    expect(de(r, h.ouvrirMandat)).toHaveLength(1)
    expect(de(r, h.retirerMandat)).toHaveLength(1)
    expect(r.textes).toContain(t.mensuel.mandat.remplacer)
    expect(de(r, h.payerReleve)).toEqual([
      {
        action: h.payerReleve,
        champs: [`releve=${id(1)}`, 'montant=8700'],
        boutons: ['moyen=carte'],
      },
    ])
  })

  test('une facture a regler propose le prelevement puis la carte, pour son reste a payer', async () => {
    const r = await rendre({
      releves: [
        releve(1, {
          deja_regle_cents: 2900,
          net_cents: 5800,
          dernier_echec: 'provision',
          prelevements: 1,
          prelevement_prevu_le: '2027-03-06',
        }),
      ],
    })
    expect(de(r, h.payerReleve)).toEqual([
      {
        action: h.payerReleve,
        champs: [`releve=${id(1)}`, 'montant=5800'],
        boutons: ['moyen=prelevement', 'moyen=carte'],
      },
    ])
    expect(r.textes).toContain(t.mensuel.releves.echecs.provision)
    expect(r.textes).toContain(t.mensuel.releves.dejaRegle)
    expect(r.textes).toContain('58,00\u00a0€')
    expect(r.textes).toContain('À régler')
  })

  test.each([
    [
      'un prelevement en cours',
      { moyen: 'prelevement', reglement: 'en_cours', prelevements: 1 },
      t.mensuel.releves.prelevementDelai,
    ],
    [
      'un remboursement',
      { moyen: 'carte', reglement: 'rembourse', paye_le: '2027-03-02T08:00:00Z' },
      t.mensuel.releves.examiner,
    ],
    [
      'un litige',
      {
        moyen: 'prelevement',
        reglement: 'litige',
        paye_le: '2027-03-02T08:00:00Z',
        prelevements: 1,
      },
      t.mensuel.releves.examiner,
    ],
    ['une anomalie', { anomalie: true }, t.mensuel.releves.examiner],
  ])('%s ne propose aucun reglement', async (_, champs, texte) => {
    const r = await rendre({ releves: [releve(1, champs)] })
    expect(de(r, h.payerReleve)).toEqual([])
    expect(r.textes).toContain(texte)
  })

  test('trois prelevements refuses : la carte seule, et la page le dit', async () => {
    const r = await rendre({ releves: [releve(1, { dernier_echec: 'compte', prelevements: 3 })] })
    expect(de(r, h.payerReleve)[0]!.boutons).toEqual(['moyen=carte'])
    expect(r.textes).toContain(t.mensuel.releves.plusDePrelevement)
    expect(r.textes).toContain(t.mensuel.releves.echecs.compte)
  })

  test('une facture complementaire, ou sans document encore, se dit', async () => {
    const r = await rendre({ releves: [releve(1, { rang: 2, document: false, actes: 1 })] })
    expect(r.textes.join('')).toContain(' · Facture complémentaire · 1 acte · ')
    expect(r.textes).toContain(t.mensuel.releves.preparation)
    expect(r.liens.filter((l) => l.endsWith('/facture'))).toEqual([])
  })

  test('sans coordonnees : aucune facture ne sortira, et le mandat attend', async () => {
    const r = await rendre({
      etat: { ...ETAT, coordonnees: null, mandat: null, attente: { actes: 3, total_cents: 8700 } },
    })
    expect(r.textes).toContain(t.mensuel.coordonnees.manquantes)
    expect(r.textes).toContain(t.mensuel.mandat.coordonneesDAbord)
    expect(r.textes).toContain('3 actes d’un mois terminé attendent leur facture.')
    expect(de(r, h.ouvrirMandat)).toEqual([])
    expect(de(r, h.retirerMandat)).toEqual([])
    // Aucune aide ne decrit un bouton qui n'est pas la.
    expect(r.textes).not.toContain(t.mensuel.mandat.signerAide)
    expect(r.textes).not.toContain(t.mensuel.mandat.retirerAide)
    expect(r.types).toContain(FormulaireFacturation)
  })

  test('sans mandat : un bouton pour signer, rien a retirer, la carte pour regler', async () => {
    const r = await rendre({ etat: { ...ETAT, mandat: null }, releves: [releve(1)] })
    expect(r.textes).toContain(t.mensuel.mandat.aucun)
    expect(r.textes).toContain(t.mensuel.mandat.signer)
    expect(r.textes).toContain(t.mensuel.mandat.signerAide)
    expect(de(r, h.ouvrirMandat)).toHaveLength(1)
    expect(de(r, h.retirerMandat)).toEqual([])
    expect(de(r, h.payerReleve)[0]!.boutons).toEqual(['moyen=carte'])
  })

  test('une demande de mandat en cours se dit, et peut etre abandonnee', async () => {
    const r = await rendre({ etat: { ...ETAT, mandat: null, mandat_en_cours: true } })
    expect(r.textes).toContain(t.mensuel.mandat.enCours)
    expect(de(r, h.ouvrirMandat)).toHaveLength(1)
    expect(de(r, h.retirerMandat)).toHaveLength(1)
  })

  test.each([
    [{ paiement: 'presente' }, t.mensuel.releves.prelevementPresente],
    [{ mandat: 'retire' }, t.mensuel.mandat.retire],
    [{ mandat: 'indisponible' }, t.mensuel.mandat.indisponible],
    [{ paiement: 'indisponible' }, t.indisponible],
  ])('le retour d un geste %j se lit en haut de page', async (recherche, texte) => {
    expect((await rendre({ recherche })).textes).toContain(texte)
    // Un parametre inconnu n'affiche rien.
    const autre = await rendre({ recherche: { mandat: 'x', paiement: 'y' } })
    for (const m of [
      t.mensuel.releves.prelevementPresente,
      t.mensuel.mandat.retire,
      t.mensuel.mandat.indisponible,
      t.indisponible,
    ])
      expect(autre.textes).not.toContain(m)
  })
})

describe('qui ne peut pas agir ne voit aucun geste', () => {
  test.each([
    ['un membre', { etat: { ...ETAT, admin: false } }],
    ['une agence non verifiee', { statut: 'en_attente' }],
  ])('%s lit tout, telecharge, et ne se voit proposer aucun formulaire', async (qui, o) => {
    const r = await rendre({
      ...o,
      releves: [releve(1, { dernier_echec: 'provision', prelevements: 3 })],
    })
    expect(r.formulaires).toEqual([])
    expect(r.types).not.toContain(FormulaireFacturation)
    expect(r.textes).toContain('Agence Lyon 3 SAS')
    expect(r.textes.join('')).toContain('69002 Lyon')
    expect(r.textes.join('')).toContain('SIREN 552100554')
    expect(r.textes.join('')).toContain(`${t.mensuel.coordonnees.tva} FR12552100554`)
    expect(r.liens).toContain(`/espace/facturation/releves/${id(1)}/facture`)
    // Ce qui ne parle qu'a celui qui regle n'est pas montre.
    expect(r.textes).not.toContain(t.mensuel.releves.plusDePrelevement)
    expect(r.textes).not.toContain(t.mensuel.mandat.retirerAide)
    if (qui === 'un membre') expect(r.textes).toContain(t.mensuel.reserveAdmin)
    else expect(r.textes).not.toContain(t.mensuel.reserveAdmin)
  })

  test('un membre d une agence sans coordonnees voit qu elles manquent, sans formulaire', async () => {
    const r = await rendre({ etat: { ...ETAT, admin: false, coordonnees: null, mandat: null } })
    expect(r.textes).toContain(t.mensuel.coordonnees.manquantes)
    expect(r.formulaires).toEqual([])
    expect(r.textes).not.toContain(t.mensuel.mandat.coordonneesDAbord)
  })
})

describe('la liste des actes sous les factures', () => {
  const ACTES = [
    // Sur une facture emise : il se regle avec elle.
    acte(1, '2027-02-10T10:00:00Z', { releve: 'F2027-000001' }),
    // Du mois en cours : il partira sur la facture du mois.
    acte(2, '2027-03-04T10:00:00Z'),
    // D'avant le premier mois releve : il reste au reglement a l'acte.
    acte(3, '2026-12-20T10:00:00Z'),
    // Deja regle par carte ce mois-ci.
    acte(4, '2027-03-02T10:00:00Z', { paye_le: '2027-03-02T10:05:00Z', etat: 'paye' }),
  ]
  const payer = (r: Rendu) => de(r, h.payerActe).map((f) => f.champs[0])

  test('avec un mandat, seul un acte d avant le premier mois releve se regle encore seul', async () => {
    vi.stubEnv('FACTURATION_ACTES_ENABLED', 'true')
    const r = await rendre({ actes: ACTES })
    expect(payer(r)).toEqual([`facture=${id(103)}`])
    expect(r.textes).toContain('Facture n° F2027-000001')
    expect(r.textes.filter((x) => x === t.mensuel.actes.aVenir)).toHaveLength(1)
    expect(r.textes).toContain(t.mensuel.actes.titre)
  })

  test('sans mandat, l acte du mois peut encore se regler par carte avant sa facture', async () => {
    vi.stubEnv('FACTURATION_ACTES_ENABLED', 'true')
    const r = await rendre({ actes: ACTES, etat: { ...ETAT, mandat: null } })
    expect(payer(r)).toEqual([`facture=${id(102)}`, `facture=${id(103)}`])
    // Il figurera tout de meme sur la facture du mois, comme deja regle.
    expect(r.textes.filter((x) => x === t.mensuel.actes.aVenir)).toHaveLength(1)
  })

  test('reglement a l acte ferme : aucun bouton a l acte, quoi qu il arrive', async () => {
    const r = await rendre({ actes: ACTES, etat: { ...ETAT, mandat: null } })
    expect(payer(r)).toEqual([])
  })

  test('un acte du dernier instant du mois precedent le premier mois releve reste a l acte', async () => {
    vi.stubEnv('FACTURATION_ACTES_ENABLED', 'true')
    const r = await rendre({
      actes: [acte(1, '2026-12-31T22:59:59Z'), acte(2, '2026-12-31T23:00:00Z')],
    })
    // 23 h 59 a Paris le 31 decembre : hors releve. Minuit : dans le releve de janvier.
    expect(payer(r)).toEqual([`facture=${id(101)}`])
    expect(r.textes.filter((x) => x === t.mensuel.actes.aVenir)).toHaveLength(1)
  })

  test('facturation mensuelle refermee : un acte deja facture garde sa mention et ne se regle pas seul', async () => {
    vi.stubEnv('FACTURATION_ACTES_ENABLED', 'true')
    vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
    const r = await rendre({ actes: ACTES })
    // La facture emise reste due : son acte ne redevient pas payable a l'unite.
    expect(r.textes).toContain('Facture n° F2027-000001')
    expect(payer(r)).toEqual([`facture=${id(102)}`, `facture=${id(103)}`])
    expect(r.textes).not.toContain(t.mensuel.actes.aVenir)
    expect(appels.map(([nom]) => nom)).toEqual(['factures_de_mon_agence'])
  })

  test('une base sans facturation mensuelle garde chaque bouton a l acte', async () => {
    vi.stubEnv('FACTURATION_ACTES_ENABLED', 'true')
    const r = await rendre({ actes: ACTES.slice(1), etat: { code: 'PGRST202' } })
    expect(payer(r)).toEqual([`facture=${id(102)}`, `facture=${id(103)}`])
    expect(r.textes).not.toContain(t.mensuel.actes.aVenir)
    expect(r.textes).not.toContain(t.mensuel.actes.titre)
  })
})
