import { beforeEach, expect, test, vi } from 'vitest'

// Les actions de la remise du bail (0107) : ce qu'elles verifient avant de
// toucher a quoi que ce soit, ce qu'elles disent a l'agence et au garant, et
// les courriels qu'elles programment. La base et le chiffrement sont eprouves
// pour de vrai dans `remise-bail.test.ts` et `remise-bail-sql.test.ts`.
const mocks = vi.hoisted(() => ({
  contexte: vi.fn(),
  rpc: vi.fn(),
  dossier: vi.fn(),
  debit: vi.fn(),
  ouvrir: vi.fn(),
  lire: vi.fn(),
  deposer: vi.fn(),
  confirmer: vi.fn(),
  baux: vi.fn(),
  prevenir: vi.fn(),
  revalider: vi.fn(),
  config: vi.fn(),
  porteur: vi.fn(),
  rpcGarant: vi.fn(),
  archiver: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: mocks.contexte }))
vi.mock('@/lib/signature/configuration-parcours', () => ({ configurationParcours: mocks.config }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({ serveur: true }) }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: mocks.debit }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: mocks.porteur,
  clientPorteurDeLien: () => ({ rpc: mocks.rpcGarant }),
}))
vi.mock('@/lib/signature/parcours', () => ({
  ouvrirContexteActe: mocks.ouvrir,
  archiverFichier: mocks.archiver,
}))
vi.mock('@/lib/signature/bail', async (original) => ({
  // Le schema de la reservation reste le vrai : seules les routines sont doublees.
  ...(await original<Record<string, unknown>>()),
  lireBailRemis: mocks.lire,
  deposerMorceau: mocks.deposer,
  confirmerBail: mocks.confirmer,
  bauxDeLActe: mocks.baux,
}))
vi.mock('@/lib/signature/validation-projet', () => ({ verifierProjetActe: async () => {} }))
vi.mock('@/lib/courriels/actes', () => ({ prevenirGarant: mocks.prevenir }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalider }))

import {
  annoncerBail,
  cloreDepotBail,
  deposerMorceauBail,
  reserverDepotBail,
} from '@/lib/signature/actions-bail'
import { reprendreDepotActe, validerActe } from '@/lib/signature/actions'
import { empreintePdf } from '@/lib/signature/archive-format'
import { signature } from '@/lib/content/signature'
import { signature as signatureEn } from '@/lib/content/en/signature'

const acte = '11111111-1111-4111-8111-111111111111'
const bail = '22222222-2222-4222-8222-222222222222'
const dossier = '33333333-3333-4333-8333-333333333333'
const utilisateur = '44444444-4444-4444-8444-444444444444'
const empreinte = 'a'.repeat(64)
const MIO = 1024 * 1024
const t = signature.bail

function lecture(etape = 'a_valider', bailAttendu = false) {
  return {
    acte: {
      id: acte,
      agence_id: '55555555-5555-4555-8555-555555555555',
      modele: 'recette-v1',
      version_conditions: 1,
      cle_scellee: '\\x00',
      contexte_chiffre: '\\x00',
      etape,
      expire_signature: new Date(Date.now() + 86400000).toISOString(),
      conserver_jusqu_au: new Date(Date.now() + 30 * 86400000).toISOString(),
      document_fournisseur: null,
      signataire_fournisseur: null,
      operation: null,
      bail_attendu: bailAttendu,
    },
    demande: { id: acte, environnement: 'sandbox', etat: 'draft', empreinte_acte: empreinte },
    fichiers: [],
  }
}
const reference = (confirmeLe: string | null = null) => ({
  bail: {
    id: bail,
    acte_id: acte,
    empreinte,
    taille: 4 * MIO,
    morceaux: 2,
    confirme_le: confirmeLe,
  },
  morceaux: [],
})
/** Ce que la base repond a l'agence, fonction par fonction. */
let reponses: Record<string, { data: unknown; error: unknown }>
let cle: Buffer

function form(champs: Record<string, string | Blob>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(champs)) f.set(k, v)
  return f
}
const morceau = (octets: Uint8Array | string) => new File([octets as BlobPart], 'morceau')
const pdf = (taille: number) => {
  const octets = new Uint8Array(taille)
  octets.set(new TextEncoder().encode('%PDF-1.7\n'))
  return octets
}

