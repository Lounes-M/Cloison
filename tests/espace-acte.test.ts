import type { ReactElement } from 'react'
import { prerender } from 'react-dom/static'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Ce que le garant lit sous un acces durable (0108) : la porte, l'espace
// reduit a l'acte, et les rappels qui menent a la porte.
const m = vi.hoisted(() => ({
  acces: vi.fn(),
  accesActe: vi.fn(),
  ouvrir: vi.fn(),
  baux: vi.fn(),
  langue: vi.fn(),
}))
vi.mock('@/lib/acces/acte', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  accesActeDepuisCookies: m.acces,
}))
vi.mock('@/lib/env', () => ({ env: { supabaseJwtSecret: 'secret-fictif-sans-valeur' } }))
vi.mock('@/lib/signature/lecture', () => ({ accesActe: m.accesActe }))
vi.mock('@/lib/signature/parcours', () => ({ ouvrirContexteActe: m.ouvrir }))
vi.mock('@/lib/signature/bail', () => ({ bauxDeLActe: m.baux }))
vi.mock('@/lib/langue-espace', () => ({
  langueEspace: m.langue,
  langueAction: async () => 'fr',
  titreEspace: async (fr: string, en: string) => ({ title: `${fr} | ${en}` }),
  optionsCookieLangue: (langue: string) => ({ name: 'cloison_langue', value: langue }),
}))
vi.mock('@/lib/signature/action-acces', () => ({
  demanderAccesActe: vi.fn(),
  fermerAccesActe: vi.fn(),
}))
vi.mock('@/lib/signature/actions', () => ({
  preparerActe: vi.fn(),
  validerActe: vi.fn(),
  reprendreDepotActe: vi.fn(),
}))
vi.mock('@/lib/signature/action-apercu', () => ({ apercevoirActe: vi.fn() }))
vi.mock('@/lib/signature/actions-bail', () => ({
  reserverDepotBail: vi.fn(),
  deposerMorceauBail: vi.fn(),
  cloreDepotBail: vi.fn(),
  annoncerBail: vi.fn(),
}))
vi.mock('@/lib/locataire/action-continuite', () => ({
  retrouverMonDossier: vi.fn(),
  rattacherMonDossier: vi.fn(),
}))
vi.mock('@/lib/garant/action-retrouver', () => ({ retrouverMonLienGarant: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('introuvable')
  },
}))

