import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire, refus } from './base'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { archiverFichier, type BaseActes } from '@/lib/signature/parcours'
import { empreintePdf, type FichierActe } from '@/lib/signature/archive-format'

// La remise du bail (0107) vue de la base : qui reserve, qui depose, qui lit,
// ce que le journal retient, et ce que la validation du garant attend.
const MIO = 1024 * 1024
const MORCEAU = 3 * MIO
let db: PGlite, dossier: string, membre: string, id: string, cle: Buffer
let objets: Map<string, Buffer>
const pdf = Buffer.from('%PDF-1.7\nProjet de recette fictif\n%%EOF')
const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const signal = () => AbortSignal.timeout(15000)
const empreinte = (graine: string) => createHash('sha256').update(graine).digest('hex')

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

type Bail = { id: string; acte_id: string; taille: number; morceaux: number; confirmes: number[] }
type Morceau = { id: string; rang: number; taille: number; confirme: boolean; acte_id: string }

const agence = () => devenir(db, 'authenticated', membre)
const garant = () => devenirPorteur(db, dossier, 'garant')

async function preparerActe() {
  await agence()
  const contexte = {
    version: 1,
    id,
    dossier,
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
      le_id: id,
      le_dossier: dossier,
      le_mode: 'production',
      le_modele: 'recette-v1',
      la_version: 1,
      empreinte: empreintePdf(pdf),
      cle: hex(scellerMaitresse(cle)),
      contexte: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
      expiration: new Date(Date.now() + 2 * 86400000).toISOString(),
      conservation: new Date(Date.now() + 365 * 86400000).toISOString(),
    }),
  ).toBe(id)
  await devenir(db, 'serveur')
  await archiverFichier(serveur, id, 'projet', pdf, cle, signal(), stockage)
}

const reserver = (graine = 'bail', taille = MORCEAU + 1000) =>
  rpc('reserver_bail', {
    le_id: id,
    l_empreinte: empreinte(graine),
    la_taille: taille,
  }) as Promise<Bail | null>

const reserverMorceau = (bail: Bail, rang: number, taille: number, graine = `m${rang}`) =>
  rpc('reserver_morceau_bail', {
    le_bail: bail.id,
    le_rang: rang,
    l_empreinte: empreinte(graine),
    la_taille: taille,
    le_nonce: hex(randomBytes(12)),
  }) as Promise<Morceau | null>

/** L'objet chiffre, pose comme le ferait le stockage une fois le jeton accepte. */
async function poser(morceau: Morceau) {
  await redevenirProprietaire(db)
  await db.query("insert into storage.objects(bucket_id,name) values('actes',$1)", [
    `${morceau.acte_id}/${morceau.id}`,
  ])
}

/** Un bail entier, depose par l'agence et confirme par le serveur. */
async function deposerBail(graine = 'bail', taille = MORCEAU + 1000) {
  await agence()
  const bail = (await reserver(graine, taille))!
  expect(bail).not.toBeNull()
  for (let rang = 0; rang < bail.morceaux; rang++) {
    await agence()
    const attendu = rang < bail.morceaux - 1 ? MORCEAU : taille - MORCEAU * (bail.morceaux - 1)
    const morceau = (await reserverMorceau(bail, rang, attendu, `${graine}-${rang}`))!
    await poser(morceau)
    await agence()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: morceau.id })).toBe(true)
  }
  await devenir(db, 'serveur')
  expect(await rpc('confirmer_bail', { le_bail: bail.id })).toBe(true)
  return bail
}

const valider = async (accepter = true) => {
  await garant()
  return rpc('valider_acte_signature', { le_id: id, empreinte: empreintePdf(pdf), accepter })
}
const ouvrir = (bail: Bail) => rpc('journaliser_ouverture_bail', { le_bail: bail.id })
async function journal() {
  await redevenirProprietaire(db)
  return (
    await db.query<{ action: string; acteur: string | null; bail_id: string | null }>(
      'select action,acteur,bail_id from journal_signatures order by id',
    )
  ).rows
}

