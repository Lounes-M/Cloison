import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import type * as FormatArchive from '@/lib/signature/archive-format'
import type * as Parcours from '@/lib/signature/parcours'
import { relireZip } from './zip-outils'

// Le dossier de mise en jeu d'un cautionnement (0111) : une archive avec
// l'acte signe et sa preuve tels quels, l'attestation de remise du bail quand
// il y en a une, et un bordereau qui les designe. Seuls l'entrepot et la
// session sont simules : le chiffrement, les PDF et l'archive sont les vrais.
const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  rpc: vi.fn(),
  lire: vi.fn(),
  cles: [] as Buffer[],
  clairs: [] as Buffer[],
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: vi.fn(),
  clientPorteurDeLien: vi.fn(),
}))
vi.mock('@/lib/signature/stockage-actes', () => ({
  stockageActe: async (f: FormatArchive.FichierActe) => ({ lire: () => h.lire(f) }),
  stockageMorceauBail: vi.fn(),
}))
// Les vrais modules, observes : la cle ouverte et les PDF dechiffres sont
// gardes ici pour verifier qu'ils sont effaces une fois l'archive composee.
vi.mock('@/lib/signature/parcours', async (importOriginal) => {
  const reel = await importOriginal<typeof Parcours>()
  return {
    ...reel,
    ouvrirContexteActe: (...args: Parameters<typeof reel.ouvrirContexteActe>) => {
      const ouvert = reel.ouvrirContexteActe(...args)
      h.cles.push(ouvert.cle)
      return ouvert
    },
  }
})
vi.mock('@/lib/signature/archive-format', async (importOriginal) => {
  const reel = await importOriginal<typeof FormatArchive>()
  return {
    ...reel,
    ouvrirFichierActe: (...args: Parameters<typeof reel.ouvrirFichierActe>) => {
      const pdf = reel.ouvrirFichierActe(...args)
      h.clairs.push(pdf)
      return pdf
    },
  }
})

import { empreintePdf, scellerFichierActe } from '@/lib/signature/archive-format'
import { telechargerMiseEnJeu } from '@/lib/signature/mise-en-jeu'

const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const id = randomUUID()
const dossier = randomUUID()
const MAINTENANT = new Date('2027-03-02T08:15:02.000Z')

const pdf = (taille: number) => Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(taille)])
const originaux = { projet: pdf(900), acte: pdf(70000), preuve: pdf(4100) }
type Nature = keyof typeof originaux

let cle: Buffer
let fichiers: FormatArchive.FichierActe[]
let chiffres: Map<string, Buffer>
let acte: Record<string, unknown>
let demande: Record<string, unknown>
let contexteScelle: Record<string, unknown>
let ligne: Record<string, unknown> | null
let suivi: unknown
let journal: unknown
let note: { data: unknown; error: unknown }
let ordre: string[]

const requete = (signal?: AbortSignal) => new Request('https://example.invalid', { signal })
const appels = (nom: string) => h.rpc.mock.calls.filter((appel) => appel[0] === nom)

/** Le texte du bordereau, tel qu'un lecteur de PDF le voit. */
async function texteDe(pdfLu: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const chargement = pdfjs.getDocument({ data: new Uint8Array(pdfLu) })
  const document = await chargement.promise
  let texte = ''
  for (let n = 1; n <= document.numPages; n++) {
    const contenu = await (await document.getPage(n)).getTextContent()
    texte += ` ${contenu.items.map((item) => ('str' in item ? item.str : '')).join(' ')}`
  }
  await chargement.destroy()
  return texte.replace(/\s+/g, ' ')
}

