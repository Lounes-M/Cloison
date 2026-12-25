import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire, refus } from './base'

/**
 * La candidature complete (0112), eprouvee dans la base.
 *
 * Ce qui compte, dans l'ordre : personne ne lit les deux tables ni le lien
 * scelle hors de l'agence du dossier ; le locataire ne partage et ne declare
 * que la ou la regle le permet ; le lien et la declaration partent avec la fin
 * du dossier ; une garantie declaree fait taire les relances et sort le
 * dossier des blocages ; la mesure du parcours compte les deux gestes une fois.
 */

let db: PGlite
let agence: string, membre: string, dossier: string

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
/** Un scelle plausible : du base64, que la base ne sait pas lire. */
const SCELLE = Buffer.alloc(120, 7).toString('base64')
const AUTRE_SCELLE = Buffer.alloc(150, 9).toString('base64')

async function rpc<T = unknown>(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (await db.query<{ r: T }>(`select public.${nom}(${noms}) r`, Object.values(args))).rows[0]!
    .r
}

const enAgence = (qui = membre) => devenir(db, 'authenticated', qui)
const enLocataire = (d = dossier) => devenirPorteur(db, d, 'locataire')

type Colonnes = Record<string, string | number | boolean | null>

/** Un dossier reel de l'agence, ouvert, sans garant, sauf mention contraire. */
async function dossierDe(colonnes: Colonnes = {}) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const toutes: Colonnes = { agence_id: agence, loyer_cents: 90000, ...colonnes }
  const noms = Object.keys(toutes)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,'locataire@example.invalid'${noms.map((_, i) => `,$${i + 2}`).join('')})`,
    [id, ...Object.values(toutes)],
  )
  return id
}

/** Une agence verifiee et son administrateur. */
async function agenceVerifiee(nom: string) {
  await redevenirProprietaire(db)
  const a = randomUUID()
  const u = randomUUID()
  const d = `${nom}-${a.replaceAll('-', '')}.invalid`
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
     values($1,$2,$3,'123456789','CPI recette','verifiee',now())`,
    [a, nom, d],
  )
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    u,
    `admin@${d}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [a, u],
  )
  return { agence: a, membre: u, domaine: d }
}

const partager = async (scelle: unknown = SCELLE, sorte: unknown = 'complet', d = dossier) => {
  await enLocataire(d)
  return rpc<boolean>('partager_mon_dossierfacile', { le_scelle: scelle, la_sorte: sorte })
}
const declarer = async (organisme: unknown = 'visale', nom: unknown = null, d = dossier) => {
  await enLocataire(d)
  return rpc<boolean>('declarer_ma_garantie', { l_organisme: organisme, le_nom: nom })
}

type Candidature = {
  partageable: boolean
  declarable: boolean
  dossierfacile: {
    sorte: string
    partage_le: string
    ouvertures: number
    ouvert_le: string | null
  } | null
  garantie: { organisme: string; nom: string | null; declaree_le: string } | null
}
const maCandidature = async (d = dossier) => {
  await enLocataire(d)
  return rpc<Candidature | null>('ma_candidature')
}

type Lien = { scelle: string; sorte: string; ouvertures: number; ouvert_le: Date | null }
async function lien(d = dossier) {
  await redevenirProprietaire(db)
  return (
    await db.query<Lien>(
      'select scelle,sorte,ouvertures,ouvert_le from liens_dossierfacile where dossier_id=$1',
      [d],
    )
  ).rows[0]
}
type Garantie = { organisme: string; nom: string | null }
async function garantie(d = dossier) {
  await redevenirProprietaire(db)
  return (
    await db.query<Garantie>('select organisme,nom from garanties_declarees where dossier_id=$1', [
      d,
    ])
  ).rows[0]
}

async function activite(d = dossier) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ activite: string; revision: string }>(
      'select activite_rappel_le::text activite,revision_rappel revision from dossiers where id=$1',
      [d],
    )
  ).rows[0]!
}

type Lue = {
  dossier_id: string
  organisme: string | null
  nom: string | null
  declaree_le: Date | null
  sorte: string | null
  partage_le: Date | null
  ouvertures: number | null
  ouvert_le: Date | null
}
async function candidatures(ids: string[], qui = membre) {
  await enAgence(qui)
  return (await db.query<Lue>('select * from candidatures_des_dossiers($1::uuid[])', [ids])).rows
}
async function declares(qui = membre) {
  await enAgence(qui)
  return (await db.query<{ id: string }>('select dossiers_a_garantie_declaree() id')).rows.map(
    (r) => r.id,
  )
}
const ouvrir = async (d = dossier, qui = membre) => {
  await enAgence(qui)
  return rpc<string | null>('ouvrir_dossierfacile', { le_dossier: d })
}

/** Le refus d'une requete jouee sous un role, sans condamner la transaction du test. */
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
  ;({ agence, membre } = await agenceVerifiee('candidature'))
  dossier = await dossierDe()
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('les droits', () => {
  test('aucun role ne lit ni n ecrit les deux tables', async () => {
    expect(await partager()).toBe(true)
    expect(await declarer()).toBe(true)
    for (const role of ROLES)
      for (const table of ['liens_dossierfacile', 'garanties_declarees']) {
        expect(await refusSous(role, `select * from public.${table}`)).toMatch(/permission denied/)
        expect(await refusSous(role, `delete from public.${table}`)).toMatch(/permission denied/)
        expect(await refusSous(role, `update public.${table} set dossier_id = dossier_id`)).toMatch(
          /permission denied/,
        )
      }
  })

  test('chaque fonction n est ouverte qu a son role', async () => {
    await redevenirProprietaire(db)
    const attendu: Record<string, string[]> = {
      'public.ma_candidature()': ['porteur_lien'],
      'public.partager_mon_dossierfacile(text,text)': ['porteur_lien'],
      'public.retirer_mon_dossierfacile()': ['porteur_lien'],
      'public.declarer_ma_garantie(text,text)': ['porteur_lien'],
      'public.retirer_ma_garantie()': ['porteur_lien'],
      'public.candidatures_des_dossiers(uuid[])': ['authenticated'],
      'public.dossiers_a_garantie_declaree()': ['authenticated'],
      'public.ouvrir_dossierfacile(uuid)': ['authenticated'],
      'public.dossierfacile_partageable(uuid)': [],
      'public.garantie_declarable(uuid)': [],
      'public.candidature_modifiee(uuid)': [],
      'public.nettoyer_candidature()': [],
      'public.suivre_parcours_candidature()': [],
      'public.pilote_regroupements(integer)': [],
      'public.motif_relance_locataire(uuid)': [],
      'public.blocages_agence(uuid)': [],
    }
    for (const [fonction, roles] of Object.entries(attendu)) {
      const ouverts: string[] = []
      for (const role of ROLES) {
        const { rows } = await db.query<{ ok: boolean }>(
          "select has_function_privilege($1, $2, 'execute') ok",
          [role, fonction],
        )
        if (rows[0]!.ok) ouverts.push(role)
      }
      expect(ouverts, fonction).toEqual(roles)
      const { rows } = await db.query<{ ok: boolean }>(
        "select has_function_privilege('public', $1, 'execute') ok",
        [fonction],
      )
      expect(rows[0]!.ok, fonction).toBe(false)
    }
  })

  test('les tables sont sous RLS, sans politique', async () => {
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ relname: string; rls: boolean; politiques: number }>(
      `select c.relname, c.relrowsecurity rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) politiques
         from pg_class c
        where c.oid in ('public.liens_dossierfacile'::regclass, 'public.garanties_declarees'::regclass)
        order by c.relname`,
    )
    expect(rows).toEqual([
      { relname: 'garanties_declarees', rls: true, politiques: 0 },
      { relname: 'liens_dossierfacile', rls: true, politiques: 0 },
    ])
  })
})

describe('le lien DossierFacile du locataire', () => {
  test('le locataire partage son lien : la base garde le scelle et sa sorte', async () => {
    expect(await partager(SCELLE, 'synthese')).toBe(true)
    expect(await lien()).toEqual({
      scelle: SCELLE,
      sorte: 'synthese',
      ouvertures: 0,
      ouvert_le: null,
    })
  })

  test('ce que le locataire relit ne porte jamais le scelle', async () => {
    await partager()
    const lue = await maCandidature()
    expect(lue).toMatchObject({
      partageable: true,
      declarable: true,
      garantie: null,
      dossierfacile: { sorte: 'complet', ouvertures: 0, ouvert_le: null },
    })
    expect(Object.keys(lue!.dossierfacile!).sort()).toEqual([
      'ouvert_le',
      'ouvertures',
      'partage_le',
      'sorte',
    ])
    expect(JSON.stringify(lue)).not.toContain(SCELLE)
  })

  test('un second partage remplace le premier et remet les ouvertures a zero', async () => {
    await partager()
    expect(await ouvrir()).toBe(SCELLE)
    expect(await lien()).toMatchObject({ ouvertures: 1 })
    expect(await partager(AUTRE_SCELLE, 'synthese')).toBe(true)
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ n: number }>(
      'select count(*)::int n from liens_dossierfacile where dossier_id=$1',
      [dossier],
    )
    expect(rows[0]!.n).toBe(1)
    expect(await lien()).toEqual({
      scelle: AUTRE_SCELLE,
      sorte: 'synthese',
      ouvertures: 0,
      ouvert_le: null,
    })
  })

  test.each([
    ['trop court', 'QUJD', 'complet'],
    ['hors base64', `${SCELLE.slice(0, 80)} ${SCELLE.slice(0, 20)}`, 'complet'],
    [
      'une adresse en clair',
      `https://locataire.dossierfacile.logement.gouv.fr/file/${'a'.repeat(40)}`,
      'complet',
    ],
    ['trop long', 'A'.repeat(601), 'complet'],
    ['un remplissage au milieu', `${'A'.repeat(40)}=${'A'.repeat(40)}`, 'complet'],
    ['sans scelle', null, 'complet'],
    ['sorte inconnue', SCELLE, 'tout'],
    ['sans sorte', SCELLE, null],
  ])('un partage mal forme est refuse : %s', async (_nom, scelle, sorte) => {
    expect(await partager(scelle, sorte)).toBe(false)
    expect(await lien()).toBeUndefined()
  })

  test('le garant du dossier ne partage rien et ne lit rien', async () => {
    await redevenirProprietaire(db)
    await db.query("update dossiers set email_garant='garant@example.invalid' where id=$1", [
      dossier,
    ])
    await devenirPorteur(db, dossier, 'garant')
    expect(
      await rpc('partager_mon_dossierfacile', { le_scelle: SCELLE, la_sorte: 'complet' }),
    ).toBe(false)
    expect(await rpc('ma_candidature')).toBeNull()
    expect(await rpc('retirer_mon_dossierfacile')).toBe(false)
    expect(await lien()).toBeUndefined()
  })

  test('sans agence, le lien ne se partage avec personne', async () => {
    const seul = await dossierDe({ agence_id: null })
    expect(await partager(SCELLE, 'complet', seul)).toBe(false)
    expect(await maCandidature(seul)).toMatchObject({ partageable: false, declarable: false })
  })

  test('une agence qui n est pas verifiee ne recoit pas de lien', async () => {
    await redevenirProprietaire(db)
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    expect(await partager()).toBe(false)
    expect(await maCandidature()).toMatchObject({ partageable: false, declarable: false })
  })

  test('une demonstration ne recoit pas de lien', async () => {
    const demo = await dossierDe({ demonstration: true })
    expect(await partager(SCELLE, 'complet', demo)).toBe(false)
    expect(await declarer('visale', null, demo)).toBe(false)
  })

  test.each(['signe', 'refuse', 'expire'])(
    'un dossier %s ne recoit plus de lien',
    async (statut) => {
      await redevenirProprietaire(db)
      await db.query(
        "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
        [dossier],
      )
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      expect(await partager()).toBe(false)
      expect(await maCandidature()).toMatchObject({ partageable: false })
    },
  )

  test('un dossier pris par l agence recoit encore le lien', async () => {
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
      [dossier],
    )
    expect(await partager()).toBe(true)
  })

  test('un dossier echu ne recoit rien, et son locataire ne lit plus rien', async () => {
    await partager()
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '2 months',expire_le=now()-interval '1 second' where id=$1",
      [dossier],
    )
    expect(await partager(AUTRE_SCELLE)).toBe(false)
    expect(await maCandidature()).toBeNull()
    expect(await lien()).toMatchObject({ scelle: SCELLE })
  })

  test('le locataire retire son lien, une fois', async () => {
    await partager()
    await enLocataire()
    expect(await rpc('retirer_mon_dossierfacile')).toBe(true)
    expect(await lien()).toBeUndefined()
    await enLocataire()
    expect(await rpc('retirer_mon_dossierfacile')).toBe(false)
  })

  test('le locataire d un autre dossier ne retire pas ce lien', async () => {
    await partager()
    const autre = await dossierDe()
    await enLocataire(autre)
    expect(await rpc('retirer_mon_dossierfacile')).toBe(false)
    expect(await lien()).toMatchObject({ scelle: SCELLE })
    expect(await maCandidature(autre)).toMatchObject({ dossierfacile: null })
  })

  test('partager, remplacer et retirer sont une activite du dossier ; ouvrir n en est pas une', async () => {
    await redevenirProprietaire(db)
    await db.query("update dossiers set activite_rappel_le=now()-interval '9 days' where id=$1", [
      dossier,
    ])
    const avant = await activite()
    await partager()
    const partage = await activite()
    expect(partage.activite).not.toBe(avant.activite)
    expect(partage.revision).not.toBe(avant.revision)

    await ouvrir()
    expect(await activite()).toEqual(partage)

    await partager(AUTRE_SCELLE)
    const remplace = await activite()
    expect(remplace.revision).not.toBe(partage.revision)

    await enLocataire()
    await rpc('retirer_mon_dossierfacile')
    expect((await activite()).revision).not.toBe(remplace.revision)
  })
})

