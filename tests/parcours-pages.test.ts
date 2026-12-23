import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { deplier } from './doublures/deplier'
import { isValidElement, type ReactNode } from 'react'
import { FormulaireCandidature } from '@/components/forms/FormulaireCandidature'
import { FormulaireContinuite } from '@/components/forms/FormulaireContinuite'
import { FormulaireGarant } from '@/components/forms/FormulaireGarant'
import { FormulaireDepot } from '@/components/forms/FormulaireDepot'
import { ResteAFaireGarant } from '@/components/dossiers/ResteAFaireGarant'
import { FormulaireRelanceGarant } from '@/components/forms/FormulaireRelanceGarant'
import { PastillesSuivi } from '@/components/dossiers/PastillesSuivi'
import { FriseAvancement } from '@/components/dossiers/FriseAvancement'
import { ResteAFaireLocataire } from '@/components/dossiers/ResteAFaireLocataire'
import { CandidatureLocataire } from '@/components/dossiers/CandidatureLocataire'
import { FormulaireDossierFacile } from '@/components/forms/FormulaireDossierFacile'
import { FormulaireGarantieDeclaree } from '@/components/forms/FormulaireGarantieDeclaree'
import { candidatureComplete } from '@/lib/content/candidature-complete'
import { PanneauCandidatures } from '@/components/dossiers/PanneauCandidatures'
import { PanneauPresentations } from '@/components/dossiers/PanneauPresentations'
import { FormulaireAutreCandidature } from '@/components/forms/FormulaireAutreCandidature'
import { ReponsePresentation } from '@/components/forms/ReponsePresentation'
import { autreCandidature } from '@/lib/content/autre-candidature'
import { JustificatifAgence, JustificatifGarant } from '@/components/dossiers/JustificatifIdentite'
import { IndicesBulletin } from '@/components/dossiers/IndicesBulletin'
import { FormulaireComplement } from '@/components/forms/FormulaireComplement'
import { complements } from '@/lib/content/complements'
import { justificatifIdentite } from '@/lib/content/justificatif-identite'
import { paiementLocataire } from '@/lib/content/tarifs'
import {
  demanderPresentationAuGarant,
  entrerDansCandidature,
  retirerDemandePresentation,
} from '@/lib/locataire/action-autre-candidature'
import PageLocataire from '@/app/(porteur)/locataire/page'
import PageGarant from '@/app/(porteur)/garant/page'
import PageEspace from '@/app/(agence)/espace/page'
import PageDossier from '@/app/(agence)/espace/dossiers/[id]/page'

const doublures = vi.hoisted(() => ({
  capacite: vi.fn(),
  client: vi.fn(),
  contexte: vi.fn(),
  plage: vi.fn(),
  filtre: vi.fn(),
  ordre: vi.fn(),
  borne: vi.fn(),
  rpc: vi.fn(),
  colonnes: vi.fn(),
  egal: vi.fn(),
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: doublures.capacite,
  clientPorteurDeLien: doublures.client,
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: doublures.contexte }))
vi.mock('next/navigation', () => ({
  redirect: (destination: string) => {
    throw new Error(`redirection:${destination}`)
  },
  notFound: () => {
    throw new Error('introuvable')
  },
}))

const ID = '44444444-4444-4444-4444-444444444444'
type Reponse = { data: unknown; error: null | { message: string } }
let reponses: Record<string, Reponse>
let requetes: string[]

function client() {
  return {
    from(table: string) {
      requetes.push(table)
      const chaine = {
        select: (...args: unknown[]) => {
          doublures.colonnes(table, ...args)
          return chaine
        },
        gt: (...args: unknown[]) => {
          doublures.borne('gt', ...args)
          return chaine
        },
        lte: (...args: unknown[]) => {
          doublures.borne('lte', ...args)
          return chaine
        },
        eq: (...args: unknown[]) => {
          doublures.egal(...args)
          return chaine
        },
        not: (...args: unknown[]) => {
          doublures.egal('not', ...args)
          return chaine
        },
        in: (...args: unknown[]) => {
          doublures.egal('in', ...args)
          return chaine
        },
        lt: (...args: unknown[]) => {
          doublures.borne('lt', ...args)
          return chaine
        },
        is: (...args: unknown[]) => {
          doublures.egal('is', ...args)
          return chaine
        },
        order: (...args: unknown[]) => {
          doublures.ordre(...args)
          return chaine
        },
        range: (...args: unknown[]) => {
          doublures.plage(...args)
          return chaine
        },
        ilike: (...args: unknown[]) => {
          doublures.filtre(...args)
          return chaine
        },
        limit: () => chaine,
        maybeSingle: () => chaine,
        then: (resolve: (reponse: Reponse) => unknown) =>
          Promise.resolve(reponses[table]!).then(resolve),
      }
      return chaine
    },
    rpc: vi.fn(async (nom: string, params: unknown) => {
      doublures.rpc(nom, params)
      if (nom === 'journal_du_dossier') {
        requetes.push('journal_acces')
        return reponses.journal_acces!
      }
      if (nom === 'mon_tarif_paiement' && reponses.tarif) return reponses.tarif
      if (nom === 'agence_de_mon_dossier' && reponses.agence) return reponses.agence
      if (nom === 'relances_du_dossier' && reponses.relances) return reponses.relances
      if (nom === 'dossiers_relances_epuisees' && reponses.epuises) return reponses.epuises
      if (nom === 'prochaine_relance_garant' && reponses.prochaine) return reponses.prochaine
      if (nom === 'cautionnements_a_surveiller' && reponses.surveiller) return reponses.surveiller
      if (nom === 'ma_candidature' && reponses.candidature) return reponses.candidature
      if (nom === 'candidatures_des_dossiers' && reponses.candidatures) return reponses.candidatures
      if (nom === 'dossiers_a_garantie_declaree' && reponses.declares) return reponses.declares
      // La recherche du locataire et les demandes faites au garant (0115) : la
      // base rend `null` hors d'une recherche, jamais une liste vide.
      if (nom === 'mes_candidatures') return reponses.recherche ?? { data: null, error: null }
      if (nom === 'mes_presentations') return reponses.presentations ?? { data: null, error: null }
      return { data: [], error: null }
    }),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  requetes = []
  reponses = {
    dossiers: {
      data: {
        id: ID,
        reference: 'TEST',
        statut: 'ouvert',
        expire_le: '2026-12-01',
        cree_le: '2026-09-01',
        email_locataire: 'locataire@example.test',
      },
      error: null,
    },
    engagements: { data: null, error: null },
    pieces: { data: [], error: null },
    journal_acces: { data: [], error: null },
    complements_documentaires: { data: [], error: null },
    logements: { data: [], error: null },
    provenances_pieces: { data: [], error: null },
  }
  doublures.capacite.mockResolvedValue({
    jeton: 'jeton-fictif',
    capacite: { partie: 'garant', dossierId: ID },
  })
  doublures.client.mockImplementation(client)
  doublures.contexte.mockImplementation(async () => ({
    etat: 'rattache',
    agence: { nom: 'Essai', statut: 'verifiee', seuilRatio: 3 },
    role: 'admin',
    email: 'agence@example.test',
    supabase: client(),
  }))
})

const locataire = () => PageLocataire({ searchParams: Promise.resolve({}) })

test.each(['retraite', 'independant'])(
  'le profil %s propose ses justificatifs sans exiger de bulletin',
  async (profil) => {
    reponses.engagements = { data: { profil_ressources: profil }, error: null }
    const propositions: string[] = []
    function visiter(noeud: ReactNode) {
      if (Array.isArray(noeud)) noeud.forEach(visiter)
      if (isValidElement<{ children?: ReactNode; nature?: string }>(noeud)) {
        if (noeud.type === FormulaireDepot) propositions.push(noeud.props.nature!)
        visiter(noeud.props.children)
      }
    }
    visiter(await PageGarant())
    expect(propositions).not.toContain('bulletin_paie')
    expect(propositions).toContain(
      profil === 'retraite' ? 'pension_retraite' : 'activite_independante',
    )
    expect(propositions).toContain('piece_identite')
  },
)

test('le garant et le locataire voient quelle agence suit le dossier', async () => {
  reponses.agence = {
    data: [{ agence: 'Logis Lyon', logement: 'T2 Gerland', ville: 'Lyon 7e' }],
    error: null,
  }
  reponses.dossiers = {
    data: { ...(reponses.dossiers!.data as object), agence_id: ID },
    error: null,
  }
  function textes(noeud: ReactNode, sortie: string[] = []): string[] {
    if (typeof noeud === 'string') sortie.push(noeud)
    if (Array.isArray(noeud)) noeud.forEach((n) => textes(n, sortie))
    if (isValidElement<{ children?: ReactNode }>(noeud)) textes(noeud.props.children, sortie)
    return sortie
  }
  expect(textes(await PageGarant()).join(' ')).toContain(
    'Ce dossier est suivi par Logis Lyon pour le logement « T2 Gerland » (Lyon 7e).',
  )
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  expect(textes(await locataire()).join(' ')).toContain('Ton dossier est suivi par Logis Lyon')
  reponses.agence = { data: null, error: { message: 'panne' } }
  expect(textes(await locataire()).join(' ')).not.toContain('suivi par')
})

test('le paiement affiche le prix reserve et transmet exactement cette offre', async () => {
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  reponses.tarif = {
    data: [{ montant_cents: 800, devise: 'eur', tarif_version: 'ancien' }],
    error: null,
  }
  const champs: Record<string, unknown> = {}
  const textes: string[] = []
  function visiter(noeud: ReactNode) {
    if (typeof noeud === 'string') textes.push(noeud)
    if (Array.isArray(noeud)) noeud.forEach(visiter)
    if (isValidElement<{ children?: ReactNode; name?: string; value?: unknown }>(noeud)) {
      if (noeud.type === 'input' && noeud.props.name) champs[noeud.props.name] = noeud.props.value
      visiter(noeud.props.children)
    }
  }
  visiter(await locataire())
  expect(champs).toMatchObject({ tarif_version: 'ancien', montant_cents: 800 })
  expect(textes.join(' ').replace(/\s/g, ' ')).toContain('8 €')
  expect(textes.join(' ').replace(/\s/g, ' ')).not.toContain('9 €')
})

test('un tarif reserve illisible ne propose pas un prix de remplacement', async () => {
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  reponses.tarif = {
    data: [{ montant_cents: 800, devise: 'usd', tarif_version: 'ancien' }],
    error: null,
  }
  await expect(locataire()).rejects.toThrow('Tarif indisponible')
})
const dossier = () => PageDossier({ params: Promise.resolve({ id: ID }) })

function formulaireGarant(noeud: ReactNode): Record<string, unknown> | undefined {
  if (Array.isArray(noeud)) return noeud.map(formulaireGarant).find(Boolean)
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return undefined
  if (noeud.type === FormulaireGarant) return noeud.props
  return formulaireGarant(noeud.props.children)
}

test.each(['transmis', 'refuse', 'signe'])(
  'le lien du garant reste renouvelable apres %s sans changement de personne',
  async (statut) => {
    doublures.capacite.mockResolvedValue({
      jeton: 'fictif',
      capacite: { partie: 'locataire', dossierId: ID },
    })
    reponses.dossiers!.data = {
      id: ID,
      reference: 'TEST',
      statut,
      expire_le: '2026-12-01',
      paye_le: '2026-09-01',
      email_garant: 'garant@example.invalid',
      garant_verrouille: true,
    }
    expect(formulaireGarant(await locataire())).toMatchObject({
      garantActuel: 'garant@example.invalid',
      verrouille: true,
    })
  },
)

test('un dossier termine sans garant ne propose pas une nouvelle designation', async () => {
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  reponses.dossiers!.data = {
    id: ID,
    reference: 'TEST',
    statut: 'transmis',
    expire_le: '2026-12-01',
    paye_le: '2026-09-01',
    email_garant: null,
  }
  expect(formulaireGarant(await locataire())).toBeUndefined()
})

// Les pages reelles sont executees avec une API locale doublee : ces tests
// portent la presentation des pannes, pas l'application des politiques RLS.
describe('les pages ne confondent pas une panne avec une absence', () => {
  for (const [nom, page, tables] of [
    ['locataire', locataire, ['dossiers']],
    ['garant', PageGarant, ['dossiers', 'engagements', 'pieces', 'complements_documentaires']],
    ['agence', PageEspace, ['dossiers']],
    ['dossier agence', dossier, ['dossiers', 'engagements', 'pieces', 'journal_acces']],
  ] as const) {
    for (const table of tables) {
      test(`${nom} : panne ${table}, aucune fausse absence ni donnee brute`, async () => {
        if (nom === 'locataire')
          doublures.capacite.mockResolvedValue({
            jeton: 'fictif',
            capacite: { partie: 'locataire', dossierId: ID },
          })
        reponses[table] = { data: null, error: { message: 'revenu_confidentiel_12345 SQL' } }
        await expect(page()).rejects.toThrow('Chargement du dossier indisponible.')
      })
    }
  }
})

