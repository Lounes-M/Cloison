import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { ACTIONS_JOURNAL, faitEnClair, faitJournal } from '@/lib/signature/bordereau-mise-en-jeu'
import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire, refus } from './base'

// Le registre des cautionnements (0111) vu de la base : la ligne qui nait
// avec l'archivage, ce que l'agence lit et note, l'alerte avant l'echeance, et
// surtout ce que personne d'autre ne lit.
let db: PGlite
let agence: string, membre: string, domaine: string
let dossier: string, acte: string

const MENTION = 'Mention personnelle de recette uniquement, sans engagement reel.'
const ROLES = [
  'anon',
  'authenticated',
  'porteur_lien',
  'serveur',
  'depot_piece',
  'service_role',
  'archive_signature',
  'porteur_acte',
]

async function rpc<T = unknown>(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (await db.query<{ r: T }>(`select public.${nom}(${noms}) r`, Object.values(args))).rows[0]!
    .r
}

/** Le jour de Paris, decale de `n` jours, tel que la base le compte. */
async function jour(n = 0) {
  return (
    await db.query<{ j: string }>(
      "select ((now() at time zone 'Europe/Paris')::date + $1::integer)::text j",
      [n],
    )
  ).rows[0]!.j
}

const enAgence = (qui = membre) => devenir(db, 'authenticated', qui)

type Options = {
  agence?: string
  /** `null` : duree indeterminee. Absent : dans dix ans. */
  jusquAu?: string | null
  environnement?: 'production' | 'sandbox'
  logement?: string | null
  colocation?: string | null
  principal?: string | null
  /** Sans engagement : le dossier n'en a plus quand l'acte s'archive. */
  sansEngagement?: boolean
  archive?: boolean
  /** L'age de l'archivage, en jours. */
  ilYA?: number
}

/** Un dossier transmis de l'agence, son engagement, et son acte, archive ou non. */
async function acteDe(o: Options = {}) {
  await redevenirProprietaire(db)
  const d = randomUUID()
  const a = randomUUID()
  await db.query(
    `insert into dossiers(id,agence_id,email_locataire,loyer_cents,logement_id,colocation_id,dossier_principal)
     values($1,$2,'locataire@example.invalid',90000,$3,$4,$5)`,
    [d, o.agence ?? agence, o.logement ?? null, o.colocation ?? null, o.principal ?? null],
  )
  if (!o.sansEngagement)
    await db.query(
      `insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le)
       values($1,'loyer',100000,$2,true,'Fictif','Essai',$3,now())`,
      [d, o.jusquAu === undefined ? await jour(3650) : o.jusquAu, MENTION],
    )
  await db.query(
    "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
    [d],
  )
  await db.query(
    `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
     values($1,$2,$2,$3,$4)`,
    [a, d, o.environnement ?? 'production', 'a'.repeat(64)],
  )
  await db.query(
    `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,expire_signature,conserver_jusqu_au)
     values($1,$2,'recette-v1',1,$3,$4,now()+interval '2 days',now()+interval '10 years')`,
    [a, o.agence ?? agence, Buffer.alloc(64, 1), Buffer.alloc(40, 2)],
  )
  if (o.archive !== false) await archiver(a, d, o.ilYA ?? 0)
  return { dossier: d, acte: a }
}

/** L'acte passe a l'etat archive, comme apres la signature et la publication. */
async function archiver(a: string, d: string, ilYA = 0) {
  await redevenirProprietaire(db)
  await db.query(
    `update actes_signature set etape='archive',valide_le=now(),
       archive_le=now()-make_interval(days => $2::integer) where id=$1`,
    [a, ilYA],
  )
  await db.query("update dossiers set statut='signe' where id=$1", [d])
}

type Ligne = {
  acte_id: string
  agence_id: string
  logement_id: string | null
  colocation_id: string | null
  duree: string
  jusqu_au: string | null
  renouvelle: string | null
  alerte_le: Date | null
}
async function ligne(a = acte) {
  await redevenirProprietaire(db)
  return (
    await db.query<Ligne>(
      'select acte_id,agence_id,logement_id,colocation_id,duree,jusqu_au::text,renouvelle,alerte_le from cautionnements where acte_id=$1',
      [a],
    )
  ).rows[0]
}

type Lue = {
  id: string
  modele: string
  environnement: string
  cle_scellee: string | null
  contexte_chiffre: string | null
  duree: string
  jusqu_au: string | null
  fin_le: string | null
  motif: string | null
  etat: string
  logement_id: string | null
  logement: string | null
  colocation_id: string | null
  renouvelle: string | null
  renouvele_par: string | null
  dossier_renouvellement: string | null
  evenements: { id: string; nature: string; effet_le: string; recu_le: string | null }[]
}
async function registre(filtre: unknown = 'tous', avant: unknown = null, limite: unknown = 20) {
  return rpc<Lue[]>('cautionnements_de_mon_agence', {
    le_filtre: filtre,
    avant,
    la_limite: limite,
  })
}
const ids = (lignes: Lue[]) => lignes.map((l) => l.id)

async function journal(a = acte) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ action: string; acteur: string | null }>(
      'select action,acteur from journal_signatures where acte_id=$1 order by id',
      [a],
    )
  ).rows
}

