import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { baseDEssai } from './base'
import { schemaConforme, type EmpreinteSchema } from '@/lib/exploitation/schema'
import production from '@/lib/exploitation/schema-production.json'
import reference from './fixtures/schema-locale.json'
let db: PGlite
beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
})
afterEach(async () => {
  await db.exec('rollback')
})
async function lire() {
  return (
    await db.query<{ empreinte: EmpreinteSchema }>('select public.empreinte_schema() as empreinte')
  ).rows[0]!.empreinte
}
for (const role of ['anon', 'authenticated', 'porteur_lien', 'depot_piece']) {
  test(`le role ${role} ne lit pas les empreintes du schema`, async () => {
    await db.exec(`set local role ${role}`)
    await expect(lire()).rejects.toThrow(/permission denied/)
  })
}
test('la reference de production n est pas l empreinte du harnais local', () => {
  expect(production).not.toEqual(reference)
})
test('le schema reconstruit correspond a la reference locale approuvee', async () => {
  await db.exec('set local role serveur')
  expect(schemaConforme(await lire(), reference)).toBe(true)
})
// Une contrainte dont PostgreSQL range autrement le texte quand il relit sa
// propre definition (un BETWEEN en tete d'un AND, par exemple) ne sort pas a
// l'identique d'une sauvegarde restauree : le controle natif
// scripts/verifier-restauration-postgres.mjs la refuse, mais seulement dans
// l'integration continue. Cet essai la refuse ici, en reposant chaque
// contrainte de verification sur une copie de sa table.
test('chaque contrainte de verification se relit a l identique', async () => {
  const { rows } = await db.query<{ table: string; nom: string; definition: string }>(
    `select c.relname as "table", k.conname as nom, pg_get_constraintdef(k.oid) as definition
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and k.contype = 'c'
      order by 1, 2`,
  )
  expect(rows.length).toBeGreaterThan(200)
  const parTable = new Map<string, { nom: string; definition: string }[]>()
  for (const { table, nom, definition } of rows)
    parTable.set(table, [...(parTable.get(table) ?? []), { nom, definition }])
  const instables: string[] = []
  for (const [table, contraintes] of parTable) {
    await db.exec(
      `create table public.zz_relecture (like public."${table}");
       alter table public.zz_relecture ${contraintes
         .map(({ definition }, rang) => `add constraint zz_${rang} ${definition}`)
         .join(', ')}`,
    )
    const relues = await db.query<{ nom: string; definition: string }>(
      `select conname as nom, pg_get_constraintdef(oid) as definition from pg_constraint
        where conrelid = 'public.zz_relecture'::regclass and contype = 'c'`,
    )
    await db.exec('drop table public.zz_relecture')
    const relue = new Map(relues.rows.map((ligne) => [ligne.nom, ligne.definition]))
    contraintes.forEach(({ nom, definition }, rang) => {
      if (relue.get(`zz_${rang}`) !== definition) instables.push(`${table}.${nom}`)
    })
  }
  expect(instables).toEqual([])
})
const alterations = [
  ['tables', 'alter table public.dossiers disable row level security'],
  ['fonctions', 'grant execute on function public.rapport_exploitation() to anon'],
  ['colonnes', "alter table public.dossiers alter column reference set default 'insecure'"],
  ['contraintes', 'alter table public.dossiers drop constraint dossiers_reference_key'],
  ['politiques', 'create policy intrusion on storage.objects for select to anon using (true)'],
  ['declencheurs', 'alter table public.pieces disable trigger b_piece_reservation'],
  ['indexes', 'drop index public.journal_acces_supervision_idx'],
  ['roles', 'alter role serveur bypassrls'],
  ['adhesions', 'grant serveur to authenticated'],
  ['stockage', 'alter table storage.objects disable row level security'],
  ['bucket', "update storage.buckets set public=true where id='pieces'"],
  ['schema', 'grant create on schema public to anon'],
] as const
for (const [categorie, sql] of alterations) {
  test(`une derive ${categorie} n est pas un schema conforme`, async () => {
    const avant = await lire()
    await db.exec(sql)
    const apres = await lire()
    expect(apres.empreintes[categorie]).not.toBe(avant.empreintes[categorie])
    expect(schemaConforme(apres, reference)).toBe(false)
  })
}
test('une donnee de dossier ne change pas le catalogue et ne sort pas dans le rapport', async () => {
  const avant = await lire()
  await db.exec("insert into dossiers(email_locataire) values ('prive@audit.invalid')")
  const apres = await lire()
  expect(apres).toEqual(avant)
  expect(JSON.stringify(apres)).not.toContain('prive@audit.invalid')
})
test('une adhesion privilegiee indirecte du role agence ne passe pas inapercue', async () => {
  const avant = await lire()
  await db.exec('grant service_role to authenticated')
  const apres = await lire()
  expect(apres.empreintes.adhesions).not.toBe(avant.empreintes.adhesions)
  expect(schemaConforme(apres, reference)).toBe(false)
})

for (const [categorie, sql] of [
  ['colonnes', 'grant select (email_locataire) on public.dossiers to anon'],
  ['stockage', 'grant select (name) on storage.objects to anon'],
  ['tables', 'create materialized view public.intrusion as select 1 as secret'],
  ['tables', 'create table public.partition_intrusion (id int) partition by range (id)'],
  ['schema', 'alter default privileges in schema public grant select on tables to porteur_lien'],
] as const) {
  test(`un changement de catalogue supplementaire est detecte : ${sql}`, async () => {
    const avant = await lire()
    await db.exec(sql)
    const apres = await lire()
    expect(apres.empreintes[categorie]).not.toBe(avant.empreintes[categorie])
    expect(schemaConforme(apres, reference)).toBe(false)
  })
}