describe('le routage des pages reste ferme', () => {
  test('sans capacite, les deux porteurs ne lisent aucune table', async () => {
    doublures.capacite.mockResolvedValue(null)
    await expect(locataire()).rejects.toThrow('redirection:/lien-invalide')
    await expect(PageGarant()).rejects.toThrow('redirection:/lien-invalide')
    expect(requetes).toEqual([])
  })
  test('un garant ne lit pas la page du locataire', async () => {
    await expect(locataire()).rejects.toThrow('redirection:/garant')
    expect(requetes).toEqual([])
  })
  test('un locataire ne lit pas la page du garant', async () => {
    doublures.capacite.mockResolvedValue({
      jeton: 'fictif',
      capacite: { partie: 'locataire', dossierId: ID },
    })
    await expect(PageGarant()).rejects.toThrow('redirection:/locataire')
    expect(requetes).toEqual([])
  })
  test('une agence anonyme ne lit aucun dossier', async () => {
    doublures.contexte.mockResolvedValue({ etat: 'anonyme' })
    await expect(PageEspace()).rejects.toThrow('redirection:/connexion')
    await expect(dossier()).rejects.toThrow('redirection:/connexion')
    expect(requetes).toEqual([])
  })
  test('une vraie absence reste invisible', async () => {
    reponses.dossiers = { data: null, error: null }
    await expect(PageGarant()).rejects.toThrow('redirection:/lien-invalide')
    await expect(dossier()).rejects.toThrow('introuvable')
  })
})

function elements(noeud: ReactNode): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(noeud)) return noeud.flatMap(elements)
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return []
  return [{ type: noeud.type, props: noeud.props }, ...elements(noeud.props.children)]
}

describe('le rappel des cautionnements qui prennent fin (0111)', () => {
  const rappel = async () => {
    // Le tableau de bord lit une liste de dossiers : ici, une agence qui n'en a aucun.
    reponses.dossiers = { data: [], error: null }
    const arbre = elements(await PageEspace())
    const bandeau = arbre.find(
      (e) =>
        e.type === 'p' &&
        e.props.role === 'status' &&
        elements(e.props.children as ReactNode).some(
          (lien) => lien.props.href === '/espace/cautionnements?filtre=fin_proche',
        ),
    )
    const textes = (noeud: ReactNode): string =>
      typeof noeud === 'string' || typeof noeud === 'number'
        ? String(noeud)
        : Array.isArray(noeud)
          ? noeud.map(textes).join('')
          : isValidElement<{ children?: ReactNode }>(noeud)
            ? textes(noeud.props.children)
            : ''
    return bandeau ? textes(bandeau.props.children as ReactNode) : null
  }

  test('une agence verifiee apprend combien d engagements arrivent a terme', async () => {
    reponses.surveiller = { data: 3, error: null }
    expect(await rappel()).toBe(
      '3 cautionnements prennent fin dans les 90 jours. Ouvrir le registre',
    )
    // La base compte pour l'agence de la session : aucun argument.
    expect(doublures.rpc).toHaveBeenCalledWith('cautionnements_a_surveiller', undefined)
    reponses.surveiller = { data: 1, error: null }
    expect(await rappel()).toBe('1 cautionnement prend fin dans les 90 jours. Ouvrir le registre')
  })

  test.each([
    ['aucun engagement proche', { data: 0, error: null }],
    ['une lecture en panne', { data: null, error: { message: 'panne' } }],
    ['la base d avant la 0111', { data: null, error: { code: 'PGRST202', message: 'absente' } }],
    ['une reponse qui n est pas un nombre', { data: '3', error: null }],
    ['un nombre impossible', { data: -1, error: null }],
    ['une erreur, meme accompagnee d un compte', { data: 3, error: { message: 'panne' } }],
  ])('%s : aucun rappel, et le tableau s affiche', async (_cas, reponse) => {
    reponses.surveiller = reponse as Reponse
    expect(await rappel()).toBeNull()
  })

  test('une agence non verifiee n interroge pas le registre', async () => {
    reponses.surveiller = { data: 3, error: null }
    doublures.contexte.mockImplementation(async () => ({
      etat: 'rattache',
      agence: { nom: 'Essai', statut: 'decouverte', seuilRatio: 3 },
      role: 'admin',
      email: 'agence@example.test',
      supabase: client(),
    }))
    expect(await rappel()).toBeNull()
    expect(doublures.rpc).not.toHaveBeenCalledWith('cautionnements_a_surveiller', undefined)
  })
})

describe('la liste des dossiers reste bornee et navigable', () => {
  test('51 resultats ne rendent que 50 dossiers et annoncent la suite', async () => {
    reponses.dossiers!.data = Array.from({ length: 51 }, (_, i) => ({
      id: `dossier-${i}`,
      reference: `REF-${i}`,
      email_locataire: 'essai@example.invalid',
      statut: 'ouvert',
      cree_le: '2026-09-01',
      engagements: null,
    }))
    const arbre = elements(await PageEspace())
    const liens = arbre.map((e) => e.props.href).filter(Boolean)
    expect(liens).toContain('/espace/dossiers/dossier-49')
    expect(liens).not.toContain('/espace/dossiers/dossier-50')
    expect(liens).toContain('/espace?page=2')
    expect(doublures.plage).toHaveBeenCalledWith(0, 50)
    expect(doublures.ordre).toHaveBeenCalledWith('id', { ascending: false })
  })

  test('le nom du locataire, quand il est connu, precede son e-mail', async () => {
    reponses.dossiers!.data = [
      {
        id: 'dossier-nomme',
        reference: 'REF-NOM',
        email_locataire: 'nomme@example.invalid',
        locataire_nom: 'Camille Martin',
        statut: 'ouvert',
        cree_le: '2026-09-01',
        engagements: null,
      },
    ]
    const arbre = elements(await PageEspace())
    const noms = arbre.filter((e) => e.type === 'span' && e.props.children === 'Camille Martin')
    // Une fois en cartes (mobile), une fois dans le tableau.
    expect(noms).toHaveLength(2)
    expect(doublures.colonnes).toHaveBeenCalledWith(
      'dossiers',
      expect.stringContaining('locataire_nom'),
    )
  })

  test('le tableau des dossiers est annonce, ses en-tetes portent leur portee', async () => {
    reponses.dossiers!.data = [
      {
        id: 'dossier-a11y',
        reference: 'REF-A11Y',
        email_locataire: 'a11y@example.invalid',
        statut: 'ouvert',
        cree_le: '2026-09-01',
        engagements: null,
      },
    ]
    const arbre = elements(await PageEspace())
    const zone = arbre.find((e) => e.type === 'div' && e.props.role === 'region')
    expect(zone?.props).toMatchObject({ tabIndex: 0, 'aria-label': 'Vos dossiers' })
    expect(arbre.find((e) => e.type === 'caption')?.props.children).toBe('Vos dossiers')
    const entetes = arbre.filter((e) => e.type === 'th')
    expect(entetes.filter((e) => e.props.scope === 'col')).toHaveLength(6)
    expect(entetes.filter((e) => e.props.scope === 'row')).toHaveLength(1)
    expect(entetes.every((e) => e.props.scope === 'col' || e.props.scope === 'row')).toBe(true)
  })

  test('la page suivante conserve les filtres litteraux et permet de revenir', async () => {
    reponses.dossiers!.data = []
    const arbre = elements(
      await PageEspace({
        searchParams: Promise.resolve({
          page: '3',
          reference: ' AB_10% ',
          email: 'test+un@example.invalid',
          nom: ' Dupont ',
        }),
      }),
    )
    expect(doublures.plage).toHaveBeenCalledWith(100, 150)
    expect(doublures.filtre).toHaveBeenCalledWith('reference', '%AB\\_10\\%%')
    expect(doublures.filtre).toHaveBeenCalledWith('email_locataire', '%test+un@example.invalid%')
    expect(doublures.filtre).toHaveBeenCalledWith('locataire_nom', '%Dupont%')
    expect(arbre.map((e) => e.props.href)).toContain(
      '/espace?page=2&reference=AB_10%25&email=test%2Bun%40example.invalid&nom=Dupont',
    )
    expect(arbre.filter((e) => e.type === 'form').some((e) => e.props.method === 'get')).toBe(true)
  })
  test.each(['mes', 'sans'])(
    'la pagination conserve le responsable %s et le statut',
    async (responsable) => {
      reponses.dossiers!.data = []
      const arbre = elements(
        await PageEspace({
          searchParams: Promise.resolve({ page: '2', statut: 'complet', responsable }),
        }),
      )
      expect(arbre.map((e) => e.props.href)).toContain(
        `/espace?page=1&statut=complet&responsable=${responsable}`,
      )
    },
  )

  test.each(['7', '30'])(
    'echeance %s : fenetre bornee et pagination conservee',
    async (horizon) => {
      reponses.dossiers!.data = []
      const avant = Date.now()
      const arbre = elements(
        await PageEspace({
          searchParams: Promise.resolve({
            page: '2',
            tri: 'echeance',
            horizon,
            responsable: 'mes',
          }),
        }),
      )
      const appels = doublures.borne.mock.calls
      expect(appels).toHaveLength(2)
      expect(appels[0]!.slice(0, 2)).toEqual(['gt', 'expire_le'])
      expect(appels[1]!.slice(0, 2)).toEqual(['lte', 'expire_le'])
      const debut = Date.parse(appels[0]![2] as string)
      expect(debut).toBeGreaterThanOrEqual(avant)
      expect(debut).toBeLessThanOrEqual(Date.now())
      expect(Date.parse(appels[1]![2] as string) - debut).toBe(Number(horizon) * 86400000)
      expect(doublures.ordre.mock.calls).toEqual([
        ['expire_le', { ascending: true }],
        ['id', { ascending: false }],
      ])
      expect(arbre.map((e) => e.props.href)).toContain(
        `/espace?page=1&responsable=mes&tri=echeance&horizon=${horizon}`,
      )
    },
  )

  test.each([
    ['activite', 'activite_rappel_le', true],
    ['echeance', 'expire_le', true],
    ['recent', 'cree_le', false],
    ['inconnu', 'cree_le', false],
  ] as const)('le tri %s ordonne par %s', async (tri, colonne, ascending) => {
    reponses.dossiers!.data = []
    const arbre = elements(await PageEspace({ searchParams: Promise.resolve({ page: '2', tri }) }))
    expect(doublures.ordre.mock.calls).toEqual([
      [colonne, { ascending }],
      ['id', { ascending: false }],
    ])
    const lien = tri === 'activite' || tri === 'echeance' ? `&tri=${tri}` : ''
    expect(arbre.map((e) => e.props.href)).toContain(`/espace?page=1${lien}`)
  })

  test('le filtre des relances epuisees ne garde que les dossiers rendus par la fonction', async () => {
    reponses.dossiers!.data = []
    reponses.epuises = { data: [ID], error: null }
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ page: '2', relances_epuisees: '1' }) }),
    )
    expect(doublures.rpc).toHaveBeenCalledWith('dossiers_relances_epuisees', undefined)
    expect(doublures.egal).toHaveBeenCalledWith('in', 'id', [ID])
    expect(arbre.map((e) => e.props.href)).toContain('/espace?page=1&relances_epuisees=1')

    vi.clearAllMocks()
    reponses.epuises = { data: [], error: null }
    await PageEspace({ searchParams: Promise.resolve({ relances_epuisees: '1' }) })
    expect(doublures.egal).toHaveBeenCalledWith('in', 'id', [
      '00000000-0000-0000-0000-000000000000',
    ])

    vi.clearAllMocks()
    await PageEspace({ searchParams: Promise.resolve({ relances_epuisees: 'oui' }) })
    expect(doublures.egal).not.toHaveBeenCalledWith('in', 'id', expect.anything())

    // Hors filtre, une panne de la fonction tait les pastilles sans arreter la liste.
    vi.clearAllMocks()
    reponses.epuises = { data: null, error: { message: 'prive' } }
    await expect(PageEspace({ searchParams: Promise.resolve({}) })).resolves.toBeTruthy()
    await expect(
      PageEspace({ searchParams: Promise.resolve({ relances_epuisees: '1' }) }),
    ).rejects.toThrow()
  })

  test('le filtre des remplacements ne garde que les dossiers ou une piece attend l agence', async () => {
    reponses.dossiers!.data = []
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ page: '2', remplacement: '1' }) }),
    )
    const colonnes = doublures.colonnes.mock.calls.find(([table]) => table === 'dossiers')![1]
    expect(colonnes).toContain('remplacements:complements_documentaires!inner(id)')
    expect(doublures.egal).toHaveBeenCalledWith('remplacements.etat', 'fourni')
    expect(arbre.map((e) => e.props.href)).toContain('/espace?page=1&remplacement=1')

    vi.clearAllMocks()
    await PageEspace({ searchParams: Promise.resolve({ remplacement: 'oui' }) })
    expect(doublures.colonnes.mock.calls.find(([table]) => table === 'dossiers')![1]).not.toContain(
      'complements_documentaires!inner',
    )
    expect(doublures.egal).not.toHaveBeenCalledWith('remplacements.etat', 'fourni')
  })

  test('chaque ligne porte ses pastilles de suivi', async () => {
    reponses.dossiers!.data = [
      {
        id: 'dossier-a',
        reference: 'REF-A',
        email_locataire: 'a@example.invalid',
        statut: 'ouvert',
        cree_le: '2026-09-01',
        expire_le: '2099-01-01',
        activite_rappel_le: '2020-01-01T00:00:00Z',
        suivi: [{ etat: 'fourni' }],
        engagements: null,
      },
    ]
    reponses.epuises = { data: ['dossier-a'], error: null }
    const arbre = elements(await PageEspace())
    const pastilles = arbre.filter((e) => e.type === PastillesSuivi)
    expect(pastilles).toHaveLength(2)
    expect(pastilles[0]!.props.pastilles).toEqual([
      'remplacement',
      'sans_nouvelles',
      'relances_epuisees',
    ])
    const colonnes = doublures.colonnes.mock.calls.find(([table]) => table === 'dossiers')![1]
    expect(colonnes).toContain('activite_rappel_le, suivi:complements_documentaires(etat)')
  })

  test('sans nouvelles : dossiers en attente et inactifs depuis sept jours', async () => {
    reponses.dossiers!.data = []
    const avant = Date.now()
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ page: '2', sans_nouvelles: '1' }) }),
    )
    expect(doublures.egal).toHaveBeenCalledWith('in', 'statut', ['ouvert', 'depot_en_cours'])
    const [, colonne, limite] = doublures.borne.mock.calls.find(([op]) => op === 'lt')!
    expect(colonne).toBe('activite_rappel_le')
    expect(avant - Date.parse(limite as string)).toBeGreaterThanOrEqual(7 * 86400000 - 1000)
    expect(avant - Date.parse(limite as string)).toBeLessThanOrEqual(7 * 86400000)
    expect(arbre.map((e) => e.props.href)).toContain('/espace?page=1&sans_nouvelles=1')
  })

  test('sans garant : dossiers en attente sans adresse de garant', async () => {
    reponses.dossiers!.data = []
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ page: '2', sans_garant: '1' }) }),
    )
    expect(doublures.egal).toHaveBeenCalledWith('in', 'statut', ['ouvert', 'depot_en_cours'])
    expect(doublures.egal).toHaveBeenCalledWith('is', 'email_garant', null)
    expect(arbre.map((e) => e.props.href)).toContain('/espace?page=1&sans_garant=1')
    const coche = arbre.find((e) => e.props.name === 'sans_garant')
    expect(coche?.props.defaultChecked).toBe(true)
  })

  test.each(['0', '-7', '365', ['7', '30'], '7);drop'])(
    'horizon invalide %s ignore',
    async (horizon) => {
      reponses.dossiers!.data = []
      await PageEspace({ searchParams: Promise.resolve({ horizon, tri: 'expire_le.desc' }) })
      expect(doublures.borne).not.toHaveBeenCalled()
      expect(doublures.ordre.mock.calls).toEqual([
        ['cree_le', { ascending: false }],
        ['id', { ascending: false }],
      ])
    },
  )

  test('dates du coffre visibles sans confondre la duree de l acte', async () => {
    reponses.dossiers!.data = [
      {
        id: ID,
        reference: 'REF',
        statut: 'signe',
        email_locataire: 'essai@example.invalid',
        cree_le: '2026-09-01',
        expire_le: '2027-01-01T23:30:00Z',
        engagements: null,
      },
    ]
    const arbre = await PageEspace()
    expect(texteVisible(arbre)).toContain('Fin du coffre : 2 janv. 2027')
    expect(texteVisible(arbre)).toContain('elle ne décrit pas la durée de l’acte signé')
  })

  test.each(['0', '-1', '2.5', '1e2', '999999999999999999999', ['2', '3']])(
    'page invalide %s : retour a une plage sure',
    async (page) => {
      reponses.dossiers!.data = []
      await PageEspace({ searchParams: Promise.resolve({ page }) })
      expect(doublures.plage).toHaveBeenCalledWith(0, 50)
    },
  )
})

