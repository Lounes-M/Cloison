import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  empreinteBail,
  scellerMorceauBail,
  TAILLE_MORCEAU_BAIL,
  type MorceauBail,
} from '@/lib/signature/bail-format'

// Le telechargement du bail et de l'attestation de remise (0107) : ce qui est
// rendu est le fichier remis, verifie en entier, et l'ouverture est journalisee
// avant le premier octet. Sans journal, sans droit ou sans integrite, rien.
const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  rpc: vi.fn(),
  lire: vi.fn(),
  ouvrir: vi.fn(),
  porteur: vi.fn(),
  attestation: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.porteur,
  clientPorteurDeLien: () => ({ rpc: h.rpc }),
}))
vi.mock('@/lib/signature/stockage-actes', () => ({
  stockageActe: async () => ({ lire: async () => Buffer.alloc(0) }),
  stockageMorceauBail: async (acte: string, m: MorceauBail) => ({
    lire: () => h.lire(acte, m),
  }),
}))
vi.mock('@/lib/signature/parcours', () => ({ ouvrirContexteActe: h.ouvrir }))
vi.mock('@/lib/signature/attestation-bail', () => ({ genererAttestationBail: h.attestation }))

import { telechargerAttestationBail, telechargerBail } from '@/lib/signature/lecture'

const id = randomUUID()
const bail = randomUUID()
const dossier = randomUUID()
const entier = randomBytes(TAILLE_MORCEAU_BAIL + 321)
entier.write('%PDF-1.7\n')
const reference = {
  id: bail,
  acte_id: id,
  empreinte: empreinteBail(entier),
  taille: entier.length,
  morceaux: 2,
}
const parts = [entier.subarray(0, TAILLE_MORCEAU_BAIL), entier.subarray(TAILLE_MORCEAU_BAIL)]
const morceaux: MorceauBail[] = parts.map((part, rang) => ({
  id: randomUUID(),
  bail_id: bail,
  rang,
  empreinte: empreinteBail(part),
  taille: part.length,
  nonce: `\\x${randomBytes(12).toString('hex')}`,
  confirme: true,
}))
let cle: Buffer
let cleRendue: Buffer
let chiffres: Map<string, Buffer>
let remis: Record<string, unknown>
let suivi: unknown
let journal: { data: unknown; error: unknown }
let acte: Record<string, unknown>
let contexte: Record<string, unknown>
const requete = () => new Request('https://example.invalid')
const appels = (nom: string) => h.rpc.mock.calls.filter((appel) => appel[0] === nom)

beforeEach(() => {
  vi.resetAllMocks()
  cle = randomBytes(32)
  chiffres = new Map(
    morceaux.map((m, rang) => [m.id, scellerMorceauBail(parts[rang]!, cle, reference, m)]),
  )
  remis = { bail: { ...reference, confirme_le: '2026-12-15T10:00:00+00:00' }, morceaux }
  suivi = [
    {
      id: bail,
      empreinte: reference.empreinte,
      taille: reference.taille,
      confirme_le: '2026-12-15T10:00:00.123456+00:00',
      ouvert_le: '2026-12-15T11:30:00+00:00',
      ouvertures: 2,
    },
  ]
  journal = { data: true, error: null }
  acte = {
    id,
    agence_id: randomUUID(),
    modele: 'recette-v1',
    version_conditions: 1,
    cle_scellee: '\\x00',
    contexte_chiffre: '\\x00',
    etape: 'archive',
    expire_signature: new Date().toISOString(),
    conserver_jusqu_au: new Date().toISOString(),
    document_fournisseur: null,
    signataire_fournisseur: null,
    operation: null,
    valide_le: '2026-12-15T12:00:00+00:00',
    archive_le: '2026-12-15T13:00:00+00:00',
    bail_attendu: true,
  }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { statut: 'verifiee', nom: 'Agence Témoin' },
    supabase: { rpc: h.rpc },
  })
  h.porteur.mockResolvedValue({
    jeton: 'jeton',
    capacite: { partie: 'garant', dossierId: dossier },
  })
  // Un contexte de version 2 : il porte les declarations de l'agence (ADR 0025).
  contexte = {
    version: 2,
    prenom: 'Dominique',
    nom: 'Martin',
    dossier,
    validite: { bailleur: 'societe_familiale', couverture: 'aucune', locataire: 'autre' },
    declare_le: '2026-12-15T09:00:00.000Z',
  }
  h.ouvrir.mockImplementation(() => {
    cleRendue = Buffer.from(cle)
    return { cle: cleRendue, contexte }
  })
  h.lire.mockImplementation(async (_acte: string, m: MorceauBail) =>
    Buffer.from(chiffres.get(m.id)!),
  )
  h.attestation.mockResolvedValue(new TextEncoder().encode('%PDF-1.7 attestation'))
  h.rpc.mockImplementation(async (nom: string) => {
    if (nom === 'journaliser_ouverture_bail') return journal
    if (nom === 'lire_bail_remis') return { data: remis, error: null }
    if (nom === 'baux_de_l_acte') return { data: suivi, error: null }
    return {
      error: null,
      data: {
        acte,
        demande: { id, environnement: 'production', etat: 'done', empreinte_acte: 'a'.repeat(64) },
        fichiers: [],
      },
    }
  })
})
afterEach(() => cle.fill(0))

