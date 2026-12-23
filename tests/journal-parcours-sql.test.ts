import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  reserverObjetDEssai,
} from './base'

/**
 * La mesure du parcours (0109), eprouvee dans la base.
 *
 * Quatre proprietes, dans l'ordre ou elles comptent : le journal ne porte
 * aucune donnee de dossier, chaque etape s'y inscrit une fois quel que soit le
 * role qui la franchit, la purge detache le parcours du dossier, et personne
 * d'autre que l'exploitant en session aal2 n'en lit quoi que ce soit.
 */

let db: PGlite, agence: string, admin: string, exploitant: string

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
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
  exploitant = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
     values($1,'Logis','logis-pilote.invalid','123456789','CPI recette','verifiee',now())`,
    [agence],
  )
  await db.query(
    `insert into auth.users(id,email,email_confirmed_at) values
       ($1,'admin@logis-pilote.invalid',now()),($2,'exploitant@cloison.invalid',now())`,
    [admin, exploitant],
  )
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, admin],
  )
  await db.query('insert into exploitants(utilisateur_id) values($1)', [exploitant])
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

/** Un dossier insere tel quel, avec son agence sauf mention contraire. */
async function dossier(colonnes: Record<string, string | number | boolean | null> = {}) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const toutes = { agence_id: agence, ...colonnes }
  const noms = Object.keys(toutes)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,'loc@example.invalid'${noms.map((_, i) => `,$${i + 2}`).join('')})`,
    [id, ...Object.values(toutes)],
  )
  return id
}

/** Le parcours d'un dossier, tant que la correspondance existe. */
async function parcoursDe(leDossier: string) {
  await redevenirProprietaire(db)
  const { rows } = await db.query<{ parcours: string }>(
    'select parcours from parcours_dossiers where dossier_id=$1',
    [leDossier],
  )
  return rows[0]?.parcours ?? null
}

type Ligne = { etape: string; detail: string | null; agence_id: string | null; a_l_heure: boolean }
/** Les lignes d'un parcours. Le test tient dans une transaction : `now()` y est fixe. */
async function lignes(leParcours: string | null) {
  await redevenirProprietaire(db)
  return (
    await db.query<Ligne>(
      `select etape, detail, agence_id, heure = date_trunc('hour', now(), 'UTC') as a_l_heure
         from journal_parcours where parcours=$1 order by id`,
      [leParcours],
    )
  ).rows
}
const etapes = async (leParcours: string | null) => (await lignes(leParcours)).map((l) => l.etape)

async function compte(table: string) {
  await redevenirProprietaire(db)
  return (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n
}

/** Un refus, sans condamner la transaction du test : le point de reprise la rend. */
async function refus(sql: string, parametres: unknown[] = []) {
  await db.exec('savepoint essai')
  try {
    await db.query(sql, parametres)
  } catch (erreur) {
    await db.exec('rollback to savepoint essai')
    return erreur as Error & { code?: string }
  }
  throw new Error(`Cette requete aurait du etre refusee : ${sql}`)
}

async function claims(sub: string, aal: 'aal1' | 'aal2') {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role: 'authenticated', sub, aal }),
  ])
}

async function deposer(leDossier: string, type = 'bulletin_paie') {
  const chemin = `${leDossier}/${randomUUID()}`
  await devenirPorteur(db, leDossier, 'garant')
  await reserverObjetDEssai(db, leDossier, chemin)
  await db.exec('set role depot_piece')
  await db.query(
    "insert into pieces(dossier_id,type,chemin,taille_octets,type_reel) values($1,$2,$3,100,'application/pdf')",
    [leDossier, type, chemin],
  )
  await redevenirProprietaire(db)
}