function texteVisible(noeud: ReactNode): string {
  if (typeof noeud === 'string' || typeof noeud === 'number') return String(noeud)
  if (Array.isArray(noeud)) return noeud.map(texteVisible).join(' ')
  return isValidElement<{ children?: ReactNode }>(noeud) ? texteVisible(noeud.props.children) : ''
}
test.each(['garant', 'agence'])(
  'le journal %s transmet le curseur exact et cache la ligne sentinelle',
  async (role) => {
    const quand = '2026-09-08T12:00:00.123456+00:00',
      evenement = '00000000-0000-4000-8000-000000000092'
    const avant = Buffer.from(JSON.stringify([ID, quand, evenement])).toString('base64url')
    reponses.journal_acces = {
      data: Array.from({ length: 51 }, (_, i) => ({
        id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        quand,
        acteur: 'agence',
        action: 'dossier_consulte',
        identite: i === 50 ? 'sentinelle@example.invalid' : `agence${i}@example.invalid`,
      })),
      error: null,
    }
    const page =
      role === 'garant'
        ? await PageGarant({ searchParams: Promise.resolve({ avant }) })
        : await PageDossier({
            params: Promise.resolve({ id: ID }),
            searchParams: Promise.resolve({ avant }),
          })
    expect(doublures.rpc).toHaveBeenCalledWith('journal_du_dossier', {
      le_dossier: ID,
      avant_quand: quand,
      avant_id: evenement,
    })
    expect(texteVisible(page)).toContain('agence49@example.invalid')
    expect(texteVisible(page)).not.toContain('sentinelle@example.invalid')
  },
)

test('un dossier complet sans agence attend une agence, avec elle il attend la decision', async () => {
  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'complet',
      agence_id: null,
      demonstration: false,
    },
    error: null,
  }
  const sans = texteVisible(await deplier(await PageGarant(), [FriseAvancement, ResteAFaireGarant]))
  expect(sans).toMatch(/En attente d’une agence\s+\(\s*en cours\s*\)/)
  expect(sans).not.toMatch(/Décision de l’agence\s+\(\s*en cours\s*\)/)

  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'complet',
      agence_id: ID,
      demonstration: false,
    },
    error: null,
  }
  const avec = texteVisible(await deplier(await PageGarant(), [FriseAvancement]))
  expect(avec).toMatch(/Décision de l’agence\s+\(\s*en cours\s*\)/)
  expect(avec).not.toContain('En attente d’une agence')
})

test('l historique du garant dit l heure de Paris et qui a agi', async () => {
  reponses.journal_acces = {
    data: [
      {
        id: '00000000-0000-4000-8000-0000000000aa',
        quand: '2026-11-25T07:55:00.000Z',
        acteur: 'garant',
        action: 'piece_ouverte',
        identite: 'cache@example.invalid',
      },
      {
        id: '00000000-0000-4000-8000-0000000000ab',
        quand: '2026-11-25T08:10:00.000Z',
        acteur: 'agence',
        action: 'dossier_consulte',
        identite: 'cabinet@logis-lyon.fr',
      },
    ],
    error: null,
  }
  reponses.agence = {
    data: [{ agence: 'Logis Lyon', logement: null, ville: null }],
    error: null,
  }
  const texte = texteVisible(await PageGarant())
  expect(texte).toContain('25/11/2026 08:55 (heure de Paris) : Pièce ouverte par vous.')
  expect(texte).toContain(
    '25/11/2026 09:10 (heure de Paris) : Dossier consulté par l’agence Logis Lyon (cabinet@logis-lyon.fr).',
  )
  expect(texte).not.toContain('cache@example.invalid')
})

test('le message de depot reste apres la redirection', async () => {
  const avec = texteVisible(
    await PageGarant({ searchParams: Promise.resolve({ deposee: 'piece_identite' }) }),
  )
  expect(avec).toContain('Pièce déposée.')
  const sans = texteVisible(
    await PageGarant({ searchParams: Promise.resolve({ deposee: 'inconnue' }) }),
  )
  expect(sans).not.toContain('Pièce déposée.')
})

describe('ce que le depot de l avis d imposition dit au garant', () => {
  const page = (avis: unknown, deposee = 'avis_imposition') =>
    PageGarant({
      searchParams: Promise.resolve({ deposee, avis } as Record<string, string | string[]>),
    }).then(texteVisible)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('l annee reconnue suit « Pièce déposée. », sans alerte pour le dernier avis', async () => {
    const texte = await page('2025')
    expect(texte).toMatch(
      /Pièce déposée\.\s+Avis d’impôt reconnu : il porte sur les revenus de 2025\./,
    )
    expect(texte).not.toContain('L’agence attend le dernier')
    expect(await page('sans_annee')).toMatch(/Pièce déposée\.\s+Avis d’impôt reconnu\.\s/)
  })

  test('un avis ancien est signale avec l annee attendue, qui change au 1er septembre', async () => {
    const ancien = await page('2023')
    expect(ancien).toContain(
      'Cet avis porte sur les revenus de 2023. L’agence attend le dernier, celui des revenus de 2025 : s’il vous est parvenu, déposez-le et retirez celui-ci.',
    )
    expect(ancien).toContain('Pièce déposée.')
    expect(ancien).not.toContain('Avis d’impôt reconnu')
    expect(await page('2024')).toContain('celui des revenus de 2025')
    // En juillet, l'avis sur les revenus de 2024 est encore le dernier que chacun a recu.
    vi.setSystemTime(new Date('2026-07-15T12:00:00Z'))
    expect(await page('2024')).toContain('Avis d’impôt reconnu : il porte sur les revenus de 2024.')
    expect(await page('2023')).toContain('celui des revenus de 2024')
  })

  test('un fichier sans code lisible et un autre document sont dits, sans refus', async () => {
    const sansCode = await page('sans_code')
    expect(sansCode).toContain('n’a pas pu être lu sur ce fichier. Ce n’est pas un refus')
    expect(sansCode).toContain('Pièce déposée.')
    expect(sansCode).not.toContain('Avis d’impôt reconnu')
    expect(await page('autre')).toContain(
      'Le code 2D-Doc lu sur ce fichier n’est pas celui d’un avis d’impôt sur le revenu.',
    )
  })

  test('rien n est dit hors de ce depot, ni sur une valeur que le serveur n ecrit pas', async () => {
    for (const valeur of [undefined, '', 'authentique', '20255', '<b>2025</b>', ['2025', '2023']]) {
      const texte = await page(valeur)
      expect(texte).toContain('Pièce déposée.')
      expect(texte).not.toMatch(/Avis d’impôt reconnu|Cet avis porte|2D-Doc/)
    }
    // Le parametre ne vaut que pour l'avis d'imposition qui vient d'etre depose.
    for (const deposee of ['piece_identite', 'inconnue'])
      expect(await page('2023', deposee)).not.toMatch(/Avis d’impôt reconnu|Cet avis porte/)
    expect(texteVisible(await PageGarant())).not.toMatch(/Avis d’impôt reconnu|Cet avis porte/)
  })
})

