import { randomUUID } from 'node:crypto'

import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire } from './base'

/**
 * L'origine d'une candidature (0110) : le lien d'un QR code le dit aux deux
 * fonctions de candidature, qui le font savoir au journal du parcours (0109).
 *
 * La marque ne sert qu'a ce comptage. Ces essais prouvent ce qu'elle ecrit,
 * qu'elle ne deborde pas, et qu'elle n'ouvre rien que la 0070 n'ouvrait.
 */

const CODE = 'c'.repeat(32)
let db: PGlite, agence: string, autreAgence: string, logement: string

async function refus(sql: string, params: unknown[] = []) {
  await db.exec('savepoint refus')
  let message: string | null = null
  try {
    await db.query(sql, params)
  } catch (e) {
    message = e instanceof Error ? e.message : String(e)
  } finally {
    await db.exec('rollback to savepoint refus')
  }
  if (message === null) throw new Error(`Cette requete aurait du etre refusee : ${sql}`)
  return message
}

/** Un dossier ouvert par le locataire seul, sans agence, a l'instant. */
async function dossierLibre(colonnes: Record<string, unknown> = {}) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const noms = Object.keys(colonnes)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,'loc@example.invalid'${noms.map((_, i) => `,$${i + 2}`).join('')})`,
    [id, ...Object.values(colonnes)],
  )
  return id
}

/** Ce que le journal a ecrit du rattachement d'un dossier : son origine, ou rien. */
async function origineAuJournal(dossier: string) {
  await redevenirProprietaire(db)
  const { rows } = await db.query<{ detail: string }>(
    `select j.detail from journal_parcours j
       join parcours_dossiers p on p.parcours = j.parcours
      where p.dossier_id = $1 and j.etape = 'rattache'`,
    [dossier],
  )
  return rows.map((r) => r.detail)
}

async function etat(dossier: string) {
  await redevenirProprietaire(db)
  const { rows } = await db.query<Record<string, unknown>>(
    `select agence_id, logement_id, statut, rattache_par_locataire,
            public.dossier_a_regler(id) as a_regler
       from dossiers where id = $1`,
    [dossier],
  )
  return rows[0]
}

const reglage = async () =>
  (
    await db.query<{ v: string | null }>(
      "select current_setting('cloison.origine_candidature', true) as v",
    )
  ).rows[0]!.v

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  agence = randomUUID()
  autreAgence = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le) values
       ($1,'Logis','logis.invalid','123456789','CPI recette','verifiee',now()),
       ($2,'Autre','autre-logis.invalid','987654321','CPI recette','verifiee',now())`,
    [agence, autreAgence],
  )
  logement = (
    await db.query<{ id: string }>(
      "insert into logements(agence_id,libelle,code_candidature) values($1,'T2 Gerland',$2) returning id",
      [agence, CODE],
    )
  ).rows[0]!.id
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('les deux fonctions, et elles seules', () => {
  test('chacune a un second argument facultatif, et l ancienne signature a disparu', async () => {
    const { rows } = await db.query<{ nom: string; arguments: string; rend: string }>(
      `select p.proname as nom, pg_get_function_arguments(p.oid) as arguments,
              pg_get_function_result(p.oid) as rend
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in ('candidater_au_logement', 'candidater_dossier_neuf')
        order by 1`,
    )
    // Une seule fonction par nom : un appel sans origine ne peut pas hesiter entre deux.
    expect(rows).toEqual([
      {
        nom: 'candidater_au_logement',
        arguments: 'le_code text, l_origine text DEFAULT NULL::text',
        rend: 'text',
      },
      {
        nom: 'candidater_dossier_neuf',
        arguments: 'le_dossier uuid, le_code text, l_origine text DEFAULT NULL::text',
        rend: 'text',
      },
    ])
    const { rows: anciennes } = await db.query(
      `select to_regprocedure('public.candidater_au_logement(text)') as a,
              to_regprocedure('public.candidater_dossier_neuf(uuid,text)') as b`,
    )
    expect(anciennes).toEqual([{ a: null, b: null }])
  })

  test('une seule porte par fonction, comme avant : le porteur du lien, ou le serveur', async () => {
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
    const droits = async (fonction: string) => {
      const autorises: string[] = []
      for (const role of roles) {
        const { rows } = await db.query<{ ok: boolean }>(
          "select has_function_privilege($1, $2, 'execute') as ok",
          [role, fonction],
        )
        if (rows[0]!.ok) autorises.push(role)
      }
      // Et personne par le droit accorde a tous.
      const { rows } = await db.query<{ a_tous: boolean }>(
        `select coalesce(bool_or(a.grantee = 0), false) as a_tous
           from pg_proc p, aclexplode(p.proacl) a where p.oid = $1::regprocedure`,
        [fonction],
      )
      expect(rows[0]!.a_tous, fonction).toBe(false)
      return autorises
    }
    expect(await droits('public.candidater_au_logement(text,text)')).toEqual(['porteur_lien'])
    expect(await droits('public.candidater_dossier_neuf(uuid,text,text)')).toEqual(['serveur'])

    // Les memes refus, avec ou sans marque, pour qui n'a pas la porte.
    const d = await dossierLibre()
    for (const role of [
      'anon',
      'authenticated',
      'depot_piece',
      'service_role',
      'archive_signature',
      'porteur_acte',
    ]) {
      await redevenirProprietaire(db)
      await db.exec(`set role ${role}`)
      for (const sql of [
        `select candidater_au_logement('${CODE}')`,
        `select candidater_au_logement('${CODE}', 'fiche')`,
        `select candidater_dossier_neuf('${d}', '${CODE}')`,
        `select candidater_dossier_neuf('${d}', '${CODE}', 'fiche')`,
      ])
        expect(await refus(sql), `${role} : ${sql}`).toMatch(/permission denied|Acces refuse/)
    }
    await devenir(db, 'serveur')
    expect(await refus(`select candidater_au_logement('${CODE}', 'fiche')`)).toMatch(
      /permission denied/,
    )
    await devenirPorteur(db, d, 'locataire')
    expect(await refus(`select candidater_dossier_neuf('${d}', '${CODE}', 'fiche')`)).toMatch(
      /permission denied/,
    )
    expect(await etat(d)).toMatchObject({ agence_id: null, logement_id: null })
  })
})