function sceauContexte(contexte: Record<string, unknown>) {
  acte = {
    ...acte,
    cle_scellee: hex(scellerMaitresse(cle)),
    contexte_chiffre: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  h.cles.length = 0
  h.clairs.length = 0
  ordre = []
  cle = randomBytes(32)
  fichiers = (Object.keys(originaux) as Nature[]).map((nature) => ({
    id: randomUUID(),
    acte_id: id,
    nature,
    empreinte: empreintePdf(originaux[nature]),
    taille: originaux[nature].length,
    nonce: hex(randomBytes(12)),
    confirme: true,
  }))
  chiffres = new Map(
    fichiers.map((f) => [f.id, scellerFichierActe(Buffer.from(originaux[f.nature]), cle, f)]),
  )
  acte = {
    id,
    agence_id: randomUUID(),
    modele: MODELE_CAUTIONNEMENT,
    version_conditions: 1,
    etape: 'archive',
    expire_signature: '2026-12-20T13:00:00+00:00',
    conserver_jusqu_au: '2036-12-15T13:00:00+00:00',
    document_fournisseur: null,
    signataire_fournisseur: null,
    operation: null,
    valide_le: '2026-12-15T12:00:00+00:00',
    archive_le: '2026-12-15T13:00:00+00:00',
    bail_attendu: true,
  }
  demande = { id, environnement: 'production', etat: 'done', empreinte_acte: 'a'.repeat(64) }
  contexteScelle = {
    version: 4,
    id,
    dossier,
    prenom: 'Dominique',
    nom: 'Martin',
    email: 'garant@example.invalid',
    telephone: '+33600000000',
    page: 1,
    x: 40,
    y: 40,
    validite: { bailleur: 'physique', couverture: 'aucune', locataire: 'autre' },
    declare_le: '2026-12-15T09:00:00.000Z',
    engagement: { jusqu_au: '2029-08-31' },
    registre: {
      source: 'modele',
      locataire: 'Camille Durand',
      logement: '12 rue des Lilas, 69003 Lyon',
      solidaire: true,
      couvre: 'loyer_charges',
      plafond_cents: 2880000,
      jusqu_au: '2029-08-31',
    },
  }
  sceauContexte(contexteScelle)
  ligne = {
    id,
    modele: MODELE_CAUTIONNEMENT,
    archive_le: '2026-12-15T13:00:00+00:00',
    conserver_jusqu_au: '2036-12-15T13:00:00+00:00',
    environnement: 'production',
    cle_scellee: null,
    contexte_chiffre: null,
    duree: 'determinee',
    jusqu_au: '2029-08-31',
    fin_le: '2028-08-31',
    motif: 'resiliation',
    etat: 'en_cours',
    logement_id: null,
    logement: null,
    colocation_id: null,
    renouvelle: null,
    renouvele_par: null,
    dossier_renouvellement: null,
    evenements: [
      {
        id: randomUUID(),
        nature: 'resiliation',
        effet_le: '2028-08-31',
        recu_le: '2027-01-10',
        saisi_le: '2027-01-11T09:00:00+00:00',
      },
    ],
  }
  suivi = [
    {
      id: randomUUID(),
      empreinte: 'ef'.repeat(32),
      taille: 2516582,
      confirme_le: '2026-12-15T10:00:00.123456+00:00',
      ouvert_le: '2026-12-15T11:30:00+00:00',
      ouvertures: 2,
    },
  ]
  // Tel que la base le rend : des instants a la microseconde, avec leur decalage.
  journal = [
    { action: 'prepare', quand: '2026-12-15T09:00:00.123456+00:00', agence: true, acces: false },
    { action: 'valide', quand: '2026-12-15T12:00:00+00:00', agence: false, acces: false },
    { action: 'archive', quand: '2026-12-15T13:00:00+00:00', agence: false, acces: false },
    { action: 'ouvert', quand: '2027-01-04T18:20:00+00:00', agence: false, acces: true },
    { action: 'mise_en_jeu', quand: '2027-03-02T08:15:01+00:00', agence: true, acces: false },
  ]
  note = { data: true, error: null }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { statut: 'verifiee', nom: 'Agence Témoin' },
    supabase: { rpc: h.rpc },
  })
  h.lire.mockImplementation(async (f: FormatArchive.FichierActe) => {
    ordre.push(`lecture ${f.nature}`)
    const objet = chiffres.get(f.id)
    if (!objet) throw new Error('Archive indisponible')
    return Buffer.from(objet)
  })
  h.rpc.mockImplementation(async (nom: string) => {
    ordre.push(nom)
    if (nom === 'lire_acte_signature') return { data: { acte, demande, fichiers }, error: null }
    if (nom === 'cautionnement_de_l_acte') return { data: ligne, error: null }
    if (nom === 'baux_de_l_acte') return { data: suivi, error: null }
    if (nom === 'journaliser_mise_en_jeu') return note
    if (nom === 'journal_de_l_acte') return { data: journal, error: null }
    return { data: null, error: { message: 'inattendu' } }
  })
})
afterEach(() => {
  cle.fill(0)
  vi.unstubAllEnvs()
})