beforeEach(() => {
  vi.clearAllMocks()
  cle = Buffer.alloc(32, 9)
  reponses = {
    lire_acte_signature: { data: lecture(), error: null },
    reserver_bail: {
      data: { id: bail, acte_id: acte, empreinte, taille: 4 * MIO, morceaux: 2, confirmes: [0] },
      error: null,
    },
    annoncer_bail_acte: { data: true, error: null },
  }
  mocks.config.mockReturnValue({ mode: 'sandbox', modele: 'recette', jours: 30 })
  mocks.rpc.mockImplementation(async (nom: string) => reponses[nom] ?? { data: null, error: null })
  mocks.dossier.mockResolvedValue({ data: { reference: 'CLO-RECETTE1' }, error: null })
  mocks.contexte.mockResolvedValue({
    etat: 'rattache',
    utilisateurId: utilisateur,
    agence: { statut: 'verifiee', nom: 'Agence Témoin' },
    supabase: {
      rpc: mocks.rpc,
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.dossier }) }) }),
    },
  })
  mocks.debit.mockResolvedValue(true)
  mocks.ouvrir.mockImplementation(() => ({
    cle,
    contexte: { dossier, email: 'garant@example.invalid', prenom: 'Essai', nom: 'Fictif' },
  }))
  mocks.lire.mockResolvedValue(reference())
  mocks.deposer.mockResolvedValue({})
  mocks.confirmer.mockResolvedValue({ ...reference('2026-12-15T10:00:00Z'), deja: false })
  mocks.baux.mockResolvedValue([])
  mocks.prevenir.mockResolvedValue(true)
})

// ---------------------------------------------------------------------------
// Reserver
// ---------------------------------------------------------------------------

const demande = (plus: Record<string, string> = {}) =>
  form({ acte, empreinte, taille: String(4 * MIO), ...plus })

test('la reservation rend le bail, son decoupage et ce qui est deja depose', async () => {
  expect(await reserverDepotBail(demande())).toEqual({
    ok: true,
    bail,
    morceaux: 2,
    confirmes: [0],
  })
  expect(mocks.rpc).toHaveBeenCalledWith('reserver_bail', {
    le_id: acte,
    l_empreinte: empreinte,
    la_taille: 4 * MIO,
  })
  // Le debit se compte par membre, et dans le plafond commun des depots.
  expect(mocks.debit.mock.calls.map((appel) => appel.slice(1))).toEqual([
    ['depot_dossier', `bail:${utilisateur}`],
    ['depot_global', 'tous-les-depots'],
  ])
})

test('une saisie mal formee ne reserve rien et ne compte pas dans le debit', async () => {
  const mauvaises: Record<string, string>[] = [
    { acte: 'pas-un-uuid' },
    { empreinte: 'A'.repeat(64) },
    { empreinte: 'a'.repeat(63) },
    { taille: '' },
    { taille: '-1' },
    { taille: '1e3' },
    { taille: '4.5' },
    { taille: '0x10' },
  ]
  for (const mauvaise of mauvaises) {
    expect(await reserverDepotBail(demande(mauvaise)), JSON.stringify(mauvaise)).toEqual({
      ok: false,
      message: t.erreur,
    })
  }
  expect(mocks.contexte).not.toHaveBeenCalled()
  expect(mocks.debit).not.toHaveBeenCalled()
  expect(mocks.rpc).not.toHaveBeenCalled()
})

test('un fichier trop gros ou trop petit est refuse avec son motif, avant la base', async () => {
  expect(await reserverDepotBail(demande({ taille: String(20 * MIO + 1) }))).toEqual({
    ok: false,
    message: t.tropGros,
  })
  expect(await reserverDepotBail(demande({ taille: '7' }))).toEqual({
    ok: false,
    message: t.pdfInvalide,
  })
  expect(mocks.contexte).not.toHaveBeenCalled()
})