import PageLienInvalide from '@/app/(porteur)/lien-invalide/page'
import PageMonActe, { generateMetadata } from '@/app/(porteur)/mon-acte/page'
import { DetailActe } from '@/components/dossiers/DetailActe'
import { EspaceActe } from '@/components/dossiers/EspaceActe'
import { CITATION_RESILIATION, MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { accesActe as fr } from '@/lib/content/acces-acte'
import { accesActe as en } from '@/lib/content/en/acces-acte'
import { signature as signatureEn } from '@/lib/content/en/signature'
import { signature } from '@/lib/content/signature'

const ACTE = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'
const BAIL = '33333333-3333-4333-8333-333333333333'
const DB = { rpc: vi.fn() }
const parties = {
  id: ACTE,
  dossier: '44444444-4444-4444-8444-444444444444',
  prenom: 'Dominique',
  nom: 'Martin',
  email: 'garant@example.invalid',
  telephone: '+33600000000',
  page: 1,
  x: 40,
  y: 40,
}
const validite = { bailleur: 'physique', couverture: 'aucune', locataire: 'autre' }
const V3 = (jusquAu: string | null | undefined) => ({
  version: 3,
  ...parties,
  validite,
  declare_le: '2026-12-15T23:30:00.000Z',
  engagement: jusquAu === undefined ? null : { jusqu_au: jusquAu },
})
const acte = (ecart: Record<string, unknown> = {}) => ({
  id: ACTE,
  modele: MODELE_CAUTIONNEMENT,
  agence: 'Agence des Lilas',
  // 23 h 30 en temps universel : deja le 16 a Paris.
  archive_le: '2026-12-15T23:30:00.000Z',
  conserver_jusqu_au: '2036-12-15T23:30:00.000Z',
  environnement: 'production' as const,
  expire_le: '2026-12-22T23:30:00.000Z',
  ...ecart,
})
const fichier = (nature: string, confirme = true) => ({ id: nature, nature, confirme })
const lecture = (modele = MODELE_CAUTIONNEMENT, fichiers = ['projet', 'acte', 'preuve']) => ({
  db: DB,
  d: {
    acte: { id: ACTE, modele, etape: 'archive', operation: null },
    demande: { environnement: 'production', etat: 'done' },
    fichiers: fichiers.map((nature) => fichier(nature)),
  },
})
/**
 * Le HTML d'un arbre serveur, composants asynchrones compris : le rendu
 * attend tout ce qui se lit avant de rendre, comme le fait Next.
 */
async function html(arbre: ReactElement): Promise<string> {
  const { prelude } = await prerender(arbre)
  return (await new Response(prelude).text())
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('<!-- -->', '')
}
const espace = async (props: Partial<Parameters<typeof EspaceActe>[0]> = {}): Promise<string> =>
  html(await EspaceActe({ actes: [acte()], langue: 'fr', erreurFermeture: false, ...props }))
const liens = (rendu: string) => [...rendu.matchAll(/href="([^"]+)"/g)].map((l) => l[1])

beforeEach(() => {
  vi.resetAllMocks()
  m.langue.mockResolvedValue('fr')
  m.acces.mockResolvedValue(null)
  m.accesActe.mockResolvedValue(lecture())
  m.ouvrir.mockImplementation(() => ({ cle: Buffer.alloc(32, 1), contexte: V3('2029-06-30') }))
  m.baux.mockResolvedValue([])
})

describe('l espace reduit a l acte', () => {
  test('le garant y retrouve son acte, sa preuve, et rien du dossier', async () => {
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.titre(1))
    expect(rendu).toContain('Agence des Lilas')
    // Des instants : ils se lisent a l'heure de Paris, pas a celle du serveur.
    expect(rendu).toContain('16 décembre 2026')
    expect(rendu).toContain('16 décembre 2036')
    expect(rendu).toContain(fr.espace.fermeture('23 décembre 2026 à 00:30'))
    // L'acte signe et sa preuve, sous l'adresse de l'espace. Jamais le projet.
    expect(liens(rendu)).toEqual([`/mon-acte/${ACTE}/acte`, `/mon-acte/${ACTE}/preuve`])
    expect(rendu).toContain(signature.acte)
    expect(rendu).toContain(signature.preuve)
    // La lecture passe par l'acces durable, pas par le lien de dossier.
    expect(m.accesActe).toHaveBeenCalledWith(ACTE, 'acces')
    // Rien de ce que le contexte scelle contient n'est affiche ici.
    for (const prive of [parties.email, parties.telephone, parties.nom, parties.dossier])
      expect(rendu).not.toContain(prive)
    expect(rendu).not.toContain('/garant')
    expect(rendu).not.toContain('/espace')
  })

  test('la cle de l acte est effacee de la memoire apres lecture du contexte', async () => {
    const cle = Buffer.alloc(32, 1)
    m.ouvrir.mockReturnValue({ cle, contexte: V3(null) })
    await espace()
    expect(cle.every((octet) => octet === 0)).toBe(true)
  })

  test('un fichier que le stockage n a pas confirme n est pas propose', async () => {
    const lu = lecture()
    lu.d.fichiers = [fichier('acte'), fichier('preuve', false)]
    m.accesActe.mockResolvedValue(lu)
    expect(liens(await espace())).toEqual([`/mon-acte/${ACTE}/acte`])
  })

  test('le bail remis s ouvre sous l adresse de l espace, et sa remise se lit', async () => {
    m.baux.mockResolvedValue([
      {
        id: BAIL,
        empreinte: 'ab'.repeat(32),
        taille: 4096,
        confirme_le: '2026-12-15T10:00:00Z',
        ouvert_le: null,
        ouvertures: 0,
      },
    ])
    const rendu = await espace()
    expect(liens(rendu)).toContain(`/mon-acte/${ACTE}/bail/${BAIL}`)
    expect(rendu).toContain(signature.bail.titreGarant)
    expect(rendu).toContain(signature.bail.nonOuvertGarant)
    // Le garant ne depose rien et ne telecharge pas l'attestation de l'agence.
    expect(liens(rendu).some((l) => l!.includes('attestation'))).toBe(false)
    expect(rendu).not.toContain(signature.bail.attestation)
    expect(m.baux).toHaveBeenCalledWith(DB, ACTE)
  })

  test('avant la 0107, l espace s affiche sans la remise du bail', async () => {
    m.baux.mockResolvedValue(null)
    const rendu = await espace()
    expect(rendu).not.toContain(signature.bail.titreGarant)
    expect(liens(rendu)).toEqual([`/mon-acte/${ACTE}/acte`, `/mon-acte/${ACTE}/preuve`])
  })

  test('un acte a duree determinee rappelle la date que l acte fixe', async () => {
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.engagement.titre)
    // Une date sans heure : elle ne change pas de jour avec le fuseau.
    expect(rendu).toContain(fr.espace.engagement.determinee('30 juin 2029'))
    expect(rendu).toContain(fr.espace.engagement.faitFoi)
    expect(rendu).not.toContain(fr.espace.engagement.indeterminee)
    expect(rendu).not.toContain(CITATION_RESILIATION.slice(0, 40))
  })

  test('un acte a duree indeterminee cite le texte que l acte reproduit', async () => {
    m.ouvrir.mockImplementation(() => ({ cle: Buffer.alloc(32, 1), contexte: V3(null) }))
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.engagement.indeterminee)
    expect(rendu).toContain(`<blockquote lang="fr"`)
    expect(rendu).toContain(CITATION_RESILIATION)
    expect(rendu).toContain(fr.espace.engagement.faitFoi)
  })

  test.each([
    ['un acte prepare depuis le PDF de l agence', MODELE_CAUTIONNEMENT, V3(undefined)],
    ['un autre modele que celui en vigueur', 'modele-agence-v1', V3('2029-06-30')],
    [
      'un acte d avant la 0108',
      MODELE_CAUTIONNEMENT,
      { version: 2, ...parties, validite, declare_le: '2026-12-15T23:30:00.000Z' },
    ],
    ['un acte d avant les declarations', MODELE_CAUTIONNEMENT, { version: 1, ...parties }],
  ])('%s renvoie au document, sans rien affirmer de sa duree', async (_, modele, contexte) => {
    m.accesActe.mockResolvedValue(lecture(modele))
    m.ouvrir.mockImplementation(() => ({ cle: Buffer.alloc(32, 1), contexte }))
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.engagement.inconnue)
    expect(rendu).toContain(fr.espace.engagement.faitFoi)
    expect(rendu).not.toContain('30 juin 2029')
    expect(rendu).not.toContain(CITATION_RESILIATION.slice(0, 40))
  })

  test('plusieurs actes se presentent l un apres l autre, chacun sous son adresse', async () => {
    m.accesActe.mockImplementation(async (id: string) => {
      const lu = lecture()
      lu.d.acte.id = id
      return lu
    })
    const rendu = await espace({
      actes: [
        acte(),
        acte({ id: AUTRE, agence: 'Agence du Port', expire_le: '2026-12-20T10:00:00.000Z' }),
      ],
    })
    expect(rendu).toContain(fr.espace.titre(2))
    expect(rendu).toContain(fr.espace.acte(1))
    expect(rendu).toContain(fr.espace.acte(2))
    expect(rendu).toContain('Agence du Port')
    expect(liens(rendu)).toEqual([
      `/mon-acte/${ACTE}/acte`,
      `/mon-acte/${ACTE}/preuve`,
      `/mon-acte/${AUTRE}/acte`,
      `/mon-acte/${AUTRE}/preuve`,
    ])
    // L'acces se ferme a l'echeance la plus proche.
    expect(rendu).toContain(fr.espace.fermeture('20 décembre 2026 à 11:00'))
  })

  test('un acte que la base n ouvre plus disparait de la page, sans erreur', async () => {
    m.accesActe.mockImplementation(async (id: string) => {
      if (id === AUTRE) throw new Error('Acte indisponible')
      return lecture()
    })
    const rendu = await espace({ actes: [acte(), acte({ id: AUTRE, agence: 'Agence du Port' })] })
    expect(liens(rendu)).toEqual([`/mon-acte/${ACTE}/acte`, `/mon-acte/${ACTE}/preuve`])
    expect(rendu).not.toContain(fr.espace.indisponible)
  })

  test('si aucun acte ne se lit, la page le dit et garde la sortie', async () => {
    m.accesActe.mockRejectedValue(new Error('Acte indisponible'))
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.indisponible)
    expect(liens(rendu)).toEqual([])
    expect(rendu).toContain(fr.espace.fermer)
  })

  test('un acte de bac a sable se signale comme tel', async () => {
    expect(await espace()).not.toContain(signature.sandbox)
    expect(await espace({ actes: [acte({ environnement: 'sandbox' })] })).toContain(
      signature.sandbox,
    )
  })

  test('la fermeture est proposee, et son echec se dit', async () => {
    const rendu = await espace()
    expect(rendu).toContain(fr.espace.fermer)
    expect(rendu).toContain(fr.espace.fermerAide)
    expect(rendu).not.toContain(fr.porte.fermetureErreur)
    const echec = await espace({ erreurFermeture: true })
    expect(echec).toContain(`role="alert"`)
    expect(echec).toContain(fr.porte.fermetureErreur)
  })

  test('en anglais, l espace suit la langue, et la loi reste citee en francais', async () => {
    m.ouvrir.mockImplementation(() => ({ cle: Buffer.alloc(32, 1), contexte: V3(null) }))
    const rendu = await espace({ langue: 'en' })
    expect(rendu).toContain(en.espace.titre(1))
    expect(rendu).toContain('16 December 2026')
    expect(rendu).toContain(en.espace.engagement.indeterminee)
    expect(rendu).toContain(`<blockquote lang="fr"`)
    expect(rendu).toContain(CITATION_RESILIATION)
    expect(rendu).toContain(signatureEn.acte)
    expect(rendu).not.toContain(fr.espace.texte)
  })
})