async function archive(r: Response) {
  expect(r.status).toBe(200)
  const zip = Buffer.from(await r.arrayBuffer())
  const entrees = relireZip(zip)
  return { zip, entrees, noms: entrees.map((e) => e.nom) }
}

test('l archive reunit le bordereau, l acte, sa preuve et l attestation, tels quels', async () => {
  const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
  expect(r.headers.get('content-type')).toBe('application/zip')
  expect(r.headers.get('content-disposition')).toBe(
    `attachment; filename="cloison-mise-en-jeu-${id.slice(0, 8)}.zip"`,
  )
  expect(r.headers.get('cache-control')).toBe('private, no-store')
  expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(r.headers.get('referrer-policy')).toBe('no-referrer')
  const { entrees, noms } = await archive(r)
  expect(noms).toEqual([
    'bordereau.pdf',
    'acte-signe.pdf',
    'preuve-de-signature.pdf',
    'attestation-remise-du-bail.pdf',
  ])
  // Les fichiers signes sortent tels qu'ils ont ete archives : pas un octet de change.
  expect(entrees[1]!.contenu.equals(originaux.acte)).toBe(true)
  expect(entrees[2]!.contenu.equals(originaux.preuve)).toBe(true)
  // Le projet d'acte, lui, n'a rien a faire dans un dossier de mise en jeu.
  expect(entrees.some((e) => e.contenu.equals(originaux.projet))).toBe(false)
  expect(ordre).not.toContain('lecture projet')
  for (const e of entrees) expect(e.contenu.subarray(0, 5).toString()).toBe('%PDF-')

  // Le bordereau designe chaque piece par l'empreinte du fichier qui l'accompagne.
  const bordereau = await texteDe(entrees[0]!.contenu)
  for (const e of entrees.slice(1)) {
    expect(bordereau).toContain(e.nom)
    expect(bordereau).toContain(empreintePdf(e.contenu))
  }
  expect(bordereau).toContain(id)
  expect(bordereau).toContain('Agence Témoin')
  expect(bordereau).toContain('Dominique Martin')
  expect(bordereau).toContain('Camille Durand')
  expect(bordereau).toContain('12 rue des Lilas, 69003 Lyon')
  expect(bordereau).toContain('Caution solidaire')
  expect(bordereau).toContain('Jusqu’au 31 août 2029')
  expect(bordereau).toContain('Notification reçue le 10 janvier 2027, à effet le 31 août 2028')
  expect(bordereau).toContain('le 2 mars 2027 à 09:15 (heure de Paris)')
  // Il rapporte le journal, sa propre ligne comprise.
  expect(bordereau).toContain('Projet d’acte préparé par l’agence')
  expect(bordereau).toContain('Document de l’acte ouvert par la caution, par son accès durable')
  expect(bordereau).toContain('Dossier de mise en jeu exporté par l’agence')
  expect(bordereau).not.toContain('Environnement de test')
  // L'attestation est celle de cet acte.
  const attestation = await texteDe(entrees[3]!.contenu)
  expect(attestation).toContain('ATTESTATION DE REMISE DU BAIL')
  expect(attestation).toContain(id)
  expect(attestation).toContain('ef'.repeat(32))
})

