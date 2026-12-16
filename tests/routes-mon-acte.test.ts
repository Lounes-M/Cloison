import { randomBytes, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Les adresses de l'espace « mon acte » (0108) : la porte ou le lien arrive,
// et les telechargements sous un acces durable.
const h = vi.hoisted(() => ({
  verifier: vi.fn(),
  actes: vi.fn(),
  jeton: vi.fn(),
  rpc: vi.fn(),
  client: vi.fn(),
  lire: vi.fn(),
  ouvrir: vi.fn(),
  contexte: vi.fn(),
  porteur: vi.fn(),
  bail: vi.fn(),
  bailEntier: vi.fn(),
}))
vi.mock('@/lib/acces/acte', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  verifierAccesActe: h.verifier,
  actesDeMonAcces: h.actes,
  jetonAccesActeDepuisCookies: h.jeton,
  clientPorteurActe: (jeton: string) => {
    h.client(jeton)
    return { rpc: h.rpc }
  },
}))
vi.mock('@/lib/env', () => ({ env: { supabaseJwtSecret: 'secret-fictif-sans-valeur' } }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.porteur,
  clientPorteurDeLien: () => {
    throw new Error('Le lien de dossier ne doit pas servir ici')
  },
}))
vi.mock('@/lib/signature/stockage-actes', () => ({
  // Chaque fichier est scelle a sa place : le stockage rend celui qu'on lui designe.
  stockageActe: async (f: unknown) => ({ lire: () => h.lire(f) }),
}))
vi.mock('@/lib/signature/parcours', () => ({ ouvrirContexteActe: h.ouvrir }))
vi.mock('@/lib/signature/bail', () => ({
  bauxDeLActe: vi.fn(),
  lireBailRemis: h.bail,
  ouvrirBailEntier: h.bailEntier,
}))

import { GET as porte } from '@/app/(porteur)/mon-acte/lien/[jeton]/route'
import { GET as fichier } from '@/app/(porteur)/mon-acte/[id]/[nature]/route'
import { GET as bailRemis } from '@/app/(porteur)/mon-acte/[id]/bail/[bail]/route'
import { empreintePdf, scellerFichierActe } from '@/lib/signature/archive-format'

const id = randomUUID()
const bail = randomUUID()
const pdf = Buffer.from('%PDF-1.7\nOriginal signe fictif\n%%EOF')
const fichierDe = (nature: 'projet' | 'acte' | 'preuve') => ({
  id: randomUUID(),
  acte_id: id,
  nature,
  empreinte: empreintePdf(pdf),
  taille: pdf.length,
  nonce: `\\x${randomBytes(12).toString('hex')}`,
  confirme: true,
})
let cle: Buffer
let fichiers: ReturnType<typeof fichierDe>[]
let etape: string

const dossier = () => ({
  acte: {
    id,
    agence_id: randomUUID(),
    modele: 'recette',
    version_conditions: 1,
    cle_scellee: '\\x00',
    contexte_chiffre: '\\x00',
    etape,
    expire_signature: new Date().toISOString(),
    conserver_jusqu_au: new Date().toISOString(),
    document_fournisseur: null,
    signataire_fournisseur: null,
    operation: null,
  },
  demande: { id, environnement: 'sandbox', etat: 'done', empreinte_acte: empreintePdf(pdf) },
  fichiers,
})

beforeEach(() => {
  vi.resetAllMocks()
  cle = randomBytes(32)
  etape = 'archive'
  fichiers = [fichierDe('projet'), fichierDe('acte'), fichierDe('preuve')]
  h.jeton.mockResolvedValue('jeton-acces')
  h.ouvrir.mockImplementation(() => ({ cle: Buffer.from(cle) }))
  h.lire.mockImplementation(async (f: (typeof fichiers)[number]) => scellerFichierActe(pdf, cle, f))
  h.rpc.mockImplementation(async (nom: string) => ({
    error: null,
    data: nom === 'lire_acte_signature' ? dossier() : true,
  }))
  h.bail.mockResolvedValue({ bail: { id: bail, acte_id: id, confirme_le: 'x' }, morceaux: [] })
  h.bailEntier.mockResolvedValue(Buffer.from(pdf))
})
afterEach(() => cle.fill(0))

