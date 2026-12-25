import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire, refus } from './base'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { archiverFichier, type BaseActes } from '@/lib/signature/parcours'
import { empreintePdf, type FichierActe } from '@/lib/signature/archive-format'

// L'acces durable du garant a son acte (0108) vu de la base : ce que le
// serveur indexe, ce qu'une adresse ouvre, ce que le role `porteur_acte` lit,
// et surtout ce qu'il ne lit pas.
let db: PGlite, dossier: string, membre: string, id: string, cle: Buffer
let objets: Map<string, Buffer>
const pdf = Buffer.from('%PDF-1.7\nProjet de recette fictif\n%%EOF')
const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const signal = () => AbortSignal.timeout(15000)
const sha = (graine: string) => createHash('sha256').update(graine).digest('hex')
const CLE_A = 'a'.repeat(16)
const CLE_B = 'b'.repeat(16)
/** L'empreinte d'une adresse sous une cle d'index, telle que le serveur la calcule. */
const empreinte = (adresse: string, cleIndex = CLE_A) => `${cleIndex}:${sha(adresse)}`
const GARANT = empreinte('garant@example.invalid')

async function rpc(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (
    await db.query<{ r: unknown }>(
      `select ${nom}(${noms}) r`,
      Object.values(args).map((v) =>
        typeof v === 'string' && v.startsWith('\\x') ? Buffer.from(v.slice(2), 'hex') : v,
      ),
    )
  ).rows[0]!.r
}
const serveur = {
  rpc: async (n: string, a: Record<string, unknown>) => ({ data: await rpc(n, a), error: null }),
} as unknown as BaseActes
const stockage = async (f: FichierActe) => ({
  deposer: async (b: Buffer) => {
    objets.set(f.id, Buffer.from(b))
    await db.exec('reset role')
    await db.query(
      "insert into storage.objects(bucket_id,name) values('actes',$1) on conflict do nothing",
      [`${f.acte_id}/${f.id}`],
    )
    await devenir(db, 'serveur')
    return true
  },
  lire: async () => Buffer.from(objets.get(f.id)!),
})

const agence = () => devenir(db, 'authenticated', membre)
const garant = () => devenirPorteur(db, dossier, 'garant')

/** Le porteur d'un acces durable : le role, et le seul claim que le jeton porte. */
async function porteur(acces: unknown, autres: Record<string, unknown> = {}) {
  await redevenirProprietaire(db)
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role: 'porteur_acte', acces_acte: acces, ...autres }),
  ])
  await db.exec('set role porteur_acte')
}

async function preparerActe(acte: string, leDossier: string, leMembre: string) {
  await devenir(db, 'authenticated', leMembre)
  const contexte = {
    version: 1,
    id: acte,
    dossier: leDossier,
    prenom: 'Essai',
    nom: 'Fictif',
    email: 'garant@example.invalid',
    telephone: '+33600000000',
    page: 1,
    x: 0,
    y: 0,
  }
  expect(
    await rpc('preparer_acte_signature', {
      le_id: acte,
      le_dossier: leDossier,
      le_mode: 'production',
      le_modele: 'recette-v1',
      la_version: 1,
      empreinte: empreintePdf(pdf),
      cle: hex(scellerMaitresse(cle)),
      contexte: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
      expiration: new Date(Date.now() + 2 * 86400000).toISOString(),
      conservation: new Date(Date.now() + 365 * 86400000).toISOString(),
    }),
  ).toBe(acte)
  await devenir(db, 'serveur')
  await archiverFichier(serveur, acte, 'projet', pdf, cle, signal(), stockage)
}

/** L'acte passe a l'etat archive, comme apres la signature et la publication. */
async function archiver(acte = id, leDossier = dossier) {
  await redevenirProprietaire(db)
  await db.query(
    "update actes_signature set etape='archive',valide_le=now(),archive_le=now() where id=$1",
    [acte],
  )
  await db.query("update dossiers set statut='signe' where id=$1", [leDossier])
}

/** Archive l'acte et inscrit l'empreinte de l'adresse du garant. */
async function archiverEtIndexer(acte = id, leDossier = dossier, lEmpreinte = GARANT) {
  await archiver(acte, leDossier)
  await devenir(db, 'serveur')
  expect(await rpc('indexer_garant_acte', { le_id: acte, l_empreinte: lEmpreinte })).toBe(true)
}

const ouvrir = async (empreintes: unknown = [GARANT], langue: unknown = 'fr') => {
  await devenir(db, 'serveur')
  return rpc('ouvrir_acces_acte', { les_empreintes: empreintes, la_langue: langue }) as Promise<
    string | null
  >
}

type Acces = { id: string; acte_id: string; expire_le: Date; cree_le: Date }
async function acces() {
  await redevenirProprietaire(db)
  return (await db.query<Acces>('select * from acces_actes order by cree_le, acte_id')).rows
}
async function journal() {
  await redevenirProprietaire(db)
  return (
    await db.query<{
      action: string
      acte_id: string
      acteur: string | null
      acces_id: string | null
      bail_id: string | null
    }>('select action,acte_id,acteur,acces_id,bail_id from journal_signatures order by id')
  ).rows
}