test('tout est lu et verifie avant que l export ne soit note, puis le journal est relu', async () => {
  await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(ordre).toEqual([
    'lire_acte_signature',
    'cautionnement_de_l_acte',
    'lecture acte',
    'lecture preuve',
    'baux_de_l_acte',
    'journaliser_mise_en_jeu',
    'journal_de_l_acte',
  ])
  expect(appels('journaliser_mise_en_jeu')).toEqual([['journaliser_mise_en_jeu', { le_id: id }]])
  expect(appels('journal_de_l_acte')).toEqual([['journal_de_l_acte', { le_id: id }]])
  expect(appels('cautionnement_de_l_acte')).toEqual([['cautionnement_de_l_acte', { le_id: id }]])
})

test('la cle et les fichiers dechiffres sont effaces une fois l archive composee', async () => {
  const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
  expect(h.cles).toHaveLength(1)
  expect(h.cles[0]!.every((o) => o === 0)).toBe(true)
  expect(h.clairs).toHaveLength(2)
  for (const clair of h.clairs) expect(clair.every((o) => o === 0)).toBe(true)
  // L'archive, elle, est une copie : elle se lit encore en entier.
  const { entrees } = await archive(r)
  expect(entrees[1]!.contenu.equals(originaux.acte)).toBe(true)
})

test('memes faits, meme instant : memes octets', async () => {
  const a = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  const b = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(b.zip.equals(a.zip)).toBe(true)
  const plusTard = await archive(
    await telechargerMiseEnJeu(requete(), id, new Date(MAINTENANT.getTime() + 60000)),
  )
  expect(plusTard.zip.equals(a.zip)).toBe(false)
  // Les originaux, eux, ne dependent pas de l'instant.
  expect(plusTard.entrees[1]!.contenu.equals(a.entrees[1]!.contenu)).toBe(true)
})

test('sans bail remis, le dossier se passe de l attestation', async () => {
  suivi = []
  const { entrees, noms } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(noms).toEqual(['bordereau.pdf', 'acte-signe.pdf', 'preuve-de-signature.pdf'])
  const bordereau = await texteDe(entrees[0]!.contenu)
  expect(bordereau).not.toContain('attestation-remise-du-bail.pdf')
  expect(bordereau).toContain('acte-signe.pdf')
})

test('un suivi des baux illisible ne donne pas un dossier incomplet', async () => {
  // Sans cela, l'attestation manquerait et le bordereau laisserait croire qu'aucun bail n'a ete remis.
  const rpc = h.rpc.getMockImplementation()!
  for (const reponse of [
    { data: null, error: { message: 'panne' } },
    { data: null, error: null },
    { data: [{ id: 'pas-un-uuid' }], error: null },
  ]) {
    h.rpc.mockImplementation(async (nom: string) => (nom === 'baux_de_l_acte' ? reponse : rpc(nom)))
    const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
    expect(r.status).toBe(404)
    expect((await r.arrayBuffer()).byteLength).toBe(0)
  }
  expect(appels('journaliser_mise_en_jeu')).toEqual([])
})

test('sans journal, pas de dossier', async () => {
  for (const reponse of [
    { data: false, error: null },
    { data: null, error: null },
    { data: null, error: { message: 'panne' } },
    // Une erreur l'emporte, meme accompagnee d'un « oui ».
    { data: true, error: { message: 'panne' } },
  ]) {
    note = reponse
    const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
    expect(r.status).toBe(404)
    expect((await r.arrayBuffer()).byteLength).toBe(0)
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('content-type')).toBeNull()
  }
  // Le journal n'est pas relu quand l'export n'a pas pu y etre note.
  expect(appels('journal_de_l_acte')).toEqual([])
  for (const clair of h.clairs) expect(clair.every((o) => o === 0)).toBe(true)
  for (const ouverte of h.cles) expect(ouverte.every((o) => o === 0)).toBe(true)
})