test('sans agence verifiee, ou sans lire l acte, rien ne se reserve', async () => {
  mocks.contexte.mockResolvedValueOnce({ etat: 'anonyme' })
  expect((await reserverDepotBail(demande())).ok).toBe(false)
  mocks.contexte.mockResolvedValueOnce({
    etat: 'rattache',
    agence: { statut: 'decouverte' },
    supabase: { rpc: mocks.rpc },
  })
  expect((await reserverDepotBail(demande())).ok).toBe(false)
  expect(mocks.rpc).not.toHaveBeenCalled()

  // La base ne rend pas l'acte a ce membre : pas de debit, pas de reservation.
  reponses.lire_acte_signature = { data: null, error: null }
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.erreur })
  expect(mocks.debit).not.toHaveBeenCalled()
  expect(mocks.rpc).not.toHaveBeenCalledWith('reserver_bail', expect.anything())
})

test('le debit epuise, le refus de la base et une base d avant la 0107 ont chacun leur message', async () => {
  mocks.debit.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.limite })
  expect(mocks.rpc).not.toHaveBeenCalledWith('reserver_bail', expect.anything())

  reponses.reserver_bail = { data: null, error: null }
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.refus })

  reponses.reserver_bail = { data: null, error: { code: 'PGRST202' } }
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.indisponible })
})

test('une reservation qui ne designe pas ce fichier ou cet acte est rejetee', async () => {
  reponses.reserver_bail = {
    data: {
      id: bail,
      acte_id: acte,
      empreinte: 'b'.repeat(64),
      taille: 4 * MIO,
      morceaux: 2,
      confirmes: [],
    },
    error: null,
  }
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.erreur })
  reponses.reserver_bail = {
    data: { id: bail, acte_id: bail, empreinte, taille: 4 * MIO, morceaux: 2, confirmes: [] },
    error: null,
  }
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: t.erreur })
})

test('parcours ferme : aucune des actions ne lit ni n ecrit', async () => {
  mocks.config.mockReturnValue(null)
  expect(await reserverDepotBail(demande())).toEqual({ ok: false, message: signature.indisponible })
  expect(
    await deposerMorceauBail(form({ acte, bail, rang: '0', morceau: morceau(pdf(64)) })),
  ).toEqual({ ok: false, message: signature.indisponible })
  expect(await cloreDepotBail(form({ acte, bail }))).toEqual({
    ok: false,
    message: signature.indisponible,
  })
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'oui' }))).toEqual({
    message: signature.indisponible,
  })
  expect(mocks.contexte).not.toHaveBeenCalled()
})

// ---------------------------------------------------------------------------
// Deposer un morceau
// ---------------------------------------------------------------------------

test('un morceau est confie au depot avec la reference lue en base et la cle de l acte', async () => {
  const octets = pdf(1024)
  expect(
    await deposerMorceauBail(form({ acte, bail, rang: '0', morceau: morceau(octets) })),
  ).toEqual({ ok: true, message: '' })
  expect(mocks.deposer).toHaveBeenCalledTimes(1)
  const [, laReference, rang, recu, laCle] = mocks.deposer.mock.calls[0]!
  expect(laReference).toMatchObject({ id: bail, acte_id: acte })
  expect(rang).toBe(0)
  expect(laCle).toBe(cle)
  // Le clair et la cle sont effaces une fois le depot rendu.
  expect((recu as Buffer).every((o) => o === 0)).toBe(true)
  expect(cle.every((o) => o === 0)).toBe(true)
})

test('le premier morceau doit s annoncer comme un PDF, avant toute ecriture', async () => {
  const image = new Uint8Array(1024)
  image.set([0x89, 0x50, 0x4e, 0x47])
  expect(
    await deposerMorceauBail(form({ acte, bail, rang: '0', morceau: morceau(image) })),
  ).toEqual({ ok: false, message: t.pdfInvalide })
  expect(mocks.deposer).not.toHaveBeenCalled()
  expect(mocks.ouvrir).not.toHaveBeenCalled()
  // Les morceaux suivants ne portent pas d'en-tete : ils passent.
  expect(
    (await deposerMorceauBail(form({ acte, bail, rang: '1', morceau: morceau(image) }))).ok,
  ).toBe(true)
})