describe('la garantie declaree', () => {
  test('le locataire declare Visale : le nom reste vide', async () => {
    expect(await declarer('visale', 'Peu importe')).toBe(true)
    expect(await garantie()).toEqual({ organisme: 'visale', nom: null })
    expect(await maCandidature()).toMatchObject({
      declarable: true,
      garantie: { organisme: 'visale', nom: null },
    })
  })

  test('un autre organisme se nomme, espaces retires', async () => {
    expect(await declarer('autre', '  Garantie Exemple  ')).toBe(true)
    expect(await garantie()).toEqual({ organisme: 'autre', nom: 'Garantie Exemple' })
  })

  test.each([
    ['sans nom', null],
    ['nom vide', '   '],
    ['un caractere', 'A'],
    ['soixante et un caracteres', 'a'.repeat(61)],
    ['un retour a la ligne', 'Garantie\nExemple'],
    ['une tabulation', 'Garantie\tExemple'],
  ])('un autre organisme mal nomme est refuse : %s', async (_cas, nom) => {
    expect(await declarer('autre', nom)).toBe(false)
    expect(await garantie()).toBeUndefined()
  })

  test('soixante caracteres passent, accents compris', async () => {
    const nom = `É${'é'.repeat(59)}`
    expect(await declarer('autre', nom)).toBe(true)
    expect(await garantie()).toEqual({ organisme: 'autre', nom })
  })

  test('un organisme inconnu est refuse', async () => {
    expect(await declarer('banque', 'Banque')).toBe(false)
    expect(await declarer(null, null)).toBe(false)
    expect(await garantie()).toBeUndefined()
  })

  test('une declaration se corrige : une seule ligne', async () => {
    await declarer('visale')
    expect(await declarer('autre', 'Garantie Exemple')).toBe(true)
    expect(await garantie()).toEqual({ organisme: 'autre', nom: 'Garantie Exemple' })
    expect(await declarer('visale')).toBe(true)
    expect(await garantie()).toEqual({ organisme: 'visale', nom: null })
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ n: number }>(
      'select count(*)::int n from garanties_declarees where dossier_id=$1',
      [dossier],
    )
    expect(rows[0]!.n).toBe(1)
  })

  test('avec un garant designe, rien ne se declare', async () => {
    await redevenirProprietaire(db)
    await db.query("update dossiers set email_garant='garant@example.invalid' where id=$1", [
      dossier,
    ])
    expect(await declarer()).toBe(false)
    expect(await maCandidature()).toMatchObject({ declarable: false, partageable: true })
  })

  test('dans une colocation, rien ne se declare, mais le lien se partage', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    const colocation = randomUUID()
    await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'T4 des Essais')", [
      logement,
      agence,
    ])
    await db.query(
      'insert into colocations(id,agence_id,logement_id,loyer_total_cents) values($1,$2,$3,180000)',
      [colocation, agence, logement],
    )
    const coloc = await dossierDe({ logement_id: logement, colocation_id: colocation })
    expect(await declarer('visale', null, coloc)).toBe(false)
    expect(await partager(SCELLE, 'complet', coloc)).toBe(true)
  })

  test('sans agence, rien ne se declare', async () => {
    const seul = await dossierDe({ agence_id: null })
    expect(await declarer('visale', null, seul)).toBe(false)
  })

  test('le garant ne declare rien a la place du locataire', async () => {
    await redevenirProprietaire(db)
    await devenirPorteur(db, dossier, 'garant')
    expect(await rpc('declarer_ma_garantie', { l_organisme: 'visale', le_nom: null })).toBe(false)
    expect(await rpc('retirer_ma_garantie')).toBe(false)
  })

  test('le locataire retire sa declaration, une fois', async () => {
    await declarer()
    await enLocataire()
    expect(await rpc('retirer_ma_garantie')).toBe(true)
    expect(await garantie()).toBeUndefined()
    await enLocataire()
    expect(await rpc('retirer_ma_garantie')).toBe(false)
  })

  test('designer un garant efface la declaration et garde le lien', async () => {
    await partager()
    await declarer()
    await enLocataire()
    await db.query("select * from designer_garant_avec_lien('garant@example.invalid')")
    expect(await garantie()).toBeUndefined()
    expect(await lien()).toMatchObject({ scelle: SCELLE })
    expect(await maCandidature()).toMatchObject({ declarable: false, garantie: null })
  })

  test('declarer et retirer sont une activite du dossier', async () => {
    await redevenirProprietaire(db)
    await db.query("update dossiers set activite_rappel_le=now()-interval '9 days' where id=$1", [
      dossier,
    ])
    const avant = await activite()
    await declarer()
    const declare = await activite()
    expect(declare.activite).not.toBe(avant.activite)
    expect(declare.revision).not.toBe(avant.revision)
    await enLocataire()
    await rpc('retirer_ma_garantie')
    expect((await activite()).revision).not.toBe(declare.revision)
  })
})