test('un journal illisible, inconnu ou trop long ne s imprime pas a moitie', async () => {
  for (const faux of [
    null,
    'journal',
    [{ action: 'paiement', quand: '2027-01-01T00:00:00+00:00', agence: true, acces: false }],
    [{ action: 'prepare', quand: 'hier', agence: true, acces: false }],
    [{ action: 'prepare', quand: '2027-01-01T00:00:00+00:00', agence: true }],
    [
      {
        action: 'prepare',
        quand: '2027-01-01T00:00:00+00:00',
        agence: true,
        acces: false,
        acteur: randomUUID(),
      },
    ],
    Array.from({ length: 301 }, () => ({
      action: 'ouvert',
      quand: '2027-01-01T00:00:00+00:00',
      agence: true,
      acces: false,
    })),
  ]) {
    journal = faux
    expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  }
  const rpc = h.rpc.getMockImplementation()!
  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'journal_de_l_acte' ? { data: null, error: { message: 'panne' } } : rpc(nom),
  )
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
})

test('un journal de trois cents faits tient encore, et le bordereau dit sa borne', async () => {
  journal = Array.from({ length: 300 }, (_, i) => ({
    action: 'ouvert',
    quand: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString().replace('Z', '+00:00'),
    agence: true,
    acces: false,
  }))
  const { entrees } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(await texteDe(entrees[0]!.contenu)).toContain(
    'Seuls les trois cents premiers faits du journal sont rapportés ici.',
  )
})

test('un fichier altere, manquant, echange ou non confirme ne donne rien et ne note rien', async () => {
  const [, a, p] = fichiers.map((f) => f.id) as [string, string, string]
  const intacts = new Map(chiffres)
  const altere = Buffer.from(intacts.get(a)!)
  altere[60] = altere[60]! ^ 1
  for (const etat of [
    // Un octet change dans l'acte chiffre.
    new Map([...intacts, [a, altere]]),
    // La preuve a disparu de l'entrepot.
    new Map([...intacts].filter(([cle]) => cle !== p)),
    // L'acte range a la place de la preuve.
    new Map([...intacts, [p, intacts.get(a)!]]),
  ]) {
    chiffres = etat
    const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
    expect(r.status).toBe(404)
    expect((await r.arrayBuffer()).byteLength).toBe(0)
  }
  chiffres = intacts
  // Un fichier dont le depot n'a pas ete confirme n'est pas une piece.
  const confirmes = fichiers
  fichiers = confirmes.map((f) => (f.nature === 'preuve' ? { ...f, confirme: false } : f))
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  fichiers = confirmes.filter((f) => f.nature !== 'acte')
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  expect(appels('journaliser_mise_en_jeu')).toEqual([])
  for (const clair of h.clairs) expect(clair.every((o) => o === 0)).toBe(true)
  for (const ouverte of h.cles) expect(ouverte.every((o) => o === 0)).toBe(true)
})

test('un acte pas encore archive, sans ligne de registre ou d une autre agence reste introuvable', async () => {
  const archive_ = acte
  acte = { ...archive_, etape: 'en_cours' }
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  acte = { ...archive_, archive_le: null }
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  acte = archive_
  // La base ne rend pas de ligne : acte d'une autre agence, ou cle effacee.
  const inscrite = ligne
  ligne = null
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  // Une ligne qui en designe un autre n'est pas celle de cet acte.
  ligne = { ...inscrite, id: randomUUID() }
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  ligne = inscrite
  const rpc = h.rpc.getMockImplementation()!
  // La base d'avant la 0111, ou une panne du registre.
  for (const erreur of [{ code: 'PGRST202' }, { message: 'panne' }]) {
    h.rpc.mockImplementation(async (nom: string) =>
      nom === 'cautionnement_de_l_acte' ? { data: null, error: erreur } : rpc(nom),
    )
    expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  }
  // L'acte lui-meme, que la base ne rend pas, ou qui en designe un autre.
  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'lire_acte_signature' ? { data: null, error: { message: 'refus' } } : rpc(nom),
  )
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  h.rpc.mockImplementation(rpc)
  expect((await telechargerMiseEnJeu(requete(), randomUUID(), MAINTENANT)).status).toBe(404)
  expect((await telechargerMiseEnJeu(requete(), 'pas-un-uuid', MAINTENANT)).status).toBe(404)
  expect(h.lire).not.toHaveBeenCalled()
  expect(appels('journaliser_mise_en_jeu')).toEqual([])
})