test.each(['garant', 'agence'] as const)(
  '%s : le bail est rendu a l identique, sans cache, apres journalisation',
  async (partie) => {
    const r = await telechargerBail(requete(), id, bail, partie)
    expect(r.status).toBe(200)
    expect(Buffer.from(await r.arrayBuffer()).equals(entier)).toBe(true)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="cloison-bail.pdf"')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('content-security-policy')).toContain('sandbox')
    expect(appels('journaliser_ouverture_bail')).toEqual([
      ['journaliser_ouverture_bail', { le_bail: bail }],
    ])
    // Les deux morceaux sont lus sous le chemin de cet acte, et la cle est effacee.
    expect(h.lire.mock.calls.map((appel) => [appel[0], appel[1].rang])).toEqual([
      [id, 0],
      [id, 1],
    ])
    expect(cleRendue.every((o) => o === 0)).toBe(true)
  },
)

test('l ouverture est journalisee apres la verification du fichier entier', async () => {
  const ordre: string[] = []
  h.lire.mockImplementation(async (_acte: string, m: MorceauBail) => {
    ordre.push(`lecture ${m.rang}`)
    return Buffer.from(chiffres.get(m.id)!)
  })
  const rpc = h.rpc.getMockImplementation()!
  h.rpc.mockImplementation(async (nom: string, args: unknown) => {
    if (nom === 'journaliser_ouverture_bail') ordre.push('journal')
    return rpc(nom, args)
  })
  expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(200)
  expect(ordre).toEqual(['lecture 0', 'lecture 1', 'journal'])
})

test('sans journal, pas de fichier', async () => {
  for (const reponse of [
    { data: false, error: null },
    { data: null, error: { message: 'panne' } },
  ]) {
    journal = reponse
    const r = await telechargerBail(requete(), id, bail, 'garant')
    expect(r.status).toBe(404)
    expect((await r.arrayBuffer()).byteLength).toBe(0)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
  }
})

test('un morceau altere, manquant ou echange ne rend rien et ne journalise rien', async () => {
  const [a, b] = morceaux.map((m) => m.id) as [string, string]
  const intact = new Map(chiffres)
  const alteration = Buffer.from(intact.get(a)!)
  alteration[50] = alteration[50]! ^ 1
  for (const etat of [
    new Map([
      [a, alteration],
      [b, intact.get(b)!],
    ]),
    new Map([[a, intact.get(a)!]]),
    new Map([
      [a, intact.get(a)!],
      [b, intact.get(a)!],
    ]),
  ]) {
    chiffres = etat
    h.lire.mockImplementation(async (_acte: string, m: MorceauBail) => {
      const objet = chiffres.get(m.id)
      if (!objet) throw new Error('Archive indisponible')
      return Buffer.from(objet)
    })
    expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(404)
  }
  expect(appels('journaliser_ouverture_bail')).toEqual([])
  expect(cleRendue.every((o) => o === 0)).toBe(true)
})

test('un depot en cours, un bail d un autre acte ou un identifiant mal forme ne se lisent pas', async () => {
  remis = { bail: { ...reference, confirme_le: null }, morceaux }
  expect((await telechargerBail(requete(), id, bail, 'agence')).status).toBe(404)
  remis = {
    bail: { ...reference, acte_id: randomUUID(), confirme_le: '2026-12-15T10:00:00+00:00' },
    morceaux,
  }
  expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(404)
  expect(h.lire).not.toHaveBeenCalled()
  expect((await telechargerBail(requete(), id, 'pas-un-uuid', 'garant')).status).toBe(404)
  expect((await telechargerBail(requete(), 'pas-un-uuid', bail, 'garant')).status).toBe(404)
  expect(appels('journaliser_ouverture_bail')).toEqual([])
})

