import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, expect, test } from 'vitest'
import { baseDEssai, redevenirProprietaire, refus } from './base'

/**
 * Les codes de recuperation du second facteur (0062).
 *
 * Un code retire des facteurs d'authentification : comme pour la
 * reinitialisation par un administrateur, les refus passent avant le succes.
 */

const LUC = '33333333-3333-3333-3333-333333333333'
const PAUL = '44444444-4444-4444-4444-444444444444'
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const AUTRE_SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const h = (code: string) => createHash('sha256').update(code).digest('hex')
const JEU = Array.from({ length: 10 }, (_, i) => h(`code-fictif-${i}`))
const litteral = (empreintes: string[]) => `array[${empreintes.map((e) => `'${e}'`).join(',')}]`

let db: PGlite

async function session(sub: string | undefined, aal: string | undefined, sessionId = SESSION) {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role: 'authenticated', sub, aal, session_id: sessionId }),
  ])
}
async function remplacer(empreintes = JEU) {
  const { rows } = await db.query<{ ok: boolean }>(
    `select public.remplacer_codes_recuperation(${litteral(empreintes)}::text[]) as ok`,
  )
  return rows[0]!.ok
}
async function utiliser(empreinte: string) {
  const { rows } = await db.query<{ r: string }>(
    'select public.utiliser_code_recuperation($1) as r',
    [empreinte],
  )
  return rows[0]!.r
}
async function etat() {
  const { rows } = await db.query<{ e: { total: number; restant: number } | null }>(
    'select public.etat_codes_recuperation() as e',
  )
  return rows[0]!.e
}
async function verite(utilisateur = LUC) {
  await redevenirProprietaire(db)
  const { rows } = await db.query<{
    facteurs: number
    sessions: string | null
    libres: number
    echecs: number | null
  }>(`
    select (select count(*)::int from auth.mfa_factors where user_id = '${utilisateur}') as facteurs,
           (select string_agg(id::text, ',' order by id) from auth.sessions
             where user_id = '${utilisateur}') as sessions,
           (select count(*)::int from public.codes_recuperation_mfa
             where utilisateur_id = '${utilisateur}' and utilise_le is null) as libres,
           (select echecs from public.tentatives_recuperation_mfa
             where utilisateur_id = '${utilisateur}') as echecs
  `)
  return rows[0]!
}