/** Un second dossier transmis de la meme agence, avec son engagement et son acte. */
async function secondActe(courriel = 'garant@example.invalid') {
  await redevenirProprietaire(db)
  const d = randomUUID()
  const a = randomUUID()
  await db.query(
    `insert into dossiers(id,agence_id,email_locataire,loyer_cents)
     select $1,agence_id,'autre@example.invalid',90000 from dossiers where id=$2`,
    [d, dossier],
  )
  await db.query(
    "insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le) values($1,'loyer',100000,'2030-01-01',true,'Fictif','Essai',$2,now())",
    [d, 'Mention personnelle de recette uniquement, sans engagement reel.'],
  )
  await db.query("update dossiers set statut='transmis',email_garant=$2 where id=$1", [d, courriel])
  await preparerActe(a, d, membre)
  return { dossier: d, acte: a }
}

/**
 * Le refus d'une requete jouee sous un role, sans condamner la transaction du
 * test : une erreur Postgres l'interrompt, le point de reprise la rend.
 */
async function refusSous(role: string, sql: string) {
  await redevenirProprietaire(db)
  await db.exec('savepoint essai')
  try {
    await db.exec(`set role ${role}`)
    return await refus(db, sql)
  } finally {
    await db.exec('rollback to savepoint essai')
  }
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  await db.exec('begin')
  await db.exec(
    readFileSync('supabase/essais/lecture-ocr.sql', 'utf8').split(
      'set local role authenticated;',
    )[0]!,
  )
  const r = (
    await db.query<{ d: string; u: string }>(
      "select current_setting('cloison.ocr_dossier') d,current_setting('cloison.ocr_membre') u",
    )
  ).rows[0]!
  dossier = r.d
  membre = r.u
  id = randomUUID()
  cle = randomBytes(32)
  objets = new Map()
  await db.exec(
    "update agences set siren='123456789',carte_pro='CPI recette'; update agences set statut='verifiee',verifiee_le=now()",
  )
  await db.query(
    "insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le) values($1,'loyer',100000,'2030-01-01',true,'Fictif','Essai',$2,now())",
    [dossier, 'Mention personnelle de recette uniquement, sans engagement reel.'],
  )
  await db.query(
    "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
    [dossier],
  )
  await preparerActe(id, dossier, membre)
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
  cle.fill(0)
  vi.unstubAllEnvs()
})

describe('l index des adresses de garants', () => {
  test('un acte archive attend son empreinte, puis ne l attend plus', async () => {
    await devenir(db, 'serveur')
    // Tant que l'acte n'est pas archive, il n'y a rien a indexer.
    expect((await db.query('select actes_a_indexer($1)', [CLE_A])).rows).toEqual([])
    expect(await rpc('indexer_garant_acte', { le_id: id, l_empreinte: GARANT })).toBe(false)
    await archiver()
    await devenir(db, 'serveur')
    expect((await db.query('select actes_a_indexer($1) id', [CLE_A])).rows).toEqual([{ id }])
    expect(await rpc('indexer_garant_acte', { le_id: id, l_empreinte: GARANT })).toBe(true)
    expect((await db.query('select actes_a_indexer($1)', [CLE_A])).rows).toEqual([])
    await redevenirProprietaire(db)
    expect((await db.query('select acte_id,empreinte from empreintes_garants')).rows).toEqual([
      { acte_id: id, empreinte: GARANT },
    ])
  })

  test('apres une rotation, l empreinte d une autre cle est a refaire et se remplace', async () => {
    await archiverEtIndexer()
    // La cle courante a change : l'acte revient dans la file.
    expect((await db.query('select actes_a_indexer($1) id', [CLE_B])).rows).toEqual([{ id }])
    const nouvelle = empreinte('garant@example.invalid', CLE_B)
    expect(await rpc('indexer_garant_acte', { le_id: id, l_empreinte: nouvelle })).toBe(true)
    expect((await db.query('select actes_a_indexer($1)', [CLE_B])).rows).toEqual([])
    await redevenirProprietaire(db)
    // Une seule ligne par acte : l'ancienne empreinte ne survit pas.
    expect((await db.query('select empreinte from empreintes_garants')).rows).toEqual([
      { empreinte: nouvelle },
    ])
  })

  test.each([
    ['sans identifiant de cle', sha('x')],
    ['en majuscules', `${CLE_A}:${'A'.repeat(64)}`],
    ['trop courte', `${CLE_A}:${'a'.repeat(63)}`],
    ['une adresse en clair', 'garant@example.invalid'],
    ['absente', null],
  ])('une empreinte %s ne s inscrit pas', async (_, valeur) => {
    await archiver()
    await devenir(db, 'serveur')
    expect(await rpc('indexer_garant_acte', { le_id: id, l_empreinte: valeur })).toBe(false)
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from empreintes_garants')).rows).toHaveLength(0)
  })

  test('une cle d index mal formee ne designe aucun acte', async () => {
    await archiver()
    await devenir(db, 'serveur')
    for (const cleIndex of ['', 'abc', 'A'.repeat(16), `${CLE_A}0`])
      expect((await db.query('select actes_a_indexer($1)', [cleIndex])).rows).toEqual([])
  })

  test('un acte inconnu, ou arrive au terme de sa conservation, ne s indexe pas', async () => {
    await archiver()
    await devenir(db, 'serveur')
    expect(await rpc('indexer_garant_acte', { le_id: randomUUID(), l_empreinte: GARANT })).toBe(
      false,
    )
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set conserver_jusqu_au=clock_timestamp()-interval '1 second',expire_signature=clock_timestamp()-interval '2 seconds' where id=$1",
      [id],
    )
    await devenir(db, 'serveur')
    expect((await db.query('select actes_a_indexer($1)', [CLE_A])).rows).toEqual([])
    expect(await rpc('indexer_garant_acte', { le_id: id, l_empreinte: GARANT })).toBe(false)
  })
})