describe('ou trouver chaque piece', () => {
  function elements(noeud: ReactNode, type: string, trouves: ReactNode[] = []): ReactNode[] {
    if (Array.isArray(noeud)) noeud.forEach((n) => elements(n, type, trouves))
    else if (isValidElement<{ children?: ReactNode }>(noeud)) {
      if (noeud.type === type) trouves.push(noeud)
      elements(noeud.props.children, type, trouves)
    }
    return trouves
  }

  test('chaque piece demandee a son aide repliee, avec le site officiel en lien', async () => {
    const aides = elements(await PageGarant(), 'details').map(texteVisible)
    // Profil salarie par defaut : cinq pieces.
    expect(aides).toHaveLength(5)
    for (const aide of aides) expect(aide).toMatch(/^Où trouver ce document  : /)
    const avis = aides.find((aide) => aide.includes('avis d’imposition'))!
    expect(avis).toContain('espace Finances publiques')
    expect(avis).toContain('onglet « Documents »')
    expect(avis).toContain('impots.gouv.fr')
    expect(avis).toContain('nouvel onglet')

    const liens = elements(elements(await PageGarant(), 'details'), 'a') as {
      props: { href: string; target: string; rel: string }
    }[]
    expect(liens.map((lien) => lien.props.href)).toEqual([
      'https://ensap.gouv.fr/',
      'https://www.impots.gouv.fr/',
    ])
    for (const lien of liens) {
      expect(lien.props.target).toBe('_blank')
      // Le site officiel n'apprend pas que la personne vient de Cloison.
      expect(lien.props.rel).toBe('noopener noreferrer')
    }
  })

  test('un independant et un retraite ont les aides de leurs propres pieces', async () => {
    reponses.engagements = {
      data: { couvre: 'loyer_charges', profil_ressources: 'independant' },
      error: null,
    }
    const independant = elements(await PageGarant(), 'details')
      .map(texteVisible)
      .join(' ')
    expect(independant).toContain('avis-situation-sirene.insee.fr')
    expect(independant).toContain('data.inpi.fr')
    expect(independant).toContain('expert-comptable')
    expect(independant).not.toContain('ensap.gouv.fr')

    reponses.engagements = {
      data: { couvre: 'loyer_charges', profil_ressources: 'retraite' },
      error: null,
    }
    const retraite = elements(await PageGarant(), 'details')
      .map(texteVisible)
      .join(' ')
    expect(retraite).toContain('info-retraite.fr')
    expect(retraite).toContain('« Mon compte retraite »')
  })

  test('une fois le depot clos, l aide n a plus lieu d etre', async () => {
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), statut: 'transmis' },
      error: null,
    }
    expect(elements(await PageGarant(), 'details')).toHaveLength(0)
    expect(texteVisible(await PageGarant())).not.toContain('Où trouver ce document')
  })
})

test('le garant voit ce qu il lui reste a faire tant que le depot est ouvert', async () => {
  function textes(noeud: ReactNode, sortie: string[] = []): string[] {
    if (typeof noeud === 'string') sortie.push(noeud)
    if (Array.isArray(noeud)) noeud.forEach((n) => textes(n, sortie))
    if (isValidElement<{ children?: ReactNode }>(noeud)) {
      textes(noeud.props.children, sortie)
    }
    return sortie
  }
  const ouvert = textes(await deplier(await PageGarant(), [ResteAFaireGarant])).join(' ')
  expect(ouvert).toContain('Ce qu’il vous reste à faire')
  expect(ouvert).toContain('Bulletins de paie : 3 documents manquants sur 3.')
  reponses.dossiers = {
    data: { ...(reponses.dossiers!.data as object), statut: 'transmis' },
    error: null,
  }
  expect(textes(await deplier(await PageGarant(), [ResteAFaireGarant])).join(' ')).not.toContain(
    'Ce qu’il vous reste à faire',
  )
})

test('le locataire voit ses propres gestes, jamais les pieces de son garant', async () => {
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  function textes(noeud: ReactNode, sortie: string[] = []): string[] {
    if (typeof noeud === 'string') sortie.push(noeud)
    if (Array.isArray(noeud)) noeud.forEach((n) => textes(n, sortie))
    if (isValidElement<{ children?: ReactNode }>(noeud)) {
      textes(noeud.props.children, sortie)
    }
    return sortie
  }
  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      agence_id: ID,
      loyer_cents: null,
      email_garant: null,
    },
    error: null,
  }
  const avant = textes(await deplier(await locataire(), [ResteAFaireLocataire])).join(' ')
  expect(avant).toContain('Ce qu’il te reste à faire')
  expect(avant).toContain('Indique le loyer mensuel, charges comprises.')
  expect(avant).toContain('Désigne ton garant')
  expect(avant).not.toContain('Règle le dossier')

  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      loyer_cents: 90000,
      email_garant: 'garant@example.test',
    },
    error: null,
  }
  const apres = textes(await deplier(await locataire(), [ResteAFaireLocataire])).join(' ')
  expect(apres).toContain('Rien à faire de ton côté pour l’instant.')
  expect(apres).not.toContain('Bulletins')
})

test('la fiche d un dossier dit sa derniere activite et porte ses pastilles', async () => {
  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'depot_en_cours',
      activite_rappel_le: '2020-01-02T10:00:00Z',
    },
    error: null,
  }
  reponses.complements_documentaires = {
    data: [
      {
        id: 'c1',
        nature: 'bulletin_paie',
        motif: 'illisible',
        etat: 'fourni',
        piece_initiale: 'p1',
        piece_fournie: 'p2',
        cree_le: '2020-01-01T00:00:00Z',
        attendu_depuis: '2020-01-01T00:00:00Z',
      },
    ],
    error: null,
  }
  const page = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(texteVisible(page)).toContain('Dernière activité sur le dossier : 2 janvier 2020')
  const pastilles = elements(page).find((e) => e.type === PastillesSuivi)
  expect(pastilles?.props.pastilles).toEqual(['remplacement', 'sans_nouvelles'])
  expect(texteVisible(page)).not.toContain('Relances automatiques')
})

test('la fiche porte la pastille des relances epuisees apres trois relances sans activite', async () => {
  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'depot_en_cours',
      activite_rappel_le: '2020-01-01T10:00:00Z',
    },
    error: null,
  }
  reponses.relances = { data: [{ nombre: 3, derniere: '2020-01-05T09:00:00Z' }], error: null }
  const page = await PageDossier({ params: Promise.resolve({ id: ID }) })
  const pastilles = elements(page).find((e) => e.type === PastillesSuivi)
  expect(pastilles?.props.pastilles).toContain('relances_epuisees')
  expect(elements(page).find((e) => e.type === FormulaireRelanceGarant)?.props.dossierId).toBe(ID)

  reponses.relances = { data: [{ nombre: 2, derniere: '2020-01-05T09:00:00Z' }], error: null }
  const avant = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(elements(avant).find((e) => e.type === PastillesSuivi)?.props.pastilles).not.toContain(
    'relances_epuisees',
  )
  expect(elements(avant).some((e) => e.type === FormulaireRelanceGarant)).toBe(false)
})

test('la fiche d un dossier dit combien de relances le garant a recues', async () => {
  reponses.relances = {
    data: [{ nombre: 2, derniere: '2020-01-05T09:00:00Z' }],
    error: null,
  }
  const page = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(doublures.rpc).toHaveBeenCalledWith('relances_du_dossier', { le_dossier: ID })
  expect(texteVisible(page)).toContain(
    'Relances automatiques au garant : 2 sur 3, la dernière le 5 janvier 2020',
  )
})

test('la fiche annonce la prochaine relance automatique ou leur desactivation', async () => {
  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'depot_en_cours',
      email_garant: 'garant@example.invalid',
      demonstration: false,
    },
    error: null,
  }
  reponses.prochaine = {
    data: [{ actives: true, prochaine: '2020-01-08T09:00:00Z' }],
    error: null,
  }
  const page = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(doublures.rpc).toHaveBeenCalledWith('prochaine_relance_garant', { le_dossier: ID })
  expect(texteVisible(page)).toContain(
    'Prochaine relance automatique au garant à partir du 8 janvier 2020',
  )

  reponses.prochaine = { data: [{ actives: false, prochaine: null }], error: null }
  const desactivees = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(texteVisible(desactivees)).toContain(
    'Les relances automatiques du garant sont désactivées pour votre agence.',
  )

  reponses.prochaine = { data: null, error: { message: 'boom' } }
  const panne = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(texteVisible(panne)).not.toContain('Prochaine relance')
  expect(texteVisible(panne)).not.toContain('désactivées')
})

test('la fiche d un dossier affiche le nom du locataire quand il est connu', async () => {
  const sansNom = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(texteVisible(sansNom)).toContain('locataire@example.test')
  reponses.dossiers = {
    data: { ...(reponses.dossiers!.data as object), locataire_nom: 'Camille Martin' },
    error: null,
  }
  const page = await PageDossier({ params: Promise.resolve({ id: ID }) })
  expect(doublures.colonnes).toHaveBeenCalledWith(
    'dossiers',
    expect.stringContaining('locataire_nom'),
  )
  expect(texteVisible(page)).toContain('Camille Martin')
  expect(texteVisible(page)).toContain('locataire@example.test')
})

test('le garant voit la date d expiration du dossier, a l heure de Paris', async () => {
  reponses.dossiers = {
    data: { ...(reponses.dossiers!.data as object), expire_le: '2026-11-30T23:30:00Z' },
    error: null,
  }
  expect(texteVisible(await PageGarant())).toContain('Ce dossier expire le 1 décembre 2026.')
  expect(doublures.colonnes).toHaveBeenCalledWith('dossiers', expect.stringContaining('expire_le'))
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  expect(texteVisible(await locataire())).toContain('Ce dossier expire le 1 décembre 2026.')
})

function dansDetails(noeud: ReactNode, type: unknown, ouvert = false): boolean | null {
  if (Array.isArray(noeud)) {
    for (const enfant of noeud) {
      const trouve = dansDetails(enfant, type, ouvert)
      if (trouve !== null) return trouve
    }
    return null
  }
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return null
  const ici = ouvert || noeud.type === 'details'
  if (noeud.type === type) return ici
  return dansDetails(noeud.props.children, type, ici)
}

test('un dossier regle en depot replie le rattachement et fige le loyer', async () => {
  doublures.capacite.mockResolvedValue({
    jeton: 'fictif',
    capacite: { partie: 'locataire', dossierId: ID },
  })
  const ouvert = await locataire()
  expect(dansDetails(ouvert, FormulaireCandidature)).toBe(false)
  expect(texteVisible(ouvert)).toContain('Charges comprises, par mois.')

  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'depot_en_cours',
      paye_le: '2026-11-24T10:00:00Z',
      loyer_cents: 85000,
      loyer_verrouille: true,
    },
    error: null,
  }
  const enDepot = await locataire()
  expect(dansDetails(enDepot, FormulaireCandidature)).toBe(true)
  expect(dansDetails(enDepot, FormulaireContinuite)).toBe(true)
  expect(texteVisible(enDepot)).toContain('Rattacher ce dossier à une agence')
  expect(texteVisible(enDepot)).toMatch(/850\s+€/)
  expect(texteVisible(enDepot)).toContain(
    'Ce montant est figé parce que ton garant a déclaré son engagement : le loyer ne peut plus changer.',
  )
  expect(texteVisible(enDepot)).toContain('par mois, charges comprises.')
  expect(texteVisible(enDepot)).not.toContain('Charges comprises, par mois.')

  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'complet',
      paye_le: '2026-11-24T10:00:00Z',
      loyer_cents: 125000,
      loyer_verrouille: true,
      email_garant: 'garant@example.test',
      agence_id: null,
    },
    error: null,
  }
  const completLibre = await locataire()
  expect(dansDetails(completLibre, FormulaireCandidature)).toBe(true)
  const texteLibre = texteVisible(completLibre)
  expect(texteLibre.indexOf('Dossier réglé le')).toBeLessThan(
    texteLibre.indexOf('Rattacher ce dossier à une agence'),
  )

  reponses.dossiers = {
    data: {
      ...(reponses.dossiers!.data as object),
      statut: 'complet',
      paye_le: '2026-11-24T10:00:00Z',
      loyer_cents: 125000,
      loyer_verrouille: true,
      email_garant: 'garant@example.test',
      agence_id: ID,
    },
    error: null,
  }
  const complet = await deplier(await locataire(), [FriseAvancement, ResteAFaireLocataire])
  const texte = texteVisible(complet)
  expect(texte).toMatch(/Décision de l’agence\s+\(\s*en cours\s*\)/)
  expect(texte).toContain(
    'Toutes les pièces sont là. Ton garant est éligible : l’agence peut décider.',
  )
  expect(texte).toContain(
    'Rien à faire de ton côté. Toutes les pièces sont là : l’agence peut décider.',
  )
  expect(texte).not.toContain('Rattache ton dossier à ton agence')
  expect(texte).not.toContain('Ton garant dépose ses pièces')
  expect(dansDetails(complet, FormulaireCandidature)).toBe(null)
})