/** Une seconde agence verifiee, avec son membre. */
async function autreAgence() {
  await redevenirProprietaire(db)
  const a = randomUUID()
  const u = randomUUID()
  const d = `autre-${a.replaceAll('-', '')}.invalid`
  await db.query("insert into agences(id,nom,domaine) values($1,'Autre agence',$2)", [a, d])
  await db.query("update agences set siren='987654321',carte_pro='CPI autre' where id=$1", [a])
  await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [a])
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    u,
    `intrus@${d}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [a, u],
  )
  return { agence: a, membre: u, domaine: d }
}

/** Un dossier que l'agence vient d'ouvrir, sans rien d'autre. */
async function dossierNeuf(o: { agence?: string; principal?: string | null; age?: string } = {}) {
  await redevenirProprietaire(db)
  const d = randomUUID()
  await db.query(
    `insert into dossiers(id,agence_id,email_locataire,loyer_cents,dossier_principal,cree_le)
     values($1,$2,'renouvele@example.invalid',90000,$3,now()-$4::interval)`,
    [d, o.agence ?? agence, o.principal ?? null, o.age ?? '1 minute'],
  )
  return d
}
const designer = (d: unknown, a: unknown = acte) =>
  rpc<boolean>('designer_renouvellement', { le_dossier: d, l_acte: a })

/** Un collegue de l'agence, avec son adresse confirmee et sa preference. */
async function collegue(nom: string, mode?: 'tous' | 'mes' | 'aucun', confirme = true) {
  await redevenirProprietaire(db)
  const u = randomUUID()
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)', [
    u,
    `${nom}@${domaine}`,
    confirme ? new Date() : null,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'membre')",
    [agence, u],
  )
  if (mode)
    await db.query('insert into preferences_notifications(utilisateur_id,mode) values($1,$2)', [
      u,
      mode,
    ])
  return u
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
  await db.exec('begin')
  agence = randomUUID()
  membre = randomUUID()
  domaine = `registre-${agence.replaceAll('-', '')}.invalid`
  await db.query("insert into agences(id,nom,domaine) values($1,'Agence du registre',$2)", [
    agence,
    domaine,
  ])
  await db.query("update agences set siren='123456789',carte_pro='CPI recette' where id=$1", [
    agence,
  ])
  await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [agence])
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    membre,
    `admin@${domaine}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, membre],
  )
  ;({ dossier, acte } = await acteDe())
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe("la ligne nait avec l'archivage", () => {
  test("un acte qui n'est pas archive n'a pas de ligne", async () => {
    const enCours = await acteDe({ archive: false })
    expect(await ligne(enCours.acte)).toBeUndefined()
    await redevenirProprietaire(db)
    await db.query("update actes_signature set etape='a_valider' where id=$1", [enCours.acte])
    await db.query("update actes_signature set etape='valide',valide_le=now() where id=$1", [
      enCours.acte,
    ])
    expect(await ligne(enCours.acte)).toBeUndefined()
  })

  test("l'engagement a duree determinee donne sa date, l'agence est celle de l'acte", async () => {
    expect(await ligne()).toMatchObject({
      acte_id: acte,
      agence_id: agence,
      duree: 'determinee',
      jusqu_au: await jour(3650),
      logement_id: null,
      colocation_id: null,
      renouvelle: null,
      alerte_le: null,
    })
  })

  test("sans date de fin, l'engagement est a duree indeterminee", async () => {
    const a = await acteDe({ jusquAu: null })
    expect(await ligne(a.acte)).toMatchObject({ duree: 'indeterminee', jusqu_au: null })
  })

  test("sans engagement au moment de l'archivage, la duree reste inconnue", async () => {
    const a = await acteDe({ sansEngagement: true })
    expect(await ligne(a.acte)).toMatchObject({ duree: 'inconnue', jusqu_au: null })
  })

  test('le logement et la colocation du dossier sont repris', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    const colocation = randomUUID()
    await db.query(
      "insert into logements(id,agence_id,libelle) values($1,$2,'T2 rue des Essais')",
      [logement, agence],
    )
    await db.query(
      'insert into colocations(id,agence_id,logement_id,loyer_total_cents) values($1,$2,$3,180000)',
      [colocation, agence, logement],
    )
    const a = await acteDe({ logement, colocation })
    expect(await ligne(a.acte)).toMatchObject({ logement_id: logement, colocation_id: colocation })
  })

  test('le dossier du second garant reprend le logement et la colocation du principal', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    const colocation = randomUUID()
    await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'T3 du principal')", [
      logement,
      agence,
    ])
    await db.query(
      'insert into colocations(id,agence_id,logement_id,loyer_total_cents) values($1,$2,$3,180000)',
      [colocation, agence, logement],
    )
    const principal = await acteDe({ logement, colocation, archive: false })
    const second = await acteDe({ principal: principal.dossier })
    expect(await ligne(second.acte)).toMatchObject({
      logement_id: logement,
      colocation_id: colocation,
    })
  })

  test("archiver deux fois n'inscrit qu'une ligne, et ne la reecrit pas", async () => {
    await redevenirProprietaire(db)
    // Une marque sur la ligne : une reecriture l'effacerait.
    await db.query('update cautionnements set alerte_le=now() where acte_id=$1', [acte])
    await db.query("update actes_signature set etape='en_cours' where id=$1", [acte])
    await db.query("update actes_signature set etape='archive' where id=$1", [acte])
    const relue = await ligne()
    expect(relue).toMatchObject({ duree: 'determinee', jusqu_au: await jour(3650) })
    expect(relue!.alerte_le).not.toBeNull()
    expect(
      (await db.query('select 1 from cautionnements where acte_id=$1', [acte])).rows,
    ).toHaveLength(1)
  })

  test("l'engagement d'un dossier pris est fige : la duree inscrite est celle de l'acte", async () => {
    await redevenirProprietaire(db)
    await db.exec('savepoint fige')
    expect(
      await refus(db, `update engagements set jusqu_au=null where dossier_id='${dossier}'`),
    ).toMatch(/Ce dossier est fige/)
    await db.exec('rollback to savepoint fige')
  })

  test('un logement supprime detache la ligne sans la supprimer', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'A supprimer')", [
      logement,
      agence,
    ])
    const a = await acteDe({ logement })
    await redevenirProprietaire(db)
    await db.query('update dossiers set logement_id=null where id=$1', [a.dossier])
    await db.query('delete from logements where id=$1', [logement])
    expect(await ligne(a.acte)).toMatchObject({ logement_id: null, duree: 'determinee' })
  })

  test('le rattrapage de la migration inscrit les actes deja archives, avec ou sans dossier', async () => {
    const sansDossier = await acteDe()
    const efface = await acteDe()
    await redevenirProprietaire(db)
    await db.query(
      'update actes_signature set cle_scellee=null,contexte_chiffre=null where id=$1',
      [efface.acte],
    )
    await db.query('delete from cautionnements')
    // Le dossier d'un acte ancien a pu disparaitre : la demande s'en detache.
    await db.query('update demandes_signature set dossier_id=null where id=$1', [sansDossier.acte])
    const migration = readFileSync('supabase/migrations/0111_registre_cautionnements.sql', 'utf8')
    const rattrapage = migration.slice(
      migration.indexOf(
        'insert into public.cautionnements(acte_id, agence_id, logement_id, colocation_id, duree, jusqu_au)\nselect',
      ),
      migration.indexOf('-- 3. Ou en est un cautionnement'),
    )
    expect(rattrapage).toMatch(/^insert into public\.cautionnements/)
    await db.exec(rattrapage.slice(0, rattrapage.lastIndexOf(';') + 1))
    expect(await ligne()).toMatchObject({ duree: 'determinee', jusqu_au: await jour(3650) })
    expect(await ligne(sansDossier.acte)).toMatchObject({ duree: 'inconnue', jusqu_au: null })
    // Un acte archive dont la cle est effacee n'a plus rien a dire.
    expect(await ligne(efface.acte)).toBeUndefined()
    // Rejoue, il ne double rien.
    await db.exec(rattrapage.slice(0, rattrapage.lastIndexOf(';') + 1))
    expect((await db.query('select 1 from cautionnements')).rows).toHaveLength(2)
  })
})

describe('personne ne lit les tables', () => {
  test.each(ROLES)('%s ne lit ni n ecrit aucune des trois tables', async (role) => {
    for (const table of ['cautionnements', 'evenements_cautionnement', 'renouvellements']) {
      expect(await refusSous(role, `select * from public.${table}`)).toMatch(/permission denied/)
      expect(await refusSous(role, `delete from public.${table}`)).toMatch(/permission denied/)
    }
    expect(
      await refusSous(
        role,
        `insert into public.cautionnements(acte_id,agence_id,duree) values('${acte}','${agence}','inconnue')`,
      ),
    ).toMatch(/permission denied/)
    expect(
      await refusSous(role, `update public.cautionnements set jusqu_au=null,duree='indeterminee'`),
    ).toMatch(/permission denied/)
  })

  test.each(ROLES.filter((r) => r !== 'authenticated'))(
    "%s n'appelle aucune fonction de l'agence",
    async (role) => {
      for (const appel of [
        `public.cautionnements_de_mon_agence()`,
        `public.cautionnement_de_l_acte('${acte}')`,
        `public.cautionnements_a_surveiller()`,
        `public.exporter_cautionnements()`,
        `public.journal_de_l_acte('${acte}')`,
        `public.journaliser_mise_en_jeu('${acte}')`,
        `public.noter_evenement_cautionnement('${acte}','fin_bail',current_date)`,
        `public.annuler_evenement_cautionnement('${acte}')`,
        `public.designer_renouvellement('${dossier}','${acte}')`,
        `public.renouvellement_du_dossier('${dossier}')`,
      ])
        expect(await refusSous(role, `select ${appel}`)).toMatch(/permission denied/)
    },
  )

  test.each(ROLES.filter((r) => r !== 'serveur'))(
    "%s n'appelle ni l'alerte ni son acquittement",
    async (role) => {
      expect(await refusSous(role, 'select public.echeances_cautionnement_a_alerter()')).toMatch(
        /permission denied/,
      )
      expect(
        await refusSous(
          role,
          `select public.acquitter_alertes_cautionnement(array['${acte}'::uuid])`,
        ),
      ).toMatch(/permission denied/)
    },
  )

  test.each(ROLES)('%s n appelle aucune fonction interne', async (role) => {
    for (const appel of [
      `public.situation_cautionnement('${acte}')`,
      `public.lire_cautionnements('${agence}','tous',null,20,null,true)`,
      `public.compter_cautionnements('${agence}','tous')`,
      `public.inscrire_cautionnement()`,
      `public.oublier_cautionnement()`,
    ])
      expect(await refusSous(role, `select ${appel}`)).toMatch(
        /permission denied|trigger functions can only be called as triggers/,
      )
    // Aucun role n'a le droit d'execution, declencheur ou non.
    await redevenirProprietaire(db)
    const droits = (
      await db.query<{ n: number }>(
        `select count(*)::int n from pg_proc p
          where p.pronamespace='public'::regnamespace
            and p.proname in ('situation_cautionnement','lire_cautionnements','compter_cautionnements','inscrire_cautionnement','oublier_cautionnement')
            and has_function_privilege($1, p.oid, 'execute')`,
        [role],
      )
    ).rows[0]!.n
    expect(droits).toBe(0)
  })
})