describe('ce que la marque ecrit', () => {
  test('un dossier ouvert depuis un QR code : le journal le range a part', async () => {
    const parCode = await dossierLibre()
    const parLien = await dossierLibre()
    await devenir(db, 'serveur')
    expect(
      (await db.query('select candidater_dossier_neuf($1,$2,$3) as nom', [parCode, CODE, 'fiche']))
        .rows,
    ).toEqual([{ nom: 'Logis' }])
    // L'appel d'avant, a deux arguments, trouve toujours sa fonction.
    expect(
      (await db.query('select candidater_dossier_neuf($1,$2) as nom', [parLien, CODE])).rows,
    ).toEqual([{ nom: 'Logis' }])
    expect(await origineAuJournal(parCode)).toEqual(['fiche'])
    expect(await origineAuJournal(parLien)).toEqual(['candidature'])
    // La marque ne change rien au rattachement lui-meme.
    const [a, b] = [await etat(parCode), await etat(parLien)]
    expect(a).toEqual(b)
    expect(a).toMatchObject({ agence_id: agence, logement_id: logement })
  })

  test('un locataire qui colle le lien du QR code depuis son espace : de meme', async () => {
    const parCode = await dossierLibre()
    const parLien = await dossierLibre()
    await devenirPorteur(db, parCode, 'locataire')
    expect(
      (await db.query('select candidater_au_logement($1,$2) as nom', [CODE, 'fiche'])).rows,
    ).toEqual([{ nom: 'Logis' }])
    await devenirPorteur(db, parLien, 'locataire')
    expect((await db.query('select candidater_au_logement($1) as nom', [CODE])).rows).toEqual([
      { nom: 'Logis' },
    ])
    expect(await origineAuJournal(parCode)).toEqual(['fiche'])
    expect(await origineAuJournal(parLien)).toEqual(['candidature'])
    expect(await etat(parCode)).toEqual(await etat(parLien))
  })

  test('une marque inconnue, vide ou absente ne fait pas echouer la candidature, et ne compte pas', async () => {
    for (const origine of ['FICHE', ' fiche', 'fiche ', 'qr', 'domaine', 'agence', '', null]) {
      const d = await dossierLibre()
      await devenir(db, 'serveur')
      expect(
        (await db.query('select candidater_dossier_neuf($1,$2,$3) as nom', [d, CODE, origine]))
          .rows,
        String(origine),
      ).toEqual([{ nom: 'Logis' }])
      expect(await origineAuJournal(d), String(origine)).toEqual(['candidature'])
    }
    // Le journal ne porte que ses trois origines : rien de ce qui est saisi ne s'y ecrit.
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ detail: string }>(
      "select distinct detail from journal_parcours where etape = 'rattache' order by 1",
    )
    expect(rows).toEqual([{ detail: 'candidature' }])
  })

  test('un dossier deja rattache par le domaine garde son origine : une seule ligne', async () => {
    const d = await dossierLibre()
    await devenirPorteur(db, d, 'locataire')
    await db.query("select rattacher_mon_dossier('logis.invalid')")
    expect(await origineAuJournal(d)).toEqual(['domaine'])
    await devenirPorteur(db, d, 'locataire')
    await db.query('select candidater_au_logement($1,$2)', [CODE, 'fiche'])
    expect(await etat(d)).toMatchObject({ agence_id: agence, logement_id: logement })
    expect(await origineAuJournal(d)).toEqual(['domaine'])
  })
})

