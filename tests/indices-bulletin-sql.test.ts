import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  reserverObjetDEssai,
} from './base'

/**
 * La reservation est le controle d'acces des deux indices sur un bulletin de
 * paie : sans elle, ni appel a l'annuaire, ni dechiffrement. Elle n'accepte
 * que le bulletin de paie, et pour la lecture des proprietes qu'un PDF.
 */
let db: PGlite, dossier: string, agence: string, membre: string
const pieces: Record<string, string> = {}
const INDICES = ['employeur', 'proprietes'] as const
const ACTIONS = { employeur: 'employeur_controle', proprietes: 'proprietes_pdf_lues' }

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  dossier = randomUUID()
  agence = randomUUID()
  membre = randomUUID()
  await db.query("insert into agences(id,nom,domaine) values($1,'Essai','paie.invalid')", [agence])
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'membre@paie.invalid',now())",
    [membre],
  )
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, membre],
  )
  await db.query(
    "insert into dossiers(id,agence_id,email_locataire,loyer_cents,statut) values($1,$2,'locataire@example.invalid',100000,'complet')",
    [dossier, agence],
  )
  for (const [nom, type, reel] of [
    ['bulletin', 'bulletin_paie', 'application/pdf'],
    ['bulletin_image', 'bulletin_paie', 'image/jpeg'],
    ['avis', 'avis_imposition', 'application/pdf'],
    ['identite', 'piece_identite', 'application/pdf'],
    ['contrat', 'contrat_travail', 'application/pdf'],
  ] as const) {
    const id = randomUUID()
    pieces[nom] = id
    await reserverObjetDEssai(db, dossier, `${dossier}/${id}`)
    await db.query(
      'insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel) values($1,$2,$3,$4,100,$5)',
      [id, dossier, type, `${dossier}/${id}`, reel],
    )
  }
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

async function reserver(indice: string | null = 'employeur', id = pieces.bulletin) {
  return (
    await db.query<{ ok: boolean }>('select reserver_indice_bulletin($1,$2) ok', [id, indice])
  ).rows[0]!.ok
}
async function lignes() {
  await redevenirProprietaire(db)
  return (
    await db.query<{
      acteur: string
      acteur_id: string | null
      action: string
      piece_id: string | null
      dossier_id: string | null
    }>(
      "select acteur,acteur_id,action,piece_id,dossier_id from journal_acces where action in ('employeur_controle','proprietes_pdf_lues') order by action",
    )
  ).rows
}
async function compteurs() {
  await redevenirProprietaire(db)
  return (
    await db.query<{ cle: string; compte: number }>(
      "select cle,compte from debits where cle like 'indice:%' order by cle",
    )
  ).rows
}

test.each(['anon', 'porteur_lien', 'serveur', 'service_role', 'depot_piece', 'porteur_acte'])(
  'le role %s ne peut pas reserver',
  async (role) => {
    await db.exec(`set local role ${role}`)
    await expect(reserver()).rejects.toThrow(/permission denied/)
  },
)