describe('la page « Retrouver mon acte »', () => {
  const page = async (etat?: string) =>
    html(await PageMonActe({ searchParams: Promise.resolve(etat ? { etat } : {}) }))

  test('sans acces, la page est la porte : une adresse a saisir', async () => {
    const rendu = await page()
    expect(rendu).toContain(fr.porte.titre)
    expect(rendu).toContain(fr.porte.texte)
    expect(rendu).toContain(fr.porte.ouvre)
    expect(rendu).toContain('type="email"')
    expect(rendu).toContain(fr.porte.envoyer)
    // Un acte pas encore signe se retrouve par le lien de garant, pas ici.
    expect(liens(rendu)).toEqual(['/lien-invalide'])
    expect(rendu).not.toContain('role="status"')
    expect(m.accesActe).not.toHaveBeenCalled()
  })

  test.each([
    ['invalide', fr.porte.lienInvalide],
    ['ferme', fr.porte.ferme],
  ])('l etat %s s annonce, sans dire pourquoi le lien ne vaut plus', async (etat, message) => {
    const rendu = await page(etat)
    expect(rendu).toContain('role="status"')
    expect(rendu).toContain(message)
    expect(rendu).toContain(fr.porte.envoyer)
  })

  test('un etat inconnu n annonce rien', async () => {
    const rendu = await page('<b>invalide</b>')
    expect(rendu).not.toContain('role="status"')
    // La valeur n'est ni interpretee ni recopiee dans la page.
    expect(rendu).not.toContain('invalide</b>')
    expect(rendu).not.toContain(fr.porte.lienInvalide)
  })

  test('avec un acces vivant, la meme adresse montre l espace', async () => {
    m.acces.mockResolvedValue({ jeton: 'jeton', actes: [acte()] })
    const rendu = await page()
    expect(rendu).toContain(fr.espace.titre(1))
    expect(rendu).not.toContain(fr.porte.envoyer)
    expect(liens(rendu)).toContain(`/mon-acte/${ACTE}/acte`)
    const echec = await page('fermeture')
    expect(echec).toContain(fr.porte.fermetureErreur)
  })

  test('la page n est pas indexee, comme tout espace', async () => {
    expect(await generateMetadata()).toEqual({ title: 'Retrouver mon acte | Find my deed' })
  })
})