describe('la candidature complete (0112)', () => {
  const D1 = '11111111-1111-4111-8111-111111111111'
  const D2 = '22222222-2222-4222-8222-222222222222'
  const enLocataire = () =>
    doublures.capacite.mockResolvedValue({
      jeton: 'fictif',
      capacite: { partie: 'locataire', dossierId: ID },
    })
  const dossierDAgence = (plus: Record<string, unknown> = {}) => {
    reponses.dossiers = {
      data: {
        ...(reponses.dossiers!.data as object),
        agence_id: ID,
        loyer_cents: 90000,
        email_garant: null,
        ...plus,
      },
      error: null,
    }
  }
  const lue = (plus: Record<string, unknown> = {}) => ({
    data: { partageable: true, declarable: true, dossierfacile: null, garantie: null, ...plus },
    error: null,
  })
  const de = (arbre: ReactNode, type: unknown) => elements(arbre).filter((e) => e.type === type)
  const ancres = (arbre: ReactNode) =>
    elements(arbre)
      .filter((e) => e.type === 'section' && typeof e.props.id === 'string')
      .map((e) => e.props.id)
  /** Les liens du sommaire de la page, tels qu'elle les passe a son composant. */
  const sommaire = (arbre: ReactNode) =>
    (elements(arbre).find((e) => Array.isArray(e.props.liens))?.props.liens ?? []) as {
      id: string
      titre: string
    }[]

  test('le locataire d un dossier d agence peut partager son DossierFacile et declarer une garantie', async () => {
    enLocataire()
    dossierDAgence()
    reponses.candidature = lue()
    const page = await locataire()
    expect(doublures.rpc).toHaveBeenCalledWith('ma_candidature', undefined)
    expect(de(page, FormulaireDossierFacile)[0]!.props).toEqual({
      dossierId: ID,
      partage: null,
      partageable: true,
    })
    expect(de(page, FormulaireGarantieDeclaree)[0]!.props).toEqual({
      dossierId: ID,
      garantie: null,
      declarable: true,
    })
    // Le garant reste le parcours courant : son formulaire est toujours la.
    expect(formulaireGarant(page)).toBeDefined()
    expect(ancres(page)).toEqual(['logement', 'garant', 'dossierfacile'])
    expect(sommaire(page).at(-1)).toEqual({ id: 'dossierfacile', titre: 'Dossier de locataire' })
    const texte = texteVisible(page)
    expect(texte).toContain(candidatureComplete.locataire.dossierfacile.garde)
    expect(texte).toContain(candidatureComplete.locataire.dossierfacile.creer.libelle)
    const creer = elements(page).find(
      (e) => e.props.href === 'https://www.dossierfacile.logement.gouv.fr/',
    )
    expect(creer?.props).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
  })

  test('une garantie declaree prend la place du garant : bandeau, frise et attente la disent', async () => {
    enLocataire()
    dossierDAgence({ loyer_cents: null })
    reponses.candidature = lue({
      declarable: false,
      garantie: { organisme: 'visale', nom: null, declaree_le: '2026-12-15T23:30:00+00:00' },
      dossierfacile: {
        sorte: 'complet',
        partage_le: '2026-12-14T10:00:00+00:00',
        ouvertures: 2,
        ouvert_le: '2026-12-16T09:00:00+00:00',
      },
    })
    const page = await locataire()
    expect(formulaireGarant(page)).toBeUndefined()
    // Les dates sont ecrites a l'heure de Paris : 23 h 30 UTC, c'est deja le lendemain.
    expect(de(page, FormulaireGarantieDeclaree)[0]!.props).toEqual({
      dossierId: ID,
      garantie: { organisme: 'visale', nom: null, declareeLe: '16 décembre 2026' },
      declarable: false,
    })
    expect(de(page, FormulaireDossierFacile)[0]!.props).toEqual({
      dossierId: ID,
      partage: {
        sorte: 'complet',
        partageLe: '14 décembre 2026',
        ouvertures: 2,
        ouvertLe: '16 décembre 2026',
      },
      partageable: true,
    })
    const complet = await deplier(page, [FriseAvancement, ResteAFaireLocataire])
    const texte = texteVisible(complet)
    expect(texte).toContain(
      'Tu as déclaré une garantie d’organisme. Ton agence le voit : la suite se décide avec elle.',
    )
    expect(texte).toMatch(/Garantie déclarée\s+\(\s*terminée\s*\)/)
    expect(texte).toMatch(/Décision de l’agence\s+\(\s*en cours\s*\)/)
    expect(texte).not.toContain('Dépôt de ton garant')
    expect(texte).not.toContain('Acte signé')
    expect(texte).toContain('Rien à faire de ton côté ici.')
    // Ni le loyer ni le garant ne sont plus reclames.
    expect(texte).not.toContain('Indique le loyer mensuel, charges comprises.')
    expect(texte).not.toContain('Tu n’as pas encore désigné de garant')
    expect(texte).not.toContain(candidatureComplete.locataire.dossierfacile.creer.libelle)
  })

  test('un lien deja partage reste retirable quand le dossier n en accepte plus', async () => {
    enLocataire()
    dossierDAgence({ statut: 'transmis', email_garant: 'garant@example.test' })
    reponses.candidature = lue({
      partageable: false,
      declarable: false,
      dossierfacile: {
        sorte: 'synthese',
        partage_le: '2026-12-14T10:00:00+00:00',
        ouvertures: 0,
        ouvert_le: null,
      },
    })
    const page = await locataire()
    expect(de(page, FormulaireDossierFacile)[0]!.props).toMatchObject({
      partageable: false,
      partage: { sorte: 'synthese', ouvertures: 0, ouvertLe: null },
    })
    expect(de(page, FormulaireGarantieDeclaree)).toEqual([])
  })

  test.each([
    ['sans agence', { agence_id: null }],
    ['en demonstration', { demonstration: true }],
  ])('un dossier %s ne lit pas la candidature et ne propose rien', async (_cas, plus) => {
    enLocataire()
    dossierDAgence(plus)
    reponses.candidature = lue()
    const page = await locataire()
    expect(doublures.rpc).not.toHaveBeenCalledWith('ma_candidature', undefined)
    expect(de(page, FormulaireDossierFacile)).toEqual([])
    expect(de(page, FormulaireGarantieDeclaree)).toEqual([])
    expect(ancres(page)).not.toContain('dossierfacile')
  })

  test.each([
    ['une panne', { data: null, error: { message: 'prive' } }],
    ['une base qui ne connait pas encore la fonction', { data: null, error: { code: 'PGRST202' } }],
    ['un dossier ferme a tout ajout', lue({ partageable: false, declarable: false })],
  ])('%s : l espace du locataire s affiche comme avant', async (_cas, reponse) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    enLocataire()
    dossierDAgence()
    reponses.candidature = reponse as Reponse
    const page = await locataire()
    expect(de(page, FormulaireDossierFacile)).toEqual([])
    expect(de(page, FormulaireGarantieDeclaree)).toEqual([])
    expect(formulaireGarant(page)).toBeDefined()
    expect(ancres(page)).toEqual(['logement', 'garant'])
    vi.restoreAllMocks()
    doublures.client.mockImplementation(client)
  })

  const candidatureAgence = (plus: Record<string, unknown> = {}) => ({
    data: [
      {
        dossier_id: ID,
        organisme: 'visale',
        nom: null,
        declaree_le: '2026-12-15T09:00:00+00:00',
        sorte: 'complet',
        partage_le: '2026-12-14T10:00:00+00:00',
        ouvertures: 3,
        ouvert_le: '2026-12-16T09:00:00+00:00',
        ...plus,
      },
    ],
    error: null,
  })

  test('la fiche du dossier montre la garantie declaree et ouvre le DossierFacile par sa route', async () => {
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), activite_rappel_le: '2020-01-01T00:00:00Z' },
      error: null,
    }
    reponses.candidatures = candidatureAgence()
    const page = await dossier()
    expect(doublures.rpc).toHaveBeenCalledWith('candidatures_des_dossiers', { les_dossiers: [ID] })
    const bloc = de(page, CandidatureLocataire)[0]!
    expect(bloc.props).toMatchObject({ dossierId: ID, indisponible: false })
    // La carte du garant dit la garantie, et le dossier ne compte plus « sans nouvelles ».
    expect(texteVisible(page)).toContain('Garantie déclarée : Visale')
    expect(texteVisible(page)).not.toContain('pas encore désigné')
    // Ni revenu ni ratio pour une garantie declaree : la carte n'attend rien.
    expect(texteVisible(page)).toContain(candidatureComplete.agence.garantie.carte.solvabilite)
    expect(texteVisible(page)).not.toContain('En attente du loyer et du revenu déclaré')
    expect(de(page, PastillesSuivi)[0]!.props.pastilles).toEqual(['garantie_declaree'])
    expect(sommaire(page)[0]).toEqual({ id: 'candidature', titre: 'Candidature' })

    const rendu = await deplier(page, [CandidatureLocataire])
    const texte = texteVisible(rendu)
    const t = candidatureComplete.agence
    expect(texte).toContain(t.garantie.declaree.visale('15 décembre 2026'))
    expect(texte).toContain(t.garantie.limite)
    expect(texte).toContain(t.garantie.visale.texte)
    expect(texte).toContain(t.dossierfacile.partage.complet('14 décembre 2026'))
    expect(texte).toContain(t.dossierfacile.ouvertures.plusieurs(3, '16 décembre 2026'))
    const liens = elements(rendu).filter((e) => e.type === 'a')
    const ouvrir = liens.find((e) => e.props.href === `/espace/dossiers/${ID}/dossierfacile`)
    expect(ouvrir?.props).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
    const demarche = liens.find((e) => e.props.href === t.garantie.visale.href)
    expect(demarche?.props).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
    // Le lien du locataire n'est ecrit nulle part dans la fiche.
    expect(JSON.stringify(liens.map((e) => e.props.href))).not.toContain('dossierfacile.logement')
    expect(elements(rendu).some((e) => e.type === 'section' && e.props.id === 'candidature')).toBe(
      true,
    )
  })

  test('un garant designe garde sa carte, meme avec un DossierFacile partage', async () => {
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), email_garant: 'garant@example.test' },
      error: null,
    }
    reponses.candidatures = candidatureAgence({ organisme: null, declaree_le: null })
    const page = await dossier()
    expect(texteVisible(page)).toContain('garant@example.test')
    expect(texteVisible(page)).not.toContain('Garantie déclarée')
    expect(texteVisible(page)).not.toContain(candidatureComplete.agence.garantie.carte.solvabilite)
    const texte = texteVisible(await deplier(page, [CandidatureLocataire]))
    expect(texte).toContain(candidatureComplete.agence.dossierfacile.ouvrir)
    expect(texte).not.toContain(candidatureComplete.agence.garantie.titre)
  })

  test('une ouverture qui echoue ramene a la fiche, qui le dit meme sans lien', async () => {
    const page = await PageDossier({
      params: Promise.resolve({ id: ID }),
      searchParams: Promise.resolve({ dossierfacile: 'indisponible' }),
    })
    const texte = texteVisible(await deplier(page, [CandidatureLocataire]))
    expect(texte).toContain(candidatureComplete.agence.dossierfacile.indisponible)
    expect(texte).not.toContain(candidatureComplete.agence.dossierfacile.ouvrir)
    expect(sommaire(page)[0]!.id).toBe('candidature')
    const autre = await PageDossier({
      params: Promise.resolve({ id: ID }),
      searchParams: Promise.resolve({ dossierfacile: 'autre' }),
    })
    expect(texteVisible(await deplier(autre, [CandidatureLocataire]))).not.toContain(
      candidatureComplete.agence.dossierfacile.indisponible,
    )
  })

  test.each([
    ['sans candidature', { data: [], error: null }],
    ['avec une lecture en panne', { data: null, error: { message: 'prive' } }],
    ['sur une demonstration', null],
  ])('%s, la fiche du dossier reste celle d avant', async (_cas, reponse) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    if (reponse) reponses.candidatures = reponse as Reponse
    else {
      reponses.candidatures = candidatureAgence()
      reponses.dossiers = {
        data: { ...(reponses.dossiers!.data as object), demonstration: true },
        error: null,
      }
    }
    const page = await dossier()
    const rendu = await deplier(page, [CandidatureLocataire])
    expect(elements(rendu).some((e) => e.type === 'section' && e.props.id === 'candidature')).toBe(
      false,
    )
    expect(texteVisible(rendu)).toContain('pas encore désigné')
    expect(texteVisible(rendu)).not.toContain('Garantie déclarée')
    expect(sommaire(page).map((lien) => lien.id)).not.toContain('candidature')
    vi.restoreAllMocks()
    doublures.client.mockImplementation(client)
  })

  const ligne = (id: string, plus: Record<string, unknown> = {}) => ({
    id,
    reference: `REF-${id.slice(0, 2)}`,
    email_locataire: 'a@example.invalid',
    statut: 'ouvert',
    cree_le: '2026-09-01',
    expire_le: '2099-01-01',
    activite_rappel_le: '2020-01-01T00:00:00Z',
    suivi: [],
    engagements: null,
    ...plus,
  })

  test('la liste signale les garanties declarees et porte leur pastille', async () => {
    reponses.dossiers!.data = [ligne(D1), ligne(D2)]
    reponses.declares = { data: [D1], error: null }
    const arbre = elements(await PageEspace())
    expect(doublures.rpc).toHaveBeenCalledWith('dossiers_a_garantie_declaree', undefined)
    const pastilles = arbre.filter((e) => e.type === PastillesSuivi).map((e) => e.props.pastilles)
    // Deux vues de la meme liste : les cartes, puis le tableau.
    expect(pastilles).toEqual([
      ['garantie_declaree'],
      ['sans_nouvelles'],
      ['garantie_declaree'],
      ['sans_nouvelles'],
    ])
    const signal = arbre.find(
      (e) =>
        e.type === 'p' &&
        e.props.role === 'status' &&
        elements(e.props.children as ReactNode).some(
          (lien) => lien.props.href === '/espace?garantie_declaree=1',
        ),
    )
    expect(texteVisible(signal!.props.children as ReactNode)).toContain(
      candidatureComplete.agence.tableau.signal(1),
    )
    // Le ratio d'une garantie declaree n'est pas « a venir » : il n'y en aura pas.
    const ratios = arbre
      .filter((e) => e.type === 'span' && typeof e.props.children === 'string')
      .map((e) => e.props.children)
      .filter((texte) => ['sans ratio', 'à venir'].includes(texte as string))
    expect(ratios).toEqual(['sans ratio', 'à venir', 'sans ratio', 'à venir'])
    // Hors filtre, la liste elle-meme n'ecarte personne.
    expect(doublures.egal).not.toHaveBeenCalledWith('not', 'id', 'in', expect.anything())
    expect(doublures.egal).not.toHaveBeenCalledWith('in', 'id', expect.anything())
  })

  test('sans garantie declaree, ni signal ni pastille', async () => {
    reponses.dossiers!.data = [ligne(D1)]
    const arbre = elements(await PageEspace())
    expect(arbre.some((e) => e.props.href === '/espace?garantie_declaree=1')).toBe(false)
    expect(arbre.filter((e) => e.type === PastillesSuivi)[0]!.props.pastilles).toEqual([
      'sans_nouvelles',
    ])
  })

  test('le filtre des garanties declarees ne garde que ces dossiers', async () => {
    reponses.dossiers!.data = []
    reponses.declares = { data: [D1, D2], error: null }
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ page: '2', garantie_declaree: '1' }) }),
    )
    expect(doublures.egal).toHaveBeenCalledWith('in', 'id', [D1, D2])
    expect(arbre.map((e) => e.props.href)).toContain('/espace?page=1&garantie_declaree=1')
    expect(arbre.find((e) => e.props.name === 'garantie_declaree')?.props.defaultChecked).toBe(true)

    vi.clearAllMocks()
    reponses.declares = { data: [], error: null }
    await PageEspace({ searchParams: Promise.resolve({ garantie_declaree: '1' }) })
    expect(doublures.egal).toHaveBeenCalledWith('in', 'id', [
      '00000000-0000-0000-0000-000000000000',
    ])

    vi.clearAllMocks()
    await PageEspace({ searchParams: Promise.resolve({ garantie_declaree: 'oui' }) })
    expect(doublures.egal).not.toHaveBeenCalledWith('in', 'id', expect.anything())
  })

  test.each(['sans_garant', 'sans_nouvelles'])(
    'le filtre %s ecarte les dossiers a garantie declaree',
    async (filtre) => {
      reponses.dossiers!.data = []
      reponses.declares = { data: [D1, D2], error: null }
      await PageEspace({ searchParams: Promise.resolve({ [filtre]: '1' }) })
      expect(doublures.egal).toHaveBeenCalledWith('not', 'id', 'in', `(${D1},${D2})`)

      vi.clearAllMocks()
      reponses.declares = { data: [], error: null }
      await PageEspace({ searchParams: Promise.resolve({ [filtre]: '1' }) })
      expect(doublures.egal).not.toHaveBeenCalledWith('not', 'id', 'in', expect.anything())
    },
  )

  test('une panne de la lecture tait le signal sans arreter la liste, sauf pour son filtre', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    reponses.dossiers!.data = [ligne(D1)]
    reponses.declares = { data: null, error: { message: 'prive' } }
    const arbre = elements(
      await PageEspace({ searchParams: Promise.resolve({ sans_garant: '1' }) }),
    )
    expect(arbre.some((e) => e.props.href === '/espace?garantie_declaree=1')).toBe(false)
    expect(doublures.egal).not.toHaveBeenCalledWith('not', 'id', 'in', expect.anything())
    await expect(
      PageEspace({ searchParams: Promise.resolve({ garantie_declaree: '1' }) }),
    ).rejects.toThrow('Chargement du dossier indisponible.')
    vi.restoreAllMocks()
    doublures.client.mockImplementation(client)
  })
})