describe("ce que l'agence lit", () => {
  test('sa ligne, avec la cle scellee et le contexte chiffre de son acte', async () => {
    await enAgence()
    const lignes = await registre()
    expect(lignes).toHaveLength(1)
    expect(lignes[0]).toMatchObject({
      id: acte,
      modele: 'recette-v1',
      environnement: 'production',
      cle_scellee: `\\x${'01'.repeat(64)}`,
      contexte_chiffre: `\\x${'02'.repeat(40)}`,
      duree: 'determinee',
      jusqu_au: await jour(3650),
      fin_le: await jour(3650),
      motif: 'echeance',
      etat: 'en_cours',
      logement: null,
      renouvelle: null,
      renouvele_par: null,
      dossier_renouvellement: null,
      evenements: [],
    })
  })

  test('le libelle du logement tant que le logement existe', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    await db.query(
      "insert into logements(id,agence_id,libelle) values($1,$2,'T2 rue des Essais')",
      [logement, agence],
    )
    const a = await acteDe({ logement })
    await enAgence()
    const lue = (await registre()).find((l) => l.id === a.acte)!
    expect(lue).toMatchObject({ logement_id: logement, logement: 'T2 rue des Essais' })
  })

  test("la ligne d'un acte, sans la cle ni le contexte", async () => {
    await enAgence()
    const lue = await rpc<Lue>('cautionnement_de_l_acte', { le_id: acte })
    expect(lue).toMatchObject({ id: acte, duree: 'determinee', etat: 'en_cours' })
    expect(lue.cle_scellee).toBeNull()
    expect(lue.contexte_chiffre).toBeNull()
    expect(await rpc('cautionnement_de_l_acte', { le_id: randomUUID() })).toBeNull()
    expect(await rpc('cautionnement_de_l_acte', { le_id: null })).toBeNull()
  })

  test('une autre agence ne lit rien, ni la liste ni la ligne ni le journal', async () => {
    const intrus = await autreAgence()
    await enAgence(intrus.membre)
    expect(await registre()).toEqual([])
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toBeNull()
    expect(await rpc('journal_de_l_acte', { le_id: acte })).toBeNull()
    expect(await rpc('cautionnements_a_surveiller')).toBe(0)
    expect(await rpc('exporter_cautionnements')).toEqual([])
    expect(await rpc('journaliser_mise_en_jeu', { le_id: acte })).toBe(false)
    expect((await journal()).map((j) => j.action)).toEqual([])
  })

  test('sans second facteur, un membre ne lit rien', async () => {
    await redevenirProprietaire(db)
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(await registre()).toEqual([])
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toBeNull()
    expect(await rpc('exporter_cautionnements')).toEqual([])
    expect(await rpc('cautionnements_a_surveiller')).toBe(0)
  })

  test.each(['decouverte', 'suspendue'])(
    'une agence %s ne lit plus son registre',
    async (statut) => {
      await redevenirProprietaire(db)
      await db.query('update agences set statut=$2 where id=$1', [agence, statut])
      await enAgence()
      expect(await registre()).toEqual([])
      expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toBeNull()
      expect(await rpc('exporter_cautionnements')).toEqual([])
      expect(await rpc('journal_de_l_acte', { le_id: acte })).toBeNull()
      expect(await rpc('journaliser_mise_en_jeu', { le_id: acte })).toBe(false)
      expect(await rpc('cautionnements_a_surveiller')).toBe(0)
      expect(
        await rpc('noter_evenement_cautionnement', {
          le_id: acte,
          la_nature: 'fin_bail',
          l_effet: await jour(10),
        }),
      ).toBeNull()
      expect(await journal()).toEqual([])
    },
  )

  test('un inconnu authentifie, sans agence, ne lit rien', async () => {
    await devenir(db, 'authenticated', randomUUID())
    expect(await registre()).toEqual([])
    expect(await rpc('exporter_cautionnements')).toEqual([])
    expect(await rpc('journal_de_l_acte', { le_id: acte })).toBeNull()
  })

  test('un acte dont la conservation est passee sort du registre', async () => {
    const proche = await acteDe({ jusquAu: await jour(30) })
    await enAgence()
    expect(await rpc('cautionnements_a_surveiller')).toBe(1)
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=any($1::uuid[])",
      [[acte, proche.acte]],
    )
    await enAgence()
    expect(await registre()).toEqual([])
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toBeNull()
    // Il ne compte plus non plus : ni au tableau de bord, ni dans l'export.
    expect(await rpc('cautionnements_a_surveiller')).toBe(0)
    expect(await rpc('exporter_cautionnements')).toEqual([])
    expect(await journal(proche.acte)).toEqual([])
    // La ligne existe pourtant encore, tant que la cle n'est pas effacee.
    expect(await ligne(proche.acte)).toBeDefined()
  })

  test('un filtre inconnu ne rend rien, les quatre connus rangent chaque ligne', async () => {
    const proche = await acteDe({ jusquAu: await jour(30) })
    const echu = await acteDe({ jusquAu: await jour(-1) })
    const sansFin = await acteDe({ jusquAu: null })
    await enAgence()
    expect(ids(await registre('tous')).sort()).toEqual(
      [acte, proche.acte, echu.acte, sansFin.acte].sort(),
    )
    expect(ids(await registre('en_cours')).sort()).toEqual([acte, proche.acte, sansFin.acte].sort())
    expect(ids(await registre('fin_proche'))).toEqual([proche.acte])
    expect(ids(await registre('termines'))).toEqual([echu.acte])
    expect(await registre('autre')).toEqual([])
    expect(await registre(null)).toEqual([])
    expect(await registre("tous' or 1=1 --")).toEqual([])
  })

  test('la page suivante reprend apres le dernier acte, du plus recent au plus ancien', async () => {
    const hier = await acteDe({ ilYA: 1 })
    const avantHier = await acteDe({ ilYA: 2 })
    const ancien = await acteDe({ ilYA: 30 })
    await enAgence()
    const premiere = await registre('tous', null, 2)
    expect(ids(premiere)).toEqual([acte, hier.acte])
    const suite = await registre('tous', hier.acte, 2)
    expect(ids(suite)).toEqual([avantHier.acte, ancien.acte])
    expect(await registre('tous', ancien.acte, 2)).toEqual([])
    // Le repere d'une autre agence ne situe rien : la page est vide.
    const intrus = await autreAgence()
    const ailleurs = await acteDe({ agence: intrus.agence })
    await enAgence()
    expect(await registre('tous', ailleurs.acte, 2)).toEqual([])
  })

  test('la taille de page est bornee entre une et cent lignes', async () => {
    for (let i = 0; i < 3; i++) await acteDe({ ilYA: i + 1 })
    await enAgence()
    expect(await registre('tous', null, 0)).toHaveLength(1)
    expect(await registre('tous', null, -5)).toHaveLength(1)
    expect(await registre('tous', null, null)).toHaveLength(4)
    expect(await registre('tous', null, 100000)).toHaveLength(4)
  })

  test('le compteur du tableau de bord ne compte que les fins proches', async () => {
    await enAgence()
    expect(await rpc('cautionnements_a_surveiller')).toBe(0)
    await acteDe({ jusquAu: await jour(90) })
    await acteDe({ jusquAu: await jour(91) })
    await acteDe({ jusquAu: await jour(0) })
    await acteDe({ jusquAu: await jour(-1) })
    await enAgence()
    expect(await rpc('cautionnements_a_surveiller')).toBe(2)
  })
})