describe('ce que l agence lit et ouvre', () => {
  test('une ligne par dossier qui a un lien ou une declaration, sans le scelle', async () => {
    const lie = await dossierDe()
    const declare = await dossierDe()
    const rien = await dossierDe()
    await partager(SCELLE, 'synthese', lie)
    await declarer('autre', 'Garantie Exemple', declare)
    await partager()
    await declarer()
    const lues = await candidatures([dossier, lie, declare, rien])
    expect(lues.map((l) => l.dossier_id).sort()).toEqual([dossier, lie, declare].sort())
    const par = new Map(lues.map((l) => [l.dossier_id, l]))
    expect(par.get(dossier)).toMatchObject({
      organisme: 'visale',
      nom: null,
      sorte: 'complet',
      ouvertures: 0,
      ouvert_le: null,
    })
    expect(par.get(lie)).toMatchObject({ organisme: null, sorte: 'synthese' })
    expect(par.get(declare)).toMatchObject({
      organisme: 'autre',
      nom: 'Garantie Exemple',
      sorte: null,
      ouvertures: null,
    })
    expect(Object.keys(lues[0]!).sort()).toEqual([
      'declaree_le',
      'dossier_id',
      'nom',
      'organisme',
      'ouvert_le',
      'ouvertures',
      'partage_le',
      'sorte',
    ])
    expect(JSON.stringify(lues)).not.toContain(SCELLE)
  })

  test('une autre agence ne lit rien, n ouvre rien et ne compte rien', async () => {
    await partager()
    await declarer()
    const intrus = await agenceVerifiee('intruse')
    expect(await candidatures([dossier], intrus.membre)).toEqual([])
    expect(await declares(intrus.membre)).toEqual([])
    expect(await ouvrir(dossier, intrus.membre)).toBeNull()
    expect(await lien()).toMatchObject({ ouvertures: 0, ouvert_le: null })
  })

  test('sans second facteur, l agence ne lit ni n ouvre rien', async () => {
    await partager()
    await declarer()
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(
      (await db.query('select * from candidatures_des_dossiers($1::uuid[])', [[dossier]])).rows,
    ).toEqual([])
    expect((await db.query('select dossiers_a_garantie_declaree() id')).rows).toEqual([])
    expect(await rpc('ouvrir_dossierfacile', { le_dossier: dossier })).toBeNull()
    expect(await lien()).toMatchObject({ ouvertures: 0 })
  })

  test('la lecture groupee refuse une liste vide ou de plus de deux cents dossiers', async () => {
    await partager()
    expect(await candidatures([])).toEqual([])
    const trop = [dossier, ...Array.from({ length: 200 }, () => randomUUID())]
    expect(await candidatures(trop)).toEqual([])
    expect(await candidatures(trop.slice(0, 200))).toHaveLength(1)
  })

  test('ouvrir rend le scelle et compte l ouverture, que le locataire lit', async () => {
    await partager()
    expect(await ouvrir()).toBe(SCELLE)
    expect(await ouvrir()).toBe(SCELLE)
    const l = await lien()
    expect(l).toMatchObject({ ouvertures: 2 })
    expect(l!.ouvert_le).toBeInstanceOf(Date)
    expect(await maCandidature()).toMatchObject({ dossierfacile: { ouvertures: 2 } })
    expect((await maCandidature())!.dossierfacile!.ouvert_le).toBeTruthy()
    expect((await candidatures([dossier]))[0]).toMatchObject({ ouvertures: 2 })
  })

  test('sans lien, il n y a rien a ouvrir', async () => {
    expect(await ouvrir()).toBeNull()
    expect(await ouvrir(randomUUID())).toBeNull()
  })

  test('un dossier echu ne s ouvre plus et ne se lit plus', async () => {
    await partager()
    await declarer()
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '2 months',expire_le=now()-interval '1 second' where id=$1",
      [dossier],
    )
    expect(await ouvrir()).toBeNull()
    expect(await candidatures([dossier])).toEqual([])
    expect(await declares()).toEqual([])
    expect(await lien()).toMatchObject({ ouvertures: 0 })
  })

  test('les dossiers a garantie declaree de l agence, les plus recents d abord', async () => {
    const second = await dossierDe()
    const sans = await dossierDe()
    await declarer()
    await declarer('autre', 'Garantie Exemple', second)
    await partager(SCELLE, 'complet', sans)
    expect(await declares()).toEqual([second, dossier])
  })

  test('une demonstration ne figure dans aucune lecture', async () => {
    const demo = await dossierDe({ demonstration: true })
    await redevenirProprietaire(db)
    await db.query('insert into liens_dossierfacile(dossier_id,scelle,sorte) values($1,$2,$3)', [
      demo,
      SCELLE,
      'complet',
    ])
    await db.query("insert into garanties_declarees(dossier_id,organisme) values($1,'visale')", [
      demo,
    ])
    expect(await candidatures([demo])).toEqual([])
    expect(await declares()).toEqual([])
    expect(await ouvrir(demo)).toBeNull()
  })
})