describe.each(INDICES)('l indice « %s »', (indice) => {
  test('un membre reserve pour un bulletin de paie, et la demande est journalisee', async () => {
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(true)
    expect(await lignes()).toEqual([
      {
        acteur: 'agence',
        acteur_id: membre,
        action: ACTIONS[indice],
        piece_id: pieces.bulletin,
        dossier_id: dossier,
      },
    ])
  })

  test.each(['avis', 'identite', 'contrat'])(
    'la piece « %s » n est jamais concernee, et rien n est journalise',
    async (nom) => {
      await devenir(db, 'authenticated', membre)
      expect(await reserver(indice, pieces[nom])).toBe(false)
      expect(await lignes()).toEqual([])
      expect(await compteurs()).toEqual([])
    },
  )

  test('une agence etrangere, une session sans MFA et le garant sont refuses', async () => {
    await devenir(db, 'authenticated', randomUUID())
    expect(await reserver(indice)).toBe(false)
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toEqual([])
    expect(await compteurs()).toEqual([])
    // En dernier : le refus de permission interrompt la transaction de l'essai.
    await devenirPorteur(db, dossier, 'garant')
    await expect(reserver(indice)).rejects.toThrow(/permission denied/)
  })

  test('une piece absente, un dossier expire ou pas encore complet sont refuses', async () => {
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice, randomUUID())).toBe(false)
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '100 days',expire_le=now()-interval '1 day' where id=$1",
      [dossier],
    )
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    await redevenirProprietaire(db)
    // Avant un premier dossier complet, l'agence ne lit aucune piece (0087).
    await db.query(
      "update dossiers set cree_le=now(),expire_le=now()+interval '1 day',complet_le=null where id=$1",
      [dossier],
    )
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toEqual([])
    expect(await compteurs()).toEqual([])
  })

  test('un dossier clos avant son echeance est refuse', async () => {
    await db.query("update dossiers set statut='expire' where id=$1", [dossier])
    // L'echeance n'est pas passee : c'est le statut seul qui ferme.
    const { rows } = await db.query<{ ouvert: boolean; statut: string }>(
      'select expire_le > clock_timestamp() ouvert, statut from dossiers where id=$1',
      [dossier],
    )
    expect(rows).toEqual([{ ouvert: true, statut: 'expire' }])
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toEqual([])
    expect(await compteurs()).toEqual([])
  })

  test('un dossier de demonstration se prete a l essai sans avoir ete complet', async () => {
    await db.query('update dossiers set complet_le=null, demonstration=true where id=$1', [dossier])
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(true)
  })

  test('la onzieme demande d une personne dans la fenetre est refusee', async () => {
    await devenir(db, 'authenticated', membre)
    for (let i = 0; i < 10; i++) expect(await reserver(indice)).toBe(true)
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toHaveLength(10)
  })

  test('le plafond de l agence et le plafond global ferment aussi', async () => {
    const fenetre = "date_bin(interval '10 minutes',clock_timestamp(),timestamptz 'epoch')"
    await db.query(`insert into debits(cle,fenetre,compte) values($1,${fenetre},60)`, [
      `indice:${indice}:agence:${agence}`,
    ])
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    await redevenirProprietaire(db)
    await db.query("delete from debits where cle like 'indice:%'")
    await db.query(`insert into debits(cle,fenetre,compte) values($1,${fenetre},200)`, [
      `indice:${indice}:global:partage`,
    ])
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toEqual([])
    // Sous les plafonds, la meme demande passe.
    await db.query("delete from debits where cle like 'indice:%'")
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(true)
  })

  test('les compteurs d une fenetre passee sont oublies', async () => {
    await db.query(
      "insert into debits(cle,fenetre,compte) values($1,date_bin(interval '10 minutes',clock_timestamp(),timestamptz 'epoch')-interval '10 minutes',10)",
      [`indice:${indice}:acteur:${membre}`],
    )
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(true)
    expect(await compteurs()).toEqual([
      { cle: `indice:${indice}:acteur:${membre}`, compte: 1 },
      { cle: `indice:${indice}:agence:${agence}`, compte: 1 },
      { cle: `indice:${indice}:global:partage`, compte: 1 },
    ])
  })

  test('le nettoyage ne touche qu aux compteurs des indices', async () => {
    // D'autres protections comptent sur une heure : leur fenetre, entamee il y
    // a vingt minutes, vaut encore et ne doit pas repartir de zero.
    const passee =
      "date_bin(interval '10 minutes',clock_timestamp(),timestamptz 'epoch')-interval '20 minutes'"
    await db.query(
      `insert into debits(cle,fenetre,compte) values('ocr:global:partage',${passee},7),('autre:protection',${passee},3),($1,${passee},9)`,
      [`indice:${indice}:global:partage`],
    )
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(true)
    await redevenirProprietaire(db)
    expect(
      (
        await db.query(
          "select cle,compte from debits where cle in ('ocr:global:partage','autre:protection') order by cle",
        )
      ).rows,
    ).toEqual([
      { cle: 'autre:protection', compte: 3 },
      { cle: 'ocr:global:partage', compte: 7 },
    ])
    // Le compteur passe de cet indice, lui, est parti : il ne reste que la fenetre en cours.
    expect(await compteurs()).toEqual([
      { cle: `indice:${indice}:acteur:${membre}`, compte: 1 },
      { cle: `indice:${indice}:agence:${agence}`, compte: 1 },
      { cle: `indice:${indice}:global:partage`, compte: 1 },
    ])
  })
})