describe('ou en est un cautionnement', () => {
  test("l'echeance : en cours, proche a quatre-vingt-dix jours, terminee le lendemain", async () => {
    const cas: [number, string][] = [
      [91, 'en_cours'],
      [90, 'fin_proche'],
      [1, 'fin_proche'],
      [0, 'fin_proche'],
      [-1, 'termine'],
    ]
    for (const [dans, etat] of cas) {
      const a = await acteDe({ jusquAu: await jour(dans) })
      await enAgence()
      const lue = await rpc<Lue>('cautionnement_de_l_acte', { le_id: a.acte })
      expect([dans, lue.etat, lue.motif, lue.fin_le]).toEqual([
        dans,
        etat,
        'echeance',
        await jour(dans),
      ])
    }
  })

  test('une duree indeterminee sans evenement reste en cours, sans date de fin', async () => {
    const a = await acteDe({ jusquAu: null })
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: a.acte })).toMatchObject({
      etat: 'en_cours',
      fin_le: null,
      motif: null,
    })
  })

  test("la fin la plus proche l'emporte, et la fin du bail a egalite", async () => {
    const a = await acteDe({ jusquAu: null, ilYA: 400 })
    await enAgence()
    const resiliation = await rpc<string>('noter_evenement_cautionnement', {
      le_id: a.acte,
      la_nature: 'resiliation',
      l_effet: await jour(200),
      la_reception: await jour(-10),
    })
    expect(resiliation).toMatch(/^[0-9a-f-]{36}$/)
    expect(await rpc('cautionnement_de_l_acte', { le_id: a.acte })).toMatchObject({
      etat: 'en_cours',
      motif: 'resiliation',
      fin_le: await jour(200),
    })
    await rpc('noter_evenement_cautionnement', {
      le_id: a.acte,
      la_nature: 'fin_bail',
      l_effet: await jour(40),
    })
    expect(await rpc('cautionnement_de_l_acte', { le_id: a.acte })).toMatchObject({
      etat: 'fin_proche',
      motif: 'fin_bail',
      fin_le: await jour(40),
    })
    // A egalite de date, la fin du bail est le motif retenu.
    const b = await acteDe({ jusquAu: await jour(60), ilYA: 400 })
    await enAgence()
    await rpc('noter_evenement_cautionnement', {
      le_id: b.acte,
      la_nature: 'fin_bail',
      l_effet: await jour(60),
    })
    expect(await rpc('cautionnement_de_l_acte', { le_id: b.acte })).toMatchObject({
      motif: 'fin_bail',
      fin_le: await jour(60),
    })
  })

  test('un evenement passe termine le cautionnement, son annulation le rouvre', async () => {
    const a = await acteDe({ jusquAu: await jour(3000), ilYA: 400 })
    await enAgence()
    const fin = await rpc<string>('noter_evenement_cautionnement', {
      le_id: a.acte,
      la_nature: 'fin_bail',
      l_effet: await jour(-3),
    })
    expect(await rpc('cautionnement_de_l_acte', { le_id: a.acte })).toMatchObject({
      etat: 'termine',
      motif: 'fin_bail',
    })
    expect(ids(await registre('termines'))).toEqual([a.acte])
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: fin })).toBe(true)
    expect(await rpc('cautionnement_de_l_acte', { le_id: a.acte })).toMatchObject({
      etat: 'en_cours',
      motif: 'echeance',
      evenements: [],
    })
  })
})

describe("ce que l'agence note", () => {
  let ancien: string
  beforeEach(async () => {
    ancien = (await acteDe({ jusquAu: null, ilYA: 400 })).acte
    await enAgence()
  })
  const noter = (args: Record<string, unknown>) =>
    rpc<string | null>('noter_evenement_cautionnement', { le_id: ancien, ...args })

  test('la fin du bail, avec qui et quand', async () => {
    const id = await noter({ la_nature: 'fin_bail', l_effet: await jour(10) })
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    await redevenirProprietaire(db)
    expect(
      (
        await db.query(
          'select acte_id,nature,effet_le::text,recu_le,saisi_par,annule_le from evenements_cautionnement where id=$1',
          [id],
        )
      ).rows,
    ).toEqual([
      {
        acte_id: ancien,
        nature: 'fin_bail',
        effet_le: await jour(10),
        recu_le: null,
        saisi_par: membre,
        annule_le: null,
      },
    ])
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: ancien })).toMatchObject({
      evenements: [{ id, nature: 'fin_bail', effet_le: await jour(10), recu_le: null }],
    })
  })

  test('la resiliation exige sa date de reception, la fin du bail la refuse', async () => {
    expect(await noter({ la_nature: 'resiliation', l_effet: await jour(100) })).toBeNull()
    expect(
      await noter({
        la_nature: 'fin_bail',
        l_effet: await jour(100),
        la_reception: await jour(-1),
      }),
    ).toBeNull()
    expect(
      await noter({
        la_nature: 'resiliation',
        l_effet: await jour(100),
        la_reception: await jour(-1),
      }),
    ).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('un engagement a duree determinee ne se resilie pas, mais son bail peut finir', async () => {
    const determine = await acteDe({ jusquAu: await jour(900), ilYA: 400 })
    await enAgence()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: determine.acte,
        la_nature: 'resiliation',
        l_effet: await jour(100),
        la_reception: await jour(-1),
      }),
    ).toBeNull()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: determine.acte,
        la_nature: 'fin_bail',
        l_effet: await jour(100),
      }),
    ).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('les dates impossibles sont refusees', async () => {
    // Avant la signature de l'acte.
    expect(await noter({ la_nature: 'fin_bail', l_effet: await jour(-401) })).toBeNull()
    // A plus de trente ans.
    expect(await noter({ la_nature: 'fin_bail', l_effet: await jour(10959) })).toBeNull()
    // Recue demain, recue apres l'effet, recue avant la signature.
    for (const [effet, reception] of [
      [100, 1],
      [-20, -10],
      [100, -401],
    ] as const)
      expect(
        await noter({
          la_nature: 'resiliation',
          l_effet: await jour(effet),
          la_reception: await jour(reception),
        }),
      ).toBeNull()
    expect(await noter({ la_nature: 'autre', l_effet: await jour(1) })).toBeNull()
    expect(await noter({ la_nature: null, l_effet: await jour(1) })).toBeNull()
    expect(await noter({ la_nature: 'fin_bail', l_effet: null })).toBeNull()
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from evenements_cautionnement')).rows).toEqual([])
  })

  test("les bornes acceptees : le jour de la signature, trente ans, recue aujourd'hui", async () => {
    expect(await noter({ la_nature: 'fin_bail', l_effet: await jour(-400) })).not.toBeNull()
    const b = await acteDe({ jusquAu: null, ilYA: 400 })
    await enAgence()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: b.acte,
        la_nature: 'fin_bail',
        l_effet: await jour(10958),
      }),
    ).not.toBeNull()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: b.acte,
        la_nature: 'resiliation',
        l_effet: await jour(0),
        la_reception: await jour(0),
      }),
    ).not.toBeNull()
  })

  test('le jour de la signature se compte a Paris, pas a Greenwich', async () => {
    // Archive a 23 h 30 en temps universel : deja le lendemain a Paris.
    await redevenirProprietaire(db)
    await db.query(
      `update actes_signature
          set archive_le=(((now() at time zone 'UTC')::date - 10) + time '23:30') at time zone 'UTC'
        where id=$1`,
      [ancien],
    )
    const { utc, paris } = (
      await db.query<{ utc: string; paris: string }>(
        `select (archive_le at time zone 'UTC')::date::text utc,
                (archive_le at time zone 'Europe/Paris')::date::text paris
           from actes_signature where id=$1`,
        [ancien],
      )
    ).rows[0]!
    expect(paris).not.toBe(utc)
    await enAgence()
    expect(await noter({ la_nature: 'fin_bail', l_effet: utc })).toBeNull()
    expect(await noter({ la_nature: 'fin_bail', l_effet: paris })).not.toBeNull()
  })

  test("un seul evenement en vigueur par nature : annuler d'abord, et l'annulation reste", async () => {
    const premier = await noter({ la_nature: 'fin_bail', l_effet: await jour(10) })
    expect(await noter({ la_nature: 'fin_bail', l_effet: await jour(20) })).toBeNull()
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: premier })).toBe(true)
    // Deja annule : rien a annuler.
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: premier })).toBe(false)
    const second = await noter({ la_nature: 'fin_bail', l_effet: await jour(20) })
    expect(second).not.toBeNull()
    await redevenirProprietaire(db)
    expect(
      (
        await db.query(
          'select id,annule_le is not null annule,annule_par from evenements_cautionnement where acte_id=$1 order by saisi_le',
          [ancien],
        )
      ).rows,
    ).toEqual([
      { id: premier, annule: true, annule_par: membre },
      { id: second, annule: false, annule_par: null },
    ])
  })

  test("une autre agence ne note rien et n'annule rien", async () => {
    const id = await noter({ la_nature: 'fin_bail', l_effet: await jour(10) })
    const intrus = await autreAgence()
    await enAgence(intrus.membre)
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: ancien,
        la_nature: 'resiliation',
        l_effet: await jour(10),
        la_reception: await jour(-1),
      }),
    ).toBeNull()
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: id })).toBe(false)
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: randomUUID() })).toBe(false)
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: null })).toBe(false)
  })

  test('rien ne se note sur un acte efface ou dont la conservation est passee', async () => {
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [ancien],
    )
    await enAgence()
    expect(await noter({ la_nature: 'fin_bail', l_effet: await jour(10) })).toBeNull()
  })
})