describe('ce que la marque ne fait pas', () => {
  test('le reglage est rendu vide sitot le rattachement fait', async () => {
    const d = await dossierLibre()
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2,$3)', [d, CODE, 'fiche'])
    expect(await reglage()).toBe('')
    const e = await dossierLibre()
    await devenirPorteur(db, e, 'locataire')
    await db.query('select candidater_au_logement($1,$2)', [CODE, 'fiche'])
    expect(await reglage()).toBe('')

    // Dans la meme transaction, un rattachement venu d'ailleurs n'herite de rien.
    const suivant = await dossierLibre()
    await db.query('update dossiers set agence_id=$2, logement_id=$3 where id=$1', [
      suivant,
      agence,
      logement,
    ])
    expect(await origineAuJournal(suivant)).toEqual(['candidature'])
    const parDomaine = await dossierLibre()
    await devenirPorteur(db, parDomaine, 'locataire')
    await db.query("select rattacher_mon_dossier('logis.invalid')")
    expect(await origineAuJournal(parDomaine)).toEqual(['domaine'])
  })

  test('les fonctions ne posent que leur propre marque : une valeur saisie n atteint jamais le reglage', async () => {
    // Un temoin note ce que vaut le reglage a l'instant du rattachement, la ou
    // le declencheur du journal le lit. Il disparait avec la transaction.
    await db.exec(`
      create table temoin_reglage(dossier uuid, valeur text);
      create function noter_reglage() returns trigger language plpgsql as $$
      begin
        insert into public.temoin_reglage
        values (new.id, current_setting('cloison.origine_candidature', true));
        return new;
      end $$;
      create trigger zz_temoin_reglage after update of agence_id, logement_id on dossiers
        for each row when (old.logement_id is null and new.logement_id is not null)
        execute function noter_reglage();
    `)
    const vu = async (dossier: string) => {
      await redevenirProprietaire(db)
      const { rows } = await db.query<{ valeur: string | null }>(
        'select valeur from temoin_reglage where dossier=$1',
        [dossier],
      )
      return rows.map((r) => r.valeur ?? '')
    }
    for (const [origine, attendu] of [
      ['fiche', 'fiche'],
      ['vitrine', ''],
      ['FICHE', ''],
      ["fiche' ; --", ''],
      ['x'.repeat(5000), ''],
      ['', ''],
      [null, ''],
    ] as const) {
      const d = await dossierLibre()
      await devenir(db, 'serveur')
      await db.query('select candidater_dossier_neuf($1,$2,$3)', [d, CODE, origine])
      expect(await vu(d), String(origine).slice(0, 20)).toEqual([attendu])
      const e = await dossierLibre()
      await devenirPorteur(db, e, 'locataire')
      await db.query('select candidater_au_logement($1,$2)', [CODE, origine])
      expect(await vu(e), String(origine).slice(0, 20)).toEqual([attendu])
    }
    // Sans le second argument : rien non plus.
    const f = await dossierLibre()
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2)', [f, CODE])
    expect(await vu(f)).toEqual([''])
  })

  test('une candidature refusee ne laisse ni ligne ni reglage', async () => {
    const d = await dossierLibre()
    await devenir(db, 'serveur')
    // Un code faux : la fonction pose le reglage, puis echoue. Tout est defait avec elle.
    expect(
      await refus('select candidater_dossier_neuf($1,$2,$3)', [d, 'b'.repeat(32), 'fiche']),
    ).toMatch(/Candidature indisponible/)
    expect((await reglage()) ?? '').toBe('')
    expect(await origineAuJournal(d)).toEqual([])
    // Le meme dossier, ensuite, par le lien nu : c'est le lien que le journal retient.
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2)', [d, CODE])
    expect(await origineAuJournal(d)).toEqual(['candidature'])
  })

  test('elle n ouvre rien que le lien nu n ouvrait : les memes refus, mot pour mot', async () => {
    const ancien = await dossierLibre({ cree_le: new Date(Date.now() - 3600_000).toISOString() })
    const ailleurs = await dossierLibre({ agence_id: autreAgence })
    const dejaIci = await dossierLibre({ agence_id: agence })
    const demo = await dossierLibre({ demonstration: true })
    const neuf = await dossierLibre()
    await devenir(db, 'serveur')
    const cas: [string, unknown[]][] = [
      // Un dossier qui n'est plus tout juste ouvert, ou qui a deja une agence.
      ['select candidater_dossier_neuf($1,$2', [ancien, CODE]],
      ['select candidater_dossier_neuf($1,$2', [ailleurs, CODE]],
      // Meme chez l'agence du logement : le serveur ne touche qu'un dossier sans agence.
      ['select candidater_dossier_neuf($1,$2', [dejaIci, CODE]],
      ['select candidater_dossier_neuf($1,$2', [demo, CODE]],
      ['select candidater_dossier_neuf($1,$2', [randomUUID(), CODE]],
      // Un code faux ou mal forme.
      ['select candidater_dossier_neuf($1,$2', [neuf, 'b'.repeat(32)]],
      ['select candidater_dossier_neuf($1,$2', [neuf, 'pas un code']],
      ['select candidater_dossier_neuf($1,$2', [neuf, `${CODE}?via=fiche`]],
    ]
    for (const [sql, params] of cas) {
      const sans = await refus(`${sql})`, params)
      const avec = await refus(`${sql},$3)`, [...params, 'fiche'])
      expect(avec, `${sql} ${JSON.stringify(params)}`).toBe(sans)
      expect(avec).toMatch(/Candidature indisponible/)
    }
    for (const d of [ancien, demo, neuf])
      expect(await etat(d)).toMatchObject({ agence_id: null, logement_id: null })
    expect(await etat(ailleurs)).toMatchObject({ agence_id: autreAgence, logement_id: null })
    expect(await etat(dejaIci)).toMatchObject({ agence_id: agence, logement_id: null })

    // Le garant du dossier ne candidate pas, marque ou non.
    await devenirPorteur(db, neuf, 'garant')
    expect(await refus('select candidater_au_logement($1,$2)', [CODE, 'fiche'])).toBe(
      await refus('select candidater_au_logement($1)', [CODE]),
    )
    // Une agence suspendue, un logement archive : le code ne repond plus, marque ou non.
    await redevenirProprietaire(db)
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    await devenirPorteur(db, neuf, 'locataire')
    expect(await refus('select candidater_au_logement($1,$2)', [CODE, 'fiche'])).toMatch(
      /Candidature indisponible/,
    )
    await redevenirProprietaire(db)
    await db.query("update agences set statut='verifiee' where id=$1", [agence])
    await db.query('update logements set archive=true where id=$1', [logement])
    await devenirPorteur(db, neuf, 'locataire')
    expect(await refus('select candidater_au_logement($1,$2)', [CODE, 'fiche'])).toMatch(
      /Candidature indisponible/,
    )
    expect(await etat(neuf)).toMatchObject({ agence_id: null, logement_id: null })
    expect(await origineAuJournal(neuf)).toEqual([])
  })

  test('la marque ne passe pas pour du SQL : elle n est qu une valeur comparee', async () => {
    const d = await dossierLibre()
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2,$3)', [
      d,
      CODE,
      "fiche'; update dossiers set statut='signe'; --",
    ])
    expect(await origineAuJournal(d)).toEqual(['candidature'])
    expect(await etat(d)).toMatchObject({ statut: 'ouvert' })
  })
})

describe('ce que la fiche promet', () => {
  test('gratuit pour le candidat : un dossier venu du code n est pas a regler', async () => {
    const d = await dossierLibre()
    // Ouvert seul, le dossier est a regler ; c'est le cas que la fiche ecarte.
    expect(await etat(d)).toMatchObject({ a_regler: true })
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2,$3)', [d, CODE, 'fiche'])
    expect(await etat(d)).toMatchObject({ a_regler: false, rattache_par_locataire: false })

    // Meme pour un dossier que le locataire avait rattache lui-meme par le domaine.
    const e = await dossierLibre()
    await devenirPorteur(db, e, 'locataire')
    await db.query("select rattacher_mon_dossier('logis.invalid')")
    expect(await etat(e)).toMatchObject({ a_regler: true, rattache_par_locataire: true })
    await devenirPorteur(db, e, 'locataire')
    await db.query('select candidater_au_logement($1,$2)', [CODE, 'fiche'])
    expect(await etat(e)).toMatchObject({ a_regler: false, rattache_par_locataire: false })
  })
})
