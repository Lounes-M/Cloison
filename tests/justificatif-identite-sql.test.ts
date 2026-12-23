import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { complements, motifPropose } from '@/lib/content/complements'
import { complements as complementsEn } from '@/lib/content/en/complements'
import { natures } from '@/lib/content/garant'

import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  reserverObjetDEssai,
} from './base'

/**
 * Le motif « copie du titre attendue » (0118, ADR 0038).
 *
 * Une agence qui prefere la copie d'une carte au justificatif France Identite
 * le dit par un motif a part, reserve a la piece d'identite. La base tranche :
 * la fonction refuse ce motif pour toute autre piece, et la table le refuse
 * meme a qui n'y passerait pas.
 */

let db: PGlite
let dossier: string, agence: string, membre: string
let identite: string, bulletin: string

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
  dossier = randomUUID()
  await db.query("insert into agences(id,nom,domaine) values($1,'Essai','justificatif.invalid')", [
    agence,
  ])
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'membre@justificatif.invalid',now())",
    [membre],
  )
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, membre],
  )
  await db.query(
    "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'locataire@example.invalid',100000)",
    [dossier, agence],
  )
  await db.query('insert into engagements(dossier_id,revenu_net_mensuel_cents) values($1,300000)', [
    dossier,
  ])
  await ajouter('avis_imposition', 1)
  await ajouter('justificatif_domicile', 1)
  identite = await ajouter('piece_identite', 1)
  bulletin = await ajouter('bulletin_paie', 3)
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

async function ajouter(type: string, nombre = 1, dans = dossier) {
  await redevenirProprietaire(db)
  const id = randomUUID(),
    chemin = `${dans}/${id}`
  await reserverObjetDEssai(db, dans, chemin)
  await db.query(
    "insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel,nombre_documents,depose_le) values($1,$2,$3,$4,100,'application/pdf',$5,clock_timestamp())",
    [id, dans, type, chemin, nombre],
  )
  return id
}
async function demander(piece: string, motif: string | null) {
  return (await db.query<{ ok: boolean }>('select demander_complement($1,$2) ok', [piece, motif]))
    .rows[0]!.ok
}
async function statut(lequel = dossier) {
  await redevenirProprietaire(db)
  return (await db.query<{ statut: string }>('select statut from dossiers where id=$1', [lequel]))
    .rows[0]!.statut
}
async function demandes() {
  await redevenirProprietaire(db)
  return (
    await db.query<{ nature: string; motif: string; etat: string; piece_initiale: string }>(
      'select nature,motif,etat,piece_initiale from complements_documentaires where dossier_id=$1 order by cree_le',
      [dossier],
    )
  ).rows
}
async function traces() {
  await redevenirProprietaire(db)
  return (
    (
      await db.query<{ action: string }>(
        "select action from journal_acces where dossier_id=$1 and action like 'complement_%'",
        [dossier],
      )
    ).rows
      .map((r) => r.action)
      // Une seule transaction, donc un seul instant : seul le contenu compte.
      .sort()
  )
}