describe('l ouverture d un acces', () => {
  test('l adresse d un garant ouvre sept jours sur son acte, et le fait se journalise', async () => {
    await archiverEtIndexer()
    const avant = Date.now()
    const ouvert = (await ouvrir())!
    expect(ouvert).toMatch(/^[0-9a-f-]{36}$/)
    const lignes = await acces()
    expect(lignes).toMatchObject([{ id: ouvert, acte_id: id }])
    const duree = lignes[0]!.expire_le.getTime() - avant
    expect(duree).toBeGreaterThan(7 * 86400000 - 60000)
    expect(duree).toBeLessThan(7 * 86400000 + 60000)
    expect((await journal()).at(-1)).toEqual({
      action: 'acces_emis',
      acte_id: id,
      acteur: null,
      acces_id: ouvert,
      bail_id: null,
    })
    // L'intention d'envoyer le lien nait avec l'acces, dans la langue de la page.
    expect((await db.query('select id,langue,expire_le from livraisons_acces_actes')).rows).toEqual(
      [{ id: ouvert, langue: 'fr', expire_le: lignes[0]!.expire_le }],
    )
  })

  test('une adresse inconnue n ouvre rien et n ecrit rien', async () => {
    await archiverEtIndexer()
    expect(await ouvrir([empreinte('inconnu@example.invalid')])).toBeNull()
    expect(await acces()).toEqual([])
    expect((await journal()).some((l) => l.action === 'acces_emis')).toBe(false)
    expect((await db.query('select 1 from livraisons_acces_actes')).rows).toHaveLength(0)
  })

  test.each([
    ['aucune empreinte', []],
    ['une liste absente', null],
    ['sept empreintes', Array.from({ length: 7 }, () => GARANT)],
    ['une empreinte mal formee', [GARANT, 'abc']],
    ['une empreinte absente', [GARANT, null]],
    ['une adresse en clair', ['garant@example.invalid']],
  ])('%s : la demande est refusee sans rien ouvrir', async (_, empreintes) => {
    await archiverEtIndexer()
    expect(await ouvrir(empreintes)).toBeNull()
    expect(await acces()).toEqual([])
  })

  test.each([['de'], [''], [null], ['FR']])('la langue %s est refusee', async (langue) => {
    await archiverEtIndexer()
    expect(await ouvrir([GARANT], langue)).toBeNull()
    expect(await acces()).toEqual([])
  })

  test('pendant une rotation, l empreinte de l ancienne cle retrouve encore l acte', async () => {
    await archiverEtIndexer()
    // Le serveur presente une empreinte par cle du trousseau : la nouvelle ne
    // correspond a rien, l'ancienne suffit.
    const ouvert = await ouvrir([empreinte('garant@example.invalid', CLE_B), GARANT])
    expect(ouvert).not.toBeNull()
    expect(await acces()).toMatchObject([{ id: ouvert, acte_id: id }])
  })

  test('un acces couvre tous les actes archives de l adresse, et aucun autre', async () => {
    await archiverEtIndexer()
    const second = await secondActe()
    await archiverEtIndexer(second.acte, second.dossier)
    const tiers = await secondActe('tiers@example.invalid')
    await archiverEtIndexer(tiers.acte, tiers.dossier, empreinte('tiers@example.invalid'))
    const ouvert = (await ouvrir())!
    const couverts = (await acces()).filter((l) => l.id === ouvert).map((l) => l.acte_id)
    expect(couverts.sort()).toEqual([id, second.acte].sort())
    // Un journal par acte couvert, tous pour le meme acces.
    expect(
      (await journal())
        .filter((l) => l.action === 'acces_emis')
        .map((l) => l.acte_id)
        .sort(),
    ).toEqual([id, second.acte].sort())
  })

  test('un acte non archive n est jamais couvert, meme si une empreinte le designait', async () => {
    // L'empreinte est posee de force : la fonction d'indexation l'aurait refusee.
    await redevenirProprietaire(db)
    await db.query('insert into empreintes_garants(acte_id,empreinte) values($1,$2)', [id, GARANT])
    expect(await ouvrir()).toBeNull()
    expect(await acces()).toEqual([])
  })

  test('l acces ne dure jamais plus que la conservation de l acte', async () => {
    await archiverEtIndexer()
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set conserver_jusqu_au=clock_timestamp()+interval '2 days' where id=$1",
      [id],
    )
    const ouvert = await ouvrir()
    expect(ouvert).not.toBeNull()
    const [ligne] = await acces()
    const reste = ligne!.expire_le.getTime() - Date.now()
    expect(reste).toBeGreaterThan(2 * 86400000 - 60000)
    expect(reste).toBeLessThanOrEqual(2 * 86400000)
  })

  test('trois liens par jour pour une meme adresse, pas un de plus', async () => {
    await archiverEtIndexer()
    const ouverts = [await ouvrir(), await ouvrir(), await ouvrir()]
    expect(new Set(ouverts).size).toBe(3)
    expect(ouverts.every((a) => typeof a === 'string')).toBe(true)
    // Le quatrieme ne s'ouvre pas, et rien ne s'ecrit : ni acces, ni journal, ni envoi.
    expect(await ouvrir()).toBeNull()
    expect(await acces()).toHaveLength(3)
    expect((await journal()).filter((l) => l.action === 'acces_emis')).toHaveLength(3)
    expect((await db.query('select 1 from livraisons_acces_actes')).rows).toHaveLength(3)
    // Le plafond se compte sur vingt-quatre heures glissantes.
    await db.query("update acces_actes set cree_le=cree_le-interval '25 hours' where id=$1", [
      ouverts[0],
    ])
    expect(await ouvrir()).not.toBeNull()
    expect(await ouvrir()).toBeNull()
  })

  test('le plafond d une adresse ne retient pas celle d un autre garant', async () => {
    await archiverEtIndexer()
    const tiers = await secondActe('tiers@example.invalid')
    const autre = empreinte('tiers@example.invalid')
    await archiverEtIndexer(tiers.acte, tiers.dossier, autre)
    for (let i = 0; i < 3; i++) expect(await ouvrir()).not.toBeNull()
    expect(await ouvrir()).toBeNull()
    expect(await ouvrir([autre])).not.toBeNull()
  })

  test('une nouvelle demande efface les acces et les intentions perimes', async () => {
    await archiverEtIndexer()
    const ancien = (await ouvrir())!
    await redevenirProprietaire(db)
    await db.query(
      "update acces_actes set expire_le=clock_timestamp()-interval '1 second',cree_le=cree_le-interval '8 days' where id=$1",
      [ancien],
    )
    await db.query(
      "update livraisons_acces_actes set expire_le=clock_timestamp()-interval '1 second' where id=$1",
      [ancien],
    )
    // Meme une demande qui n'ouvre rien fait le menage.
    expect(await ouvrir([empreinte('inconnu@example.invalid')])).toBeNull()
    expect(await acces()).toEqual([])
    expect((await db.query('select 1 from livraisons_acces_actes')).rows).toHaveLength(0)
  })
})