describe('ce qui efface le lien et la declaration', () => {
  test.each(['refuse', 'signe'])('un dossier %s perd son lien', async (statut) => {
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
      [dossier],
    )
    await partager()
    await redevenirProprietaire(db)
    await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
    expect(await lien()).toBeUndefined()
  })

  test('la cloture par l agence efface le lien et la declaration', async () => {
    await partager()
    await declarer()
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ reference: string }>(
      'select reference from dossiers where id=$1',
      [dossier],
    )
    await enAgence()
    expect(
      await rpc('clore_dossier', { le_dossier: dossier, la_reference: rows[0]!.reference }),
    ).toBeTruthy()
    expect(await lien()).toBeUndefined()
    expect(await garantie()).toBeUndefined()
  })

  test('un changement d agence efface le lien et la declaration', async () => {
    await partager()
    await declarer()
    const autre = await agenceVerifiee('reprise')
    await redevenirProprietaire(db)
    await db.query('update dossiers set agence_id=$2 where id=$1', [dossier, autre.agence])
    expect(await lien()).toBeUndefined()
    expect(await garantie()).toBeUndefined()
  })

  test('un dossier qui quitte `ouvert` perd sa declaration et garde son lien', async () => {
    await partager()
    await declarer()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [dossier])
    expect(await garantie()).toBeUndefined()
    expect(await lien()).toMatchObject({ scelle: SCELLE })
  })

  test('une modification sans rapport ne touche a rien', async () => {
    await partager()
    await declarer()
    await redevenirProprietaire(db)
    await db.query('update dossiers set loyer_cents=95000 where id=$1', [dossier])
    expect(await lien()).toMatchObject({ scelle: SCELLE })
    expect(await garantie()).toEqual({ organisme: 'visale', nom: null })
  })

  test('la suppression du dossier emporte tout', async () => {
    await partager()
    await declarer()
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [dossier])
    const { rows } = await db.query<{ n: number }>(
      `select (select count(*) from liens_dossierfacile where dossier_id=$1)::int
            + (select count(*) from garanties_declarees where dossier_id=$1)::int n`,
      [dossier],
    )
    expect(rows[0]!.n).toBe(0)
  })
})