test('la lecture des proprietes n existe que pour un PDF, pas le controle de l employeur', async () => {
  await devenir(db, 'authenticated', membre)
  expect(await reserver('proprietes', pieces.bulletin_image)).toBe(false)
  expect(await lignes()).toEqual([])
  await devenir(db, 'authenticated', membre)
  expect(await reserver('employeur', pieces.bulletin_image)).toBe(true)
  expect(await lignes()).toMatchObject([
    { action: 'employeur_controle', piece_id: pieces.bulletin_image },
  ])
})

test.each([null, '', 'Employeur', 'autre', 'employeur ', "employeur'--"])(
  'un indice inconnu (%j) ne reserve rien',
  async (indice) => {
    await devenir(db, 'authenticated', membre)
    expect(await reserver(indice)).toBe(false)
    expect(await lignes()).toEqual([])
    expect(await compteurs()).toEqual([])
  },
)

test('chaque indice a ses compteurs : epuiser l un ne ferme pas l autre', async () => {
  await devenir(db, 'authenticated', membre)
  for (let i = 0; i < 10; i++) expect(await reserver('employeur')).toBe(true)
  expect(await reserver('employeur')).toBe(false)
  expect(await reserver('proprietes')).toBe(true)
  expect((await lignes()).map((ligne) => ligne.action)).toEqual([
    ...Array(10).fill('employeur_controle'),
    'proprietes_pdf_lues',
  ])
})

test('les budgets de la transcription par IA et du 2D-Doc ne sont ni consommes ni subis', async () => {
  const fenetre = "date_bin(interval '10 minutes',clock_timestamp(),timestamptz 'epoch')"
  await db.query(
    `insert into debits(cle,fenetre,compte) values('ocr:global:partage',${fenetre},100),('2ddoc:global:partage',${fenetre},200)`,
  )
  await devenir(db, 'authenticated', membre)
  for (const indice of INDICES) expect(await reserver(indice)).toBe(true)
  await redevenirProprietaire(db)
  expect(
    (
      await db.query(
        "select cle,compte from debits where cle in ('ocr:global:partage','2ddoc:global:partage') order by cle",
      )
    ).rows,
  ).toEqual([
    { cle: '2ddoc:global:partage', compte: 200 },
    { cle: 'ocr:global:partage', compte: 100 },
  ])
})

test('le journal admet les deux actions, et garde toutes celles d avant', async () => {
  const { rows } = await db.query<{ definition: string }>(
    "select pg_get_constraintdef(oid) definition from pg_constraint where conrelid='public.journal_acces'::regclass and conname='journal_acces_action_check'",
  )
  const admises = [...rows[0]!.definition.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!)
  for (const action of [
    'dossier_consulte',
    'piece_ouverte',
    'code_2ddoc_verifie',
    'accord_bailleur_demande',
    'accord_bailleur_ouvert',
    'employeur_controle',
    'proprietes_pdf_lues',
  ])
    expect(admises).toContain(action)
  expect(new Set(admises).size).toBe(admises.length)
})

test('le garant lit ces demandes dans son journal', async () => {
  await devenir(db, 'authenticated', membre)
  for (const indice of INDICES) expect(await reserver(indice)).toBe(true)
  await redevenirProprietaire(db)
  await devenirPorteur(db, dossier, 'garant')
  const { rows } = await db.query<{ action: string }>(
    "select action from journal_acces where action in ('employeur_controle','proprietes_pdf_lues') order by action",
  )
  expect(rows.map((ligne) => ligne.action)).toEqual(['employeur_controle', 'proprietes_pdf_lues'])
})