describe('candidater ailleurs sans tout refaire (0115)', () => {
  const D1 = '11111111-1111-4111-8111-111111111111'
  // La candidature affichee, telle que la base la nomme : un vrai uuid, que
  // la lecture verifie, a la difference de l'identifiant fictif des pages.
  const D2 = '22222222-2222-4222-8222-222222222222'
  const INSTANT = '2026-12-22T23:30:00+00:00'
  const t = autreCandidature.locataire
  const enLocataire = () =>
    doublures.capacite.mockResolvedValue({
      jeton: 'fictif',
      capacite: { partie: 'locataire', dossierId: ID },
    })
  const dossierLu = (v: Record<string, unknown>) => {
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), ...v },
      error: null,
    }
  }
  const rattache = {
    agence_id: ID,
    rattache_par_locataire: true,
    paye_le: '2026-11-24T10:00:00Z',
    loyer_cents: 85000,
  }
  const recherche = (v: Record<string, unknown> = {}) => {
    reponses.recherche = {
      data: {
        a_regler: false,
        reglee: true,
        ouvrable: true,
        candidatures: [],
        presentation: null,
        proposable: false,
        garant_origine: null,
        ...v,
      },
      error: null,
    }
  }
  const deux = [
    {
      dossier: D1,
      reference: 'CLO-AAAA-1111',
      agence: 'Agence Exemple',
      logement: null,
      statut: 'refuse',
      ouverte_le: '2026-12-01T10:00:00+00:00',
      courante: false,
    },
    {
      dossier: D2,
      reference: 'CLO-BBBB-2222',
      agence: 'Autre Agence',
      logement: 'T2 rue des Lilas',
      statut: 'ouvert',
      ouverte_le: INSTANT,
      courante: true,
    },
  ]
  const demande = (etat: string, v: Record<string, unknown> = {}) => ({
    etat,
    demandee_le: INSTANT,
    repondue_le: etat === 'demandee' ? null : INSTANT,
    agence: 'Autre Agence',
    garant: 'garant@example.test',
    ...v,
  })
  const page = (parametres: Record<string, string> = {}) =>
    PageLocataire({ searchParams: Promise.resolve(parametres) })
  const formulaires = (noeud: ReactNode) =>
    elements(noeud)
      .filter((e) => e.type === 'form')
      .map((e) => e.props.action)

  beforeEach(enLocataire)

  test('hors d une recherche, l ecran du locataire est celui d avant', async () => {
    dossierLu(rattache)
    const rendu = await page()
    expect(doublures.rpc).toHaveBeenCalledWith('mes_candidatures', undefined)
    expect(elements(rendu).some((e) => e.type === PanneauCandidatures)).toBe(false)
    expect(formulaireGarant(rendu)).toBeDefined()
    expect(texteVisible(rendu)).not.toContain(t.titre)
  })

  test('un dossier rattache propose d ouvrir une autre candidature', async () => {
    dossierLu({ ...rattache, email_garant: 'garant@example.test', garant_verrouille: true })
    recherche()
    const rendu = await page()
    const panneau = elements(rendu).find((e) => e.type === PanneauCandidatures)
    expect(panneau?.props).toMatchObject({
      dossierId: ID,
      refuse: false,
      couverte: false,
      // Le garant a commence son dossier ici : la demande partira vers lui.
      garant: 'garant@example.test',
    })
    const deplie = await deplier(rendu, [PanneauCandidatures])
    const formulaire = elements(deplie).find((e) => e.type === FormulaireAutreCandidature)
    expect(formulaire?.props).toEqual({
      dossierId: ID,
      reglee: true,
      garant: 'garant@example.test',
    })
    const texte = texteVisible(deplie)
    expect(texte).toContain(t.titre)
    expect(texte).toContain(t.aide)
    // Une seule candidature : pas de liste a parcourir.
    expect(texte).not.toContain(t.listeTitre)
  })

  test('un garant qui n a encore rien depose n est pas annonce comme destinataire', async () => {
    dossierLu({ ...rattache, email_garant: 'garant@example.test', garant_verrouille: false })
    recherche()
    const panneau = elements(await page()).find((e) => e.type === PanneauCandidatures)
    expect(panneau?.props.garant).toBeNull()
  })

  test('la liste des candidatures mene de l une a l autre, d un geste', async () => {
    dossierLu(rattache)
    recherche({ candidatures: deux })
    const deplie = await deplier(await page(), [PanneauCandidatures])
    const texte = texteVisible(deplie)
    expect(texte).toContain(t.listeTitre)
    expect(texte).toContain('Agence Exemple')
    expect(texte).toContain('Autre Agence · T2 rue des Lilas')
    // Le jour est celui de Paris : 23 h 30 UTC le 22 est deja le 23.
    expect(texte).toContain('Ouverte le 23 décembre 2026')
    expect(texte).toContain('CLO-AAAA-1111')
    expect(texte).toContain(t.courante)
    // Un seul formulaire de passage : on n'entre pas dans la candidature ou
    // l'on est deja.
    const passages = elements(deplie).filter(
      (e) => e.type === 'form' && e.props.action === entrerDansCandidature,
    )
    expect(passages).toHaveLength(1)
    const champs = Object.fromEntries(
      elements(passages[0]!.props.children as ReactNode)
        .filter((e) => e.type === 'input')
        .map((e) => [e.props.name, e.props.value]),
    )
    expect(champs).toEqual({ dossier: ID, candidature: D1 })
  })

  test('apres un refus, l ecran pointe vers la suite au lieu de s arreter la', async () => {
    dossierLu({ ...rattache, statut: 'refuse' })
    recherche({ candidatures: [{ ...deux[0], courante: true }] })
    const deplie = await deplier(await page(), [PanneauCandidatures])
    const texte = texteVisible(deplie)
    expect(texte).toContain(t.apresRefus)
    expect(texte).toContain(t.aideRefus)
    expect(elements(deplie).some((e) => e.type === 'a' && e.props.href === '#candidatures')).toBe(
      true,
    )
    expect(elements(deplie).some((e) => e.type === FormulaireAutreCandidature)).toBe(true)
  })

  test('au plafond, le formulaire laisse la place a l explication', async () => {
    dossierLu(rattache)
    recherche({
      ouvrable: false,
      candidatures: Array.from({ length: 5 }, (_, i) => ({
        ...deux[1],
        dossier: `11111111-1111-4111-8111-00000000000${i}`,
        courante: i === 0,
      })),
    })
    const deplie = await deplier(await page(), [PanneauCandidatures])
    expect(texteVisible(deplie)).toContain(t.plafond)
    expect(elements(deplie).some((e) => e.type === FormulaireAutreCandidature)).toBe(false)
  })

  test('la base tranche le paiement : une recherche reglee couvre cette candidature', async () => {
    // Rattache par le locataire et non regle : la regle de l'ecran, qui ne
    // voit que ce dossier, demanderait 9 euros.
    dossierLu({ ...rattache, paye_le: null })
    const sans = texteVisible(await page())
    expect(sans).toContain(paiementLocataire.attente)

    recherche({ a_regler: false, candidatures: deux })
    const rendu = await page()
    expect(texteVisible(rendu)).not.toContain(paiementLocataire.attente)
    const panneau = elements(rendu).find((e) => e.type === PanneauCandidatures)
    expect(panneau?.props.couverte).toBe(true)
    expect(texteVisible(await deplier(rendu, [PanneauCandidatures]))).toContain(t.couverte)
  })

  test('et dans l autre sens : la base dit a regler, l ecran le demande', async () => {
    dossierLu({ ...rattache, paye_le: null, rattache_par_locataire: false })
    expect(texteVisible(await page())).not.toContain(paiementLocataire.attente)
    recherche({ a_regler: true, reglee: false, candidatures: deux })
    expect(texteVisible(await page())).toContain(paiementLocataire.attente)
  })

  test('a l arrivee dans la nouvelle candidature, le locataire lit ou il est et ce qui est parti', async () => {
    dossierLu({ ...rattache, email_garant: 'garant@example.test' })
    recherche({ candidatures: deux, presentation: demande('demandee') })
    const texte = texteVisible(await page({ candidature: 'ouverte' }))
    expect(texte).toContain(t.messages.ouverte('Autre Agence'))
    expect(texte).toContain(t.messages.demandePartie('garant@example.test'))
  })

  test('sans garant a qui demander, l arrivee dit ce qu il reste a faire', async () => {
    dossierLu(rattache)
    recherche({ candidatures: deux })
    expect(texteVisible(await page({ candidature: 'ouverte' }))).toContain(
      t.messages.garantADesigner,
    )
    dossierLu({ ...rattache, paye_le: null })
    recherche({ candidatures: deux, a_regler: true, reglee: false })
    expect(texteVisible(await page({ candidature: 'ouverte' }))).toContain(t.messages.reglerDabord)
  })

  test('une bascule impossible se dit, sans rien inventer', async () => {
    dossierLu(rattache)
    recherche({ candidatures: deux })
    expect(texteVisible(await page({ candidature: 'indisponible' }))).toContain(t.erreurs.bascule)
    expect(texteVisible(await page({ candidature: 'autre' }))).not.toContain(t.erreurs.bascule)
  })

  test('une demande en attente prend la place du formulaire du garant', async () => {
    dossierLu({ ...rattache, email_garant: 'garant@example.test' })
    recherche({ candidatures: deux, presentation: demande('demandee') })
    const rendu = await page()
    expect(formulaireGarant(rendu)).toBeUndefined()
    const texte = texteVisible(rendu)
    expect(texte).toContain(
      t.presentation.demandee.texte('garant@example.test', 'Autre Agence', '23 décembre 2026'),
    )
    expect(texte).toContain(t.presentation.demandee.autreAide)
    // Deux gestes : la redemander, ou y renoncer pour designer quelqu'un d'autre.
    const actions = formulaires(rendu)
    expect(actions).toContain(demanderPresentationAuGarant)
    expect(actions).toContain(retirerDemandePresentation)
  })

  test('un garant deja connu ailleurs est propose, sans retirer le formulaire', async () => {
    dossierLu(rattache)
    recherche({
      candidatures: deux,
      proposable: true,
      garant_origine: 'garant@example.test',
    })
    const rendu = await page()
    const texte = texteVisible(rendu)
    expect(texte).toContain(t.presentation.proposer.texte('garant@example.test'))
    expect(texte).toContain(t.presentation.proposer.ou)
    expect(formulaires(rendu)).toContain(demanderPresentationAuGarant)
    expect(formulaires(rendu)).not.toContain(retirerDemandePresentation)
    expect(formulaireGarant(rendu)).toBeDefined()
  })

  test('apres un refus du garant, le locataire le lit et peut designer quelqu un d autre', async () => {
    dossierLu(rattache)
    recherche({ candidatures: deux, presentation: demande('refusee', { garant: null }) })
    const rendu = await page()
    expect(texteVisible(rendu)).toContain(t.presentation.refusee)
    expect(formulaireGarant(rendu)).toMatchObject({ garantActuel: null })
    expect(formulaires(rendu)).not.toContain(demanderPresentationAuGarant)
  })

  test('apres son accord, le locataire lit que les pieces sont copiees, sans les voir', async () => {
    dossierLu({ ...rattache, email_garant: 'garant@example.test', garant_verrouille: true })
    recherche({ candidatures: deux, presentation: demande('acceptee') })
    const rendu = await page()
    expect(texteVisible(rendu)).toContain(
      t.presentation.acceptee('Autre Agence', '23 décembre 2026'),
    )
    expect(formulaireGarant(rendu)).toMatchObject({ garantActuel: 'garant@example.test' })
  })

  test.each([
    ['demandee', t.presentation.messages.demandee],
    ['retiree', t.presentation.messages.retiree],
    ['limite', t.presentation.messages.limite],
    ['indisponible', t.presentation.messages.indisponible],
  ])('le retour d un geste se lit dans la section du garant : %s', async (issue, message) => {
    dossierLu(rattache)
    recherche({ candidatures: deux })
    expect(texteVisible(await page({ presentation: issue }))).toContain(message)
  })

  test('tant que la candidature attend son reglement, la demande ne se propose pas', async () => {
    dossierLu({ ...rattache, paye_le: null })
    recherche({
      a_regler: true,
      reglee: false,
      candidatures: deux,
      proposable: true,
      garant_origine: 'garant@example.test',
    })
    const rendu = await page()
    expect(texteVisible(rendu)).toContain(paiementLocataire.attente)
    expect(formulaires(rendu)).not.toContain(demanderPresentationAuGarant)
  })

  test('un dossier de demonstration ne lit aucune recherche', async () => {
    dossierLu({ demonstration: true })
    await page()
    expect(doublures.rpc).not.toHaveBeenCalledWith('mes_candidatures', undefined)
  })

  describe('dans l espace du garant', () => {
    const g = autreCandidature.garant
    const enGarant = () =>
      doublures.capacite.mockResolvedValue({
        jeton: 'fictif',
        capacite: { partie: 'garant', dossierId: ID },
      })
    const presentations = (v: Record<string, unknown> = {}) => {
      reponses.presentations = {
        data: { demandes: [], recue: null, attendue: null, ...v },
        error: null,
      }
    }
    const attendue = (v: Record<string, unknown> = {}) => ({
      dossier: D1,
      agence: 'Autre Agence',
      logement: 'T2 rue des Lilas',
      locataire: 'locataire@example.test',
      etat: 'demandee',
      demandee_le: INSTANT,
      repondue_le: null,
      terminee_le: null,
      copiees: 0,
      echecs: null,
      a_copier: 3,
      ...v,
    })
    const garant = (parametres: Record<string, string> = {}) =>
      PageGarant({ searchParams: Promise.resolve(parametres) })

    beforeEach(enGarant)

    test('sans demande, son espace est celui d avant', async () => {
      const rendu = await deplier(await garant(), [PanneauPresentations])
      expect(doublures.rpc).toHaveBeenCalledWith('mes_presentations', undefined)
      expect(elements(rendu).some((e) => e.type === ReponsePresentation)).toBe(false)
      presentations()
      const vide = await deplier(await garant(), [PanneauPresentations])
      expect(elements(vide).some((e) => e.type === ReponsePresentation)).toBe(false)
      expect(texteVisible(vide)).not.toContain(g.titre(1))
    })

    test('une demande l attend, nominative, liee a sa candidature d origine', async () => {
      presentations({ demandes: [attendue()] })
      const rendu = await deplier(await garant(), [PanneauPresentations])
      expect(texteVisible(rendu)).toContain(g.titre(1))
      const reponse = elements(rendu).find((e) => e.type === ReponsePresentation)
      expect(reponse?.props).toEqual({
        dossierId: ID,
        demande: {
          dossier: D1,
          agence: 'Autre Agence',
          logement: 'T2 rue des Lilas',
          locataire: 'locataire@example.test',
          acceptee: false,
          aCopier: 3,
        },
      })
    })

    test('une copie interrompue se reprend, et ses reponses passees restent lisibles', async () => {
      presentations({
        demandes: [
          attendue({ etat: 'acceptee', repondue_le: INSTANT, copiees: 1, a_copier: 2 }),
          attendue({
            dossier: '33333333-3333-4333-8333-333333333333',
            agence: 'Agence Exemple',
            etat: 'refusee',
            repondue_le: INSTANT,
            a_copier: 0,
          }),
          attendue({
            dossier: '55555555-5555-4555-8555-555555555555',
            agence: 'Troisieme Agence',
            etat: 'acceptee',
            repondue_le: INSTANT,
            terminee_le: INSTANT,
            copiees: 3,
            echecs: 0,
            a_copier: 0,
          }),
        ],
      })
      const rendu = await deplier(await garant(), [PanneauPresentations])
      const reponses = elements(rendu).filter((e) => e.type === ReponsePresentation)
      // Seule la copie en cours attend encore un geste.
      expect(reponses).toHaveLength(1)
      expect(reponses[0]!.props.demande).toMatchObject({ acceptee: true, aCopier: 2 })
      const texte = texteVisible(rendu)
      expect(texte).toContain(g.reponses.titre)
      expect(texte).toContain(g.reponses.refusee('Agence Exemple', '23 décembre 2026'))
      expect(texte).toContain(g.reponses.acceptee('Troisieme Agence', '23 décembre 2026', 3))
    })

    test('apres un refus, il lit que rien n a ete copie', async () => {
      presentations()
      const rendu = await deplier(await garant({ presentation: 'refusee' }), [PanneauPresentations])
      expect(texteVisible(rendu)).toContain(g.messages.refusee)
    })

    test.each([
      ['faite', { copiees: 3, echecs: 0 }, g.recue.faite('Autre Agence', 3)],
      ['partielle', { copiees: 2, echecs: 1 }, g.recue.partielle('Autre Agence', 2, 1)],
      ['faite', { copiees: 0, echecs: 0 }, g.recue.vide('Autre Agence')],
    ])(
      'dans la nouvelle candidature, le bilan de la copie (%s) et d ou viennent ses pieces',
      async (issue, bilan, message) => {
        presentations({
          recue: {
            agence: 'Autre Agence',
            acceptee_le: INSTANT,
            terminee_le: INSTANT,
            origine: 'CLO-AAAA-1111',
            ...bilan,
          },
        })
        const arrivee = texteVisible(
          await deplier(await garant({ presentation: issue }), [PanneauPresentations]),
        )
        expect(arrivee).toContain(message)
        expect(arrivee).toContain(g.recue.origine('CLO-AAAA-1111'))
        expect(arrivee).toContain(g.recue.retour)
        // Plus tard, sans le retour de l'action : l'origine reste dite, pas le bilan.
        const ensuite = texteVisible(await deplier(await garant(), [PanneauPresentations]))
        expect(ensuite).toContain(g.recue.origine('CLO-AAAA-1111'))
        expect(ensuite).not.toContain(message)
        expect(ensuite).not.toContain(g.recue.retour)
      },
    )

    test('une candidature d origine disparue ne laisse pas de reference vide', async () => {
      presentations({
        recue: {
          agence: 'Autre Agence',
          acceptee_le: INSTANT,
          terminee_le: INSTANT,
          copiees: 3,
          echecs: 0,
          origine: null,
        },
      })
      expect(texteVisible(await deplier(await garant(), [PanneauPresentations]))).toContain(
        g.recue.origineDisparue,
      )
    })

    test('un dossier de demonstration ne lit aucune demande', async () => {
      reponses.dossiers = {
        data: { ...(reponses.dossiers!.data as object), demonstration: true },
        error: null,
      }
      await garant()
      expect(doublures.rpc).not.toHaveBeenCalledWith('mes_presentations', undefined)
    })
  })
})