describe('ce que le porteur d un acces lit', () => {
  test('ses actes, avec ce qu il faut pour les presenter', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    await porteur(ouvert)
    const actes = (await rpc('actes_de_mon_acces')) as Record<string, unknown>[]
    expect(actes).toHaveLength(1)
    expect(actes[0]).toEqual({
      id,
      modele: 'recette-v1',
      agence: expect.any(String),
      archive_le: expect.any(String),
      conserver_jusqu_au: expect.any(String),
      environnement: 'production',
      expire_le: expect.any(String),
    })
    // Aucune cle ni aucun contexte dans cette liste : elle ne sert qu'a presenter.
    expect(JSON.stringify(actes)).not.toContain('cle_scellee')
    expect(JSON.stringify(actes)).not.toContain('contexte')
  })

  test('l acte se lit, et chaque ouverture designe l acces dans le journal', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    await porteur(ouvert)
    const lu = (await rpc('lire_acte_signature', { le_id: id })) as { acte: { id: string } }
    expect(lu.acte.id).toBe(id)
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(true)
    expect((await journal()).at(-1)).toEqual({
      action: 'ouvert',
      acte_id: id,
      acteur: null,
      acces_id: ouvert,
      bail_id: null,
    })
  })

  test('sous le lien de dossier, l ouverture ne designe aucun acces', async () => {
    await archiver()
    await garant()
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(true)
    expect((await journal()).at(-1)).toMatchObject({ action: 'ouvert', acces_id: null })
  })

  test('un acces inconnu, ou un claim qui n est pas un identifiant, ne lit rien', async () => {
    await archiverEtIndexer()
    await ouvrir()
    for (const claim of [randomUUID(), 'pas-un-uuid', '', null, 42, { id }]) {
      await porteur(claim)
      expect(await rpc('actes_de_mon_acces'), String(claim)).toEqual([])
      expect(await rpc('lire_acte_signature', { le_id: id }), String(claim)).toBeNull()
      expect(await rpc('journaliser_lecture_acte', { le_id: id }), String(claim)).toBe(false)
      expect(await rpc('baux_de_l_acte', { le_id: id }), String(claim)).toEqual([])
      expect(await rpc('fermer_mon_acces_acte'), String(claim)).toBe(false)
    }
    expect((await journal()).some((l) => l.action === 'ouvert')).toBe(false)
  })

  test('un acces perime ne lit plus rien', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    await redevenirProprietaire(db)
    await db.query(
      "update acces_actes set expire_le=clock_timestamp()-interval '1 second' where id=$1",
      [ouvert],
    )
    await porteur(ouvert)
    expect(await rpc('actes_de_mon_acces')).toEqual([])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(false)
  })

  test('un acces ne lit que ses actes : celui d un autre garant reste ferme', async () => {
    await archiverEtIndexer()
    const tiers = await secondActe('tiers@example.invalid')
    await archiverEtIndexer(tiers.acte, tiers.dossier, empreinte('tiers@example.invalid'))
    const ouvert = await ouvrir()
    await porteur(ouvert)
    expect(await rpc('lire_acte_signature', { le_id: tiers.acte })).toBeNull()
    expect(await rpc('journaliser_lecture_acte', { le_id: tiers.acte })).toBe(false)
    expect(await rpc('baux_de_l_acte', { le_id: tiers.acte })).toEqual([])
    expect(((await rpc('actes_de_mon_acces')) as { id: string }[]).map((a) => a.id)).toEqual([id])
  })

  test('un acte archive apres la demande n entre pas dans un acces deja ouvert', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    const second = await secondActe()
    await archiverEtIndexer(second.acte, second.dossier)
    await porteur(ouvert)
    expect(await rpc('lire_acte_signature', { le_id: second.acte })).toBeNull()
    expect(((await rpc('actes_de_mon_acces')) as { id: string }[]).map((a) => a.id)).toEqual([id])
  })

  test('un acces pose de force sur un acte non archive ne l ouvre pas', async () => {
    await redevenirProprietaire(db)
    const force = randomUUID()
    await db.query(
      "insert into acces_actes(id,acte_id,expire_le) values($1,$2,clock_timestamp()+interval '7 days')",
      [force, id],
    )
    await porteur(force)
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
    expect(await rpc('actes_de_mon_acces')).toEqual([])
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(false)
  })

  test('le claim d acces ne vaut rien sous un autre role', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    // Un porteur de lien d'un autre dossier, dont le jeton pretendrait aussi a l'acces.
    const autre = await secondActe('tiers@example.invalid')
    await devenirPorteur(db, autre.dossier, 'garant')
    const claims = JSON.parse(
      (await db.query<{ c: string }>("select current_setting('request.jwt.claims') c")).rows[0]!.c,
    )
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ ...claims, acces_acte: ouvert }),
    ])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(false)
    // Un membre d'une autre agence, avec le meme claim en plus.
    await redevenirProprietaire(db)
    const intrus = randomUUID()
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
      intrus,
      'intrus@autre.invalid',
    ])
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: intrus, aal: 'aal2', acces_acte: ouvert }),
    ])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
  })

  test('le role seul ne suffit pas : le jeton doit dire porteur_acte', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    // Le role Postgres est endosse, mais le claim de role en dit un autre.
    await porteur(ouvert, { role: 'porteur_lien' })
    expect(await rpc('actes_de_mon_acces')).toEqual([])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
  })
})