/** Un acte en preparation, pose tel quel : le declencheur suit la donnee. */
async function acte(leDossier: string) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
     values($1,$2,$2,'production',$3)`,
    [id, leDossier, createHash('sha256').update(id).digest('hex')],
  )
  await db.query(
    `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,
       contexte_chiffre,expire_signature,conserver_jusqu_au)
     values($1,$2,'essai-v1',1,decode(repeat('00',60),'hex'),decode(repeat('00',29),'hex'),
       now()+interval '2 days',now()+interval '1 year')`,
    [id, agence],
  )
  return id
}
const etapeActe = (id: string, etape: string) =>
  db.query(
    `update actes_signature set etape=$2::text,
       valide_le=case when $2::text in ('preparation','a_valider','refuse') then null else now() end,
       archive_le=case when $2::text='archive' then now() end where id=$1`,
    [id, etape],
  )

describe('ce que le journal contient', () => {
  test('ni le dossier ni rien de ce qu il porte : six colonnes, et une correspondance a part', async () => {
    const colonnes = async (table: string) =>
      (
        await db.query<{ column_name: string }>(
          `select column_name from information_schema.columns
            where table_schema='public' and table_name=$1 order by ordinal_position`,
          [table],
        )
      ).rows.map((r) => r.column_name)
    expect(await colonnes('journal_parcours')).toEqual([
      'id',
      'parcours',
      'etape',
      'detail',
      'agence_id',
      'heure',
    ])
    expect(await colonnes('parcours_dossiers')).toEqual(['dossier_id', 'parcours'])
  })

  test('une agence ouvre un dossier : la creation s inscrit avec son agence, a l heure pres', async () => {
    await devenir(db, 'authenticated', admin)
    const { rows } = await db.query<{ r: string }>(
      "select ouvrir_dossier('locataire@example.invalid') r",
    )
    await redevenirProprietaire(db)
    const id = (
      await db.query<{ id: string }>('select id from dossiers where reference=$1', [rows[0]!.r])
    ).rows[0]!.id
    const parcours = await parcoursDe(id)
    expect(parcours).toMatch(UUID)
    expect(parcours).not.toBe(id)
    expect(await lignes(parcours)).toEqual([
      { etape: 'cree', detail: 'agence', agence_id: agence, a_l_heure: true },
    ])
    // Aucune colonne du journal ne porte l'identifiant, la reference ou une adresse.
    const { rows: fuite } = await db.query<{ n: number }>(
      `select count(*)::int as n from journal_parcours j
        where to_jsonb(j)::text ~* $1 or to_jsonb(j)::text like '%' || $2 || '%'`,
      ['example\\.invalid|CL-', id],
    )
    expect(fuite[0]!.n).toBe(0)
  })

  test('l heure ne garde pas les minutes, et le detail ne dit que l origine', async () => {
    const parcours = randomUUID()
    const inserer = (etape: string, detail: string | null, heure: string) =>
      refus(
        `insert into journal_parcours(parcours,etape,detail,agence_id,heure) values($1,$2,$3,null,${heure})`,
        [parcours, etape, detail],
      )
    expect(
      (await inserer('cree', 'agence', "date_trunc('hour', now(), 'UTC') + interval '7 minutes'"))
        .message,
    ).toMatch(/journal_parcours_heure_check/)
    const heure = "date_trunc('hour', now(), 'UTC')"
    for (const [etape, detail] of [
      ['cree', null],
      ['cree', 'candidature'],
      ['rattache', null],
      ['rattache', 'agence'],
      ['pris', 'agence'],
      ['complet', 'loc@example.invalid'],
    ] as const) {
      expect((await inserer(etape, detail, heure)).message, `${etape} / ${detail}`).toMatch(
        /journal_parcours_detail/,
      )
    }
    expect((await inserer('vu', null, heure)).message).toMatch(/journal_parcours_etape_check/)
  })
})

describe('les etapes, une fois chacune', () => {
  test('un locataire ouvre seul, puis rejoint l agence par son domaine ou par un lien de candidature', async () => {
    const ouvrir = async () => {
      await devenir(db, 'serveur')
      const { rows } = await db.query<{ r: string }>(
        "select ouvrir_dossier('seul@example.invalid') r",
      )
      await redevenirProprietaire(db)
      return (
        await db.query<{ id: string }>('select id from dossiers where reference=$1', [rows[0]!.r])
      ).rows[0]!.id
    }
    const parDomaine = await ouvrir()
    expect(await lignes(await parcoursDe(parDomaine))).toEqual([
      { etape: 'cree', detail: 'locataire', agence_id: null, a_l_heure: true },
    ])
    await devenirPorteur(db, parDomaine, 'locataire')
    await db.query("select rattacher_mon_dossier('logis-pilote.invalid')")
    expect(await lignes(await parcoursDe(parDomaine))).toEqual([
      { etape: 'cree', detail: 'locataire', agence_id: null, a_l_heure: true },
      { etape: 'rattache', detail: 'domaine', agence_id: agence, a_l_heure: true },
    ])

    await redevenirProprietaire(db)
    await db.query("insert into logements(agence_id,libelle,code_candidature) values($1,'T2',$2)", [
      agence,
      'c'.repeat(32),
    ])
    const parLien = await ouvrir()
    await devenir(db, 'serveur')
    await db.query('select candidater_dossier_neuf($1,$2)', [parLien, 'c'.repeat(32)])
    expect(await lignes(await parcoursDe(parLien))).toEqual([
      { etape: 'cree', detail: 'locataire', agence_id: null, a_l_heure: true },
      { etape: 'rattache', detail: 'candidature', agence_id: agence, a_l_heure: true },
    ])
  })

  test('une candidature venue de la fiche de visite se distingue du lien, par un reglage local', async () => {
    await db.query("insert into logements(agence_id,libelle,code_candidature) values($1,'T3',$2)", [
      agence,
      'd'.repeat(32),
    ])
    const logement = (
      await db.query<{ id: string }>('select id from logements where code_candidature=$1', [
        'd'.repeat(32),
      ])
    ).rows[0]!.id
    const rejoindre = async (reglage: string | null, avecLogement: boolean) => {
      const id = await dossier({ agence_id: null })
      // Un point de reprise par dossier : le reglage, local, ne deborde pas sur le suivant.
      await db.exec('savepoint fiche')
      if (reglage !== null)
        await db.query("select set_config('cloison.origine_candidature', $1, true)", [reglage])
      await db.query('update dossiers set agence_id=$2, logement_id=$3 where id=$1', [
        id,
        agence,
        avecLogement ? logement : null,
      ])
      const ecrit = (await lignes(await parcoursDe(id))).at(-1)
      await db.exec('rollback to savepoint fiche')
      return ecrit
    }
    expect(await rejoindre('fiche', true)).toMatchObject({ etape: 'rattache', detail: 'fiche' })
    expect(await rejoindre(null, true)).toMatchObject({ etape: 'rattache', detail: 'candidature' })
    // Une valeur inconnue ne s'ecrit pas : le journal ne porte que ses trois origines.
    expect(await rejoindre('vitrine', true)).toMatchObject({ detail: 'candidature' })
    expect(await rejoindre('loc@example.invalid', true)).toMatchObject({ detail: 'candidature' })
    // Sans logement, c'est le domaine, quel que soit le reglage.
    expect(await rejoindre('fiche', false)).toMatchObject({ etape: 'rattache', detail: 'domaine' })
  })

  test('le garant designe, le paiement et le premier depot, sous les roles qui les ecrivent', async () => {
    const id = await dossier()
    const parcours = await parcoursDe(id)
    await devenirPorteur(db, id, 'locataire')
    await db.query("select * from designer_garant_avec_lien('garant@example.invalid')")
    await devenir(db, 'serveur')
    await db.query("select marquer_dossier_paye($1,'cs_test_parcours_0109')", [id])
    // Le meme paiement rejoue ne compte pas deux fois.
    await db.query("select marquer_dossier_paye($1,'cs_test_parcours_0109')", [id])
    // Le role de depot n'a aucun droit sur le journal : le declencheur ecrit pour lui.
    await deposer(id)
    await deposer(id, 'avis_imposition')
    expect(await etapes(parcours)).toEqual(['cree', 'garant_designe', 'paye', 'premier_depot'])
    expect((await lignes(parcours)).every((l) => l.agence_id === agence && l.a_l_heure)).toBe(true)
  })

  test('un dossier ne avec son garant inscrit les deux etapes a la creation', async () => {
    const id = await dossier({ email_garant: 'garant@example.invalid' })
    expect(await etapes(await parcoursDe(id))).toEqual(['cree', 'garant_designe'])
  })

  test('complet, pris, refuse : la premiere fois compte, sous le role de l agence', async () => {
    const id = await dossier()
    const parcours = await parcoursDe(id)
    await db.query("update dossiers set statut='complet' where id=$1", [id])
    // L'agence decide par une ecriture directe, que seule la RLS borne.
    await devenir(db, 'authenticated', admin)
    expect(
      (await db.query("update dossiers set statut='transmis' where id=$1", [id])).affectedRows,
    ).toBe(1)
    expect(await etapes(parcours)).toEqual(['cree', 'complet', 'pris'])
    // Une piece a remplacer rouvre le depot : les memes etapes ne se recomptent pas.
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [id])
    await db.query("update dossiers set statut='complet' where id=$1", [id])
    await db.query("update dossiers set statut='transmis' where id=$1", [id])
    await db.query("update dossiers set statut='transmis' where id=$1", [id])
    expect(await etapes(parcours)).toEqual(['cree', 'complet', 'pris'])

    const autre = await dossier()
    await db.query("update dossiers set statut='complet' where id=$1", [autre])
    await db.query("update dossiers set statut='garant_insuffisant' where id=$1", [autre])
    await devenir(db, 'authenticated', admin)
    expect(
      (await db.query("update dossiers set statut='refuse' where id=$1", [autre])).affectedRows,
    ).toBe(1)
    expect(await etapes(await parcoursDe(autre))).toEqual([
      'cree',
      'complet',
      'garant_insuffisant',
      'refuse',
    ])
  })

  test('une cloture par l agence est une etape, une echeance atteinte n en est pas une', async () => {
    // Un dossier ouvert depuis trois jours : la cloture ramene son echeance a maintenant.
    const clos = await dossier({ cree_le: new Date(Date.now() - 3 * 86_400_000).toISOString() })
    const { rows } = await db.query<{ reference: string }>(
      'select reference from dossiers where id=$1',
      [clos],
    )
    await devenir(db, 'authenticated', admin)
    await db.query('select clore_dossier($1,$2)', [clos, rows[0]!.reference])
    expect(await etapes(await parcoursDe(clos))).toEqual(['cree', 'clos'])

    const echu = await dossier()
    await db.query(
      "update dossiers set cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [echu],
    )
    await db.query("update dossiers set statut='expire' where id=$1", [echu])
    expect(await etapes(await parcoursDe(echu))).toEqual(['cree'])
  })

  test('chaque piece a remplacer se compte, par la fonction que l agence appelle', async () => {
    const id = await dossier({ loyer_cents: 100000 })
    const parcours = await parcoursDe(id)
    const pieces: string[] = []
    for (const type of ['avis_imposition', 'piece_identite']) {
      const piece = randomUUID()
      const chemin = `${id}/${piece}`
      await reserverObjetDEssai(db, id, chemin)
      await db.query(
        "insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel) values($1,$2,$3,$4,100,'application/pdf')",
        [piece, id, type, chemin],
      )
      pieces.push(piece)
    }
    await devenir(db, 'authenticated', admin)
    for (const piece of pieces)
      expect(
        (await db.query("select demander_complement($1,'illisible') ok", [piece])).rows[0],
      ).toEqual({ ok: true })
    // Une demande refusee (la piece en porte deja une) n'ecrit rien.
    expect(
      (await db.query("select demander_complement($1,'illisible') ok", [pieces[0]])).rows[0],
    ).toEqual({ ok: false })
    expect(await etapes(parcours)).toEqual([
      'cree',
      'premier_depot',
      'complement_demande',
      'complement_demande',
    ])
  })

  test('l acte : prepare, refuse, repris, valide, signe puis regle', async () => {
    const id = await dossier({ email_garant: 'garant@example.invalid' })
    const parcours = await parcoursDe(id)
    await db.query("update dossiers set statut='complet' where id=$1", [id])
    await db.query("update dossiers set statut='transmis' where id=$1", [id])

    const premier = await acte(id)
    // Un acte en preparation n'est pas encore un projet a relire.
    expect(await etapes(parcours)).not.toContain('acte_prepare')
    await etapeActe(premier, 'a_valider')
    await etapeActe(premier, 'refuse')
    const second = await acte(id)
    await etapeActe(second, 'a_valider')
    await etapeActe(second, 'valide')
    // Les etapes techniques de la signature ne sont pas des etapes du parcours.
    for (const technique of ['document', 'signataire', 'activation', 'en_cours'])
      await etapeActe(second, technique)
    // Un acte parti a la signature n'est pas un acte signe : seule l'archive le dit.
    expect((await etapes(parcours)).at(-1)).toBe('acte_valide')
    await etapeActe(second, 'archive')
    await db.query("update dossiers set statut='signe' where id=$1", [id])
    expect(await compte('factures_actes')).toBe(1)
    await db.query("update factures_actes set paye_le=now(),paiement_ref='pi_essai_0109'")
    // Un reglement deja inscrit ne se recompte pas.
    await db.query("update factures_actes set paye_le=now()+interval '1 hour'")
    expect(await etapes(parcours)).toEqual([
      'cree',
      'garant_designe',
      'complet',
      'pris',
      'acte_prepare',
      'acte_refuse',
      'acte_prepare',
      'acte_valide',
      'acte_signe',
      'acte_regle',
    ])
    // Chaque ligne porte l'agence et l'heure ; seule la creation porte un detail.
    const ecrites = await lignes(parcours)
    expect(ecrites.every((l) => l.agence_id === agence && l.a_l_heure)).toBe(true)
    expect(ecrites.filter((l) => l.detail !== null).map((l) => l.etape)).toEqual(['cree'])
  })
})

describe('ce qui n est pas suivi', () => {
  test('ni la demonstration, ni le second garant', async () => {
    await devenir(db, 'authenticated', admin)
    const demo = (await db.query<{ id: string }>('select ouvrir_dossier_de_demonstration() id'))
      .rows[0]!.id
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='complet' where id=$1", [demo])
    await db.query("update dossiers set statut='transmis' where id=$1", [demo])
    expect(await parcoursDe(demo)).toBeNull()

    const principal = await dossier({ email_garant: 'pere@example.invalid', loyer_cents: 100000 })
    await devenirPorteur(db, principal, 'locataire')
    const second = (
      await db.query<{ dossier: string }>(
        "select dossier from designer_second_garant('mere@example.invalid')",
      )
    ).rows[0]!.dossier
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='complet' where id=$1", [second])
    expect(await parcoursDe(second)).toBeNull()
    // Seul le dossier principal a ecrit : sa creation, et son garant.
    expect(await compte('parcours_dossiers')).toBe(1)
    expect(await compte('journal_parcours')).toBe(2)
  })

  test('un dossier sans parcours avance sans rien inscrire et sans erreur', async () => {
    // Un dossier ouvert avant la migration n'a pas de correspondance.
    const id = await dossier()
    await db.query('delete from parcours_dossiers where dossier_id=$1', [id])
    await db.query('delete from journal_parcours')
    await deposer(id)
    await db.query(
      "update dossiers set statut='complet',email_garant='g@example.invalid' where id=$1",
      [id],
    )
    await db.query("update dossiers set statut='transmis' where id=$1", [id])
    const a = await acte(id)
    await etapeActe(a, 'a_valider')
    expect(await compte('journal_parcours')).toBe(0)
    expect(await compte('parcours_dossiers')).toBe(0)
  })
})

describe('la purge', () => {
  const echoir = (id: string) =>
    db.query(
      "update dossiers set expire_le=now()-interval '1 second',cree_le=now()-interval '4 days' where id=$1",
      [id],
    )

  test('un dossier purge laisse ses etapes, et plus rien ne les relie a lui', async () => {
    const id = await dossier()
    const parcours = await parcoursDe(id)
    await db.query("update dossiers set statut='complet' where id=$1", [id])
    await echoir(id)
    await db.query('select purger_les_dossiers_expires()')
    expect((await db.query('select 1 from dossiers where id=$1', [id])).rows).toEqual([])
    expect(await compte('parcours_dossiers')).toBe(0)
    expect(await lignes(parcours)).toEqual([
      { etape: 'cree', detail: 'agence', agence_id: agence, a_l_heure: true },
      { etape: 'complet', detail: null, agence_id: agence, a_l_heure: true },
      { etape: 'purge', detail: null, agence_id: agence, a_l_heure: true },
    ])
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from journal_parcours j where to_jsonb(j)::text like '%' || $1 || '%'`,
      [id],
    )
    expect(rows[0]!.n).toBe(0)
  })

  test('un dossier signe garde sa ligne, pas son parcours : un reglement tardif ne s inscrit plus', async () => {
    const id = await dossier({ email_garant: 'garant@example.invalid' })
    const parcours = await parcoursDe(id)
    await db.query("update dossiers set statut='complet' where id=$1", [id])
    await db.query("update dossiers set statut='transmis' where id=$1", [id])
    const a = await acte(id)
    await etapeActe(a, 'a_valider')
    await etapeActe(a, 'valide')
    await etapeActe(a, 'archive')
    await db.query("update dossiers set statut='signe' where id=$1", [id])
    await echoir(id)
    await db.query('select purger_les_dossiers_expires()')
    const { rows } = await db.query<{ purge: boolean }>(
      'select coffre_purge_le is not null as purge from dossiers where id=$1',
      [id],
    )
    expect(rows).toEqual([{ purge: true }])
    expect(await parcoursDe(id)).toBeNull()
    await db.query("update factures_actes set paye_le=now(),paiement_ref='pi_tardif_0109'")
    expect((await etapes(parcours)).slice(-2)).toEqual(['acte_signe', 'purge'])
  })

  test('une ligne du journal part au bout de vingt-quatre mois, pas avant', async () => {
    const ancien = randomUUID()
    const recent = randomUUID()
    await db.query(
      `insert into journal_parcours(parcours,etape,detail,agence_id,heure) values
         ($1,'cree','agence',$3,date_trunc('hour', now()-interval '24 months 2 hours', 'UTC')),
         ($1,'pris',null,$3,date_trunc('hour', now()-interval '23 months', 'UTC')),
         ($2,'cree','agence',$3,date_trunc('hour', now()-interval '23 months 29 days', 'UTC'))`,
      [ancien, recent, agence],
    )
    await db.query('select purger_les_dossiers_expires()')
    const { rows } = await db.query<{ parcours: string; etape: string }>(
      'select parcours, etape from journal_parcours order by id',
    )
    expect(rows).toEqual([
      { parcours: ancien, etape: 'pris' },
      { parcours: recent, etape: 'cree' },
    ])
  })

  test('une agence supprimee laisse ses lignes, sans agence', async () => {
    const autre = randomUUID()
    const parcours = randomUUID()
    await db.query("insert into agences(id,nom,domaine) values($1,'Ephemere','ephemere.invalid')", [
      autre,
    ])
    await db.query(
      "insert into journal_parcours(parcours,etape,detail,agence_id,heure) values($1,'cree','agence',$2,date_trunc('hour', now(), 'UTC'))",
      [parcours, autre],
    )
    await db.query('delete from agences where id=$1', [autre])
    expect(await lignes(parcours)).toEqual([
      { etape: 'cree', detail: 'agence', agence_id: null, a_l_heure: true },
    ])
  })
})