test('un morceau trop gros, vide, hors rang ou sans fichier est refuse sans rien lire', async () => {
  for (const champs of [
    { acte, bail, rang: '0', morceau: morceau(new Uint8Array(3 * MIO + 1)) },
    { acte, bail, rang: '0', morceau: morceau(new Uint8Array(0)) },
    { acte, bail, rang: '7', morceau: morceau(pdf(64)) },
    { acte, bail, rang: '-1', morceau: morceau(pdf(64)) },
    { acte, bail, rang: '', morceau: morceau(pdf(64)) },
    { acte, bail, rang: '0', morceau: 'du texte' },
    { acte, bail: 'pas-un-uuid', rang: '0', morceau: morceau(pdf(64)) },
  ]) {
    expect(await deposerMorceauBail(form(champs)), String(champs.rang)).toEqual({
      ok: false,
      message: t.erreur,
    })
  }
  expect(mocks.contexte).not.toHaveBeenCalled()
  expect(mocks.deposer).not.toHaveBeenCalled()
})

test('un bail d un autre acte, ou deja confirme, ne recoit plus de morceau', async () => {
  mocks.lire.mockResolvedValueOnce({
    ...reference(),
    bail: { ...reference().bail, acte_id: bail },
  })
  const envoi = () => form({ acte, bail, rang: '0', morceau: morceau(pdf(64)) })
  expect(await deposerMorceauBail(envoi())).toEqual({ ok: false, message: t.erreur })
  mocks.lire.mockResolvedValueOnce(reference('2026-12-15T10:00:00Z'))
  expect(await deposerMorceauBail(envoi())).toEqual({ ok: false, message: t.erreur })
  mocks.lire.mockRejectedValueOnce(new Error('Bail indisponible'))
  expect(await deposerMorceauBail(envoi())).toEqual({ ok: false, message: t.erreur })
  expect(mocks.deposer).not.toHaveBeenCalled()
})

test('un depot qui echoue efface quand meme la cle', async () => {
  mocks.deposer.mockRejectedValueOnce(new Error('Bail invalide'))
  expect(
    await deposerMorceauBail(form({ acte, bail, rang: '0', morceau: morceau(pdf(64)) })),
  ).toEqual({ ok: false, message: t.erreur })
  expect(cle.every((o) => o === 0)).toBe(true)
})

// ---------------------------------------------------------------------------
// Clore
// ---------------------------------------------------------------------------

test('la cloture fait confirmer le bail par le serveur, puis previent le garant', async () => {
  expect(await cloreDepotBail(form({ acte, bail }))).toEqual({ ok: true, message: t.succes })
  const [agence, serveur, lActe, leBail, laCle] = mocks.confirmer.mock.calls[0]!
  expect(agence).toHaveProperty('rpc', mocks.rpc)
  expect(serveur).toEqual({ serveur: true })
  expect([lActe, leBail]).toEqual([acte, bail])
  expect(laCle).toBe(cle)
  expect(mocks.prevenir.mock.calls[0]![1]).toEqual({
    acte,
    dossier,
    email: 'garant@example.invalid',
    nature: 'bailAvantValidation',
    bail,
    reference: 'CLO-RECETTE1',
  })
  expect(mocks.revalider).toHaveBeenCalledWith(`/espace/actes/${acte}`)
  expect(cle.every((o) => o === 0)).toBe(true)
})

test('hors du temps de la validation, le courriel ne parle que du bail', async () => {
  // Avant le depot du projet, il n'y a encore rien a relire ; apres la
  // validation, il n'y a plus rien a valider.
  for (const etape of ['preparation', 'valide', 'en_cours']) {
    mocks.prevenir.mockClear()
    reponses.lire_acte_signature = { data: lecture(etape), error: null }
    // Trois mois apres, le dossier est purge : le courriel part sans reference.
    mocks.dossier.mockResolvedValueOnce({ data: null, error: null })
    expect((await cloreDepotBail(form({ acte, bail }))).ok).toBe(true)
    expect(mocks.prevenir.mock.calls[0]![1]).toEqual({
      acte,
      dossier,
      email: 'garant@example.invalid',
      nature: 'bailRemis',
      bail,
    })
  }
})

test('une fois l acte signe, le courriel dit par ou revenir si le lien s est eteint', async () => {
  // Le lien du garant meurt avec le dossier, l'acte reste conserve : un bail
  // remis apres la signature peut arriver quand ce lien ne s'ouvre plus (0108).
  reponses.lire_acte_signature = { data: lecture('archive'), error: null }
  mocks.dossier.mockResolvedValueOnce({ data: null, error: null })
  expect((await cloreDepotBail(form({ acte, bail }))).ok).toBe(true)
  expect(mocks.prevenir.mock.calls[0]![1]).toEqual({
    acte,
    dossier,
    email: 'garant@example.invalid',
    nature: 'bailApresSignature',
    bail,
  })
})