describe('le justificatif France Identite (ADR 0038)', () => {
  const P1 = '11111111-1111-4111-8111-111111111111'
  const P2 = '22222222-2222-4222-8222-222222222222'
  const de = (arbre: ReactNode, type: unknown) => elements(arbre).filter((e) => e.type === type)
  const suiviPar = (agence: string) => {
    reponses.agence = { data: [{ agence, logement: null, ville: null }], error: null }
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), agence_id: ID },
      error: null,
    }
  }
  const demandeSurLIdentite = (motif: string, etat: string) => {
    reponses.complements_documentaires = {
      data: [
        {
          id: P2,
          nature: 'piece_identite',
          motif,
          etat,
          piece_initiale: P1,
          piece_fournie: etat === 'demande' ? null : P2,
          cree_le: '2026-09-09T10:00:00Z',
          attendu_depuis: '2026-09-09T10:00:00Z',
        },
      ],
      error: null,
    }
  }

  describe('dans l espace du garant', () => {
    test('sous la piece d identite, et la seulement, l aide nomme l agence a indiquer', async () => {
      suiviPar('Logis Lyon')
      const page = await PageGarant()
      const aides = de(page, JustificatifGarant)
      expect(aides).toHaveLength(1)
      expect(aides[0]!.props).toMatchObject({ agence: 'Logis Lyon', copieDemandee: false })
      expect(aides[0]!.props.texte).toBe(justificatifIdentite)
      const lignes = elements(page).filter(
        (e) => e.type === 'li' && String(e.props.id ?? '').startsWith('piece-'),
      )
      // Profil salarie par defaut : cinq pieces, une seule porte l'aide.
      expect(lignes).toHaveLength(5)
      for (const ligne of lignes)
        expect(
          de(ligne.props.children as ReactNode, JustificatifGarant),
          String(ligne.props.id),
        ).toHaveLength(ligne.props.id === 'piece-piece_identite' ? 1 : 0)
      const texte = texteVisible(await deplier(page, [JustificatifGarant]))
      expect(texte).toContain(justificatifIdentite.garant.titre)
      expect(texte).toContain('Destinataire : Logis Lyon, l’agence qui examine ce dossier.')
      expect(texte).toContain(justificatifIdentite.garant.depot)
    })

    test('elle vient apres « Ou trouver ce document » et avant le formulaire de depot', async () => {
      suiviPar('Logis Lyon')
      const ligne = elements(await PageGarant()).find(
        (e) => e.type === 'li' && e.props.id === 'piece-piece_identite',
      )!
      const ordre = elements(ligne.props.children as ReactNode)
        .filter(
          (e) =>
            e.type === 'details' || e.type === JustificatifGarant || e.type === FormulaireDepot,
        )
        .map((e) => e.type)
      expect(ordre).toEqual(['details', JustificatifGarant, FormulaireDepot])
    })

    test.each([
      ['sans agence rattachee', { data: [], error: null }],
      ['quand la lecture de l agence est en panne', { data: null, error: { message: 'prive' } }],
    ])('%s, aucun destinataire n est invente', async (_cas, reponse) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      reponses.agence = reponse as Reponse
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({ agence: null })
      const texte = texteVisible(await deplier(page, [JustificatifGarant]))
      expect(texte).toContain(justificatifIdentite.garant.destinataireInconnu)
      expect(texte).not.toContain('l’agence qui examine ce dossier')
      vi.restoreAllMocks()
      doublures.client.mockImplementation(client)
    })

    test.each(['retraite', 'independant'])('un garant %s la lit aussi', async (profil) => {
      reponses.engagements = { data: { profil_ressources: profil }, error: null }
      expect(de(await PageGarant(), JustificatifGarant)).toHaveLength(1)
    })

    test.each(['transmis', 'signe', 'refuse'])(
      'une fois le depot clos (%s), elle n a plus lieu d etre',
      async (statut) => {
        suiviPar('Logis Lyon')
        reponses.dossiers = {
          data: { ...(reponses.dossiers!.data as object), statut },
          error: null,
        }
        expect(de(await PageGarant(), JustificatifGarant)).toHaveLength(0)
      },
    )

    test.each([
      ['copie_titre', 'demande', true],
      ['copie_titre', 'fourni', true],
      // Une fois la copie validee, la demande est close : l'aide revient.
      ['copie_titre', 'valide', false],
      // Un autre motif ne dit rien de la forme attendue.
      ['illisible', 'demande', false],
      ['incorrect', 'fourni', false],
    ])('une demande %s a l etat %s : justificatif ecarte = %s', async (motif, etat, ecarte) => {
      suiviPar('Logis Lyon')
      demandeSurLIdentite(motif, etat)
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({ copieDemandee: ecarte })
      const texte = texteVisible(await deplier(page, [JustificatifGarant]))
      if (ecarte) {
        expect(texte).toContain(justificatifIdentite.garant.copieDemandee)
        expect(texte).not.toContain(justificatifIdentite.garant.titre)
      } else {
        expect(texte).not.toContain(justificatifIdentite.garant.copieDemandee)
        expect(texte).toContain(justificatifIdentite.garant.titre)
      }
    })
  })

  describe('une piece d identite copiee depuis un autre dossier', () => {
    const deposees = (...types: string[]) => {
      reponses.pieces = {
        data: types.map((type, i) => ({
          id: i === 0 ? P1 : P2,
          type,
          taille_octets: 120_000,
          depose_le: '2026-09-02T10:00:00Z',
          nombre_documents: 1,
        })),
        error: null,
      }
    }
    const copiees = (...ids: string[]) => {
      reponses.provenances_pieces = { data: ids.map((piece_id) => ({ piece_id })), error: null }
    }
    const lue = () => requetes.includes('provenances_pieces')

    test('un avis previent le garant avant que l agence ne lise un autre nom', async () => {
      suiviPar('Agence des Lilas')
      deposees('piece_identite', 'bulletin_paie')
      copiees(P1, P2)
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({
        agence: 'Agence des Lilas',
        copieDemandee: false,
        copiee: true,
      })
      expect(lue()).toBe(true)
      // La lecture porte sur ce dossier, et ne demande que l'identifiant des pieces.
      expect(doublures.colonnes).toHaveBeenCalledWith('provenances_pieces', 'piece_id')
      expect(doublures.egal).toHaveBeenCalledWith('dossier_id', ID)
      const texte = texteVisible(await deplier(page, [JustificatifGarant]))
      expect(texte).toContain(justificatifIdentite.garant.copiee)
      expect(texte).toContain('Destinataire : Agence des Lilas, l’agence qui examine ce dossier.')
    })

    test.each([
      ['seule une autre piece est une copie', ['piece_identite', 'bulletin_paie'], [P2]],
      ['rien n est copie', ['piece_identite', 'bulletin_paie'], []],
      ['la provenance cite une piece retiree depuis', ['piece_identite'], [P2]],
    ])('pas d avis quand %s', async (_cas, types, ids) => {
      deposees(...types)
      copiees(...ids)
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({ copiee: false })
      expect(texteVisible(await deplier(page, [JustificatifGarant]))).not.toContain(
        justificatifIdentite.garant.copiee,
      )
    })

    test('deux pieces d identite, une seule copiee : l avis tient', async () => {
      deposees('piece_identite', 'piece_identite')
      copiees(P2)
      expect(de(await PageGarant(), JustificatifGarant)[0]!.props).toMatchObject({ copiee: true })
    })

    test('la provenance ne se lit que la ou l avis peut s afficher', async () => {
      // Aucune piece d'identite deposee.
      deposees('bulletin_paie')
      copiees(P1)
      await PageGarant()
      expect(lue()).toBe(false)
      // Depot clos.
      deposees('piece_identite')
      reponses.dossiers = {
        data: { ...(reponses.dossiers!.data as object), statut: 'transmis' },
        error: null,
      }
      requetes = []
      await PageGarant()
      expect(lue()).toBe(false)
    })

    test('la copie du titre demandee l emporte, sans lire la provenance', async () => {
      deposees('piece_identite')
      copiees(P1)
      demandeSurLIdentite('copie_titre', 'demande')
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({
        copieDemandee: true,
        copiee: false,
      })
      expect(lue()).toBe(false)
      const texte = texteVisible(await deplier(page, [JustificatifGarant]))
      expect(texte).toContain(justificatifIdentite.garant.copieDemandee)
      expect(texte).not.toContain(justificatifIdentite.garant.copiee)
    })

    test.each([
      ['une panne', { data: null, error: { message: 'prive' } }],
      ['une reponse inattendue', { data: { piece_id: P1 }, error: null }],
    ])('%s de cette lecture laisse l espace s afficher, sans avis', async (_cas, reponse) => {
      const trace = vi.spyOn(console, 'error').mockImplementation(() => {})
      deposees('piece_identite')
      reponses.provenances_pieces = reponse as Reponse
      const page = await PageGarant()
      expect(de(page, JustificatifGarant)[0]!.props).toMatchObject({ copiee: false })
      // Une trace fixe, sans rien du dossier ni de l'erreur.
      expect(trace.mock.calls).toEqual([['[garant] provenance des pieces illisible']])
      trace.mockRestore()
    })
  })

  describe('dans la fiche de l agence', () => {
    const avecPieces = (statut: string, types: string[]) => {
      reponses.dossiers = {
        data: { ...(reponses.dossiers!.data as object), statut, agence_id: ID },
        error: null,
      }
      reponses.pieces = {
        data: types.map((type, i) => ({
          id: i === 0 ? P1 : P2,
          type,
          taille_octets: 120_000,
          depose_le: '2026-09-02T10:00:00Z',
          nombre_documents: type === 'bulletin_paie' ? 3 : 1,
        })),
        error: null,
      }
    }

    test('l aide suit la piece d identite, et elle seule', async () => {
      avecPieces('complet', ['piece_identite', 'bulletin_paie'])
      const page = await dossier()
      const aides = de(page, JustificatifAgence)
      expect(aides).toHaveLength(1)
      expect(aides[0]!.props).toMatchObject({
        texte: justificatifIdentite,
        motif: complements.motifs.copie_titre,
      })
      const lignes = elements(page).filter(
        (e) =>
          e.type === 'li' && de(e.props.children as ReactNode, FormulaireComplement).length > 0,
      )
      expect(lignes).toHaveLength(2)
      expect(
        lignes.map((l) => de(l.props.children as ReactNode, JustificatifAgence).length),
      ).toEqual([1, 0])
      const texte = texteVisible(await deplier(page, [JustificatifAgence]))
      expect(texte).toContain(justificatifIdentite.agence.titre)
      for (const controle of justificatifIdentite.agence.controles)
        expect(texte).toContain(controle)
      expect(texte).toContain(justificatifIdentite.agence.copie)
      expect(texte).toContain('« Copie de la carte d’identité ou du passeport attendue »')
    })

    test('chaque demande de remplacement connait la nature de sa piece', async () => {
      avecPieces('complet', ['piece_identite', 'bulletin_paie'])
      const demandes = de(await dossier(), FormulaireComplement).filter(
        (e) => e.props.operation === 'demander',
      )
      expect(demandes.map((e) => [e.props.cible, e.props.nature])).toEqual([
        [P1, 'piece_identite'],
        [P2, 'bulletin_paie'],
      ])
    })

    test('sans piece d identite, pas d aide', async () => {
      avecPieces('complet', ['avis_imposition', 'bulletin_paie'])
      expect(de(await dossier(), JustificatifAgence)).toHaveLength(0)
    })

    test.each(['depot_en_cours', 'transmis', 'signe', 'refuse'])(
      'tant que la piece est listee (%s), l aide reste lisible',
      async (statut) => {
        avecPieces(statut, ['piece_identite'])
        expect(de(await dossier(), JustificatifAgence)).toHaveLength(1)
      },
    )
  })
})