describe('qui lit le journal', () => {
  test('aucun role de l API n a de droit sur les tables ni sur les fonctions internes', async () => {
    for (const role of ROLES) {
      for (const table of ['parcours_dossiers', 'journal_parcours']) {
        for (const droit of ['select', 'insert', 'update', 'delete', 'truncate']) {
          const { rows } = await db.query<{ autorise: boolean }>(
            'select has_table_privilege($1, $2, $3) as autorise',
            [role, `public.${table}`, droit],
          )
          expect(rows[0]?.autorise, `${role} / ${table} / ${droit}`).toBe(false)
        }
      }
      for (const fonction of [
        'inscrire_etape_parcours(uuid,text,text)',
        'heures_entre(timestamptz,timestamptz)',
        'pilote_regroupements(integer)',
        'suivre_parcours_dossier()',
        'suivre_parcours_piece()',
        'suivre_parcours_complement()',
        'suivre_parcours_acte()',
        'suivre_parcours_facture()',
      ]) {
        const { rows } = await db.query<{ autorise: boolean }>(
          "select has_function_privilege($1, $2, 'execute') as autorise",
          [role, `public.${fonction}`],
        )
        expect(rows[0]?.autorise, `${role} / ${fonction}`).toBe(false)
      }
      for (const lecture of [
        'exploitation_pilote(integer,uuid)',
        'exploitation_pilote_export(integer)',
      ]) {
        const { rows } = await db.query<{ autorise: boolean }>(
          "select has_function_privilege($1, $2, 'execute') as autorise",
          [role, `public.${lecture}`],
        )
        expect(rows[0]?.autorise, `${role} / ${lecture}`).toBe(role === 'authenticated')
      }
    }
  })

  test('un membre d agence ne lit ni le journal ni la correspondance de ses propres dossiers', async () => {
    const id = await dossier()
    await devenir(db, 'authenticated', admin)
    for (const sql of [
      'select * from journal_parcours',
      'select * from parcours_dossiers',
      'delete from journal_parcours',
      `select inscrire_etape_parcours('${id}','pris')`,
      'select * from pilote_regroupements(12)',
    ]) {
      expect((await refus(sql)).message, sql).toMatch(/permission denied/)
    }
  })

  test.each([
    ['un administrateur d agence', () => admin, 'aal2'],
    ['un compte inconnu', () => randomUUID(), 'aal2'],
    ['l exploitant sans second facteur', () => exploitant, 'aal1'],
  ] as const)(
    '%s est refuse, a l ecran comme a l export, sans rien ecrire',
    async (_nom, qui, aal) => {
      await dossier()
      await claims(qui(), aal)
      for (const appel of [
        'select exploitation_pilote()',
        `select exploitation_pilote(4, '${agence}')`,
        'select exploitation_pilote_export()',
      ]) {
        const erreur = await refus(appel)
        expect(erreur.message, appel).toMatch(/Console reservee a l exploitant/)
        expect(erreur.code, appel).toBe('42501')
      }
      expect(await compte('journal_exploitation')).toBe(0)
    },
  )
})

