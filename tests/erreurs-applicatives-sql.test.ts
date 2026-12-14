import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { baseDEssai } from './base'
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
async function recentes() {
  return (await db.query<{ n: number }>('select public.erreurs_applicatives_recentes() as n'))
    .rows[0]!.n
}
const noter = (origine: string | null) =>
  db.query('select public.noter_erreur_applicative($1)', [origine])
for (const role of ['anon', 'authenticated', 'porteur_lien', 'depot_piece', 'service_role']) {
  test(`le role ${role} ne note ni ne lit aucune erreur`, async () => {
    await db.exec(`set local role ${role}`)
    await db.exec('savepoint s')
    await expect(noter('page')).rejects.toThrow(/permission denied/)
    await db.exec('rollback to s')
    await expect(recentes()).rejects.toThrow(/permission denied/)
    await db.exec('rollback to s')
    await expect(db.query('select * from public.erreurs_applicatives')).rejects.toThrow(
      /permission denied/,
    )
  })
}
test('le serveur compte par origine sans acces direct a la table', async () => {
  await db.exec('set local role serveur')
  expect(await recentes()).toBe(0)
  for (const origine of ['page', 'page', 'route', 'action', 'proxy']) await noter(origine)
  expect(await recentes()).toBe(5)
  await db.exec('savepoint s')
  await expect(db.query('select * from public.erreurs_applicatives')).rejects.toThrow(
    /permission denied/,
  )
  await db.exec('rollback to s')
  await db.exec('reset role')
  expect(
    (await db.query('select origine,nombre from public.erreurs_applicatives order by origine'))
      .rows,
  ).toEqual([
    { origine: 'action', nombre: 1 },
    { origine: 'page', nombre: 2 },
    { origine: 'proxy', nombre: 1 },
    { origine: 'route', nombre: 1 },
  ])
})
for (const origine of [null, '', 'render', '/lien/jeton-prive', 'prive@audit.invalid']) {
  test(`l origine ${JSON.stringify(origine)} est refusee : rien d autre n entre`, async () => {
    await db.exec('savepoint s')
    await expect(noter(origine)).rejects.toThrow(/Origine invalide/)
    await db.exec('rollback to s')
    expect(await recentes()).toBe(0)
  })
}
test('le registre ne porte que la tranche, l origine et le nombre', async () => {
  expect(
    (
      await db.query<{ column_name: string }>(
        "select column_name from information_schema.columns where table_schema='public' and table_name='erreurs_applicatives' order by ordinal_position",
      )
    ).rows.map((r) => r.column_name),
  ).toEqual(['tranche', 'origine', 'nombre'])
  await noter('route')
  const { tranche } = (
    await db.query<{ tranche: Date }>('select tranche from public.erreurs_applicatives')
  ).rows[0]!
  expect(tranche.getTime() % 600_000).toBe(0)
})
test('seule l heure ecoulee alerte, ni le passe ni le futur', async () => {
  await db.exec(
    "insert into public.erreurs_applicatives(tranche,origine,nombre) values (now()-interval '71 minutes','page',7),(now()+interval '1 minute','page',9),(now()-interval '69 minutes','route',2)",
  )
  expect(await recentes()).toBe(2)
})
test('l ecriture purge au dela de trente jours et plafonne une tranche', async () => {
  await db.exec(
    "insert into public.erreurs_applicatives(tranche,origine,nombre) values (now()-interval '31 days','page',4),(now()-interval '29 days','page',4),(date_bin(interval '10 minutes',now(),timestamptz '2000-01-01 00:00:00+00'),'page',1000000)",
  )
  await noter('page')
  expect(
    (await db.query<{ n: number }>('select count(*)::int as n from public.erreurs_applicatives'))
      .rows[0]!.n,
  ).toBe(2)
  expect(await recentes()).toBe(1000000)
})