describe("l'export et le journal", () => {
  test("l'export rend les lignes et note chaque acte avant de les rendre", async () => {
    const second = await acteDe({ ilYA: 1 })
    await enAgence()
    const lignes = await rpc<Lue[]>('exporter_cautionnements', { le_filtre: 'tous', avant: null })
    expect(ids(lignes)).toEqual([acte, second.acte])
    expect(lignes[0]!.cle_scellee).toBe(`\\x${'01'.repeat(64)}`)
    expect(await journal()).toEqual([{ action: 'registre_exporte', acteur: membre }])
    expect(await journal(second.acte)).toEqual([{ action: 'registre_exporte', acteur: membre }])
    // La page suivante, vide, ne note rien.
    await enAgence()
    expect(await rpc('exporter_cautionnements', { le_filtre: 'tous', avant: second.acte })).toEqual(
      [],
    )
    expect(await journal()).toHaveLength(1)
  })

  test("un filtre qui ne retient rien n'ecrit rien au journal", async () => {
    await enAgence()
    expect(await rpc('exporter_cautionnements', { le_filtre: 'termines', avant: null })).toEqual([])
    expect(await rpc('exporter_cautionnements', { le_filtre: 'autre', avant: null })).toEqual([])
    expect(await journal()).toEqual([])
  })

  test("au-dela de mille lignes, l'export ne rend rien et ne note rien", async () => {
    // Mille actes de plus, archives d'un coup : avec celui du decor, mille et un.
    await redevenirProprietaire(db)
    await db.query(
      `with n as (select gen_random_uuid() id from generate_series(1, 1000)),
       d as (insert into demandes_signature(id,source_dossier,environnement,empreinte_acte)
             select id, gen_random_uuid(), 'production', repeat('a', 64) from n returning id),
       a as (insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,
               contexte_chiffre,expire_signature,conserver_jusqu_au,etape,valide_le,archive_le)
             select id, $1, 'recette-v1', 1, $2, $3, now()+interval '2 days',
                    now()+interval '10 years', 'archive', now(), now()-interval '1 day'
               from d returning id)
       insert into cautionnements(acte_id,agence_id,duree,jusqu_au)
       select id, $1, 'determinee', $4::date from a`,
      [agence, Buffer.alloc(64, 1), Buffer.alloc(40, 2), await jour(-1)],
    )
    await enAgence()
    expect(await rpc('exporter_cautionnements', { le_filtre: 'tous', avant: null })).toBeNull()
    // Le refus vaut pour chaque page, pas seulement pour la premiere.
    expect(await rpc('exporter_cautionnements', { le_filtre: 'tous', avant: acte })).toBeNull()
    await redevenirProprietaire(db)
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from journal_signatures where action='registre_exporte'",
        )
      ).rows[0]!.n,
    ).toBe(0)
    // Mille lignes exactement s'exportent : les mille terminees, cent par appel.
    await enAgence()
    const page = await rpc<Lue[]>('exporter_cautionnements', { le_filtre: 'termines', avant: null })
    expect(page).toHaveLength(100)
    expect(page.every((l) => l.etat === 'termine')).toBe(true)
    await redevenirProprietaire(db)
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from journal_signatures where action='registre_exporte'",
        )
      ).rows[0]!.n,
    ).toBe(100)
    // Le filtre du decor, lui, ne compte qu'une ligne.
    await enAgence()
    expect(
      ids(await rpc<Lue[]>('exporter_cautionnements', { le_filtre: 'en_cours', avant: null })),
    ).toEqual([acte])
  })

  test("le journal de l'acte : les faits, leur date, et qui sans le nommer", async () => {
    await redevenirProprietaire(db)
    await db.query(
      "insert into journal_signatures(acte_id,action,acteur) values($1,'prepare',$2)",
      [acte, membre],
    )
    await db.query("insert into journal_signatures(acte_id,action) values($1,'valide')", [acte])
    await db.query("insert into journal_signatures(acte_id,action) values($1,'archive')", [acte])
    await enAgence()
    expect(await rpc('journaliser_mise_en_jeu', { le_id: acte })).toBe(true)
    const lu = await rpc<{ action: string; quand: string; agence: boolean; acces: boolean }[]>(
      'journal_de_l_acte',
      { le_id: acte },
    )
    expect(lu.map((j) => [j.action, j.agence, j.acces])).toEqual([
      ['prepare', true, false],
      ['valide', false, false],
      ['archive', false, false],
      ['mise_en_jeu', true, false],
    ])
    expect(lu.every((j) => !Number.isNaN(Date.parse(j.quand)))).toBe(true)
    // Aucun identifiant de membre ne sort.
    expect(JSON.stringify(lu)).not.toContain(membre)
  })

  test('le journal rend les trois cents premiers faits, pas un de plus', async () => {
    await redevenirProprietaire(db)
    await db.query("insert into journal_signatures(acte_id,action) values($1,'prepare')", [acte])
    await db.query(
      "insert into journal_signatures(acte_id,action) select $1,'ouvert' from generate_series(1,299)",
      [acte],
    )
    await db.query("insert into journal_signatures(acte_id,action) values($1,'archive')", [acte])
    await enAgence()
    const lu = await rpc<{ action: string }[]>('journal_de_l_acte', { le_id: acte })
    expect(lu).toHaveLength(300)
    expect(lu[0]!.action).toBe('prepare')
    // Le trois cent unieme fait, le plus recent, n'y est pas.
    expect(lu.some((j) => j.action === 'archive')).toBe(false)
  })

  test("la mise en jeu ne se note que pour un acte archive de l'agence", async () => {
    const enCours = await acteDe({ archive: false })
    await enAgence()
    expect(await rpc('journaliser_mise_en_jeu', { le_id: enCours.acte })).toBe(false)
    expect(await rpc('journaliser_mise_en_jeu', { le_id: randomUUID() })).toBe(false)
    expect(await rpc('journaliser_mise_en_jeu', { le_id: null })).toBe(false)
    expect(await rpc('journal_de_l_acte', { le_id: enCours.acte })).toBeNull()
    expect(await journal(enCours.acte)).toEqual([])
  })

  test('le garant, sous son lien, ne lit ni le registre ni le journal', async () => {
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set statut='signe',expire_le=now()+interval '10 days' where id=$1",
      [dossier],
    )
    await devenirPorteur(db, dossier, 'garant')
    for (const appel of [
      `public.cautionnements_de_mon_agence()`,
      `public.cautionnement_de_l_acte('${acte}')`,
      `public.exporter_cautionnements()`,
      `public.journal_de_l_acte('${acte}')`,
      `public.journaliser_mise_en_jeu('${acte}')`,
      `public.noter_evenement_cautionnement('${acte}','fin_bail',current_date)`,
    ]) {
      await db.exec('savepoint porteur')
      expect(await refus(db, `select ${appel}`)).toMatch(/permission denied/)
      await db.exec('rollback to savepoint porteur')
    }
    // Il lit pourtant son acte : le refus tient aux fonctions, pas a son lien.
    expect(await rpc('acte_signature_accessible', { le_id: acte })).toBe(true)
  })
})