describe('la fermeture et l effacement', () => {
  test('le garant ferme son acces : le lien ne lit plus rien, et l envoi en attente s efface', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    const autre = await ouvrir()
    await porteur(ouvert)
    expect(await rpc('fermer_mon_acces_acte')).toBe(true)
    expect(await rpc('actes_de_mon_acces')).toEqual([])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
    // Fermer deux fois ne ferme rien de plus.
    expect(await rpc('fermer_mon_acces_acte')).toBe(false)
    // L'autre acces de la meme adresse vit toujours, avec son envoi.
    expect((await acces()).map((l) => l.id)).toEqual([autre])
    expect((await db.query('select id from livraisons_acces_actes')).rows).toEqual([{ id: autre }])
    await porteur(autre)
    expect(await rpc('actes_de_mon_acces')).toHaveLength(1)
  })

  test('a la fin de la conservation, l empreinte et les acces partent avec la cle', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set conserver_jusqu_au=clock_timestamp()-interval '1 second',expire_signature=clock_timestamp()-interval '2 seconds' where id=$1",
      [id],
    )
    await devenir(db, 'serveur')
    expect(await rpc('expirer_archives_signature')).toBe(1)
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from empreintes_garants')).rows).toHaveLength(0)
    expect(await acces()).toEqual([])
    await porteur(ouvert)
    expect(await rpc('actes_de_mon_acces')).toEqual([])
    expect(await rpc('lire_acte_signature', { le_id: id })).toBeNull()
    // Et l'adresse ne retrouve plus rien.
    expect(await ouvrir()).toBeNull()
  })

  test('quel que soit le chemin qui efface la cle, l empreinte ne lui survit pas', async () => {
    await archiverEtIndexer()
    await ouvrir()
    await redevenirProprietaire(db)
    await db.query('update actes_signature set cle_scellee=null where id=$1', [id])
    expect((await db.query('select 1 from empreintes_garants')).rows).toHaveLength(0)
    expect(await acces()).toEqual([])
  })

  test('avant le terme, un acte conserve reste lisible sans son dossier', async () => {
    await archiverEtIndexer()
    const ouvert = await ouvrir()
    // Le dossier est purge : la demande de signature perd son rattachement.
    await redevenirProprietaire(db)
    await db.query('update demandes_signature set dossier_id=null where id=$1', [id])
    await porteur(ouvert)
    expect(await rpc('actes_de_mon_acces')).toHaveLength(1)
    expect(await rpc('lire_acte_signature', { le_id: id })).not.toBeNull()
    expect(await rpc('journaliser_lecture_acte', { le_id: id })).toBe(true)
  })
})

describe('le bail remis, sous un acces durable', () => {
  /** Un bail confirme, pose de force : son depot est eprouve avec la 0107. */
  async function bailRemis() {
    await redevenirProprietaire(db)
    const bail = randomUUID()
    await db.query(
      'insert into baux_remis(id,acte_id,empreinte,taille,morceaux,depose_par,confirme_le) values($1,$2,$3,1000,1,$4,clock_timestamp())',
      [bail, id, sha('bail'), membre],
    )
    return bail
  }

  test('le garant ouvre le bail, et l agence le voit ouvert', async () => {
    await archiverEtIndexer()
    const bail = await bailRemis()
    const ouvert = await ouvrir()
    await porteur(ouvert)
    expect(await rpc('baux_de_l_acte', { le_id: id })).toMatchObject([
      { id: bail, ouvert_le: null, ouvertures: 0 },
    ])
    const lu = (await rpc('lire_bail_remis', { le_bail: bail })) as { bail: { acte_id: string } }
    expect(lu.bail.acte_id).toBe(id)
    expect(await rpc('journaliser_ouverture_bail', { le_bail: bail })).toBe(true)
    // C'est le garant qui ouvre : le fait s'ecrit comme sous son lien de dossier.
    expect((await journal()).at(-1)).toEqual({
      action: 'bail_ouvert',
      acte_id: id,
      acteur: null,
      acces_id: ouvert,
      bail_id: bail,
    })
    await agence()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toMatchObject([
      { id: bail, ouvert_le: expect.any(String), ouvertures: 1 },
    ])
  })

  test('l agence qui relit son depot n ecrit toujours pas une ouverture par le garant', async () => {
    await archiverEtIndexer()
    const bail = await bailRemis()
    await agence()
    expect(await rpc('journaliser_ouverture_bail', { le_bail: bail })).toBe(true)
    expect((await journal()).at(-1)).toMatchObject({ action: 'bail_consulte', acces_id: null })
  })

  test('un acces ferme, perime ou etranger n ouvre pas le bail', async () => {
    await archiverEtIndexer()
    const bail = await bailRemis()
    const ouvert = await ouvrir()
    await porteur(randomUUID())
    expect(await rpc('lire_bail_remis', { le_bail: bail })).toBeNull()
    expect(await rpc('journaliser_ouverture_bail', { le_bail: bail })).toBe(false)
    await porteur(ouvert)
    expect(await rpc('fermer_mon_acces_acte')).toBe(true)
    expect(await rpc('lire_bail_remis', { le_bail: bail })).toBeNull()
    expect(await rpc('journaliser_ouverture_bail', { le_bail: bail })).toBe(false)
    expect((await journal()).some((l) => l.action === 'bail_ouvert')).toBe(false)
  })
})