describe('la copie du titre se demande pour la piece d identite', () => {
  test('l agence la demande : le depot se rouvre, la demande porte ce motif', async () => {
    expect(await statut()).toBe('complet')
    await devenir(db, 'authenticated', membre)
    expect(await demander(identite, 'copie_titre')).toBe(true)
    expect(await demandes()).toEqual([
      { nature: 'piece_identite', motif: 'copie_titre', etat: 'demande', piece_initiale: identite },
    ])
    expect(await statut()).toBe('depot_en_cours')
    expect(await traces()).toEqual(['complement_demande'])
    // Le garant est prevenu comme pour tout complement : une notification, sans motif.
    const notifications = await db.query<{ statut: string }>(
      'select statut from notifications_statut where dossier_id=$1 and complement_id is not null',
      [dossier],
    )
    expect(notifications.rows).toEqual([{ statut: 'complement_demande' }])
  })

  test('le garant la lit, depose la copie, et l agence la valide', async () => {
    await devenir(db, 'authenticated', membre)
    expect(await demander(identite, 'copie_titre')).toBe(true)
    const copie = await ajouter('piece_identite')
    await devenirPorteur(db, dossier, 'garant')
    const lue = await db.query<{ id: string; motif: string; nature: string }>(
      'select id,motif,nature from complements_documentaires',
    )
    expect(lue.rows).toHaveLength(1)
    expect(lue.rows[0]).toMatchObject({ motif: 'copie_titre', nature: 'piece_identite' })
    const id = lue.rows[0]!.id
    // L'ancien justificatif ne repond pas a la demande, une autre nature non plus.
    for (const refusee of [identite, bulletin])
      expect(
        (await db.query('select fournir_complement($1,$2) ok', [id, refusee])).rows[0],
      ).toEqual({ ok: false })
    expect((await db.query('select fournir_complement($1,$2) ok', [id, copie])).rows[0]).toEqual({
      ok: true,
    })
    await devenir(db, 'authenticated', membre)
    expect((await db.query('select valider_complement($1) ok', [id])).rows[0]).toEqual({ ok: true })
    expect(await statut()).toBe('complet')
    expect(await demandes()).toEqual([
      { nature: 'piece_identite', motif: 'copie_titre', etat: 'valide', piece_initiale: identite },
    ])
    expect(await traces()).toEqual(['complement_demande', 'complement_fourni', 'complement_valide'])
  })

  test('un remplacement refuse garde le motif de la demande', async () => {
    await devenir(db, 'authenticated', membre)
    expect(await demander(identite, 'copie_titre')).toBe(true)
    const second = await ajouter('piece_identite')
    await devenirPorteur(db, dossier, 'garant')
    const id = (await db.query<{ id: string }>('select id from complements_documentaires')).rows[0]!
      .id
    await db.query('select fournir_complement($1,$2)', [id, second])
    await devenir(db, 'authenticated', membre)
    expect((await db.query('select refuser_complement($1) ok', [id])).rows[0]).toEqual({ ok: true })
    expect(await demandes()).toEqual([
      { nature: 'piece_identite', motif: 'copie_titre', etat: 'demande', piece_initiale: identite },
    ])
  })

  test('le locataire ne lit pas la demande, une autre agence ne la pose pas', async () => {
    await devenir(db, 'authenticated', randomUUID())
    expect(await demander(identite, 'copie_titre')).toBe(false)
    await devenir(db, 'authenticated', membre)
    expect(await demander(identite, 'copie_titre')).toBe(true)
    await devenirPorteur(db, dossier, 'locataire')
    expect((await db.query('select * from complements_documentaires')).rows).toEqual([])
    await devenirPorteur(db, dossier, 'garant')
    await expect(
      db.query('select demander_complement($1,$2)', [identite, 'copie_titre']),
    ).rejects.toThrow()
  })
})

describe('et pour elle seule', () => {
  test('la fonction la refuse pour chaque autre nature, sans rien ecrire', async () => {
    const autres = natures.map((n) => n.valeur).filter((valeur) => valeur !== 'piece_identite')
    expect(autres).toHaveLength(natures.length - 1)
    for (const nature of autres) {
      const piece = await ajouter(nature)
      await devenir(db, 'authenticated', membre)
      expect(await demander(piece, 'copie_titre'), nature).toBe(false)
    }
    expect(await demandes()).toEqual([])
    expect(await traces()).toEqual([])
    expect(await statut()).toBe('complet')
    await redevenirProprietaire(db)
    expect(
      (
        await db.query(
          'select 1 from notifications_statut where dossier_id=$1 and complement_id is not null',
          [dossier],
        )
      ).rows,
    ).toEqual([])
  })

  test('la table la refuse aussi a qui ne passe pas par la fonction', async () => {
    await redevenirProprietaire(db)
    const inserer = (nature: string, motif: string, piece: string) =>
      db.query(
        'insert into complements_documentaires(dossier_id,piece_initiale,pieces_ecartees,nature,motif) values($1,$2,array[$2::uuid],$3,$4)',
        [dossier, piece, nature, motif],
      )
    await db.exec('savepoint avant')
    await expect(inserer('bulletin_paie', 'copie_titre', bulletin)).rejects.toThrow(
      /complements_copie_titre_identite/,
    )
    await db.exec('rollback to savepoint avant')
    await expect(inserer('piece_identite', 'autre_chose', identite)).rejects.toThrow(
      /complements_documentaires_motif_check/,
    )
    await db.exec('rollback to savepoint avant')
    // Le couple attendu passe, et un motif historique passe pour toute nature.
    await inserer('piece_identite', 'copie_titre', identite)
    await inserer('bulletin_paie', 'illisible', bulletin)
    // Une demande deja posee ne change pas de nature sous ce motif.
    await db.exec('savepoint apres')
    await expect(
      db.query(
        "update complements_documentaires set nature='bulletin_paie' where piece_initiale=$1",
        [identite],
      ),
    ).rejects.toThrow(/complements_copie_titre_identite/)
    await db.exec('rollback to savepoint apres')
    await expect(
      db.query("update complements_documentaires set motif='copie_titre' where piece_initiale=$1", [
        bulletin,
      ]),
    ).rejects.toThrow(/complements_copie_titre_identite/)
  })

  test('un motif inconnu, vide ou absent reste refuse', async () => {
    await devenir(db, 'authenticated', membre)
    for (const motif of ['copie', 'COPIE_TITRE', 'copie_titre ', '', null])
      expect(await demander(identite, motif), String(motif)).toBe(false)
    expect(await demandes()).toEqual([])
  })
})