describe('le renouvellement', () => {
  /** Le dossier de renouvellement suit son cours, jusqu'a son propre acte archive. */
  async function signer(d: string) {
    await redevenirProprietaire(db)
    const nouveau = randomUUID()
    await db.query(
      `insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le)
       values($1,'loyer',100000,null,true,'Fictif','Essai',$2,now())`,
      [d, MENTION],
    )
    await db.query(
      "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
      [d],
    )
    await db.query(
      `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
       values($1,$2,$2,'production',$3)`,
      [nouveau, d, 'b'.repeat(64)],
    )
    await db.query(
      `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,expire_signature,conserver_jusqu_au)
       values($1,$2,'recette-v1',1,$3,$4,now()+interval '2 days',now()+interval '10 years')`,
      [nouveau, agence, Buffer.alloc(64, 3), Buffer.alloc(40, 4)],
    )
    await archiver(nouveau, d)
    return nouveau
  }

  test("un dossier neuf de l'agence designe l'acte qu'il renouvelle, une seule fois", async () => {
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d)).toBe(true)
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBe(acte)
    // Le lien pose ne se deplace pas.
    const autre = await acteDe({ ilYA: 2 })
    await enAgence()
    expect(await designer(d, autre.acte)).toBe(false)
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBe(acte)
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      dossier_renouvellement: d,
      renouvele_par: null,
    })
  })

  test('refuse : dossier ancien, deja avance, de demonstration, second garant, autre agence', async () => {
    const vieux = await dossierNeuf({ age: '16 minutes' })
    const avance = await dossierNeuf()
    const demo = await dossierNeuf()
    const second = await dossierNeuf({ principal: dossier })
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [avance])
    await db.query('update dossiers set demonstration=true where id=$1', [demo])
    const intrus = await autreAgence()
    const ailleurs = await dossierNeuf({ agence: intrus.agence })
    const acteAilleurs = await acteDe({ agence: intrus.agence })
    const pasArchive = await acteDe({ archive: false })
    const bon = await dossierNeuf()
    await enAgence()
    for (const d of [vieux, avance, demo, second, ailleurs, randomUUID(), null])
      expect([d, await designer(d)]).toEqual([d, false])
    // Le bon dossier, mais un acte d'ailleurs, non archive, inconnu ou absent.
    for (const a of [acteAilleurs.acte, pasArchive.acte, randomUUID(), null])
      expect([a, await designer(bon, a)]).toEqual([a, false])
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from renouvellements')).rows).toEqual([])
    // L'autre agence ne designe pas notre acte depuis son propre dossier.
    await enAgence(intrus.membre)
    expect(await designer(ailleurs, acte)).toBe(false)
    expect(await rpc('renouvellement_du_dossier', { le_dossier: bon })).toBeNull()
  })

  test("a l'archivage du nouvel acte, il porte l'acte qu'il renouvelle", async () => {
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d)).toBe(true)
    const nouveau = await signer(d)
    expect(await ligne(nouveau)).toMatchObject({ renouvelle: acte, duree: 'indeterminee' })
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      renouvele_par: nouveau,
      // Le dossier est signe : le renouvellement n'est plus « en cours ».
      dossier_renouvellement: null,
    })
    expect(await rpc('cautionnement_de_l_acte', { le_id: nouveau })).toMatchObject({
      renouvelle: acte,
      renouvele_par: null,
    })
  })

  test("a l'archivage, un lien pose vers l'acte d'une autre agence n'est pas repris", async () => {
    // `designer_renouvellement` ne pose jamais ce lien. Pose quand meme, il
    // ne relie pas les registres de deux agences.
    const intrus = await autreAgence()
    const ailleurs = await acteDe({ agence: intrus.agence })
    const d = await dossierNeuf()
    await redevenirProprietaire(db)
    await db.query('insert into renouvellements(dossier_id,acte_id) values($1,$2)', [
      d,
      ailleurs.acte,
    ])
    const nouveau = await signer(d)
    expect(await ligne(nouveau)).toMatchObject({ agence_id: agence, renouvelle: null })
  })

  test("l'acte d'une autre agence ne se dit pas le renouvellement du notre", async () => {
    const intrus = await autreAgence()
    const ailleurs = await acteDe({ agence: intrus.agence })
    await redevenirProprietaire(db)
    await db.query('update cautionnements set renouvelle=$1 where acte_id=$2', [
      acte,
      ailleurs.acte,
    ])
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      id: acte,
      renouvele_par: null,
    })
    const page = await registre()
    expect(page).toHaveLength(1)
    expect(JSON.stringify(page)).not.toContain(ailleurs.acte)
  })

  test('un acte de test ne se renouvelle pas : le dossier ouvert serait reel', async () => {
    const essai = await acteDe({ environnement: 'sandbox', ilYA: 2 })
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d, essai.acte)).toBe(false)
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBeNull()
    // Le meme dossier designe sans peine un acte reel.
    expect(await designer(d)).toBe(true)
  })

  test('un seul renouvellement a la fois, et aucun pour un acte deja renouvele', async () => {
    const premier = await dossierNeuf()
    const second = await dossierNeuf()
    await enAgence()
    expect(await designer(premier)).toBe(true)
    // Un autre dossier ne renouvelle pas le meme acte tant que le premier court.
    expect(await designer(second)).toBe(false)
    // Rappeler la fonction pour le premier ne pose pas de second lien.
    expect(await designer(premier)).toBe(false)
    await redevenirProprietaire(db)
    expect((await db.query('select dossier_id from renouvellements')).rows).toEqual([
      { dossier_id: premier },
    ])
    // Le premier refuse, la place est libre.
    await db.query("update dossiers set statut='refuse' where id=$1", [premier])
    await enAgence()
    expect(await designer(second)).toBe(true)
    // Une fois renouvele par un acte archive, plus aucun dossier ne le designe.
    const suivant = await acteDe({ ilYA: 0 })
    await redevenirProprietaire(db)
    await db.query('update cautionnements set renouvelle=$1 where acte_id=$2', [acte, suivant.acte])
    await db.query("update dossiers set statut='refuse' where id=$1", [second])
    const troisieme = await dossierNeuf()
    await enAgence()
    expect(await designer(troisieme)).toBe(false)
  })

  test('un dossier de renouvellement refuse ou expire ne compte plus comme en cours', async () => {
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d)).toBe(true)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [d])
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      dossier_renouvellement: null,
    })
    // Supprime avec son dossier, le lien ne laisse rien.
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [d])
    expect((await db.query('select 1 from renouvellements')).rows).toEqual([])
  })

  test('un dossier de renouvellement echu ne compte plus, avant meme que son statut le dise', async () => {
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d)).toBe(true)
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBe(acte)
    // Sa date est passee, la maintenance ne l'a pas encore marque.
    await redevenirProprietaire(db)
    await db.query("update dossiers set expire_le=now()-interval '10 seconds' where id=$1", [d])
    expect(
      (await db.query<{ statut: string }>('select statut from dossiers where id=$1', [d])).rows,
    ).toEqual([{ statut: 'ouvert' }])
    await enAgence()
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      dossier_renouvellement: null,
    })
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBeNull()
    // La place est libre pour un autre dossier.
    const suivant = await dossierNeuf()
    await enAgence()
    expect(await designer(suivant)).toBe(true)
    expect(await rpc('cautionnement_de_l_acte', { le_id: acte })).toMatchObject({
      dossier_renouvellement: suivant,
    })
  })

  test("le dossier ne dit plus l'acte qu'il renouvelle quand sa conservation est passee", async () => {
    const d = await dossierNeuf()
    await enAgence()
    expect(await designer(d)).toBe(true)
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [acte],
    )
    await enAgence()
    expect(await rpc('renouvellement_du_dossier', { le_dossier: d })).toBeNull()
  })
})