describe('les relances et le tableau de bord', () => {
  const motif = async (d = dossier) => {
    await redevenirProprietaire(db)
    return (
      await db.query<{ m: string | null }>('select public.motif_relance_locataire($1) m', [d])
    ).rows[0]!.m
  }
  const vieillir = async (jours: number, d = dossier) => {
    await redevenirProprietaire(db)
    await db.query(
      'update dossiers set activite_rappel_le=now()-make_interval(days=>$2) where id=$1',
      [d, jours],
    )
  }
  const bloques = async () => {
    await enAgence()
    return (
      await db.query<{ id: string; motif: string }>(
        'select id,motif from dossiers_bloques_de_mon_agence()',
      )
    ).rows
  }

  test('une garantie declaree fait taire le motif « garant », et le retrait le rend', async () => {
    expect(await motif()).toBe('garant')
    await declarer()
    expect(await motif()).toBeNull()
    await enLocataire()
    await rpc('retirer_ma_garantie')
    expect(await motif()).toBe('garant')
  })

  test('elle fait taire aussi le reglement et le loyer', async () => {
    const aRegler = await dossierDe({ rattache_par_locataire: true })
    expect(await motif(aRegler)).toBe('paiement')
    await declarer('visale', null, aRegler)
    expect(await motif(aRegler)).toBeNull()

    const sansLoyer = await dossierDe({ loyer_cents: null })
    await declarer('visale', null, sansLoyer)
    expect(await motif(sansLoyer)).toBeNull()
  })

  test('aucune relance du locataire ne se programme pour un dossier a garantie declaree', async () => {
    await enAgence()
    expect(
      await rpc('regler_rappels', { relance: 3, echeance: 0, revision_attendue: null }),
    ).toBeTruthy()
    const temoin = await dossierDe()
    await declarer()
    await vieillir(5)
    await vieillir(5, temoin)
    await devenir(db, 'serveur')
    await db.query('select programmer_rappels()')
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ dossier_id: string; motif: string }>(
      "select dossier_id,motif from rappels_dossiers where nature='locataire' and dossier_id=any($1::uuid[])",
      [[dossier, temoin]],
    )
    expect(rows).toEqual([{ dossier_id: temoin, motif: 'garant' }])
  })

  test('une relance deja en file n est plus valable une fois la garantie declaree', async () => {
    await enAgence()
    await rpc('regler_rappels', { relance: 3, echeance: 0, revision_attendue: null })
    await vieillir(5)
    await devenir(db, 'serveur')
    await db.query('select programmer_rappels()')
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ id: string }>(
      "select id from rappels_dossiers where nature='locataire' and dossier_id=$1",
      [dossier],
    )
    expect(rows).toHaveLength(1)
    const valable = async () =>
      (await db.query<{ v: boolean }>('select public.rappel_encore_valide($1) v', [rows[0]!.id]))
        .rows[0]!.v
    expect(await valable()).toBe(true)
    await declarer()
    await redevenirProprietaire(db)
    expect(await valable()).toBe(false)
  })

  test('un dossier a garantie declaree ne compte plus parmi les dossiers bloques', async () => {
    const temoin = await dossierDe()
    await declarer()
    await vieillir(5)
    await vieillir(5, temoin)
    expect(await bloques()).toEqual([{ id: temoin, motif: 'garant_non_designe' }])
    await enLocataire()
    await rpc('retirer_ma_garantie')
    await vieillir(5)
    expect((await bloques()).map((b) => b.id).sort()).toEqual([dossier, temoin].sort())
  })

  test('il reste compte parmi les dossiers en cours', async () => {
    await declarer()
    await enAgence()
    const synthese = await rpc<{ en_cours: number; bloques: number; etapes: { ouvert: number } }>(
      'pilotage_de_mon_agence',
    )
    expect(synthese).toMatchObject({ en_cours: 1, bloques: 0, etapes: { ouvert: 1 } })
  })
})