describe('la porte du lien', () => {
  const ouvrir = (jeton = 'abc.def.ghi', origine = 'https://cloison.example.invalid') =>
    porte(new NextRequest(`${origine}/mon-acte/lien/${jeton}`), {
      params: Promise.resolve({ jeton }),
    })
  const cookie = (reponse: Response, nom: string) =>
    reponse.headers.getSetCookie().find((c) => c.startsWith(`${nom}=`))

  test('un lien valable pose le cookie de l acces et quitte l adresse du jeton', async () => {
    h.verifier.mockResolvedValue({
      id: randomUUID(),
      langue: 'en',
      expireLe: new Date(Date.now() + 3 * 86400000),
    })
    h.actes.mockResolvedValue([{ id }])
    const reponse = await ouvrir()
    expect(reponse.status).toBe(307)
    // L'adresse d'arrivee ne porte plus le jeton.
    expect(reponse.headers.get('location')).toBe('https://cloison.example.invalid/mon-acte')
    const pose = cookie(reponse, 'cloison_acte')!
    expect(pose).toContain('cloison_acte=abc.def.ghi')
    expect(pose).toContain('Path=/mon-acte')
    expect(pose).toContain('HttpOnly')
    expect(pose).toContain('Secure')
    expect(pose.toLowerCase()).toContain('samesite=lax')
    // Le cookie ne vit pas plus longtemps que le jeton : trois jours, pas sept.
    const duree = Number(pose.match(/Max-Age=(\d+)/)![1])
    expect(duree).toBeGreaterThan(3 * 86400 - 60)
    expect(duree).toBeLessThanOrEqual(3 * 86400)
    // La langue de la demande suit la personne.
    expect(cookie(reponse, 'cloison_langue')).toContain('cloison_langue=en')
    // Le cookie des dossiers n'est ni pose ni touche.
    expect(cookie(reponse, 'cloison_capacite')).toBeUndefined()
    expect(h.actes).toHaveBeenCalledWith('abc.def.ghi')
  })

  test('en local, sans HTTPS, le cookie reste utilisable', async () => {
    h.verifier.mockResolvedValue({
      id: randomUUID(),
      langue: 'fr',
      expireLe: new Date(Date.now() + 86400000),
    })
    h.actes.mockResolvedValue([{ id }])
    const pose = cookie(await ouvrir('abc.def.ghi', 'http://localhost:3000'), 'cloison_acte')!
    expect(pose).not.toContain('Secure')
  })

  test('une signature refusee renvoie a la demande, sans interroger la base', async () => {
    h.verifier.mockResolvedValue(null)
    const reponse = await ouvrir()
    expect(reponse.headers.get('location')).toBe(
      'https://cloison.example.invalid/mon-acte?etat=invalide',
    )
    expect(reponse.headers.getSetCookie()).toEqual([])
    expect(h.actes).not.toHaveBeenCalled()
  })

  test('un acces ferme, perime ou sans acte renvoie a la demande, sans cookie', async () => {
    h.verifier.mockResolvedValue({ id: randomUUID(), langue: 'fr', expireLe: new Date() })
    h.actes.mockResolvedValue(null)
    const reponse = await ouvrir()
    // La meme reponse que pour une signature refusee : la porte ne dit pas pourquoi.
    expect(reponse.headers.get('location')).toBe(
      'https://cloison.example.invalid/mon-acte?etat=invalide',
    )
    expect(reponse.headers.getSetCookie()).toEqual([])
  })
})