beforeEach(async () => {
  db = await baseDEssai()
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${LUC}',  'luc@agence-lyon3.fr',  now()),
      ('${PAUL}', 'paul@autre-agence.fr', now());
    insert into auth.mfa_factors (user_id) values ('${LUC}'), ('${LUC}'), ('${PAUL}');
    insert into auth.sessions (id, user_id, aal) values
      ('${SESSION}', '${LUC}', 'aal1'), ('${AUTRE_SESSION}', '${LUC}', 'aal2');
    insert into auth.sessions (user_id, aal) values ('${PAUL}', 'aal2');
  `)
})

test('les tables ne se lisent ni ne s ecrivent par aucun role applicatif', async () => {
  for (const role of ['anon', 'authenticated', 'porteur_lien', 'serveur'] as const) {
    await db.exec(`set role ${role}`)
    for (const table of ['codes_recuperation_mfa', 'tentatives_recuperation_mfa']) {
      expect(await refus(db, `select * from public.${table}`)).toContain('permission denied')
      expect(await refus(db, `delete from public.${table}`)).toContain('permission denied')
    }
  }
  await db.exec('set role anon')
  for (const appel of [
    'public.etat_codes_recuperation()',
    `public.utiliser_code_recuperation('${JEU[0]}')`,
    `public.remplacer_codes_recuperation(${litteral(JEU)}::text[])`,
  ]) {
    expect(await refus(db, `select ${appel}`)).toContain('permission denied')
  }
})

test('la preparation exige aal2, une application verifiee et dix empreintes distinctes', async () => {
  await session(LUC, 'aal1')
  expect(await remplacer()).toBe(false)
  expect(await etat()).toBeNull()
  await session(undefined, 'aal2')
  expect(await remplacer()).toBe(false)

  await session(LUC, 'aal2')
  expect(await remplacer(JEU.slice(0, 9))).toBe(false)
  expect(await remplacer([...JEU.slice(0, 9), JEU[0]!])).toBe(false)
  expect(await remplacer([...JEU.slice(0, 9), 'ABCDEF'])).toBe(false)
  expect(await remplacer([...JEU.slice(0, 9), JEU[9]!.toUpperCase()])).toBe(false)
  expect(await etat()).toEqual({ total: 0, restant: 0, cree_le: null })

  await redevenirProprietaire(db)
  await db.exec(`update auth.mfa_factors set status = 'unverified' where user_id = '${LUC}'`)
  await session(LUC, 'aal2')
  expect(await remplacer()).toBe(false)
  expect((await verite()).libres).toBe(0)
})

test('un jeu se pose, se compte, et son remplacement invalide l ancien', async () => {
  await session(LUC, 'aal2')
  expect(await remplacer()).toBe(true)
  expect(await etat()).toMatchObject({ total: 10, restant: 10 })

  const nouveau = Array.from({ length: 10 }, (_, i) => h(`second-jeu-${i}`))
  expect(await remplacer(nouveau)).toBe(true)
  expect(await etat()).toMatchObject({ total: 10, restant: 10 })

  await session(LUC, 'aal1')
  expect(await utiliser(JEU[0]!)).toBe('refuse')
  expect(await utiliser(nouveau[0]!)).toBe('ok')
})

test('seul le texte de l empreinte est garde, jamais le code', async () => {
  await session(LUC, 'aal2')
  await remplacer()
  await redevenirProprietaire(db)
  const { rows } = await db.query<{ hachage: string }>(
    'select hachage from public.codes_recuperation_mfa order by hachage',
  )
  expect(rows.map((r) => r.hachage)).toEqual([...JEU].sort())
  expect(JSON.stringify(rows)).not.toContain('code-fictif')
})

test('un code valide retire les applications et ferme les autres sessions, une seule fois', async () => {
  await session(LUC, 'aal2')
  await remplacer()
  await session(LUC, 'aal1')
  expect(await utiliser(JEU[3]!)).toBe('ok')
  expect(await verite()).toEqual({ facteurs: 0, sessions: SESSION, libres: 9, echecs: null })

  // Le meme code ne sert pas deux fois.
  await session(LUC, 'aal1')
  expect(await utiliser(JEU[3]!)).toBe('refuse')
  expect((await verite()).echecs).toBe(1)

  // Les facteurs et les sessions de Paul ne sont pas touches.
  const paul = await verite(PAUL)
  expect(paul.facteurs).toBe(1)
  expect(paul.sessions).not.toBeNull()
})

test('le code d une autre personne, une session aal2 ou anonyme sont refuses sans effet', async () => {
  await session(LUC, 'aal2')
  await remplacer()

  await session(PAUL, 'aal1')
  expect(await utiliser(JEU[0]!)).toBe('refuse')
  await session(LUC, 'aal2')
  expect(await utiliser(JEU[0]!)).toBe('refuse')
  await session(undefined, 'aal1')
  expect(await utiliser(JEU[0]!)).toBe('refuse')
  await session(LUC, undefined)
  expect(await utiliser(JEU[0]!)).toBe('refuse')
  await session(LUC, 'aal1')
  expect(await utiliser('pas-une-empreinte')).toBe('refuse')

  expect(await verite()).toMatchObject({ facteurs: 2, libres: 10, echecs: null })
  expect((await verite(PAUL)).echecs).toBe(1)
})

test('cinq essais manques verrouillent un quart d heure, meme pour un bon code', async () => {
  await session(LUC, 'aal2')
  await remplacer()
  await session(LUC, 'aal1')
  for (let i = 0; i < 5; i++) expect(await utiliser(h(`faux-${i}`))).toBe('refuse')
  expect(await utiliser(JEU[0]!)).toBe('verrouille')
  expect(await utiliser(h('faux-encore'))).toBe('verrouille')
  expect(await verite()).toMatchObject({ facteurs: 2, libres: 10, echecs: 5 })

  await db.exec(
    `update public.tentatives_recuperation_mfa set fenetre_depuis = now() - interval '16 minutes'`,
  )
  await session(LUC, 'aal1')
  expect(await utiliser(JEU[0]!)).toBe('ok')
  expect(await verite()).toMatchObject({ facteurs: 0, libres: 9, echecs: null })
})

test('un identifiant de session illisible ne preserve aucune session', async () => {
  await session(LUC, 'aal2')
  await remplacer()
  await session(LUC, 'aal1', 'pas-un-uuid')
  expect(await utiliser(JEU[0]!)).toBe('ok')
  expect(await verite()).toMatchObject({ facteurs: 0, sessions: null })
})

test('la suppression du compte emporte ses codes et ses essais', async () => {
  await session(LUC, 'aal2')
  await remplacer()
  await session(LUC, 'aal1')
  await utiliser(h('faux'))
  await redevenirProprietaire(db)
  await db.exec(`delete from auth.users where id = '${LUC}'`)
  const { rows } = await db.query<{ n: number }>(`
    select (select count(*) from public.codes_recuperation_mfa)::int
         + (select count(*) from public.tentatives_recuperation_mfa)::int as n`)
  expect(rows[0]!.n).toBe(0)
})