test('un courriel qui ne se programme pas est dit a l agence, le bail reste remis', async () => {
  mocks.prevenir.mockResolvedValue(false)
  expect(await cloreDepotBail(form({ acte, bail }))).toEqual({
    ok: true,
    message: t.succesSansCourriel,
  })
})

test('un bail que le serveur ne confirme pas n envoie aucun courriel', async () => {
  mocks.confirmer.mockRejectedValueOnce(new Error('Bail invalide'))
  expect(await cloreDepotBail(form({ acte, bail }))).toEqual({ ok: false, message: t.erreur })
  expect(mocks.prevenir).not.toHaveBeenCalled()
  expect(mocks.revalider).not.toHaveBeenCalled()
  expect(cle.every((o) => o === 0)).toBe(true)
})

// ---------------------------------------------------------------------------
// Annoncer ou renoncer
// ---------------------------------------------------------------------------

test('l agence annonce le bail : la base le note, aucun courriel', async () => {
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'oui' }))).toEqual({
    message: t.annonce,
  })
  expect(mocks.rpc).toHaveBeenCalledWith('annoncer_bail_acte', { le_id: acte, attendu: true })
  expect(mocks.prevenir).not.toHaveBeenCalled()
})

test('l agence renonce alors que le projet attend : le garant apprend qu il est pret', async () => {
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'non' }))).toEqual({
    message: t.renonce,
  })
  expect(mocks.rpc).toHaveBeenCalledWith('annoncer_bail_acte', { le_id: acte, attendu: false })
  expect(mocks.prevenir.mock.calls[0]![1]).toEqual({
    acte,
    dossier,
    email: 'garant@example.invalid',
    nature: 'pret',
  })
  expect(cle.every((o) => o === 0)).toBe(true)
})

test('renoncer ne previent pas un garant deja servi, ni un projet pas encore depose', async () => {
  // Un bail est deja remis : son courriel a tout dit.
  mocks.baux.mockResolvedValueOnce([{ id: bail }])
  await annoncerBail({ message: '' }, form({ acte, attendu: 'non' }))
  expect(mocks.prevenir).not.toHaveBeenCalled()
  // Le projet n'est pas encore archive : la reprise du depot previendra.
  reponses.lire_acte_signature = { data: lecture('preparation'), error: null }
  await annoncerBail({ message: '' }, form({ acte, attendu: 'non' }))
  expect(mocks.prevenir).not.toHaveBeenCalled()
})

test('une annonce refusee, mal formee ou sur une base d avant la 0107 le dit', async () => {
  reponses.annoncer_bail_acte = { data: false, error: null }
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'oui' }))).toEqual({
    message: signature.erreur,
  })
  reponses.annoncer_bail_acte = { data: null, error: { code: 'PGRST202' } }
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'oui' }))).toEqual({
    message: t.indisponible,
  })
  mocks.rpc.mockClear()
  expect(await annoncerBail({ message: '' }, form({ acte, attendu: 'peut-etre' }))).toEqual({
    message: signature.erreur,
  })
  expect(mocks.rpc).not.toHaveBeenCalled()
})

// ---------------------------------------------------------------------------
// Le garant valide, l'agence reprend son depot
// ---------------------------------------------------------------------------

function validation(decision = 'accepter') {
  return form({ acte, dossier, empreinte, decision, accord: 'on' })
}
function garantConnecte(etape = 'a_valider', bailAttendu = false) {
  mocks.porteur.mockResolvedValue({
    jeton: 'jeton',
    capacite: { partie: 'garant', dossierId: dossier },
  })
  mocks.rpcGarant.mockImplementation(async (nom: string) =>
    nom === 'lire_acte_signature'
      ? { data: lecture(etape, bailAttendu), error: null }
      : { data: true, error: null },
  )
}

test('le garant qui n a pas ouvert le bail apprend pourquoi il ne peut pas valider', async () => {
  garantConnecte()
  mocks.baux.mockResolvedValueOnce([{ id: bail, ouvert_le: null }])
  expect(await validerActe({ message: '' }, validation())).toEqual({ message: t.aOuvrir })
  expect(mocks.rpcGarant).not.toHaveBeenCalledWith('valider_acte_signature', expect.anything())
})