describe('deux verrous : la ligne et son acte', () => {
  // Chaque fonction exige que la ligne du registre et l'acte soient tous deux
  // de l'agence qui appelle. Ils disent d'ordinaire la meme agence. Ici la
  // ligne d'un acte de l'agence est rattachee a une autre par erreur : ni
  // l'une ni l'autre n'en lit ni n'en ecrit rien.
  test("une ligne rattachee a une autre agence que son acte n'est a personne", async () => {
    const intrus = await autreAgence()
    const egare = (await acteDe({ jusquAu: await jour(30), ilYA: 400 })).acte
    const neufs = new Map([
      [membre, await dossierNeuf()],
      [intrus.membre, await dossierNeuf({ agence: intrus.agence })],
    ])
    await redevenirProprietaire(db)
    await db.query('update cautionnements set agence_id=$1 where acte_id=$2', [
      intrus.agence,
      egare,
    ])
    const evenement = (
      await db.query<{ id: string }>(
        `insert into evenements_cautionnement(acte_id,nature,effet_le,recu_le)
         values($1,'resiliation',$2,$3) returning id`,
        [egare, await jour(60), await jour(-1)],
      )
    ).rows[0]!.id

    for (const [qui, neuf] of neufs) {
      await enAgence(qui)
      // L'acte reste lisible par son agence : le refus tient a la ligne.
      expect(await rpc('acte_signature_accessible', { le_id: egare })).toBe(qui === membre)
      expect(ids(await registre('tous'))).toEqual(qui === membre ? [acte] : [])
      expect(await registre('fin_proche')).toEqual([])
      expect(await rpc('cautionnement_de_l_acte', { le_id: egare })).toBeNull()
      expect(await rpc('cautionnements_a_surveiller')).toBe(0)
      expect(
        await rpc('exporter_cautionnements', { le_filtre: 'fin_proche', avant: null }),
      ).toEqual([])
      expect(await rpc('journal_de_l_acte', { le_id: egare })).toBeNull()
      expect(await rpc('journaliser_mise_en_jeu', { le_id: egare })).toBe(false)
      expect(
        await rpc('noter_evenement_cautionnement', {
          le_id: egare,
          la_nature: 'fin_bail',
          l_effet: await jour(10),
        }),
      ).toBeNull()
      expect(await rpc('annuler_evenement_cautionnement', { l_evenement: evenement })).toBe(false)
      expect(await designer(neuf, egare)).toBe(false)
    }
    await redevenirProprietaire(db)
    expect(await journal(egare)).toEqual([])
    expect(
      (
        await db.query(
          'select id,nature,annule_le from evenements_cautionnement where acte_id=$1',
          [egare],
        )
      ).rows,
    ).toEqual([{ id: evenement, nature: 'resiliation', annule_le: null }])
    expect((await db.query('select 1 from renouvellements')).rows).toEqual([])

    // Un lien de renouvellement pose a la main vers cet acte ne se lit pas non
    // plus, ni par l'agence de l'acte ni par celle du dossier.
    const ailleurs = neufs.get(intrus.membre)!
    await db.query('insert into renouvellements(dossier_id,acte_id) values($1,$2)', [
      ailleurs,
      egare,
    ])
    for (const qui of neufs.keys()) {
      await enAgence(qui)
      expect(await rpc('renouvellement_du_dossier', { le_dossier: ailleurs })).toBeNull()
    }
  })

  test("une ligne posee sur un acte qui n'est pas archive ne se lit pas", async () => {
    // La ligne nait a l'archivage. Posee avant par erreur, elle attend.
    const enCours = (await acteDe({ archive: false })).acte
    await redevenirProprietaire(db)
    await db.query(
      "insert into cautionnements(acte_id,agence_id,duree,jusqu_au) values($1,$2,'determinee',$3)",
      [enCours, agence, await jour(30)],
    )
    await enAgence()
    // L'agence lit pourtant cet acte en cours : le refus tient a son etape.
    expect(await rpc('acte_signature_accessible', { le_id: enCours })).toBe(true)
    expect(ids(await registre('tous'))).toEqual([acte])
    expect(await rpc('cautionnement_de_l_acte', { le_id: enCours })).toBeNull()
    expect(await rpc('cautionnements_a_surveiller')).toBe(0)
    expect(await rpc('exporter_cautionnements', { le_filtre: 'fin_proche', avant: null })).toEqual(
      [],
    )
    expect(await rpc('journal_de_l_acte', { le_id: enCours })).toBeNull()
    expect(await rpc('journaliser_mise_en_jeu', { le_id: enCours })).toBe(false)
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: enCours,
        la_nature: 'fin_bail',
        l_effet: await jour(10),
      }),
    ).toBeNull()
    expect(await designer(await dossierNeuf(), enCours)).toBe(false)
    expect(await journal(enCours)).toEqual([])
  })
})

describe("l'alerte avant l'echeance", () => {
  type Alerte = {
    agence: string
    actes: string[]
    premiere: string
    nombre: number
    contacts: string[]
  }
  const aAlerter = async () => {
    await devenir(db, 'serveur')
    return rpc<Alerte[]>('echeances_cautionnement_a_alerter')
  }
  const acquitter = async (actes: unknown) => {
    await devenir(db, 'serveur')
    return rpc<number>('acquitter_alertes_cautionnement', { les_actes: actes })
  }

  test("rien tant qu'aucune echeance n'entre dans les quatre-vingt-dix jours", async () => {
    await acteDe({ jusquAu: await jour(91) })
    await acteDe({ jusquAu: null })
    expect(await aAlerter()).toEqual([])
  })

  test("l'agence, ses actes du plus proche au plus lointain, et ses contacts", async () => {
    const loin = await acteDe({ jusquAu: await jour(90) })
    const pres = await acteDe({ jusquAu: await jour(5) })
    const aujourdHui = await acteDe({ jusquAu: await jour(0) })
    await acteDe({ jusquAu: await jour(-1) })
    expect(await aAlerter()).toEqual([
      {
        agence,
        actes: [aujourdHui.acte, pres.acte, loin.acte],
        premiere: await jour(0),
        nombre: 3,
        contacts: [`admin@${domaine}`],
      },
    ])
  })

  test("les contacts suivent les preferences : seul « aucun » fait taire l'alerte", async () => {
    await acteDe({ jusquAu: await jour(30) })
    await collegue('tous', 'tous')
    await collegue('mes', 'mes')
    await collegue('aucun', 'aucun')
    await collegue('non-confirme', 'tous', false)
    // Une adresse hors du domaine de l'agence n'est pas un contact.
    await redevenirProprietaire(db)
    const exterieur = randomUUID()
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
      exterieur,
      'exterieur@ailleurs.invalid',
    ])
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'membre')",
      [agence, exterieur],
    )
    expect((await aAlerter())[0]!.contacts).toEqual(
      [`admin@${domaine}`, `mes@${domaine}`, `tous@${domaine}`].sort(),
    )
  })

  test("sans contact, l'agence est rendue quand meme : l'alerte s'acquitte", async () => {
    const a = await acteDe({ jusquAu: await jour(30) })
    await redevenirProprietaire(db)
    await db.query(
      "insert into preferences_notifications(utilisateur_id,mode) values($1,'aucun')",
      [membre],
    )
    expect(await aAlerter()).toMatchObject([{ agence, actes: [a.acte], contacts: [] }])
  })

  test("n'alertent pas : un acte de test, une agence non verifiee, un acte efface", async () => {
    await acteDe({ jusquAu: await jour(30), environnement: 'sandbox' })
    const efface = await acteDe({ jusquAu: await jour(30) })
    const intrus = await autreAgence()
    await acteDe({ jusquAu: await jour(30), agence: intrus.agence })
    await redevenirProprietaire(db)
    await db.query("update agences set statut='decouverte' where id=$1", [intrus.agence])
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [efface.acte],
    )
    expect(await aAlerter()).toEqual([])
  })

  test("n'alertent pas : un bail deja fini avant l'echeance, un acte deja renouvele", async () => {
    const fini = await acteDe({ jusquAu: await jour(30), ilYA: 400 })
    const renouvele = await acteDe({ jusquAu: await jour(40), ilYA: 400 })
    const nouveau = await acteDe({ jusquAu: null })
    await redevenirProprietaire(db)
    await db.query('update cautionnements set renouvelle=$2 where acte_id=$1', [
      nouveau.acte,
      renouvele.acte,
    ])
    await enAgence()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: fini.acte,
        la_nature: 'fin_bail',
        l_effet: await jour(10),
      }),
    ).not.toBeNull()
    expect(await aAlerter()).toEqual([])
    // Une fin de bail posterieure a l'echeance ne dispense pas de l'alerte.
    const apres = await acteDe({ jusquAu: await jour(30), ilYA: 400 })
    await enAgence()
    await rpc('noter_evenement_cautionnement', {
      le_id: apres.acte,
      la_nature: 'fin_bail',
      l_effet: await jour(60),
    })
    expect(await aAlerter()).toMatchObject([{ actes: [apres.acte] }])
  })

  test("acquittee, l'alerte ne revient pas, et l'acquittement ne se rejoue pas", async () => {
    const a = await acteDe({ jusquAu: await jour(30) })
    const b = await acteDe({ jusquAu: await jour(31) })
    expect(await acquitter([a.acte])).toBe(1)
    expect(await acquitter([a.acte])).toBe(0)
    expect((await ligne(a.acte))!.alerte_le).not.toBeNull()
    expect(await aAlerter()).toMatchObject([{ actes: [b.acte], nombre: 1 }])
    // Un engagement a duree indeterminee n'a pas d'alerte a acquitter.
    const sansFin = await acteDe({ jusquAu: null })
    expect(await acquitter([sansFin.acte, randomUUID()])).toBe(0)
    expect(await acquitter(null)).toBe(0)
    expect(await acquitter([])).toBe(0)
  })

  test('cinquante actes par agence et par passage, pas davantage', async () => {
    await redevenirProprietaire(db)
    const fin = await jour(20)
    // Soixante actes archives d'un coup, sans passer par soixante dossiers.
    await db.query(
      `with n as (select gen_random_uuid() id from generate_series(1,60)),
       d as (insert into demandes_signature(id,source_dossier,environnement,empreinte_acte)
             select id,gen_random_uuid(),'production',encode(sha256(id::text::bytea),'hex') from n returning id),
       a as (insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,expire_signature,conserver_jusqu_au,etape,archive_le)
             select id,$1,'recette-v1',1,$2,$3,now()+interval '2 days',now()+interval '10 years','archive',now() from d returning id)
       insert into cautionnements(acte_id,agence_id,duree,jusqu_au) select id,$1,'determinee',$4::date from a`,
      [agence, Buffer.alloc(64, 1), Buffer.alloc(40, 2), fin],
    )
    const alertes = await aAlerter()
    expect(alertes).toHaveLength(1)
    expect(alertes[0]!.actes).toHaveLength(50)
    expect(alertes[0]!.nombre).toBe(50)
    expect(await acquitter(alertes[0]!.actes)).toBe(50)
    const restants = (await aAlerter())[0]!.actes
    expect(restants).toHaveLength(10)
    // Plus de cinquante identifiants d'un coup : rien n'est acquitte, pas meme
    // les dix actes qui pouvaient l'etre.
    expect(await acquitter([...restants, ...Array.from({ length: 41 }, () => randomUUID())])).toBe(
      0,
    )
    expect((await aAlerter())[0]!.actes).toEqual(restants)
  })
})