describe('les chemins qui menent a la porte', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('la page d un lien de dossier refuse propose de retrouver un acte signe', async () => {
    vi.stubEnv('SIGNATURE_PARCOURS_ENABLED', 'true')
    const rendu = await html(await PageLienInvalide())
    expect(rendu).toContain(fr.lienExpire.texte)
    expect(rendu).toContain('href="/mon-acte"')
    expect(rendu).toContain(fr.lienExpire.lien)
  })

  test.each(['', 'false', 'TRUE'])(
    'tant que la signature est fermee (« %s »), cette page n annonce pas la porte',
    async (valeur) => {
      // Aucun acte ne s'est signe : la proposition egarerait le garant d'un
      // dossier en cours, qui cherche seulement un nouveau lien.
      vi.stubEnv('SIGNATURE_PARCOURS_ENABLED', valeur)
      const rendu = await html(await PageLienInvalide())
      expect(rendu).not.toContain(fr.lienExpire.texte)
      expect(rendu).not.toContain('/mon-acte')
    },
  )

  test('dans son suivi, le garant d un acte archive apprend ou le retrouver plus tard', async () => {
    const lu = lecture()
    m.accesActe.mockResolvedValue({
      ...lu,
      dossier: parties.dossier,
      operationEnCours: false,
      d: {
        ...lu.d,
        acte: { ...lu.d.acte, conserver_jusqu_au: '2036-01-01T00:00:00.000Z' },
        demande: { ...lu.d.demande, empreinte_acte: 'a'.repeat(64) },
      },
    })
    m.baux.mockResolvedValue(null)
    const garant = await html(await DetailActe({ id: ACTE, partie: 'garant' }))
    expect(garant).toContain(fr.rappel.texte)
    expect(garant).toContain('href="/mon-acte"')
    // L'agence n'a pas d'acces durable a annoncer : elle garde ses archives.
    const agence = await html(await DetailActe({ id: ACTE, partie: 'agence' }))
    expect(agence).not.toContain(fr.rappel.texte)
    expect(agence).not.toContain('href="/mon-acte"')
  })

  test('tant que l acte n est pas archive, le rappel ne s affiche pas', async () => {
    const lu = lecture()
    m.accesActe.mockResolvedValue({
      ...lu,
      dossier: parties.dossier,
      operationEnCours: false,
      d: {
        ...lu.d,
        acte: { ...lu.d.acte, etape: 'a_valider', conserver_jusqu_au: '2036-01-01T00:00:00.000Z' },
        demande: { ...lu.d.demande, empreinte_acte: 'a'.repeat(64) },
        fichiers: [],
      },
    })
    m.baux.mockResolvedValue(null)
    const garant = await html(await DetailActe({ id: ACTE, partie: 'garant' }))
    expect(garant).not.toContain(fr.rappel.texte)
    expect(garant).not.toContain('href="/mon-acte"')
  })
})