describe('les telechargements sous un acces', () => {
  const telecharger = (nature: string, acte: string = id) =>
    fichier(new Request('https://cloison.example.invalid'), {
      params: Promise.resolve({ id: acte, nature }),
    })

  test.each(['acte', 'preuve'])('le fichier %s se telecharge, apres journalisation', async (n) => {
    const reponse = await telecharger(n)
    expect(reponse.status).toBe(200)
    expect(Buffer.from(await reponse.arrayBuffer())).toEqual(pdf)
    expect(reponse.headers.get('cache-control')).toContain('no-store')
    expect(reponse.headers.get('content-disposition')).toBe(
      `attachment; filename="cloison-${n}.pdf"`,
    )
    // Tout passe sous le jeton de l'acces : la base tranche a chaque lecture.
    expect(h.client).toHaveBeenCalledWith('jeton-acces')
    expect(h.rpc.mock.calls.map(([nom]) => nom)).toEqual([
      'lire_acte_signature',
      'journaliser_lecture_acte',
    ])
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.porteur).not.toHaveBeenCalled()
  })

  test('le projet ne se telecharge pas sous un acces durable', async () => {
    const reponse = await telecharger('projet')
    expect(reponse.status).toBe(404)
    expect(await reponse.text()).toBe('')
    // Refuse avant toute lecture : ni base, ni stockage.
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.lire).not.toHaveBeenCalled()
  })

  test('sans jeton d acces, rien ne se lit', async () => {
    h.jeton.mockResolvedValue(null)
    expect((await telecharger('acte')).status).toBe(404)
    expect(h.client).not.toHaveBeenCalled()
    expect(h.lire).not.toHaveBeenCalled()
  })

  test('un acte que la base n ouvre pas a cet acces ne rend aucun octet', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    const reponse = await telecharger('acte')
    expect(reponse.status).toBe(404)
    expect(await reponse.text()).toBe('')
    expect(h.lire).not.toHaveBeenCalled()
  })

  test('un journal qui ne s ecrit pas ne rend aucun octet', async () => {
    h.rpc.mockImplementation(async (nom: string) => ({
      error: null,
      data: nom === 'lire_acte_signature' ? dossier() : false,
    }))
    const reponse = await telecharger('acte')
    expect(reponse.status).toBe(404)
    expect(await reponse.text()).toBe('')
  })

  test.each(['attestation-bail', 'bail', '../acte', ''])(
    'la nature %s n existe pas ici',
    async (nature) => {
      expect((await telecharger(nature)).status).toBe(404)
      expect(h.lire).not.toHaveBeenCalled()
    },
  )

  test('un identifiant qui n en est pas un est refuse', async () => {
    expect((await telecharger('acte', 'tous')).status).toBe(404)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('le bail sous un acces', () => {
  const ouvrirBail = (leBail = bail) =>
    bailRemis(new Request('https://cloison.example.invalid'), {
      params: Promise.resolve({ id, bail: leBail }),
    })

  test('le bail se telecharge, et son ouverture se journalise sous l acces', async () => {
    const reponse = await ouvrirBail()
    expect(reponse.status).toBe(200)
    expect(Buffer.from(await reponse.arrayBuffer())).toEqual(pdf)
    expect(reponse.headers.get('content-disposition')).toBe(
      'attachment; filename="cloison-bail.pdf"',
    )
    expect(h.client).toHaveBeenCalledWith('jeton-acces')
    expect(h.rpc).toHaveBeenCalledWith('journaliser_ouverture_bail', { le_bail: bail })
  })

  test('sans journal, pas de fichier', async () => {
    h.rpc.mockImplementation(async (nom: string) => ({
      error: null,
      data: nom === 'lire_acte_signature' ? dossier() : false,
    }))
    const reponse = await ouvrirBail()
    expect(reponse.status).toBe(404)
    expect(await reponse.text()).toBe('')
  })

  test('le bail d un autre acte ne se lit pas par cette adresse', async () => {
    h.bail.mockResolvedValue({
      bail: { id: bail, acte_id: randomUUID(), confirme_le: 'x' },
      morceaux: [],
    })
    expect((await ouvrirBail()).status).toBe(404)
    expect(h.bailEntier).not.toHaveBeenCalled()
  })

  test('sans jeton d acces, le bail ne se lit pas', async () => {
    h.jeton.mockResolvedValue(null)
    expect((await ouvrirBail()).status).toBe(404)
    expect(h.bail).not.toHaveBeenCalled()
  })
})