describe('la mesure du parcours', () => {
  const etapes = async (d = dossier) => {
    await redevenirProprietaire(db)
    return (
      await db.query<{ etape: string; detail: string | null }>(
        `select j.etape, j.detail from journal_parcours j
           join parcours_dossiers p on p.parcours = j.parcours
          where p.dossier_id=$1 order by j.id`,
        [d],
      )
    ).rows
  }

  test('declarer et partager s inscrivent une fois, sans detail', async () => {
    await declarer()
    await partager()
    await enLocataire()
    await rpc('retirer_ma_garantie')
    await declarer('autre', 'Garantie Exemple')
    await partager(AUTRE_SCELLE, 'synthese')
    await enLocataire()
    await rpc('retirer_mon_dossierfacile')
    await partager()
    expect(await etapes()).toEqual([
      { etape: 'cree', detail: 'agence' },
      { etape: 'garantie_declaree', detail: null },
      { etape: 'dossier_locataire_partage', detail: null },
    ])
  })

  test('les regroupements comptent les deux gestes', async () => {
    const autre = await dossierDe()
    await dossierDe()
    await declarer()
    await partager()
    await partager(SCELLE, 'synthese', autre)
    await redevenirProprietaire(db)
    const { rows } = await db.query<{
      crees: number
      garanties_declarees: number
      dossiers_locataire_partages: number
      garants_designes: number
    }>(
      `select crees, garanties_declarees, dossiers_locataire_partages, garants_designes
         from public.pilote_regroupements(1) where regroupement='agence' and agence_id=$1`,
      [agence],
    )
    expect(rows).toEqual([
      { crees: 3, garanties_declarees: 1, dossiers_locataire_partages: 2, garants_designes: 0 },
    ])
  })

  test('l exploitant lit les deux compteurs dans sa synthese', async () => {
    await declarer()
    await partager()
    await redevenirProprietaire(db)
    const exploitant = randomUUID()
    await db.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,'exploitant@cloison.invalid',now())",
      [exploitant],
    )
    await db.query('insert into exploitants(utilisateur_id) values($1)', [exploitant])
    await devenir(db, 'authenticated', exploitant)
    const rapport = await rpc<{
      total: { garanties_declarees: number; dossiers_locataire_partages: number } | null
    }>('exploitation_pilote', { les_semaines: 1, l_agence: agence })
    expect(rapport.total).toMatchObject({ garanties_declarees: 1, dossiers_locataire_partages: 1 })
  })

  test('un dossier de demonstration n inscrit rien', async () => {
    const demo = await dossierDe({ demonstration: true })
    await redevenirProprietaire(db)
    await db.query("insert into garanties_declarees(dossier_id,organisme) values($1,'visale')", [
      demo,
    ])
    expect(await etapes(demo)).toEqual([])
  })
})