test('ce que la base refuse de rendre reste introuvable', async () => {
  // La base ne rend pas le bail a cette personne : meme reponse que s'il n'existait pas.
  remis = null as unknown as Record<string, unknown>
  expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(404)
  // Le locataire n'a pas d'espace d'acte.
  h.porteur.mockResolvedValue({ jeton: 'j', capacite: { partie: 'locataire', dossierId: dossier } })
  expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(404)
  h.porteur.mockResolvedValue(null)
  expect((await telechargerBail(requete(), id, bail, 'garant')).status).toBe(404)
  // Une agence non verifiee, ou personne.
  h.contexte.mockResolvedValue({ etat: 'rattache', agence: { statut: 'decouverte' } })
  expect((await telechargerBail(requete(), id, bail, 'agence')).status).toBe(404)
  h.contexte.mockResolvedValue({ etat: 'anonyme' })
  expect((await telechargerBail(requete(), id, bail, 'agence')).status).toBe(404)
  expect(h.lire).not.toHaveBeenCalled()
})

test('une requete abandonnee ne rend ni ne journalise', async () => {
  const abandon = new AbortController()
  abandon.abort()
  const r = await telechargerBail(
    new Request('https://example.invalid', { signal: abandon.signal }),
    id,
    bail,
    'garant',
  )
  expect(r.status).toBe(404)
  expect(appels('journaliser_ouverture_bail')).toEqual([])
})

// ---------------------------------------------------------------------------
// L'attestation de remise
// ---------------------------------------------------------------------------

test('l attestation reprend les faits du journal, pour l agence de l acte', async () => {
  const maintenant = new Date('2026-12-16T09:00:00.000Z')
  const r = await telechargerAttestationBail(id, maintenant)
  expect(r.status).toBe(200)
  expect(r.headers.get('content-type')).toBe('application/pdf')
  expect(r.headers.get('cache-control')).toBe('private, no-store')
  expect(r.headers.get('content-disposition')).toBe(
    'attachment; filename="cloison-attestation-bail.pdf"',
  )
  expect(Buffer.from(await r.arrayBuffer()).toString()).toBe('%PDF-1.7 attestation')
  expect(h.attestation).toHaveBeenCalledWith({
    acte: id,
    modele: 'recette-v1',
    agence: 'Agence Témoin',
    caution: 'Dominique Martin',
    environnement: 'production',
    valide_le: '2026-12-15T12:00:00.000Z',
    archive_le: '2026-12-15T13:00:00.000Z',
    declarations: {
      bailleur: 'societe_familiale',
      couverture: 'aucune',
      locataire: 'autre',
      declare_le: '2026-12-15T09:00:00.000Z',
    },
    baux: [
      {
        empreinte: reference.empreinte,
        taille: reference.taille,
        confirme_le: '2026-12-15T10:00:00.123Z',
        ouvert_le: '2026-12-15T11:30:00.000Z',
        ouvertures: 2,
      },
    ],
    etablie_le: '2026-12-16T09:00:00.000Z',
  })
  expect(cleRendue.every((o) => o === 0)).toBe(true)
  // L'attestation ne lit aucun fichier et n'ecrit rien au journal.
  expect(h.lire).not.toHaveBeenCalled()
  expect(appels('journaliser_ouverture_bail')).toEqual([])
})

test('un acte pas encore valide ni signe s atteste avec des dates vides', async () => {
  acte = { ...acte, etape: 'a_valider', valide_le: null, archive_le: undefined }
  expect((await telechargerAttestationBail(id)).status).toBe(200)
  expect(h.attestation.mock.calls[0]![0]).toMatchObject({ valide_le: null, archive_le: null })
})

test('un acte prepare avant les declarations de validite s atteste sans elles', async () => {
  contexte = { version: 1, prenom: 'Dominique', nom: 'Martin', dossier }
  expect((await telechargerAttestationBail(id)).status).toBe(200)
  expect(h.attestation.mock.calls[0]![0]).toMatchObject({ declarations: null })
})

test('sans bail remis, sans la 0107 ou sans droit, pas d attestation', async () => {
  suivi = []
  expect((await telechargerAttestationBail(id)).status).toBe(404)
  suivi = null
  expect((await telechargerAttestationBail(id)).status).toBe(404)
  suivi = [{ id: 'pas-un-uuid' }]
  expect((await telechargerAttestationBail(id)).status).toBe(404)
  h.contexte.mockResolvedValue({ etat: 'anonyme' })
  expect((await telechargerAttestationBail(id)).status).toBe(404)
  expect((await telechargerAttestationBail('pas-un-uuid')).status).toBe(404)
  expect(h.attestation).not.toHaveBeenCalled()
})