describe('les indices sur un bulletin de paie (ADR 0039)', () => {
  const P1 = '11111111-1111-4111-8111-111111111111'
  const P2 = '22222222-2222-4222-8222-222222222222'
  const de = (arbre: ReactNode, type: unknown) => elements(arbre).filter((e) => e.type === type)
  const avecPieces = (...pieces: [type: string, reel: string][]) => {
    reponses.dossiers = {
      data: { ...(reponses.dossiers!.data as object), statut: 'complet', agence_id: ID },
      error: null,
    }
    reponses.pieces = {
      data: pieces.map(([type, type_reel], i) => ({
        id: i === 0 ? P1 : P2,
        type,
        type_reel,
        taille_octets: 120_000,
        depose_le: '2026-09-02T10:00:00Z',
        nombre_documents: 1,
      })),
      error: null,
    }
  }
  const ouvrir = (employeur: boolean, proprietes: boolean) => {
    vi.stubEnv('CONTROLE_EMPLOYEUR_ACTIF', employeur ? 'true' : '')
    vi.stubEnv('LECTURE_PROPRIETES_PDF_ACTIVE', proprietes ? 'true' : '')
  }
  afterEach(() => vi.unstubAllEnvs())

  test('sans activation, la fiche ne propose aucun indice', async () => {
    ouvrir(false, false)
    avecPieces(['bulletin_paie', 'application/pdf'])
    expect(de(await dossier(), IndicesBulletin)).toHaveLength(0)
  })

  test('le panneau suit le bulletin de paie, et lui seul', async () => {
    ouvrir(true, true)
    avecPieces(['bulletin_paie', 'application/pdf'], ['avis_imposition', 'application/pdf'])
    const page = await dossier()
    const panneaux = de(page, IndicesBulletin)
    expect(panneaux).toHaveLength(1)
    expect(panneaux[0]!.props).toEqual({
      pieceId: P1,
      pdf: true,
      employeur: true,
      proprietes: true,
    })
    const lignes = elements(page).filter(
      (e) => e.type === 'li' && de(e.props.children as ReactNode, FormulaireComplement).length > 0,
    )
    expect(lignes.map((l) => de(l.props.children as ReactNode, IndicesBulletin).length)).toEqual([
      1, 0,
    ])
    // La nature reelle du fichier est demandee avec les pieces : elle decide du bouton.
    expect(doublures.colonnes).toHaveBeenCalledWith(
      'pieces',
      'id, type, type_reel, taille_octets, depose_le, nombre_documents',
    )
  })

  test.each([
    ['le controle de l employeur', true, false],
    ['la lecture des proprietes', false, true],
  ])('%s s ouvre sans l autre', async (_nom, employeur, proprietes) => {
    ouvrir(employeur, proprietes)
    avecPieces(['bulletin_paie', 'application/pdf'])
    expect(de(await dossier(), IndicesBulletin)[0]!.props).toMatchObject({ employeur, proprietes })
  })

  test.each(['image/jpeg', 'image/png'])(
    'un bulletin depose en %s est annonce comme une image',
    async (reel) => {
      ouvrir(true, true)
      avecPieces(['bulletin_paie', reel])
      expect(de(await dossier(), IndicesBulletin)[0]!.props).toMatchObject({
        pieceId: P1,
        pdf: false,
      })
    },
  )

  test.each(['piece_identite', 'avis_imposition', 'contrat_travail', 'justificatif_domicile'])(
    'aucun indice sous une piece « %s »',
    async (type) => {
      ouvrir(true, true)
      avecPieces([type, 'application/pdf'])
      expect(de(await dossier(), IndicesBulletin)).toHaveLength(0)
    },
  )
})