describe('l envoi du lien', () => {
  const aLivrer = async (leId: string | null = null) => {
    await devenir(db, 'serveur')
    return (
      await db.query<{ id: string; langue: string; acte_id: string }>(
        'select id,langue,acte_id from acces_actes_a_livrer($1)',
        [leId],
      )
    ).rows
  }
  const courriels = async () => {
    await redevenirProprietaire(db)
    return (
      await db.query<{ id: string; contenu: string; expire_le: Date }>(
        'select id,contenu,expire_le from courriels_sortants',
      )
    ).rows
  }

  test('l intention designe un acte dont le contexte donnera l adresse', async () => {
    await archiverEtIndexer()
    const ouvert = (await ouvrir([GARANT], 'en'))!
    expect(await aLivrer()).toEqual([{ id: ouvert, langue: 'en', acte_id: id }])
    expect(await aLivrer(ouvert)).toHaveLength(1)
    expect(await aLivrer(randomUUID())).toEqual([])
  })

  test('le courriel entre en file et l intention s efface, d un seul geste', async () => {
    await archiverEtIndexer()
    const ouvert = (await ouvrir())!
    const [ligne] = await acces()
    await devenir(db, 'serveur')
    expect(await rpc('mettre_acces_acte_en_file', { identifiant: ouvert, chiffre: 'scelle' })).toBe(
      true,
    )
    // Le courriel s'eteint avec l'acces : passe ce terme, il ne part plus.
    expect(await courriels()).toEqual([
      { id: ouvert, contenu: 'scelle', expire_le: ligne!.expire_le },
    ])
    expect(await aLivrer()).toEqual([])
    // Rejoue, l'appel confirme sans doubler ni remplacer le courriel.
    expect(await rpc('mettre_acces_acte_en_file', { identifiant: ouvert, chiffre: 'autre' })).toBe(
      true,
    )
    expect(await courriels()).toMatchObject([{ id: ouvert, contenu: 'scelle' }])
  })

  test('sans intention, rien n entre en file', async () => {
    await archiverEtIndexer()
    await devenir(db, 'serveur')
    expect(
      await rpc('mettre_acces_acte_en_file', { identifiant: randomUUID(), chiffre: 'scelle' }),
    ).toBe(false)
    expect(await courriels()).toEqual([])
  })

  test('un acces ferme ou perime avant l envoi n envoie rien', async () => {
    await archiverEtIndexer()
    const ferme = (await ouvrir())!
    await porteur(ferme)
    expect(await rpc('fermer_mon_acces_acte')).toBe(true)
    expect(await aLivrer()).toEqual([])
    await devenir(db, 'serveur')
    expect(await rpc('mettre_acces_acte_en_file', { identifiant: ferme, chiffre: 'scelle' })).toBe(
      false,
    )
    const perime = (await ouvrir())!
    await redevenirProprietaire(db)
    await db.query(
      "update acces_actes set expire_le=clock_timestamp()-interval '1 second' where id=$1",
      [perime],
    )
    expect(await aLivrer()).toEqual([])
    await devenir(db, 'serveur')
    expect(await rpc('mettre_acces_acte_en_file', { identifiant: perime, chiffre: 'scelle' })).toBe(
      false,
    )
    expect(await courriels()).toEqual([])
  })

  test.each([[''], [null], ['x'.repeat(1048577)]])(
    'un contenu vide, absent ou demesure est refuse',
    async (chiffre) => {
      await archiverEtIndexer()
      const ouvert = (await ouvrir())!
      await devenir(db, 'serveur')
      await db.exec('savepoint contenu')
      await expect(
        rpc('mettre_acces_acte_en_file', { identifiant: ouvert, chiffre }),
      ).rejects.toThrow(/Contenu chiffre requis/)
      await db.exec('rollback to savepoint contenu')
      expect(await courriels()).toEqual([])
    },
  )

  test('cinq intentions au plus par passage, les plus anciennes d abord', async () => {
    await archiverEtIndexer()
    // Trois liens par jour et par adresse : deux garants, trois liens chacun.
    const tiers = await secondActe('tiers@example.invalid')
    const autre = empreinte('tiers@example.invalid')
    await archiverEtIndexer(tiers.acte, tiers.dossier, autre)
    const ordres: string[] = []
    for (const e of [GARANT, autre, GARANT, autre, GARANT, autre]) ordres.push((await ouvrir([e]))!)
    expect(new Set(ordres).size).toBe(6)
    // L'horloge de l'essai est trop grossiere pour departager six ecritures
    // d'une meme milliseconde : l'ordre d'arrivee est date ici.
    await redevenirProprietaire(db)
    for (const [rang, acces] of ordres.entries())
      await db.query(
        "update livraisons_acces_actes set cree_le=now()-interval '1 hour'+make_interval(secs => $2) where id=$1",
        [acces, rang],
      )
    expect((await aLivrer()).map((l) => l.id)).toEqual(ordres.slice(0, 5))
  })
})