describe('les trois motifs d avant restent ce qu ils etaient', () => {
  test.each(['illisible', 'incomplet', 'incorrect'])(
    '%s se demande pour la piece d identite comme pour une autre',
    async (motif) => {
      await devenir(db, 'authenticated', membre)
      expect(await demander(identite, motif)).toBe(true)
      expect(await demander(bulletin, motif)).toBe(true)
      expect((await demandes()).map((d) => d.motif)).toEqual([motif, motif])
    },
  )

  test('une piece ne porte toujours qu une demande, quel que soit le motif', async () => {
    await devenir(db, 'authenticated', membre)
    expect(await demander(identite, 'illisible')).toBe(true)
    expect(await demander(identite, 'copie_titre')).toBe(false)
    expect(await demandes()).toHaveLength(1)
  })

  test('un dossier clos, expire ou pas encore en depot refuse le nouveau motif comme les autres', async () => {
    for (const [colonnes, valeurs] of [
      ["statut='ouvert'", 'ouvert'],
      ["statut='refuse'", 'refuse'],
      ["cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute'", 'expire'],
    ] as const) {
      await db.exec('savepoint cas')
      await redevenirProprietaire(db)
      await db.query(`update dossiers set ${colonnes} where id=$1`, [dossier])
      await devenir(db, 'authenticated', membre)
      expect(await demander(identite, 'copie_titre'), valeurs).toBe(false)
      await redevenirProprietaire(db)
      await db.exec('rollback to savepoint cas')
    }
  })
})

describe('la base, les textes et le formulaire disent la meme liste', () => {
  test('les motifs de la contrainte sont ceux des textes, dans les deux langues', async () => {
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ definition: string }>(
      "select pg_get_constraintdef(c.oid) definition from pg_constraint c where c.conrelid='public.complements_documentaires'::regclass and c.conname='complements_documentaires_motif_check'",
    )
    const enBase = [...rows[0]!.definition.matchAll(/'([a-z0-9_]+)'::text/g)].map((m) => m[1])
    expect(enBase).toEqual(['illisible', 'incomplet', 'incorrect', 'copie_titre'])
    expect(Object.keys(complements.motifs)).toEqual(enBase)
    expect(Object.keys(complementsEn.motifs)).toEqual(enBase)
  })

  test('le formulaire ne propose la copie du titre que la ou la base l accepte', async () => {
    for (const nature of natures.map((n) => n.valeur)) {
      const piece = nature === 'piece_identite' ? identite : await ajouter(nature)
      for (const motif of Object.keys(complements.motifs)) {
        await db.exec('savepoint essai')
        await devenir(db, 'authenticated', membre)
        expect(await demander(piece, motif), `${nature} ${motif}`).toBe(motifPropose(motif, nature))
        await redevenirProprietaire(db)
        await db.exec('rollback to savepoint essai')
      }
    }
    // Sans nature connue, le formulaire ne le propose pas.
    expect(motifPropose('copie_titre', undefined)).toBe(false)
    expect(motifPropose('copie_titre', null)).toBe(false)
    expect(motifPropose('illisible', undefined)).toBe(true)
  })

  test('les droits de la fonction n ont pas bouge', async () => {
    await redevenirProprietaire(db)
    const droits = async (fonction: string) =>
      (
        await db.query<{ role: string }>(
          "select r role from unnest(array['anon','authenticated','porteur_lien','serveur','depot_piece','archive_signature','porteur_acte','service_role']) r where has_function_privilege(r, $1, 'execute') order by r",
          [fonction],
        )
      ).rows.map((r) => r.role)
    const apres = await droits('public.demander_complement(uuid,text)')
    // Ceux de sa voisine de la 0045, que la 0118 ne touche pas.
    expect(apres).toEqual(await droits('public.valider_complement(uuid)'))
    expect(apres).toContain('authenticated')
    for (const role of ['anon', 'porteur_lien', 'serveur', 'depot_piece', 'porteur_acte'])
      expect(apres).not.toContain(role)
  })
})

