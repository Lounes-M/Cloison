import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { baseDEssai, devenir, redevenirProprietaire } from './base'

/**
 * La colocation dont un dossier est pris ne se defait plus (0101).
 *
 * Constat laisse ouvert par la revue de securite du 24 novembre 2026 :
 * supprimer la colocation, ou en detacher le dossier, changeait la redaction
 * d'un acte encore a preparer. Le budget des lectures par IA, l'autre constat
 * de la meme migration, est eprouve avec chaque reservation
 * (`lecture-ia-garant-sql`, `ocr-sql`, `comparaison-sql`).
 */

let db: PGlite, agence: string, admin: string

async function refus(sql: string, params: unknown[] = []) {
  await db.exec('savepoint refus')
  let message: string | null = null
  try {
    await db.query(sql, params)
  } catch (erreur) {
    message = erreur instanceof Error ? erreur.message : String(erreur)
  } finally {
    await db.exec('rollback to savepoint refus')
  }
  if (message === null) throw new Error(`Cette requete aurait du etre refusee : ${sql}`)
  return message
}

async function dossier(locataire: string, colonnes: Record<string, unknown> = {}) {
  const id = randomUUID()
  const tout = { agence_id: agence, ...colonnes }
  const noms = Object.keys(tout)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,$2${noms.map((_, i) => `,$${i + 3}`).join('')})`,
    [id, locataire, ...Object.values(tout)],
  )
  return id
}

async function colocation() {
  const { rows } = await db.query<{ id: string }>(
    "insert into colocations(agence_id,loyer_total_cents,etendue) values($1,200000,'part') returning id",
    [agence],
  )
  return rows[0]!.id
}

async function etat(id: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ colocation_id: string | null; colocataires_garantis: number }>(
      'select colocation_id,colocataires_garantis from dossiers where id=$1',
      [id],
    )
  ).rows[0]
}

/** Une colocation de trois : un garant commun pour deux, pris, et un dossier encore ouvert. */
async function colocationPrise(statut: 'transmis' | 'signe' = 'transmis') {
  const c = await colocation()
  const pris = await dossier('a@example.invalid', { colocation_id: c, colocataires_garantis: 2 })
  const ouvert = await dossier('b@example.invalid', { colocation_id: c })
  await db.query('update dossiers set statut=$1 where id=$2', [statut, pris])
  return { c, pris, ouvert }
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
  admin = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
     values($1,'Logis','logis.invalid','123456789','CPI recette','verifiee',now())`,
    [agence],
  )
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    admin,
    'admin@logis.invalid',
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, admin],
  )
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('la colocation dont un dossier est pris', () => {
  test.each(['transmis', 'signe'] as const)(
    'ne se supprime plus quand un dossier est %s',
    async (statut) => {
      const { c, pris, ouvert } = await colocationPrise(statut)

      await devenir(db, 'authenticated', admin)
      expect(await refus('delete from colocations where id=$1', [c])).toMatch(/deja pris/)

      // Rien n'a bouge : l'acte a preparer nomme toujours deux colocataires.
      expect(await etat(pris)).toEqual({ colocation_id: c, colocataires_garantis: 2 })
      expect(await etat(ouvert)).toEqual({ colocation_id: c, colocataires_garantis: 1 })
    },
  )

  test('le dossier pris ne la quitte pas non plus', async () => {
    const { c, pris } = await colocationPrise()

    await devenir(db, 'authenticated', admin)
    expect(await refus('update dossiers set colocation_id=null where id=$1', [pris])).toMatch(
      /ne quitte plus sa colocation/,
    )
    expect(await etat(pris)).toEqual({ colocation_id: c, colocataires_garantis: 2 })
  })

  test('le dossier encore ouvert peut la quitter', async () => {
    const { c, pris, ouvert } = await colocationPrise()

    await devenir(db, 'authenticated', admin)
    const r = await db.query('update dossiers set colocation_id=null where id=$1', [ouvert])
    expect(r.affectedRows).toBe(1)
    expect(await etat(ouvert)).toEqual({ colocation_id: null, colocataires_garantis: 1 })
    expect(await etat(pris)).toEqual({ colocation_id: c, colocataires_garantis: 2 })
  })

  test('se supprime tant qu aucun dossier n est pris, meme refuse', async () => {
    const c = await colocation()
    const a = await dossier('a@example.invalid', { colocation_id: c, colocataires_garantis: 2 })
    const b = await dossier('b@example.invalid', { colocation_id: c })
    await db.query("update dossiers set statut='refuse' where id=$1", [b])

    await devenir(db, 'authenticated', admin)
    expect((await db.query('delete from colocations where id=$1', [c])).affectedRows).toBe(1)
    expect(await etat(a)).toEqual({ colocation_id: null, colocataires_garantis: 1 })
    expect(await etat(b)).toEqual({ colocation_id: null, colocataires_garantis: 1 })
  })

  test('se supprime une fois les dossiers pris purges', async () => {
    const { c, pris, ouvert } = await colocationPrise('signe')
    await db.query('delete from dossiers where id=$1', [pris])

    await devenir(db, 'authenticated', admin)
    expect((await db.query('delete from colocations where id=$1', [c])).affectedRows).toBe(1)
    expect(await etat(ouvert)).toEqual({ colocation_id: null, colocataires_garantis: 1 })
  })

  test('les deux fonctions ne s appellent pas a la main', async () => {
    for (const role of ['anon', 'authenticated', 'porteur_lien', 'serveur'] as const) {
      await devenir(db, role)
      for (const f of ['refuser_suppression_colocation_prise', 'refuser_depart_dossier_pris']) {
        expect(await refus(`select public.${f}()`)).toMatch(/permission denied/)
      }
      await redevenirProprietaire(db)
    }
  })
})