describe('le debit de la page', () => {
  test('cinq demandes par quart d heure et par adresse IP', async () => {
    await devenir(db, 'serveur')
    const ip = sha('203.0.113.7')
    for (let i = 0; i < 5; i++)
      expect(await rpc('consommer_debit', { le_sujet: 'acces_acte_ip', l_empreinte: ip })).toBe(
        true,
      )
    expect(await rpc('consommer_debit', { le_sujet: 'acces_acte_ip', l_empreinte: ip })).toBe(false)
    // Une autre adresse IP garde son propre compte.
    expect(
      await rpc('consommer_debit', { le_sujet: 'acces_acte_ip', l_empreinte: sha('203.0.113.8') }),
    ).toBe(true)
  })

  test('trois demandes par heure et par adresse saisie', async () => {
    await devenir(db, 'serveur')
    const adresse = sha('garant@example.invalid')
    for (let i = 0; i < 3; i++)
      expect(await rpc('consommer_debit', { le_sujet: 'acces_acte', l_empreinte: adresse })).toBe(
        true,
      )
    expect(await rpc('consommer_debit', { le_sujet: 'acces_acte', l_empreinte: adresse })).toBe(
      false,
    )
  })

  test('aucune fenetre de debit ne depasse l heure que la purge leur laisse', async () => {
    // La 0087 efface les seaux de plus d'une heure : un plafond a la journee
    // tenu ici serait remis a zero par la maintenance.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ source: string }>(
      "select pg_get_functiondef('public.consommer_debit(text,text)'::regprocedure) source",
    )
    const durees = [...rows[0]!.source.matchAll(/interval '(\d+) (minutes?|hours?|days?)'/g)]
    expect(durees.length).toBeGreaterThan(8)
    for (const [, nombre, unite] of durees) {
      const minutes =
        Number(nombre) * (unite!.startsWith('minute') ? 1 : unite!.startsWith('hour') ? 60 : 1440)
      expect(minutes, `${nombre} ${unite}`).toBeLessThanOrEqual(60)
    }
  })
})