describe('la provenance d une piece d identite copiee (0056), lue par l espace du garant', () => {
  // L'avis place sous une piece d'identite copiee (ADR 0038) repose sur cette
  // lecture, faite sous l'identite du garant : `piece_id` filtre sur `dossier_id`.
  const lire = async () =>
    (
      await db.query<{ piece_id: string }>(
        'select piece_id from provenances_pieces where dossier_id=$1',
        [dossier],
      )
    ).rows.map((r) => r.piece_id)
  let autre: string

  beforeEach(async () => {
    // Un autre dossier du meme garant, d'ou vient la piece d'identite.
    autre = randomUUID()
    await db.query(
      "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'autre@example.invalid',90000)",
      [autre, agence],
    )
    const source = await ajouter('piece_identite', 1, autre)
    await redevenirProprietaire(db)
    await db.query(
      "insert into provenances_pieces(piece_id,dossier_id,source_piece_id,source_deposee_le,empreinte_original,consentement_version) values($1,$2,$3,clock_timestamp(),$4,'copie-v1')",
      [identite, dossier, source, 'a'.repeat(64)],
    )
  })

  test('le garant du dossier la lit, et elle designe sa piece d identite', async () => {
    await devenirPorteur(db, dossier, 'garant')
    expect(await lire()).toEqual([identite])
  })

  test('ni le locataire, ni le garant d un autre dossier, ni l agence ne la lisent', async () => {
    await devenirPorteur(db, dossier, 'locataire')
    expect(await lire()).toEqual([])
    await devenirPorteur(db, autre, 'garant')
    expect(await lire()).toEqual([])
    await redevenirProprietaire(db)
    await devenir(db, 'authenticated', membre)
    await expect(lire()).rejects.toThrow(/permission denied/)
  })

  test('retirer la piece copiee retire sa provenance : l avis disparait avec elle', async () => {
    await redevenirProprietaire(db)
    await db.query('delete from pieces where id=$1', [identite])
    await devenirPorteur(db, dossier, 'garant')
    expect(await lire()).toEqual([])
  })
})

describe('ce que la migration dit, elle le fait', () => {
  const migration = readFileSync('supabase/migrations/0118_justificatif_identite.sql', 'utf8')

  test('elle etend la liste en place, attache le motif a la piece d identite et reprend la 0084', () => {
    // La liste part de la contrainte en place, jamais d'une liste ecrite en dur.
    expect(migration).toContain("valeurs := valeurs || 'copie_titre'::text;")
    expect(migration).not.toMatch(/check \(motif in \('illisible'/)
    expect(migration).toContain("check (motif <> 'copie_titre' or nature = 'piece_identite');")
    expect(migration).toContain(
      "or (le_motif='copie_titre' and p.type<>'piece_identite') then return false;end if;",
    )
    // Une fonction que ce depot ne connait pas ne serait pas ecrasee sans bruit.
    expect(migration).toContain(
      "raise exception 'demander_complement n''est plus celle de la 0084 : interrompre et examiner.';",
    )
    // Rien d'autre : ni table, ni droit, ni action de journal.
    expect(migration).not.toMatch(/\bgrant\b|\brevoke\b|create table|journal_acces/i)
    expect(migration.trimEnd().endsWith("notify pgrst, 'reload schema';")).toBe(true)
  })

  test('le corps repris est celui de la 0084, a la ligne du motif pres', () => {
    const corps = (sql: string) => {
      const debut = sql.indexOf('create or replace function public.demander_complement')
      return sql.slice(debut, sql.indexOf('end $$;', debut)).split('\n')
    }
    const avant = corps(readFileSync('supabase/migrations/0084_corrections_audit.sql', 'utf8'))
    const apres = corps(migration)
    const ligne = avant.findIndex((l) => l.includes('le_motif not in'))
    expect(ligne).toBeGreaterThan(0)
    expect(apres.slice(0, ligne)).toEqual(avant.slice(0, ligne))
    // Une ligne en devient trois : la liste, et le refus hors piece d'identite.
    expect(apres.slice(ligne + 3)).toEqual(avant.slice(ligne + 1))
  })
})