describe('ce que l exploitant lit', () => {
  /** Le lundi de la semaine courante moins `semaines`, a l'heure de Paris, plus `heures`. */
  const instant = (semaines: number, heures: number) =>
    `((date_trunc('week', now() at time zone 'Europe/Paris') - make_interval(weeks => ${semaines}))
        at time zone 'Europe/Paris') + make_interval(hours => ${heures})`
  let autre: string
  const parcours = {
    signe: randomUUID(),
    refuse: randomUUID(),
    echu: randomUUID(),
    clos: randomUUID(),
    seul: randomUUID(),
    ancien: randomUUID(),
  }

  async function inscrire(
    leParcours: string,
    semaines: number,
    etapesDuParcours: [string, number, (string | null)?, (string | null)?][],
  ) {
    await redevenirProprietaire(db)
    for (const [etape, heures, detail, lAgence] of etapesDuParcours)
      await db.query(
        `insert into journal_parcours(parcours,etape,detail,agence_id,heure)
         values($1,$2,$3,$4,${instant(semaines, heures)})`,
        [leParcours, etape, detail ?? null, lAgence === undefined ? agence : lAgence],
      )
  }

  /** Six parcours : cinq dans les douze semaines, un bien avant. */
  async function peupler() {
    autre = randomUUID()
    await db.query(
      "insert into agences(id,nom,domaine) values($1,'Autre','autre-pilote.invalid')",
      [autre],
    )
    // Ouvert par l'agence cette semaine, jusqu'a l'acte regle.
    await inscrire(parcours.signe, 0, [
      ['cree', 0, 'agence'],
      ['garant_designe', 2],
      ['premier_depot', 5],
      ['complet', 26],
      ['pris', 30],
      ['acte_prepare', 31],
      ['acte_valide', 33],
      ['acte_signe', 40],
      ['acte_regle', 50],
    ])
    // Ouvert par le locataire cette semaine, arrive par un lien, puis refuse.
    await inscrire(parcours.refuse, 0, [
      ['cree', 1, 'locataire', null],
      ['rattache', 1, 'candidature'],
      ['garant_designe', 5],
      ['paye', 5],
      ['premier_depot', 6],
      ['complet', 10],
      ['garant_insuffisant', 11],
      ['refuse', 20],
    ])
    // La semaine d'avant : rattache par le domaine, deux pieces a remplacer, puis l'echeance.
    await inscrire(parcours.echu, 1, [
      ['cree', 0, 'locataire', null],
      ['rattache', 3, 'domaine'],
      ['garant_designe', 10],
      ['premier_depot', 12],
      ['complement_demande', 13],
      ['complement_demande', 14],
      ['purge', 100],
    ])
    // La semaine d'avant, dans une autre agence : ouvert puis clos.
    await inscrire(parcours.clos, 1, [
      ['cree', 0, 'agence', autre],
      ['clos', 5, null, autre],
    ])
    // Cette semaine, sans agence : encore en cours.
    await inscrire(parcours.seul, 0, [['cree', 2, 'locataire', null]])
    // Il y a vingt semaines : hors des douze, dans les vingt-six.
    await inscrire(parcours.ancien, 20, [['cree', 0, 'agence']])
  }

  type Rapport = {
    semaines: number
    depuis: string
    agence: string | null
    total: Record<string, unknown> | null
    par_semaine: Record<string, unknown>[]
    par_agence: Record<string, unknown>[]
  }
  async function lire(semaines = 12, lAgence: string | null = null) {
    await devenir(db, 'authenticated', exploitant)
    const { rows } = await db.query<{ r: Rapport }>('select exploitation_pilote($1,$2) r', [
      semaines,
      lAgence,
    ])
    await redevenirProprietaire(db)
    return rows[0]!.r
  }
  const lundi = async (semaines: number) =>
    (
      await db.query<{ j: string }>(
        `select to_char((date_trunc('week', now() at time zone 'Europe/Paris')
                  - make_interval(weeks => $1))::date, 'YYYY-MM-DD') as j`,
        [semaines],
      )
    ).rows[0]!.j

  test('l entonnoir compte chaque parcours une fois, et les delais sont des medianes en heures', async () => {
    await peupler()
    const r = await lire()
    expect(r.semaines).toBe(12)
    expect(r.depuis).toBe(await lundi(11))
    expect(r.agence).toBeNull()
    expect(r.total).toEqual({
      semaine: null,
      agence_id: null,
      agence: null,
      crees: 5,
      origine_agence: 2,
      origine_candidature: 1,
      origine_fiche: 0,
      origine_domaine: 1,
      garants_designes: 3,
      payes: 1,
      premiers_depots: 3,
      complets: 2,
      garants_insuffisants: 1,
      complements: 2,
      pris: 1,
      refuses: 1,
      clos: 1,
      actes_prepares: 1,
      actes_refuses: 0,
      actes_valides: 1,
      actes_signes: 1,
      actes_regles: 1,
      purges_sans_issue: 1,
      en_cours: 1,
      // Les deux compteurs de la candidature complete (0112), eprouves dans
      // `candidature-complete-sql.test.ts` : ici, personne n'a rien declare.
      garanties_declarees: 0,
      dossiers_locataire_partages: 0,
      origine_invitation: 0,
      agences_invitees: 0,
      bailleurs_particuliers: 0,
      candidatures_ailleurs: 0,
      dossiers_presentes: 0,
      presentations_refusees: 0,
      // [2, 4, 10], [3, 1, 2], [21, 4], [26, 9], [4, 10], puis un seul parcours.
      h_garant: 4,
      h_depot: 2,
      h_complet: 12.5,
      h_creation_complet: 17.5,
      h_decision: 7,
      h_acte: 1,
      h_validation: 2,
      h_signature: 7,
      h_reglement: 10,
      h_total: 40,
    })
  })

  test('les semaines et les agences decoupent les memes parcours', async () => {
    await peupler()
    const r = await lire()
    const [cette, precedente] = [await lundi(0), await lundi(1)]
    expect(r.par_semaine.map((l) => [l.semaine, l.crees, l.agence_id])).toEqual([
      [cette, 3, null],
      [precedente, 2, null],
    ])
    expect(r.par_semaine[0]).toMatchObject({
      actes_signes: 1,
      refuses: 1,
      en_cours: 1,
      h_total: 40,
    })
    expect(r.par_semaine[1]).toMatchObject({ clos: 1, purges_sans_issue: 1, complements: 2 })
    // Par agence : la plus active d'abord, « sans agence » en dernier a egalite.
    expect(r.par_agence.map((l) => [l.agence_id, l.agence, l.crees, l.semaine])).toEqual([
      [agence, 'Logis', 3, null],
      [autre, 'Autre', 1, null],
      [null, null, 1, null],
    ])
    // Un dossier ouvert par le locataire compte pour l'agence qu'il a rejointe.
    expect(r.par_agence[0]).toMatchObject({
      origine_agence: 1,
      origine_candidature: 1,
      origine_domaine: 1,
    })
  })

  test('avec une agence, le total et les semaines sont les siens, la liste reste entiere', async () => {
    await peupler()
    const r = await lire(12, agence)
    expect(r.agence).toBe(agence)
    expect(r.total).toMatchObject({ agence_id: agence, agence: 'Logis', crees: 3, clos: 0 })
    expect(r.par_semaine.map((l) => [l.semaine, l.crees])).toEqual([
      [await lundi(0), 2],
      [await lundi(1), 1],
    ])
    expect(r.par_agence).toHaveLength(3)
    // Une agence sans dossier sur la periode : rien, pas une erreur.
    const vide = await lire(12, randomUUID())
    expect(vide.total).toBeNull()
    expect(vide.par_semaine).toEqual([])
    expect(vide.par_agence).toHaveLength(3)
  })

  test('la fenetre se compte en semaines de Paris, et se borne', async () => {
    await peupler()
    expect((await lire(26)).total).toMatchObject({ crees: 6 })
    expect((await lire(20)).total).toMatchObject({ crees: 5 })
    expect((await lire(21)).total).toMatchObject({ crees: 6 })
    expect((await lire(1)).total).toMatchObject({ crees: 3 })
    // Un dossier cree une heure avant lundi minuit, heure de Paris, est de la semaine d'avant.
    await inscrire(randomUUID(), 0, [['cree', -1, 'agence']])
    await inscrire(randomUUID(), 0, [['cree', 0, 'agence']])
    expect((await lire(1)).total).toMatchObject({ crees: 4 })
    const deux = await lire(2)
    expect(deux.par_semaine.map((l) => [l.semaine, l.crees])).toEqual([
      [await lundi(0), 4],
      [await lundi(1), 3],
    ])
    await devenir(db, 'authenticated', exploitant)
    for (const fenetre of ['0', '105', '-3', 'null']) {
      for (const appel of [
        `select exploitation_pilote(${fenetre})`,
        `select exploitation_pilote_export(${fenetre})`,
      ]) {
        const erreur = await refus(appel)
        expect(erreur.message, appel).toMatch(/Fenetre invalide/)
        expect(erreur.code, appel).toBe('22023')
      }
    }
    expect(await compte('journal_exploitation')).toBe(0)
  })

  test('une etape manquante ne pese pas sur la mediane, une etape en avance vaut zero', async () => {
    const { rows } = await db.query<{ manquante: number | null; avance: number; cinq: number }>(
      `select heures_entre(now(), null) as manquante,
              heures_entre(now(), now() - interval '3 hours') as avance,
              heures_entre(now(), now() + interval '5 hours') as cinq`,
    )
    expect(rows).toEqual([{ manquante: null, avance: 0, cinq: 5 }])
    await inscrire(randomUUID(), 0, [['cree', 0, 'agence']])
    await inscrire(randomUUID(), 0, [
      ['cree', 4, 'agence'],
      ['garant_designe', 4],
      ['complet', 3],
    ])
    expect((await lire(1)).total).toMatchObject({
      crees: 2,
      h_garant: 0,
      h_creation_complet: 0,
      h_depot: null,
      h_total: null,
    })
  })

  test('les dossiers arrives par la fiche de visite se comptent a part du lien', async () => {
    await db.query('delete from journal_parcours')
    for (const origine of ['fiche', 'fiche', 'candidature', 'domaine'])
      await inscrire(randomUUID(), 0, [
        ['cree', 0, 'locataire', null],
        ['rattache', 1, origine],
      ])
    await inscrire(randomUUID(), 0, [['cree', 0, 'agence']])
    await inscrire(randomUUID(), 0, [['cree', 0, 'locataire', null]])
    expect((await lire(1)).total).toMatchObject({
      crees: 6,
      origine_agence: 1,
      origine_fiche: 2,
      origine_candidature: 1,
      origine_domaine: 1,
    })
  })

  test('sans aucun parcours, le total est a zero et les delais sans mesure', async () => {
    await db.query('delete from journal_parcours')
    const r = await lire(4)
    expect(r).toMatchObject({ semaines: 4, par_semaine: [], par_agence: [] })
    expect(r.total).toMatchObject({
      crees: 0,
      en_cours: 0,
      complements: 0,
      h_garant: null,
      h_total: null,
    })
    expect(r.depuis).toBe(await lundi(3))
  })

  test('la lecture ne rend aucun identifiant de parcours et n ecrit rien', async () => {
    await peupler()
    const texte = JSON.stringify(await lire(26))
    for (const identifiant of Object.values(parcours)) expect(texte).not.toContain(identifiant)
    expect(texte).not.toMatch(/"parcours"|"heure"|"etape"/)
    expect(await compte('journal_exploitation')).toBe(0)
  })

  test('l export rend une ligne par semaine et par agence, et s inscrit au journal d exploitation', async () => {
    await peupler()
    await devenir(db, 'authenticated', exploitant)
    const { rows } = await db.query<{
      r: { semaines: number; lignes: Record<string, unknown>[] }
    }>('select exploitation_pilote_export(12) r')
    await redevenirProprietaire(db)
    const r = rows[0]!.r
    const [cette, precedente] = [await lundi(0), await lundi(1)]
    expect(r.semaines).toBe(12)
    expect(r.lignes.map((l) => [l.semaine, l.agence, l.agence_id, l.crees])).toEqual([
      [cette, 'Logis', agence, 2],
      [cette, null, null, 1],
      [precedente, 'Autre', autre, 1],
      [precedente, 'Logis', agence, 1],
    ])
    expect(r.lignes[0]).toMatchObject({ actes_signes: 1, refuses: 1, h_total: 40, h_decision: 7 })
    const texte = JSON.stringify(r)
    for (const identifiant of Object.values(parcours)) expect(texte).not.toContain(identifiant)
    const journal = await db.query<{
      exploitant_id: string
      action: string
      cible: string | null
      details: unknown
    }>('select exploitant_id, action, cible, details from journal_exploitation order by id')
    expect(journal.rows).toEqual([
      {
        exploitant_id: exploitant,
        action: 'pilote_exporte',
        cible: null,
        details: { semaines: 12, lignes: 4 },
      },
    ])
  })
})