test('seule une agence verifiee et connectee obtient le dossier', async () => {
  for (const session of [
    { etat: 'anonyme' },
    { etat: 'sans_agence' },
    { etat: 'rattache', agence: { statut: 'decouverte', nom: 'Agence Témoin' } },
    { etat: 'rattache', agence: { statut: 'suspendue', nom: 'Agence Témoin' } },
  ]) {
    h.contexte.mockResolvedValue({ ...session, supabase: { rpc: h.rpc } })
    const r = await telechargerMiseEnJeu(requete(), id, MAINTENANT)
    expect(r.status).toBe(404)
    expect((await r.arrayBuffer()).byteLength).toBe(0)
  }
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.lire).not.toHaveBeenCalled()
})

test('une requete abandonnee ne rend ni ne note', async () => {
  const abandon = new AbortController()
  abandon.abort()
  const r = await telechargerMiseEnJeu(requete(abandon.signal), id, MAINTENANT)
  expect(r.status).toBe(404)
  expect(appels('journaliser_mise_en_jeu')).toEqual([])
  for (const ouverte of h.cles) expect(ouverte.every((o) => o === 0)).toBe(true)
})

test('un contexte qui ne s ouvre plus ne donne rien', async () => {
  acte = { ...acte, contexte_chiffre: hex(randomBytes(80)) }
  expect((await telechargerMiseEnJeu(requete(), id, MAINTENANT)).status).toBe(404)
  expect(h.lire).not.toHaveBeenCalled()
  expect(appels('journaliser_mise_en_jeu')).toEqual([])
})

test('un acte de test donne un dossier qui s annonce sans valeur', async () => {
  demande = { ...demande, environnement: 'sandbox' }
  ligne = { ...ligne, environnement: 'sandbox' }
  const { entrees } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(await texteDe(entrees[0]!.contenu)).toContain(
    'Environnement de test : cet acte n’a pas été signé pour de vrai, et ce dossier ne prouve rien.',
  )
})

test('un acte d avant le registre donne son dossier, sans locataire ni logement inventes', async () => {
  const { registre: _registre, ...v3 } = contexteScelle
  sceauContexte({ ...v3, version: 3 })
  const { entrees, noms } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(noms).toHaveLength(4)
  const bordereau = await texteDe(entrees[0]!.contenu)
  expect(bordereau).toContain('Cet acte a été préparé avant que Cloison ne conserve le locataire')
  expect(bordereau).toContain('La durée ci-dessus est celle que l’acte énonce.')
  expect(bordereau).not.toContain('Camille Durand')
  expect(bordereau).toContain('Dominique Martin')
})

test('pour le PDF de l agence, la duree vient du dossier et le bordereau le dit', async () => {
  acte = { ...acte, modele: 'recette-v1' }
  ligne = { ...ligne, modele: 'recette-v1', duree: 'indeterminee', jusqu_au: null }
  sceauContexte({
    ...contexteScelle,
    engagement: null,
    registre: {
      ...(contexteScelle.registre as Record<string, unknown>),
      source: 'saisie',
      jusqu_au: null,
    },
  })
  const { entrees } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  const bordereau = await texteDe(entrees[0]!.contenu)
  expect(bordereau).toContain('Modèle d’acte recette-v1')
  expect(bordereau).toContain('Durée Indéterminée')
  expect(bordereau).toContain('Cloison n’a pas lu cet acte : lui seul fait foi.')
})

test('un nom que le bordereau ne sait pas imprimer ne prive pas l agence de son dossier', async () => {
  sceauContexte({ ...contexteScelle, prenom: 'Lech', nom: 'Wałęsa' })
  const { entrees, noms } = await archive(await telechargerMiseEnJeu(requete(), id, MAINTENANT))
  expect(noms).toHaveLength(4)
  const bordereau = await texteDe(entrees[0]!.contenu)
  expect(bordereau).toContain('Lech Walesa')
  expect(bordereau).toContain('L’acte fait foi.')
})