/** Une seconde agence verifiee, avec son membre et son propre dossier transmis. */
async function autreAgence() {
  await redevenirProprietaire(db)
  const a = randomUUID(),
    u = randomUUID(),
    d = randomUUID()
  const domaine = `autre-${a.replaceAll('-', '')}.invalid`
  await db.query("insert into agences(id,nom,domaine) values($1,'Autre agence',$2)", [a, domaine])
  await db.query("update agences set siren='987654321',carte_pro='CPI autre' where id=$1", [a])
  await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [a])
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    u,
    `intrus@${domaine}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [a, u],
  )
  await db.query(
    "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'l@example.invalid',90000)",
    [d, a],
  )
  await db.query(
    "update dossiers set statut='transmis',email_garant='g@example.invalid' where id=$1",
    [d],
  )
  return { membre: u, dossier: d }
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
  await preparerActe()
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
  cle.fill(0)
  vi.unstubAllEnvs()
})

describe('le depot par l agence', () => {
  test('un bail de deux morceaux se reserve, se depose, se confirme et se journalise', async () => {
    const bail = await deposerBail()
    expect(bail.morceaux).toBe(2)
    expect(await journal()).toEqual([
      { action: 'prepare', acteur: membre, bail_id: null },
      { action: 'bail_depose', acteur: membre, bail_id: bail.id },
    ])
    // Confirmer deux fois ne journalise qu'une remise.
    await devenir(db, 'serveur')
    expect(await rpc('confirmer_bail', { le_bail: bail.id })).toBe(true)
    expect((await journal()).filter((l) => l.action === 'bail_depose')).toHaveLength(1)
    await agence()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([
      {
        id: bail.id,
        empreinte: empreinte('bail'),
        taille: MORCEAU + 1000,
        confirme_le: expect.any(String),
        ouvert_le: null,
        ouvertures: 0,
      },
    ])
  })

  test.each([
    ['une empreinte qui n en est pas une', { l_empreinte: 'abc' }],
    ['une empreinte en majuscules', { l_empreinte: 'A'.repeat(64) }],
    ['une empreinte absente', { l_empreinte: null }],
    ['un fichier vide', { la_taille: 0 }],
    ['un fichier de moins de huit octets', { la_taille: 7 }],
    ['un fichier de plus de 20 Mio', { la_taille: 20 * MIO + 1 }],
    ['une taille absente', { la_taille: null }],
    ['un acte inconnu', { le_id: randomUUID() }],
  ])('%s ne reserve rien', async (_, ecart) => {
    await agence()
    expect(
      await rpc('reserver_bail', {
        le_id: id,
        l_empreinte: empreinte('bail'),
        la_taille: 1000,
        ...ecart,
      }),
    ).toBeNull()
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from baux_remis')).rows).toHaveLength(0)
  })

  test('le decoupage suit la taille : 3 Mio par morceau, sept morceaux au plus', async () => {
    await agence()
    for (const [taille, morceaux] of [
      [8, 1],
      [MORCEAU, 1],
      [MORCEAU + 1, 2],
      [20 * MIO, 7],
    ] as const)
      expect((await reserver(`taille-${taille}`, taille))!.morceaux).toBe(morceaux)
  })

  test('une autre agence, meme verifiee, ne reserve ni ne lit rien sur cet acte', async () => {
    const bail = await deposerBail()
    const intrus = await autreAgence()
    await devenir(db, 'authenticated', intrus.membre)
    expect(await reserver('intrusion')).toBeNull()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: true })).toBe(false)
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await ouvrir(bail)).toBe(false)
  })

  test('une agence qui n est plus verifiee ne depose plus', async () => {
    await redevenirProprietaire(db)
    await db.exec("update agences set statut='suspendue'")
    await agence()
    expect(await reserver()).toBeNull()
  })

  test('une session sans second facteur ne depose pas', async () => {
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(await reserver()).toBeNull()
  })

  test('un acte refuse par le garant ne recoit plus de bail', async () => {
    expect(await valider(false)).toBe(true)
    await agence()
    expect(await reserver()).toBeNull()
  })

  test('le meme fichier reprend son depot, un autre fichier le remplace', async () => {
    await agence()
    const premier = (await reserver('a'))!
    const morceau = (await reserverMorceau(premier, 0, MORCEAU))!
    await poser(morceau)
    await agence()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: morceau.id })).toBe(true)
    // Reprise : meme reservation, et le morceau deja confirme est annonce.
    const repris = (await reserver('a'))!
    expect(repris.id).toBe(premier.id)
    expect(repris.confirmes).toEqual([0])
    // La meme empreinte pour une autre taille n'est pas le meme fichier.
    expect(await reserver('a', MORCEAU + 2000)).toBeNull()
    // Un autre fichier abandonne le depot en cours, dont l'objet part en suppression.
    const second = (await reserver('b'))!
    expect(second.id).not.toBe(premier.id)
    await redevenirProprietaire(db)
    expect((await db.query('select id from baux_remis')).rows).toEqual([{ id: second.id }])
    expect((await db.query('select 1 from morceaux_bail')).rows).toHaveLength(0)
    expect((await db.query('select chemin from archives_signature_a_supprimer')).rows).toEqual([
      { chemin: `${id}/${morceau.id}` },
    ])
  })

  test('un fichier deja remis ne se remet pas, et un acte recoit trois baux au plus', async () => {
    await deposerBail('un')
    await agence()
    expect(await reserver('un')).toBeNull()
    await deposerBail('deux')
    await deposerBail('trois')
    await agence()
    expect(await reserver('quatre')).toBeNull()
  })

  test.each([
    ['un rang negatif', -1, MORCEAU],
    ['un rang au-dela du decoupage', 2, 1000],
    ['un premier morceau plus court que 3 Mio', 0, MORCEAU - 1],
    ['un dernier morceau qui ne porte pas le reste', 1, 999],
    ['un dernier morceau trop long', 1, 1001],
  ])('%s est refuse', async (_, rang, taille) => {
    await agence()
    const bail = (await reserver())!
    expect(await reserverMorceau(bail, rang, taille)).toBeNull()
  })

  test('un morceau reserve ne change plus de contenu, et un nonce fait douze octets', async () => {
    await agence()
    const bail = (await reserver())!
    const morceau = (await reserverMorceau(bail, 0, MORCEAU, 'contenu'))!
    // Meme contenu : meme ligne, meme nonce. Autre contenu : refus.
    const encore = (await reserverMorceau(bail, 0, MORCEAU, 'contenu'))!
    expect(encore.id).toBe(morceau.id)
    expect(await reserverMorceau(bail, 0, MORCEAU, 'autre contenu')).toBeNull()
    expect(
      await rpc('reserver_morceau_bail', {
        le_bail: bail.id,
        le_rang: 1,
        l_empreinte: empreinte('m1'),
        la_taille: 1000,
        le_nonce: hex(randomBytes(11)),
      }),
    ).toBeNull()
  })

  test('un morceau sans objet au stockage ne se confirme pas', async () => {
    await agence()
    const bail = (await reserver())!
    const morceau = (await reserverMorceau(bail, 0, MORCEAU))!
    expect(await rpc('confirmer_morceau_bail', { le_morceau: morceau.id })).toBe(false)
    expect(await rpc('confirmer_morceau_bail', { le_morceau: randomUUID() })).toBe(false)
    const intrus = await autreAgence()
    await poser(morceau)
    await devenir(db, 'authenticated', intrus.membre)
    expect(await rpc('confirmer_morceau_bail', { le_morceau: morceau.id })).toBe(false)
  })

  test('le serveur ne confirme pas un bail incomplet, et un bail confirme est fige', async () => {
    await agence()
    const bail = (await reserver())!
    const morceau = (await reserverMorceau(bail, 0, MORCEAU))!
    await poser(morceau)
    await agence()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: morceau.id })).toBe(true)
    await devenir(db, 'serveur')
    expect(await rpc('confirmer_bail', { le_bail: bail.id })).toBe(false)
    expect(await rpc('confirmer_bail', { le_bail: randomUUID() })).toBe(false)
    await agence()
    const dernier = (await reserverMorceau(bail, 1, 1000))!
    await poser(dernier)
    await agence()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: dernier.id })).toBe(true)
    await devenir(db, 'serveur')
    expect(await rpc('confirmer_bail', { le_bail: bail.id })).toBe(true)
    // Fige : plus de morceau reserve ni confirme sur un bail remis.
    await agence()
    expect(await reserverMorceau(bail, 1, 1000)).toBeNull()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: dernier.id })).toBe(false)
  })
})

describe('qui peut appeler quoi', () => {
  const appels = {
    reserver_bail: () => `select public.reserver_bail('${id}','${empreinte('x')}',1000)`,
    reserver_morceau_bail: () =>
      `select public.reserver_morceau_bail('${id}',0,'${empreinte('x')}',1000,'\\x000000000000000000000000')`,
    confirmer_morceau_bail: () => `select public.confirmer_morceau_bail('${id}')`,
    annoncer_bail_acte: () => `select public.annoncer_bail_acte('${id}',true)`,
    confirmer_bail: () => `select public.confirmer_bail('${id}')`,
    lire_bail_remis: () => `select public.lire_bail_remis('${id}')`,
    baux_de_l_acte: () => `select public.baux_de_l_acte('${id}')`,
    journaliser_ouverture_bail: () => `select public.journaliser_ouverture_bail('${id}')`,
    acces_morceau_bail: () => `select public.acces_morceau_bail('a/b',false)`,
  }
  const ouverts: Record<keyof typeof appels, string[]> = {
    reserver_bail: ['authenticated'],
    reserver_morceau_bail: ['authenticated'],
    confirmer_morceau_bail: ['authenticated'],
    annoncer_bail_acte: ['authenticated'],
    confirmer_bail: ['serveur'],
    // Depuis la 0108, le garant lit aussi le bail sous un acces durable.
    lire_bail_remis: ['authenticated', 'porteur_lien', 'porteur_acte'],
    baux_de_l_acte: ['authenticated', 'porteur_lien', 'porteur_acte'],
    journaliser_ouverture_bail: ['authenticated', 'porteur_lien', 'porteur_acte'],
    acces_morceau_bail: ['archive_signature'],
  }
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
  for (const fonction of Object.keys(appels) as (keyof typeof appels)[])
    test(`${fonction} n est ouverte qu a ${ouverts[fonction].join(' et ')}`, async () => {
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

  test('aucun role de l API ne tient un droit sur les tables du bail', async () => {
    // Le catalogue, pas le comportement : sous RLS, une ecriture accordee
    // reussirait sans toucher de ligne et passerait pour un refus.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ role: string; relation: string; droit: string }>(
      `select r.role, t.relation, d.droit
         from unnest($1::text[]) r(role)
        cross join unnest(array['public.baux_remis','public.morceaux_bail']) t(relation)
        cross join unnest(array['select','insert','update','delete','truncate','references','trigger']) d(droit)
        where has_table_privilege(r.role, t.relation, d.droit)`,
      [roles],
    )
    expect(rows).toEqual([])
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where oid in ('public.baux_remis'::regclass,'public.morceaux_bail'::regclass) order by 1",
    )
    expect(rls.rows).toEqual([
      { relname: 'baux_remis', relrowsecurity: true },
      { relname: 'morceaux_bail', relrowsecurity: true },
    ])
    // Et le refus se voit : un role sans droit est arrete, pas filtre.
    for (const role of roles)
      expect(await refusSous(role, 'select 1 from public.baux_remis'), role).toMatch(
        /permission denied/,
      )
  })
})

describe('la lecture et son journal', () => {
  test('le garant lit le bail remis et son ouverture est datee, celle de l agence ne compte pas', async () => {
    const bail = await deposerBail()
    await garant()
    const lu = (await rpc('lire_bail_remis', { le_bail: bail.id })) as {
      bail: Record<string, unknown>
      morceaux: { rang: number; nonce: string }[]
    }
    expect(lu.bail).toEqual({
      id: bail.id,
      acte_id: id,
      empreinte: empreinte('bail'),
      taille: MORCEAU + 1000,
      morceaux: 2,
      confirme_le: expect.any(String),
    })
    // Qui a depose reste a l'agence : le garant n'apprend aucun identifiant de membre.
    expect(JSON.stringify(lu)).not.toContain(membre)
    expect(lu.morceaux.map((m) => m.rang)).toEqual([0, 1])
    expect(lu.morceaux.every((m) => /^\\x[0-9a-f]{24}$/.test(m.nonce))).toBe(true)

    await agence()
    expect(await ouvrir(bail)).toBe(true)
    expect(await rpc('baux_de_l_acte', { le_id: id })).toMatchObject([
      { ouvert_le: null, ouvertures: 0 },
    ])
    await garant()
    expect(await ouvrir(bail)).toBe(true)
    expect(await ouvrir(bail)).toBe(true)
    const vus = (await rpc('baux_de_l_acte', { le_id: id })) as {
      ouvert_le: string
      ouvertures: number
    }[]
    expect(vus[0]!.ouvertures).toBe(2)
    expect(Date.parse(vus[0]!.ouvert_le)).toBeLessThanOrEqual(Date.now())
    expect((await journal()).slice(2)).toEqual([
      { action: 'bail_consulte', acteur: membre, bail_id: bail.id },
      { action: 'bail_ouvert', acteur: null, bail_id: bail.id },
      { action: 'bail_ouvert', acteur: null, bail_id: bail.id },
    ])
  })

  test('un depot en cours n est lu que par son agence', async () => {
    await agence()
    const bail = (await reserver())!
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toMatchObject({
      bail: { id: bail.id, confirme_le: null },
    })
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await ouvrir(bail)).toBe(false)
    await garant()
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await ouvrir(bail)).toBe(false)
  })

  test('le locataire ne lit pas le bail remis au garant', async () => {
    const bail = await deposerBail()
    await devenirPorteur(db, dossier, 'locataire')
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await ouvrir(bail)).toBe(false)
  })

  test('le garant d un autre dossier ne lit ni n ouvre ce bail', async () => {
    const bail = await deposerBail()
    const intrus = await autreAgence()
    await devenirPorteur(db, intrus.dossier, 'garant')
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await ouvrir(bail)).toBe(false)
    expect((await journal()).filter((l) => l.action === 'bail_ouvert')).toEqual([])
  })

  test('un lien de garant revoque n ouvre plus le bail', async () => {
    const bail = await deposerBail()
    await garant()
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).not.toBeNull()
    // Le claim garde son jti, que la base ne connait plus : le lien est revoque.
    await db.exec('reset role')
    await db.query(
      "update jetons_actifs set jti=gen_random_uuid() where dossier_id=$1 and partie='garant'",
      [dossier],
    )
    await db.exec('set role porteur_lien')
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await ouvrir(bail)).toBe(false)
  })
})

describe('le stockage ne confie qu un morceau par jeton', () => {
  async function sousJeton(claims: Record<string, unknown>) {
    await redevenirProprietaire(db)
    await db.exec('set role archive_signature')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'archive_signature', ...claims }),
    ])
  }
  const acces = async (chemin: string, ecriture: boolean) =>
    (
      await db.query<{ r: boolean }>('select public.acces_morceau_bail($1,$2) r', [
        chemin,
        ecriture,
      ])
    ).rows[0]!.r

  test('le jeton d un morceau ecrit ce morceau une fois, puis ne fait plus que le lire', async () => {
    await agence()
    const bail = (await reserver())!
    const un = (await reserverMorceau(bail, 0, MORCEAU))!
    const deux = (await reserverMorceau(bail, 1, 1000))!
    const chemin = `${id}/${un.id}`

    await sousJeton({ morceau_bail: un.id })
    expect(await acces(chemin, true)).toBe(true)
    expect(await acces(chemin, false)).toBe(true)
    // Le jeton d'un morceau n'ouvre ni l'autre morceau, ni le projet de l'acte.
    expect(await acces(`${id}/${deux.id}`, true)).toBe(false)
    expect(await acces(`${id}/${deux.id}`, false)).toBe(false)
    expect(await acces(`${randomUUID()}/${un.id}`, false)).toBe(false)
    await sousJeton({})
    expect(await acces(chemin, false)).toBe(false)
    await sousJeton({ fichier_signature: un.id })
    expect(await acces(chemin, false)).toBe(false)

    // La politique de stockage applique la meme regle a l'ecriture reelle.
    const ecrire = `insert into storage.objects(bucket_id,name) values('actes','${chemin}')`
    await sousJeton({ morceau_bail: deux.id })
    await db.exec('savepoint avant_refus')
    expect(await refus(db, ecrire)).toMatch(/row-level security/)
    await db.exec('rollback to savepoint avant_refus')
    await sousJeton({ morceau_bail: un.id })
    await db.query(ecrire)
    expect(
      (await db.query('select name from storage.objects where name=$1', [chemin])).rows,
    ).toEqual([{ name: chemin }])
  })

  test('un morceau confirme, un acte refuse ou une cle effacee ferment l ecriture', async () => {
    await agence()
    const bail = (await reserver())!
    const un = (await reserverMorceau(bail, 0, MORCEAU))!
    const chemin = `${id}/${un.id}`
    await poser(un)
    await agence()
    expect(await rpc('confirmer_morceau_bail', { le_morceau: un.id })).toBe(true)
    await sousJeton({ morceau_bail: un.id })
    expect(await acces(chemin, true)).toBe(false)
    expect(await acces(chemin, false)).toBe(true)

    await redevenirProprietaire(db)
    await db.query(
      'update actes_signature set cle_scellee=null,contexte_chiffre=null where id=$1',
      [id],
    )
    await sousJeton({ morceau_bail: un.id })
    expect(await acces(chemin, false)).toBe(false)
  })
})

describe('la validation du garant attend le bail', () => {
  test('sans bail ni annonce, le garant valide comme avant', async () => {
    expect(await valider()).toBe(true)
  })

  test('un bail remis doit etre ouvert par le garant avant qu il accepte', async () => {
    const bail = await deposerBail()
    expect(await valider()).toBe(false)
    // L'agence qui relit son depot ne l'ouvre pas a la place du garant.
    await agence()
    expect(await ouvrir(bail)).toBe(true)
    expect(await valider()).toBe(false)
    await garant()
    expect(await ouvrir(bail)).toBe(true)
    expect(await valider()).toBe(true)
    await redevenirProprietaire(db)
    expect((await db.query('select etape from actes_signature')).rows).toEqual([
      { etape: 'valide' },
    ])
  })

  test('refuser reste possible sans avoir ouvert le bail', async () => {
    await deposerBail()
    expect(await valider(false)).toBe(true)
  })

  test('chaque bail remis doit avoir ete ouvert', async () => {
    const un = await deposerBail('un')
    const deux = await deposerBail('deux')
    await garant()
    expect(await ouvrir(un)).toBe(true)
    expect(await valider()).toBe(false)
    await garant()
    expect(await ouvrir(deux)).toBe(true)
    expect(await valider()).toBe(true)
  })

  test('un depot en cours, non confirme, ne bloque pas la validation', async () => {
    await agence()
    expect(await reserver()).not.toBeNull()
    expect(await valider()).toBe(true)
  })

  test('un bail annonce par l agence bloque la validation tant qu il n est pas la', async () => {
    await agence()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: true })).toBe(true)
    expect(await valider()).toBe(false)
    // L'agence renonce : le bail sera remis plus tard, et le journal le retient.
    await agence()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: false })).toBe(true)
    expect(await valider()).toBe(true)
    expect((await journal()).map((l) => l.action)).toEqual([
      'prepare',
      'bail_attendu',
      'bail_differe',
      'valide',
    ])
  })

  test('un bail annonce puis remis se valide apres son ouverture', async () => {
    await agence()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: true })).toBe(true)
    const bail = await deposerBail()
    expect(await valider()).toBe(false)
    await garant()
    expect(await ouvrir(bail)).toBe(true)
    expect(await valider()).toBe(true)
  })

  test('l annonce ne se change plus apres la validation, et jamais sans reponse', async () => {
    await agence()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: null })).toBe(false)
    expect(await valider()).toBe(true)
    await agence()
    expect(await rpc('annoncer_bail_acte', { le_id: id, attendu: true })).toBe(false)
    await redevenirProprietaire(db)
    expect((await db.query('select bail_attendu from actes_signature')).rows).toEqual([
      { bail_attendu: false },
    ])
  })
})

describe('apres la signature et a l echeance', () => {
  async function archiver() {
    expect(await valider()).toBe(true)
    await redevenirProprietaire(db)
    await db.query("update actes_signature set etape='archive',archive_le=now() where id=$1", [id])
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
  }

  test('un bail signe apres l acte se depose et s ouvre encore', async () => {
    await archiver()
    const bail = await deposerBail('bail signe')
    await garant()
    expect(await ouvrir(bail)).toBe(true)
    expect(await rpc('baux_de_l_acte', { le_id: id })).toMatchObject([{ ouvertures: 1 }])
  })

  test('a l echeance de l acte, les morceaux partent en suppression et plus rien ne se lit', async () => {
    await archiver()
    const bail = await deposerBail()
    await redevenirProprietaire(db)
    const chemins = (
      await db.query<{ chemin: string }>(
        "select acte_id::text||'/'||m.id::text chemin from morceaux_bail m join baux_remis b on b.id=m.bail_id order by 1",
      )
    ).rows.map((l) => l.chemin)
    expect(chemins).toHaveLength(2)
    await db.query(
      "update actes_signature set conserver_jusqu_au=clock_timestamp()-interval '1 second',expire_signature=clock_timestamp()-interval '2 seconds' where id=$1",
      [id],
    )
    await devenir(db, 'serveur')
    expect(await rpc('expirer_archives_signature')).toBe(1)
    await redevenirProprietaire(db)
    const file = (
      await db.query<{ chemin: string }>(
        'select chemin from archives_signature_a_supprimer order by 1',
      )
    ).rows.map((l) => l.chemin)
    for (const chemin of chemins) expect(file).toContain(chemin)
    await agence()
    expect(await rpc('lire_bail_remis', { le_bail: bail.id })).toBeNull()
    expect(await rpc('baux_de_l_acte', { le_id: id })).toEqual([])
    expect(await reserver('apres echeance')).toBeNull()
    await garant()
    expect(await ouvrir(bail)).toBe(false)
  })
})