describe("l'effacement de la cle emporte la ligne", () => {
  test('la ligne, ses evenements et ses renouvellements partent avec la cle', async () => {
    const ancien = await acteDe({ jusquAu: null, ilYA: 400 })
    const suivant = await acteDe({ ilYA: 1 })
    await redevenirProprietaire(db)
    await db.query('update cautionnements set renouvelle=$2 where acte_id=$1', [
      suivant.acte,
      ancien.acte,
    ])
    const d = randomUUID()
    await db.query(
      "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'r@example.invalid',90000)",
      [d, agence],
    )
    await db.query('insert into renouvellements(dossier_id,acte_id) values($1,$2)', [
      d,
      ancien.acte,
    ])
    await enAgence()
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: ancien.acte,
        la_nature: 'fin_bail',
        l_effet: await jour(10),
      }),
    ).not.toBeNull()
    // La fin de conservation, par la fonction de la 0058.
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [ancien.acte],
    )
    await devenir(db, 'serveur')
    expect(await rpc('expirer_archives_signature')).toBe(1)
    expect(await ligne(ancien.acte)).toBeUndefined()
    await redevenirProprietaire(db)
    expect((await db.query('select 1 from evenements_cautionnement')).rows).toEqual([])
    expect((await db.query('select 1 from renouvellements')).rows).toEqual([])
    // L'acte suivant reste, sans pointer vers un acte efface.
    expect(await ligne(suivant.acte)).toMatchObject({ renouvelle: null })
    expect(await ligne()).toBeDefined()
  })

  test("n'importe quel chemin qui efface la cle emporte la ligne", async () => {
    await redevenirProprietaire(db)
    await db.query(
      'update actes_signature set cle_scellee=null,contexte_chiffre=null where id=$1',
      [acte],
    )
    expect(await ligne()).toBeUndefined()
  })

  test('un acte en cours efface sans avoir ete archive ne casse rien', async () => {
    const enCours = await acteDe({ archive: false })
    await redevenirProprietaire(db)
    await db.query(
      'update actes_signature set cle_scellee=null,contexte_chiffre=null where id=$1',
      [enCours.acte],
    )
    expect(await ligne(enCours.acte)).toBeUndefined()
    expect(await ligne()).toBeDefined()
  })
})

describe('les contraintes des tables', () => {
  test('une duree determinee a sa date, les autres non', async () => {
    await redevenirProprietaire(db)
    for (const sql of [
      `update cautionnements set jusqu_au=null where acte_id='${acte}'`,
      `update cautionnements set duree='indeterminee' where acte_id='${acte}'`,
      `update cautionnements set duree='autre' where acte_id='${acte}'`,
      `update cautionnements set renouvelle=acte_id where acte_id='${acte}'`,
    ]) {
      await db.exec('savepoint contrainte')
      expect(await refus(db, sql)).toMatch(/violates check constraint/)
      await db.exec('rollback to savepoint contrainte')
    }
  })

  test("un evenement : nature connue, reception pour la seule resiliation, avant l'effet", async () => {
    await redevenirProprietaire(db)
    for (const valeurs of [
      `'${acte}','autre',current_date,null`,
      `'${acte}','fin_bail',current_date,current_date`,
      `'${acte}','resiliation',current_date,null`,
      `'${acte}','resiliation',current_date,current_date+1`,
      `'${acte}','fin_bail','1999-12-31',null`,
    ]) {
      await db.exec('savepoint contrainte')
      expect(
        await refus(
          db,
          `insert into evenements_cautionnement(acte_id,nature,effet_le,recu_le) values(${valeurs})`,
        ),
      ).toMatch(/violates check constraint/)
      await db.exec('rollback to savepoint contrainte')
    }
  })

  test('le journal des signatures accepte les deux nouveaux faits, pas un fait inconnu', async () => {
    await redevenirProprietaire(db)
    await db.query(
      "insert into journal_signatures(acte_id,action) values($1,'registre_exporte'),($1,'mise_en_jeu')",
      [acte],
    )
    await db.exec('savepoint contrainte')
    expect(
      await refus(db, `insert into journal_signatures(acte_id,action) values('${acte}','autre')`),
    ).toMatch(/violates check constraint/)
    await db.exec('rollback to savepoint contrainte')
  })

  test('le bordereau de mise en jeu sait dire chaque fait que le journal accepte', async () => {
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ definition: string }>(
      `select pg_get_constraintdef(oid) definition from pg_constraint
        where conname = 'journal_signatures_action_check'
          and conrelid = 'public.journal_signatures'::regclass`,
    )
    expect(rows).toHaveLength(1)
    const acceptes = [...rows[0]!.definition.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!)
    expect(acceptes.length).toBeGreaterThanOrEqual(13)
    // Un fait ajoute au journal sans sa phrase laisserait un bordereau qui ne s'ecrit plus.
    expect([...ACTIONS_JOURNAL].sort()).toEqual([...acceptes].sort())
    for (const action of acceptes) {
      const fait = { action, quand: '2026-12-15T10:00:00.000Z', agence: true, acces: false }
      expect(faitEnClair(faitJournal.parse(fait)).length).toBeGreaterThan(10)
    }
  })
})