describe('qui peut appeler quoi', () => {
  const roles = [
    'anon',
    'authenticated',
    'porteur_lien',
    'serveur',
    'depot_piece',
    'service_role',
    'archive_signature',
    'porteur_acte',
  ]
  const appels = {
    acces_acte_courant: () => 'select public.acces_acte_courant()',
    actes_de_mon_acces: () => 'select public.actes_de_mon_acces()',
    fermer_mon_acces_acte: () => 'select public.fermer_mon_acces_acte()',
    actes_a_indexer: () => `select public.actes_a_indexer('${CLE_A}')`,
    indexer_garant_acte: () => `select public.indexer_garant_acte('${id}','${GARANT}')`,
    ouvrir_acces_acte: () => `select public.ouvrir_acces_acte(array['${GARANT}'],'fr')`,
    acces_actes_a_livrer: () => 'select * from public.acces_actes_a_livrer(null)',
    mettre_acces_acte_en_file: () => `select public.mettre_acces_acte_en_file('${id}','scelle')`,
    oublier_garant_acte: () => 'select public.oublier_garant_acte()',
    acte_signature_accessible: () => `select public.acte_signature_accessible('${id}')`,
    lire_acte_signature: () => `select public.lire_acte_signature('${id}')`,
    journaliser_lecture_acte: () => `select public.journaliser_lecture_acte('${id}')`,
    lire_bail_remis: () => `select public.lire_bail_remis('${id}')`,
    baux_de_l_acte: () => `select public.baux_de_l_acte('${id}')`,
    journaliser_ouverture_bail: () => `select public.journaliser_ouverture_bail('${id}')`,
  }
  const ouverts: Record<keyof typeof appels, string[]> = {
    acces_acte_courant: [],
    actes_de_mon_acces: ['porteur_acte'],
    fermer_mon_acces_acte: ['porteur_acte'],
    actes_a_indexer: ['serveur'],
    indexer_garant_acte: ['serveur'],
    ouvrir_acces_acte: ['serveur'],
    acces_actes_a_livrer: ['serveur'],
    mettre_acces_acte_en_file: ['serveur'],
    oublier_garant_acte: [],
    // Inchangees pour les roles d'avant la 0108 ; `porteur_acte` s'y ajoute
    // pour la lecture, pas pour le predicat interne.
    acte_signature_accessible: ['authenticated', 'porteur_lien'],
    lire_acte_signature: ['authenticated', 'porteur_lien', 'porteur_acte'],
    journaliser_lecture_acte: ['authenticated', 'porteur_lien', 'porteur_acte'],
    lire_bail_remis: ['authenticated', 'porteur_lien', 'porteur_acte'],
    baux_de_l_acte: ['authenticated', 'porteur_lien', 'porteur_acte'],
    journaliser_ouverture_bail: ['authenticated', 'porteur_lien', 'porteur_acte'],
  }
  for (const fonction of Object.keys(appels) as (keyof typeof appels)[])
    test(`${fonction} n est ouverte qu a ${ouverts[fonction].join(' et ') || 'personne'}`, async () => {
      for (const role of roles) {
        if (ouverts[fonction].includes(role)) {
          // Ouverte : l'appel passe le controle des droits, quoi qu'il reponde.
          await redevenirProprietaire(db)
          await db.exec('savepoint essai')
          await db.exec(`set role ${role}`)
          await db.query(appels[fonction]())
          await db.exec('rollback to savepoint essai')
        } else expect(await refusSous(role, appels[fonction]()), role).toMatch(/permission denied/)
      }
    })

  test('le role porteur_acte n execute que sept fonctions, et aucune autre du schema', async () => {
    // Le catalogue entier, pas une liste d'interdits : une fonction ajoutee
    // demain et laissee ouverte a tous apparaitrait ici.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ nom: string }>(`
      select p.oid::regprocedure::text as nom from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and has_function_privilege('porteur_acte', p.oid, 'execute')
         and not exists(select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
           and d.objid = p.oid and d.deptype = 'e')
       order by 1`)
    expect(rows.map((l) => l.nom)).toEqual([
      'actes_de_mon_acces()',
      'baux_de_l_acte(uuid)',
      'fermer_mon_acces_acte()',
      'journaliser_lecture_acte(uuid)',
      'journaliser_ouverture_bail(uuid)',
      'lire_acte_signature(uuid)',
      'lire_bail_remis(uuid)',
    ])
  })

  test('le role porteur_acte ne tient aucun droit de table, de colonne ni de sequence', async () => {
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ objet: string }>(`
      select c.relname as objet from pg_class c
       where c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace, 'auth'::regnamespace)
         and c.relkind in ('r', 'p', 'v', 'm', 'S')
         and (
           (c.relkind <> 'S' and (
             has_table_privilege('porteur_acte', c.oid, 'select, insert, update, delete, truncate, references, trigger')
             or has_any_column_privilege('porteur_acte', c.oid, 'select, insert, update, references')))
           or (c.relkind = 'S' and has_sequence_privilege('porteur_acte', c.oid, 'usage, select, update'))
         )`)
    expect(rows).toEqual([])
    // Ni politique ecrite pour lui, ni politique ouverte a tous.
    const politiques = await db.query(
      "select policyname from pg_policies where 'porteur_acte' = any(roles) or 'public' = any(roles)",
    )
    expect(politiques.rows).toEqual([])
  })

  test('le role n est membre d aucun autre, et seul authenticator l endosse', async () => {
    // `set role` se juge sur l'utilisateur de session, pas sur le role
    // courant : c'est l'adhesion, lue au catalogue, qui dit ce qu'un jeton
    // `porteur_acte` pourrait endosser d'autre. Rien.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ membre: string; role: string }>(`
      select m.rolname as membre, r.rolname as role from pg_auth_members a
        join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member
       where m.rolname = 'porteur_acte' or r.rolname = 'porteur_acte' order by 1, 2`)
    expect(rows).toEqual([{ membre: 'authenticator', role: 'porteur_acte' }])
    const attributs = await db.query(
      "select rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls from pg_roles where rolname = 'porteur_acte'",
    )
    expect(attributs.rows).toEqual([
      {
        rolsuper: false,
        rolinherit: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolcanlogin: false,
        rolreplication: false,
        rolbypassrls: false,
      },
    ])
  })

  test('aucun role de l API ne tient un droit sur les tables de l acces durable', async () => {
    // Le catalogue, pas le comportement : sous RLS, une ecriture accordee
    // reussirait sans toucher de ligne et passerait pour un refus.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ t: string; r: string }>(`
      select t.t, r.r from unnest(array['empreintes_garants','acces_actes','livraisons_acces_actes']) t(t)
       cross join unnest(array['anon','authenticated','porteur_lien','serveur','depot_piece',
         'service_role','archive_signature','porteur_acte']) r(r)
       where has_table_privilege(r.r, 'public.' || t.t, 'select, insert, update, delete, truncate, references, trigger')
          or has_any_column_privilege(r.r, 'public.' || t.t, 'select, insert, update, references')`)
    expect(rows).toEqual([])
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where relname in ('empreintes_garants','acces_actes','livraisons_acces_actes') order by 1",
    )
    expect(rls.rows).toEqual([
      { relname: 'acces_actes', relrowsecurity: true },
      { relname: 'empreintes_garants', relrowsecurity: true },
      { relname: 'livraisons_acces_actes', relrowsecurity: true },
    ])
    expect(
      (
        await db.query(
          "select 1 from pg_policies where tablename in ('empreintes_garants','acces_actes','livraisons_acces_actes')",
        )
      ).rows,
    ).toEqual([])
  })

  test('une emission au journal designe toujours son acces', async () => {
    await redevenirProprietaire(db)
    await db.exec('savepoint journal')
    expect(
      await refus(
        db,
        `insert into journal_signatures(acte_id, action) values('${id}', 'acces_emis')`,
      ),
    ).toMatch(/journal_signatures_acces_designe/)
    await db.exec('rollback to savepoint journal')
  })

  test('l empreinte du schema suit le nouveau role', async () => {
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ source: string }>(
      "select pg_get_functiondef('public.empreinte_schema()'::regprocedure) source",
    )
    expect(rows[0]!.source).toContain("'archive_signature','porteur_acte'")
  })
})