test('le garant dont le bail est annonce mais pas encore depose apprend qu il doit l attendre', async () => {
  garantConnecte('a_valider', true)
  mocks.baux.mockResolvedValueOnce([])
  expect(await validerActe({ message: '' }, validation())).toEqual({ message: t.attenduGarant })
  expect(mocks.rpcGarant).not.toHaveBeenCalledWith('valider_acte_signature', expect.anything())
})

test('bail ouvert, ou aucun bail attendu : la validation part a la base', async () => {
  garantConnecte()
  mocks.baux.mockResolvedValueOnce([{ id: bail, ouvert_le: '2026-12-15T10:00:00Z' }])
  expect(await validerActe({ message: '' }, validation())).toEqual({ message: signature.valide })
  mocks.baux.mockResolvedValueOnce([])
  expect(await validerActe({ message: '' }, validation())).toEqual({ message: signature.valide })
  // Une base d'avant la 0107 ne sait rien du bail : la validation ne s'en mele pas.
  mocks.baux.mockResolvedValueOnce(null)
  expect(await validerActe({ message: '' }, validation())).toEqual({ message: signature.valide })
  expect(
    mocks.rpcGarant.mock.calls.filter((appel) => appel[0] === 'valider_acte_signature'),
  ).toHaveLength(3)
})

test('refuser le projet ne demande jamais d avoir ouvert le bail', async () => {
  garantConnecte('a_valider', true)
  expect(await validerActe({ message: '' }, validation('refuser'))).toEqual({
    message: signature.refuse,
  })
  expect(mocks.baux).not.toHaveBeenCalled()
  expect(mocks.rpcGarant).toHaveBeenCalledWith('valider_acte_signature', {
    le_id: acte,
    empreinte,
    accepter: false,
  })
})

test('la reprise du depot du projet previent le garant, sauf bail annonce', async () => {
  const projet = Buffer.from('%PDF-1.7 projet de recette')
  const reprise = () => form({ acte, pdf: new File([projet], 'projet.pdf') })
  const lu = lecture('preparation')
  lu.demande.empreinte_acte = empreintePdf(projet)
  reponses.lire_acte_signature = { data: lu, error: null }
  expect(await reprendreDepotActe({ message: '' }, reprise())).toEqual({
    message: signature.succes,
    id: acte,
  })
  expect(mocks.archiver).toHaveBeenCalledTimes(1)
  expect(mocks.prevenir.mock.calls[0]![1]).toEqual({
    acte,
    dossier,
    email: 'garant@example.invalid',
    nature: 'pret',
  })

  // Bail annonce et pas encore la : c'est l'avis de sa remise qui previendra.
  mocks.prevenir.mockClear()
  const attendu = lecture('preparation', true)
  attendu.demande.empreinte_acte = empreintePdf(projet)
  reponses.lire_acte_signature = { data: attendu, error: null }
  mocks.baux.mockResolvedValue([])
  expect((await reprendreDepotActe({ message: '' }, reprise())).id).toBe(acte)
  expect(mocks.prevenir).not.toHaveBeenCalled()

  // Bail annonce et deja remis : sans cet avis, le garant ne saurait jamais
  // que le projet est pret. Dans le doute sur les baux, l'avis part aussi.
  for (const baux of [[{ id: bail, ouvert_le: null }], null]) {
    mocks.prevenir.mockClear()
    mocks.baux.mockResolvedValue(baux)
    expect((await reprendreDepotActe({ message: '' }, reprise())).id).toBe(acte)
    expect(mocks.prevenir.mock.calls[0]![1]).toMatchObject({ acte, nature: 'pret' })
  }
})

test('les messages existent aussi en anglais', () => {
  // Les actions choisissent leurs textes par langue : chaque cle rendue ici
  // doit exister dans les deux.
  for (const cle of [
    'erreur',
    'refus',
    'limite',
    'indisponible',
    'tropGros',
    'pdfInvalide',
    'succes',
    'succesSansCourriel',
    'annonce',
    'renonce',
    'aOuvrir',
    'attenduGarant',
  ] as const) {
    expect(typeof signatureEn.bail[cle]).toBe('string')
    expect(signatureEn.bail[cle]).not.toBe(t[cle])
  }
})
