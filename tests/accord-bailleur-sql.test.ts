import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { donneesSynthese } from '@/lib/dossiers/synthese-bailleur'

import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  reserverObjetDEssai,
} from './base'

/**
 * L'accord du bailleur par lien, cote base (0117) : qui peut demander un envoi,
 * ce que le serveur emet, ce que le bailleur lit et repond, et ce que l'agence
 * en relit. Les refus d'abord.
 */
let db: PGlite, agence: string, membre: string, dossier: string, logement: string

const sha = (texte: string) => createHash('sha256').update(texte).digest('hex')
const LOCATAIRE = 'locataire@example.invalid'
const GARANT = 'garant@example.invalid'
const BAILLEUR = 'pierre.martin@bailleur.invalid'
const MASQUE = 'p***@bailleur.invalid'

async function utilisateur(email: string) {
  const id = randomUUID()
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    id,
    email,
  ])
  return id
}

async function nouvelleAgence(domaine: string, independante: string | null = null) {
  const id = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,adresse_independante,siren,carte_pro,statut,verifiee_le,
                         controle_renforce_le,activation_demandee_le,seuil_ratio)
     values($1,$2,$3,$4,'123456789','CPI recette','verifiee',now(),
            case when $4::text is null then null else now() end,now(),2.85)`,
    [id, `Agence ${domaine}`, domaine, independante],
  )
  return id
}

async function nouveauMembre(lAgence: string, email: string, role = 'admin') {
  const id = await utilisateur(email)
  await db.query('insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,$3)', [
    lAgence,
    id,
    role,
  ])
  return id
}

async function nouveauDossier(
  lAgence: string,
  colonnes: Record<string, unknown> = {},
  garant: { prenom: string; nom: string; revenu: number; ratio: number } | null = {
    prenom: 'Dominique',
    nom: 'Durand',
    revenu: 320000,
    ratio: 3.2,
  },
) {
  const id = randomUUID()
  const tout: Record<string, unknown> = {
    email_locataire: LOCATAIRE,
    email_garant: GARANT,
    locataire_nom: 'Camille Durand',
    loyer_cents: 100000,
    ...colonnes,
  }
  const noms = Object.keys(tout)
  await db.query(
    `insert into dossiers(id,agence_id,statut${noms.map((n) => ',' + n).join('')})
     values($1,$2,'complet'${noms.map((_, i) => `,$${i + 3}`).join('')})`,
    [id, lAgence, ...Object.values(tout)],
  )
  if (garant)
    await db.query(
      `insert into engagements(dossier_id,nom,prenom,couvre,montant_max_cents,solidaire,revenu_net_mensuel_cents,ratio,calcule_le)
       values($1,$2,$3,'loyer_charges',3600000,true,$4,$5,now())
       on conflict(dossier_id) do update set nom=excluded.nom,prenom=excluded.prenom,
       montant_max_cents=excluded.montant_max_cents,revenu_net_mensuel_cents=excluded.revenu_net_mensuel_cents,
       ratio=excluded.ratio,calcule_le=excluded.calcule_le`,
      [id, garant.nom, garant.prenom, garant.revenu, garant.ratio],
    )
  // Les ecritures recalculent le statut, celui du dossier principal compris :
  // on le fixe en dernier.
  await db.query(
    "update dossiers set statut='complet',complet_le=coalesce(complet_le,now()) where id=$1 or id=$2",
    [id, tout.dossier_principal ?? id],
  )
  return id
}

async function piece(leDossier: string, type: string, documents = 1) {
  const id = randomUUID()
  await reserverObjetDEssai(db, leDossier, `${leDossier}/${id}`)
  await db.query(
    "insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel,nombre_documents) values($1,$2,$3,$4,100,'application/pdf',$5)",
    [id, leDossier, type, `${leDossier}/${id}`, documents],
  )
  await db.query("update dossiers set statut='complet' where id=$1", [leDossier])
  return id
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  agence = await nouvelleAgence('lilas.invalid')
  membre = await nouveauMembre(agence, 'membre@lilas.invalid')
  logement = randomUUID()
  await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'T2 rue des Lilas')", [
    logement,
    agence,
  ])
  dossier = await nouveauDossier(agence, { logement_id: logement })
  expect(
    (await db.query('select statut,complet_le is not null c from dossiers where id=$1', [dossier]))
      .rows[0],
  ).toEqual({ statut: 'complet', c: true })
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

type Reservation = {
  issue: string
  motif?: string
  id?: string
  expire_le?: string
  reference?: string
  agence?: string
  logement?: string | null
}

/** L'agence reserve un envoi, sous l'identite du collaborateur. */
async function demander(leDossier = dossier, langue: string | null = 'fr', qui = membre) {
  await devenir(db, 'authenticated', qui)
  const r = (
    await db.query<{ r: Reservation }>('select demander_accord_bailleur($1,$2) r', [
      leDossier,
      langue,
    ])
  ).rows[0]!.r
  await redevenirProprietaire(db)
  return r
}

type Emission = {
  accord: string
  empreinte?: string
  destinataire?: string | null
  adresse?: string
  identifiant?: string
  chiffre?: string | null
}

/** Le serveur attache le lien et met le courriel en file. */
async function emettre(e: Emission) {
  await devenir(db, 'serveur')
  // Un refus leve : le point de reprise rend la transaction du test utilisable.
  await db.exec('savepoint emission')
  try {
    const r = (
      await db.query<{ r: string }>('select emettre_accord_bailleur($1,$2,$3,$4,$5,$6) r', [
        e.accord,
        e.empreinte ?? sha(randomBytes(32).toString('base64url')),
        e.destinataire === undefined ? MASQUE : e.destinataire,
        e.adresse ?? sha(BAILLEUR),
        e.identifiant ?? randomUUID(),
        e.chiffre === undefined ? 'c2NlbGxl' : e.chiffre,
      ])
    ).rows[0]!.r
    await db.exec('release savepoint emission')
    return r
  } catch (erreur) {
    await db.exec('rollback to savepoint emission')
    throw erreur
  } finally {
    await redevenirProprietaire(db)
  }
}

/** Un lien envoye, de bout en bout : sa ligne et l'empreinte de son jeton. */
async function envoyer(leDossier = dossier, qui = membre, adresse = BAILLEUR) {
  const r = await demander(leDossier, 'fr', qui)
  expect(r.issue).toBe('reserve')
  const empreinte = sha(randomBytes(32).toString('base64url'))
  const identifiant = randomUUID()
  expect(
    await emettre({
      accord: r.id!,
      empreinte,
      adresse: sha(adresse),
      destinataire: `${adresse[0]}***@${adresse.split('@')[1]}`,
      identifiant,
    }),
  ).toBe('envoye')
  return { id: r.id!, empreinte, identifiant }
}

type Page = {
  id: string
  langue: string
  expire_le: string
  reference: string
  agence: string
  logement: string | null
  consultable: boolean
  epuise: boolean
  discussion_le: string | null
  accepte_le: string | null
  synthese: Record<string, unknown> | null
  empreinte: string | null
}

async function lire(empreinte: string | null) {
  await devenir(db, 'serveur')
  const r = (await db.query<{ r: Page | null }>('select lire_accord_bailleur($1) r', [empreinte]))
    .rows[0]!.r
  await redevenirProprietaire(db)
  return r
}
async function ouvrir(empreinte: string | null) {
  await devenir(db, 'serveur')
  const r = (await db.query<{ r: boolean }>('select ouvrir_accord_bailleur($1) r', [empreinte]))
    .rows[0]!.r
  await redevenirProprietaire(db)
  return r
}
async function repondre(empreinte: string | null, reponse: string | null, vue: string | null) {
  await devenir(db, 'serveur')
  const r = (
    await db.query<{ r: string }>('select repondre_accord_bailleur($1,$2,$3) r', [
      empreinte,
      reponse,
      vue,
    ])
  ).rows[0]!.r
  await redevenirProprietaire(db)
  return r
}
/** Le bailleur affiche la synthese et rend l'empreinte que sa page porte. */
async function afficher(empreinte: string) {
  expect(await ouvrir(empreinte)).toBe(true)
  const page = await lire(empreinte)
  expect(page?.consultable).toBe(true)
  return page!.empreinte!
}

type Lien = {
  id: string
  destinataire: string
  langue: string
  par: string | null
  envoye_le: string
  expire_le: string
  etat: string
  ouvert_le: string | null
  ouvertures: number
  discussion_le: string | null
  accepte_le: string | null
  a_jour: boolean | null
  retire_le: string | null
}
async function liens(leDossier = dossier, qui = membre) {
  await devenir(db, 'authenticated', qui)
  const r = (
    await db.query<{ r: { envoi: string; liens: Lien[] } | null }>(
      'select accords_bailleur_du_dossier($1) r',
      [leDossier],
    )
  ).rows[0]!.r
  await redevenirProprietaire(db)
  return r
}
async function retirer(accord: string | null, qui = membre) {
  await devenir(db, 'authenticated', qui)
  const r = (await db.query<{ r: boolean }>('select retirer_accord_bailleur($1) r', [accord]))
    .rows[0]!.r
  await redevenirProprietaire(db)
  return r
}

type Ligne = Record<string, unknown>
async function accords(leDossier = dossier) {
  return (
    await db.query<Ligne>(
      'select * from accords_bailleur where dossier_id=$1 order by demande_le',
      [leDossier],
    )
  ).rows
}
async function accord(id: string) {
  return (await db.query<Ligne>('select * from accords_bailleur where id=$1', [id])).rows[0]
}
async function journal(leDossier = dossier) {
  return (
    await db.query<{ acteur: string; acteur_id: string | null; action: string }>(
      "select acteur,acteur_id,action from journal_acces where dossier_id=$1 and action like 'accord_bailleur%' order by action,acteur",
      [leDossier],
    )
  ).rows
}
async function courriel(id: string) {
  return (
    await db.query<{ contenu: string | null; expire_le: string; annule_le: string | null }>(
      'select contenu,expire_le,annule_le from courriels_sortants where id=$1',
      [id],
    )
  ).rows[0]
}
async function notifications(leDossier = dossier) {
  return (
    await db.query<{ statut: string; accord_id: string | null }>(
      'select statut,accord_id from notifications_statut where dossier_id=$1 and accord_id is not null order by statut desc',
      [leDossier],
    )
  ).rows
}
/** Le temps passe : le declencheur qui fige les liens est leve le temps d'une ecriture. */
async function vieillir(sql: string, parametres: unknown[] = []) {
  await db.exec('alter table accords_bailleur disable trigger accord_bailleur_fige')
  await db.query(sql, parametres)
  await db.exec('alter table accords_bailleur enable trigger accord_bailleur_fige')
}

const SANS_AGENCE = [
  'anon',
  'serveur',
  'service_role',
  'depot_piece',
  'porteur_lien',
  'archive_signature',
  'porteur_acte',
]
const SANS_SERVEUR = [
  'anon',
  'authenticated',
  'service_role',
  'depot_piece',
  'porteur_lien',
  'archive_signature',
  'porteur_acte',
]
const TOUS = [...new Set([...SANS_AGENCE, ...SANS_SERVEUR])]

describe('les droits', () => {
  test.each(SANS_AGENCE)(
    'le role %s ne demande, ne relit ni ne retire aucun lien',
    async (role) => {
      await db.exec(`set local role ${role}`)
      for (const appel of [
        `select demander_accord_bailleur('${dossier}','fr')`,
        `select accords_bailleur_du_dossier('${dossier}')`,
        `select retirer_accord_bailleur('${dossier}')`,
      ]) {
        await db.exec('savepoint s')
        await expect(db.query(appel)).rejects.toThrow(/permission denied/)
        await db.exec('rollback to savepoint s')
      }
    },
  )

  test.each(SANS_SERVEUR)('le role %s ne tient pas la place du serveur', async (role) => {
    const e = sha('x')
    await db.exec(`set local role ${role}`)
    for (const appel of [
      `select emettre_accord_bailleur('${dossier}','${e}','p***@a.invalid','${e}','${dossier}','x')`,
      `select lire_accord_bailleur('${e}')`,
      `select ouvrir_accord_bailleur('${e}')`,
      `select repondre_accord_bailleur('${e}','accepte','${e}')`,
    ]) {
      await db.exec('savepoint s')
      await expect(db.query(appel)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    }
  })

  test.each(TOUS)('le role %s n appelle aucune fonction interne', async (role) => {
    const e = sha('x')
    await db.exec(`set local role ${role}`)
    for (const appel of [
      `select synthese_du_dossier('${dossier}')`,
      `select * from groupe_pour_synthese('${dossier}')`,
      `select empreinte_synthese('{}'::jsonb)`,
      `select empreinte_adresse('a@b.invalid')`,
      `select accord_bailleur_vivant('${e}')`,
      `select dossier_presentable_au_bailleur('${dossier}','${agence}')`,
      `select plafond_accord_bailleur('${dossier}','${agence}')`,
    ]) {
      await db.exec('savepoint s')
      await expect(db.query(appel)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    }
  })

  test.each(TOUS)('le role %s ne lit ni n ecrit la table des liens', async (role) => {
    const { id } = await envoyer()
    await db.exec(`set local role ${role}`)
    for (const requete of [
      'select * from accords_bailleur',
      `update accords_bailleur set ouvertures=1 where id='${id}'`,
      `delete from accords_bailleur where id='${id}'`,
      `insert into accords_bailleur(dossier_id,agence_id,langue,expire_le) values('${dossier}','${agence}','fr',now())`,
    ]) {
      await db.exec('savepoint s')
      await expect(db.query(requete)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    }
  })

  test('la table des liens est sous RLS, sans aucune politique', async () => {
    const { rows } = await db.query<{ rls: boolean; politiques: number }>(
      `select c.relrowsecurity rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) politiques
         from pg_class c where c.oid = 'public.accords_bailleur'::regclass`,
    )
    expect(rows).toEqual([{ rls: true, politiques: 0 }])
  })

  test('chaque fonction n est ouverte qu a son role', async () => {
    const attendu: Record<string, string[]> = {
      'public.demander_accord_bailleur(uuid,text)': ['authenticated'],
      'public.accords_bailleur_du_dossier(uuid)': ['authenticated'],
      'public.retirer_accord_bailleur(uuid)': ['authenticated'],
      'public.emettre_accord_bailleur(uuid,text,text,text,uuid,text)': ['serveur'],
      'public.lire_accord_bailleur(text)': ['serveur'],
      'public.ouvrir_accord_bailleur(text)': ['serveur'],
      'public.repondre_accord_bailleur(text,text,text)': ['serveur'],
      'public.figer_accord_bailleur()': [],
      'public.annuler_courriel_accord_bailleur()': [],
      'public.nettoyer_accords_bailleur()': [],
      'public.groupe_pour_synthese(uuid)': [],
      'public.synthese_du_dossier(uuid)': [],
      'public.empreinte_synthese(jsonb)': [],
      'public.empreinte_adresse(text)': [],
      'public.accord_bailleur_vivant(text)': [],
      'public.dossier_presentable_au_bailleur(uuid,uuid)': [],
      'public.plafond_accord_bailleur(uuid,uuid)': [],
      // Remplacees sans que leurs droits bougent : ceux d'avant la 0117.
      'public.preparer_synthese_bailleur(uuid)': ['authenticated'],
      'public.notifications_a_livrer(uuid)': ['serveur', 'service_role'],
    }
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
    for (const [fonction, ouvertsA] of Object.entries(attendu)) {
      const ouverts: string[] = []
      for (const role of roles) {
        const { rows } = await db.query<{ ok: boolean }>(
          "select has_function_privilege($1, $2, 'execute') ok",
          [role, fonction],
        )
        if (rows[0]!.ok) ouverts.push(role)
      }
      expect(ouverts, fonction).toEqual(ouvertsA)
      const { rows } = await db.query<{ ok: boolean }>(
        "select has_function_privilege('public', $1, 'execute') ok",
        [fonction],
      )
      expect(rows[0]!.ok, fonction).toBe(false)
    }
  })

  test('aucune fonction de la migration n echappe a cette liste', async () => {
    const { rows } = await db.query<{ nom: string }>(
      "select p.proname nom from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like '%accord%bailleur%' or p.proname like '%synthese%' or p.proname='empreinte_adresse') and p.proname<>'exploitation_synthese' order by 1",
    )
    expect(rows.map((l) => l.nom)).toEqual([
      'accord_bailleur_vivant',
      'accords_bailleur_du_dossier',
      'annuler_courriel_accord_bailleur',
      'demander_accord_bailleur',
      'emettre_accord_bailleur',
      'empreinte_adresse',
      'empreinte_synthese',
      'figer_accord_bailleur',
      'groupe_pour_synthese',
      'lire_accord_bailleur',
      'nettoyer_accords_bailleur',
      'ouvrir_accord_bailleur',
      'plafond_accord_bailleur',
      'preparer_synthese_bailleur',
      'repondre_accord_bailleur',
      'retirer_accord_bailleur',
      'synthese_du_dossier',
    ])
  })

  test.each(['garant', 'locataire'])('le %s ne demande rien avec son lien', async (partie) => {
    await devenirPorteur(db, dossier, partie)
    await expect(
      db.query('select demander_accord_bailleur($1,$2)', [dossier, 'fr']),
    ).rejects.toThrow(/permission denied/)
  })
})

describe('la reservation par l agence', () => {
  test('un collaborateur reserve un envoi : rien ne part, rien ne s ecrit au journal', async () => {
    const r = await demander()
    expect(r).toMatchObject({
      issue: 'reserve',
      agence: 'Agence lilas.invalid',
      logement: 'T2 rue des Lilas',
    })
    expect(r.reference).toBe(
      (
        await db.query<{ reference: string }>('select reference from dossiers where id=$1', [
          dossier,
        ])
      ).rows[0]!.reference,
    )
    const lignes = await accords()
    expect(lignes).toHaveLength(1)
    expect(lignes[0]).toMatchObject({
      id: r.id,
      agence_id: agence,
      demande_par: membre,
      etat: 'reserve',
      langue: 'fr',
      empreinte_jeton: null,
      destinataire: null,
      courriel_id: null,
      envoye_le: null,
      ouvertures: 0,
    })
    expect(await journal()).toEqual([])
    expect((await db.query('select 1 from courriels_sortants')).rows).toEqual([])
    // Sept jours, a la seconde pres.
    const reste = new Date(r.expire_le!).getTime() - Date.now()
    expect(reste).toBeGreaterThan(7 * 86400_000 - 60_000)
    expect(reste).toBeLessThan(7 * 86400_000 + 60_000)
  })

  test('la langue du lien est celle que l agence choisit', async () => {
    const r = await demander(dossier, 'en')
    expect((await accord(r.id!))!.langue).toBe('en')
  })

  test.each([null, 'de', 'FR', ''])('la langue %s est refusee', async (langue) => {
    expect(await demander(dossier, langue)).toEqual({ issue: 'refus' })
    expect(await accords()).toEqual([])
  })

  test('le lien ne vit pas plus longtemps que le dossier', async () => {
    await db.query("update dossiers set expire_le=now()+interval '2 days' where id=$1", [dossier])
    const r = await demander()
    const fin = (
      await db.query<{ e: string }>('select expire_le e from dossiers where id=$1', [dossier])
    ).rows[0]!.e
    expect(new Date(r.expire_le!).getTime()).toBe(new Date(fin).getTime())
  })

  test('sans second facteur, rien n est reserve', async () => {
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(
      (
        await db.query<{ r: Reservation }>('select demander_accord_bailleur($1,$2) r', [
          dossier,
          'fr',
        ])
      ).rows[0]!.r,
    ).toEqual({ issue: 'refus' })
    await redevenirProprietaire(db)
    expect(await accords()).toEqual([])
  })

  test('une autre agence ne reserve rien sur ce dossier', async () => {
    const autre = await nouvelleAgence('autre.invalid')
    const etranger = await nouveauMembre(autre, 'x@autre.invalid')
    expect(await demander(dossier, 'fr', etranger)).toEqual({ issue: 'refus' })
    expect(await demander(randomUUID(), 'fr', etranger)).toEqual({ issue: 'refus' })
    expect(await demander(null as unknown as string)).toEqual({ issue: 'refus' })
    expect(await accords()).toEqual([])
  })

  test.each(['ouvert', 'depot_en_cours', 'signe', 'refuse', 'expire'])(
    'un dossier %s ne se presente pas au bailleur',
    async (statut) => {
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      expect(await demander()).toEqual({ issue: 'refus' })
      expect(await accords()).toEqual([])
    },
  )

  test.each(['garant_insuffisant', 'transmis'])('un dossier %s se presente', async (statut) => {
    await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
    expect((await demander()).issue).toBe('reserve')
  })

  test('un dossier de demonstration ne fait partir aucun lien', async () => {
    await db.query('update dossiers set demonstration=true where id=$1', [dossier])
    expect(await demander()).toEqual({ issue: 'refus' })
  })

  test('un dossier qui n a jamais ete complet ne se presente pas', async () => {
    await db.query('update dossiers set complet_le=null where id=$1', [dossier])
    expect(
      (await db.query('select complet_le from dossiers where id=$1', [dossier])).rows[0],
    ).toEqual({ complet_le: null })
    expect(await demander()).toEqual({ issue: 'refus' })
  })

  test('un dossier echu ne se presente pas, meme si la purge tarde', async () => {
    await db.query(
      "update dossiers set cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute' where id=$1",
      [dossier],
    )
    expect(await demander()).toEqual({ issue: 'refus' })
  })

  test('une agence qui n est pas verifiee ne fait partir aucun lien', async () => {
    await db.query("update agences set statut='decouverte',verifiee_le=null where id=$1", [agence])
    expect(await demander()).toEqual({ issue: 'refus' })
    expect(await accords()).toEqual([])
  })

  test('trois liens ouverts au plus : le quatrieme attend un retrait', async () => {
    const premier = await envoyer()
    await envoyer()
    expect((await demander()).issue).toBe('reserve')
    // Deux liens et une reservation recente : le plafond est atteint.
    expect(await demander()).toEqual({ issue: 'plafond', motif: 'ouverts' })
    expect(await accords()).toHaveLength(3)
    expect(await retirer(premier.id)).toBe(true)
    expect((await demander()).issue).toBe('reserve')
  })

  test('un lien echu ne compte plus parmi les liens ouverts', async () => {
    for (let i = 0; i < 3; i++) await envoyer()
    expect(await demander()).toEqual({ issue: 'plafond', motif: 'ouverts' })
    await vieillir(
      "update accords_bailleur set expire_le=now()-interval '1 minute' where id=(select id from accords_bailleur order by demande_le limit 1)",
    )
    expect((await demander()).issue).toBe('reserve')
  })

  test('une reservation restee sans envoi s efface a la demande suivante et ne compte pas', async () => {
    for (let i = 0; i < 3; i++) expect((await demander()).issue).toBe('reserve')
    expect(await demander()).toEqual({ issue: 'plafond', motif: 'ouverts' })
    await vieillir("update accords_bailleur set demande_le=now()-interval '11 minutes'")
    const r = await demander()
    expect(r.issue).toBe('reserve')
    expect((await accords()).map((l) => l.id)).toEqual([r.id])
  })

  test('une reservation de moins de dix minutes est gardee', async () => {
    const premiere = await demander()
    await vieillir("update accords_bailleur set demande_le=now()-interval '9 minutes'")
    const seconde = await demander()
    expect((await accords()).map((l) => l.id)).toEqual([premiere.id, seconde.id])
  })

  test('dix liens par dossier, retires ou non', async () => {
    for (let i = 0; i < 10; i++) {
      const { id } = await envoyer()
      expect(await retirer(id)).toBe(true)
    }
    expect(await demander()).toEqual({ issue: 'plafond', motif: 'dossier' })
    expect(await accords()).toHaveLength(10)
  })

  test('quarante envois par agence et par jour, tous dossiers confondus', async () => {
    const autre = await nouveauDossier(agence)
    await db.query(
      `insert into accords_bailleur(dossier_id,agence_id,langue,expire_le,etat,empreinte_jeton,destinataire,courriel_id,envoye_le,retire_le)
       select $1,$2,'fr',now()+interval '7 days','retire',encode(sha256(convert_to(i::text,'UTF8')),'hex'),'p***@b.invalid',gen_random_uuid(),now(),now()
       from generate_series(1,9) i`,
      [autre, agence],
    )
    const ailleurs: string[] = []
    for (let i = 0; i < 4; i++) ailleurs.push(await nouveauDossier(agence))
    for (const d of ailleurs)
      await db.query(
        `insert into accords_bailleur(dossier_id,agence_id,langue,expire_le,etat,empreinte_jeton,destinataire,courriel_id,envoye_le,retire_le)
         select $1,$2,'fr',now()+interval '7 days','retire',encode(sha256(convert_to($3::text||i::text,'UTF8')),'hex'),'p***@b.invalid',gen_random_uuid(),now(),now()
         from generate_series(1,${d === ailleurs[3] ? 3 : 9}) i`,
        [d, agence, d],
      )
    // Trente-neuf envois dans la journee : le quarantieme passe, pas le suivant.
    expect(
      (await db.query('select 1 from accords_bailleur where agence_id=$1', [agence])).rows,
    ).toHaveLength(39)
    expect((await demander()).issue).toBe('reserve')
    expect(await demander()).toEqual({ issue: 'plafond', motif: 'agence' })
    // Les envois de la veille ne comptent plus.
    await vieillir(
      "update accords_bailleur set demande_le=now()-interval '25 hours' where dossier_id=$1",
      [autre],
    )
    expect((await demander()).issue).toBe('reserve')
  })

  test('les envois d une autre agence ne comptent pas dans le plafond du jour', async () => {
    const autre = await nouvelleAgence('autre.invalid')
    const chezElle = await nouveauDossier(autre)
    await db.query(
      `insert into accords_bailleur(dossier_id,agence_id,langue,expire_le,etat,empreinte_jeton,destinataire,courriel_id,envoye_le,retire_le)
       select $1,$2,'fr',now()+interval '7 days','retire',encode(sha256(convert_to(i::text,'UTF8')),'hex'),'p***@b.invalid',gen_random_uuid(),now(),now()
       from generate_series(1,40) i`,
      [chezElle, autre],
    )
    expect((await demander()).issue).toBe('reserve')
  })
})

describe('l emission par le serveur', () => {
  test('le lien et son courriel naissent ensemble, avec la ligne du journal', async () => {
    const r = await demander()
    const empreinte = sha('jeton')
    const identifiant = randomUUID()
    expect(await emettre({ accord: r.id!, empreinte, identifiant, chiffre: 'c2NlbGxl' })).toBe(
      'envoye',
    )
    const ligne = (await accord(r.id!))!
    expect(ligne).toMatchObject({
      etat: 'envoye',
      empreinte_jeton: empreinte,
      destinataire: MASQUE,
      courriel_id: identifiant,
      ouvert_le: null,
      ouvertures: 0,
    })
    expect(ligne.envoye_le).not.toBeNull()
    const c = (await courriel(identifiant))!
    expect(c.contenu).toBe('c2NlbGxl')
    expect(new Date(c.expire_le).getTime()).toBe(new Date(r.expire_le!).getTime())
    expect(await journal()).toEqual([
      { acteur: 'agence', acteur_id: membre, action: 'accord_bailleur_demande' },
    ])
  })

  test('la base ne recoit ni le jeton ni l adresse', async () => {
    const { id } = await envoyer()
    const texte = JSON.stringify(await accord(id))
    expect(texte).not.toContain(BAILLEUR)
    expect(texte).not.toContain('pierre')
    expect(texte).toContain(MASQUE)
  })

  test.each([
    ['un contenu vide', { chiffre: '' }],
    ['un contenu absent', { chiffre: null }],
    ['un contenu trop long', { chiffre: 'x'.repeat(1048577) }],
    ['une empreinte de jeton en clair', { empreinte: 'jeton' }],
    ['une empreinte de jeton en majuscules', { empreinte: sha('x').toUpperCase() }],
    ['une adresse en clair', { adresse: BAILLEUR }],
    ['un destinataire en clair', { destinataire: BAILLEUR }],
    ['un destinataire absent', { destinataire: null }],
    ['un masque sans domaine', { destinataire: 'p***@' }],
    ['un masque a deux lettres', { destinataire: 'pi***@bailleur.invalid' }],
    ['un masque au domaine en majuscules', { destinataire: 'p***@Bailleur.invalid' }],
  ])('%s est refuse avant toute ecriture', async (_, defaut) => {
    const r = await demander()
    await expect(emettre({ accord: r.id!, ...defaut })).rejects.toThrow(
      /Contenu chiffre requis|Empreintes attendues|Destinataire masque attendu/,
    )
    expect((await accord(r.id!))!.etat).toBe('reserve')
    expect((await db.query('select 1 from courriels_sortants')).rows).toEqual([])
  })

  test('un contenu d un mebioctet juste passe', async () => {
    const r = await demander()
    expect(await emettre({ accord: r.id!, chiffre: 'x'.repeat(1048576) })).toBe('envoye')
  })

  test('un lien deja emis ne recoit pas un second jeton', async () => {
    const { id, empreinte } = await envoyer()
    expect(await emettre({ accord: id, empreinte: sha('autre') })).toBe('absente')
    expect((await accord(id))!.empreinte_jeton).toBe(empreinte)
    expect((await db.query('select 1 from courriels_sortants')).rows).toHaveLength(1)
    expect(await journal()).toHaveLength(1)
  })

  test('une reservation inconnue, ou de plus de dix minutes, n emet rien', async () => {
    expect(await emettre({ accord: randomUUID() })).toBe('absente')
    const r = await demander()
    await vieillir("update accords_bailleur set demande_le=now()-interval '11 minutes'")
    expect(await emettre({ accord: r.id! })).toBe('absente')
    expect((await accord(r.id!))!.etat).toBe('reserve')
    expect((await db.query('select 1 from courriels_sortants')).rows).toEqual([])
    expect(await journal()).toEqual([])
  })

  test('une reservation de neuf minutes emet encore', async () => {
    const r = await demander()
    await vieillir("update accords_bailleur set demande_le=now()-interval '9 minutes'")
    expect(await emettre({ accord: r.id! })).toBe('envoye')
  })

  test.each(['refuse', 'signe', 'expire'])(
    'un dossier devenu %s entre la reservation et l emission n emet rien',
    async (statut) => {
      const r = await demander()
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      expect(await emettre({ accord: r.id! })).toBe('absente')
      expect((await db.query('select 1 from courriels_sortants')).rows).toEqual([])
    },
  )

  test('une agence suspendue entre-temps n emet rien', async () => {
    const r = await demander()
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    expect(await emettre({ accord: r.id! })).toBe('absente')
  })

  async function refusDAdresse(adresse: string, leDossier = dossier, qui = membre) {
    const r = await demander(leDossier, 'fr', qui)
    expect(r.issue).toBe('reserve')
    const identifiant = randomUUID()
    const issue = await emettre({
      accord: r.id!,
      adresse: sha(adresse),
      destinataire: `${adresse[0]}***@${adresse.split('@')[1]}`,
      identifiant,
    })
    return { issue, reservation: await accord(r.id!), courriel: await courriel(identifiant) }
  }

  test('l adresse du locataire est refusee : il ne lit jamais le ratio de son garant', async () => {
    const refus = await refusDAdresse(LOCATAIRE)
    expect(refus).toEqual({ issue: 'adresse', reservation: undefined, courriel: undefined })
    expect(await journal()).toEqual([])
  })

  test('l adresse du garant est refusee', async () => {
    expect(await refusDAdresse(GARANT)).toEqual({
      issue: 'adresse',
      reservation: undefined,
      courriel: undefined,
    })
  })

  test('une adresse au domaine de l agence est refusee', async () => {
    expect((await refusDAdresse('collegue@lilas.invalid')).issue).toBe('adresse')
    expect(await accords()).toEqual([])
  })

  test('un sous-domaine voisin n est pas le domaine de l agence', async () => {
    expect((await refusDAdresse('p@villa-lilas.invalid')).issue).toBe('envoye')
  })

  test('une agence independante ne s ecrit pas a elle-meme, mais ecrit chez son fournisseur', async () => {
    const seule = await nouvelleAgence('courriel.invalid', 'agent@courriel.invalid')
    const agent = await nouveauMembre(seule, 'agent@courriel.invalid')
    const chezElle = await nouveauDossier(seule)
    expect((await refusDAdresse('agent@courriel.invalid', chezElle, agent)).issue).toBe('adresse')
    expect((await refusDAdresse('bailleur@courriel.invalid', chezElle, agent)).issue).toBe('envoye')
  })

  test('avec deux garants, les adresses du dossier lie sont refusees aussi', async () => {
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 180000, ratio: 1.8 },
    )
    expect((await refusDAdresse('second@example.invalid')).issue).toBe('adresse')
    expect((await refusDAdresse(GARANT, second)).issue).toBe('adresse')
    expect((await refusDAdresse(LOCATAIRE, second)).issue).toBe('adresse')
    expect((await refusDAdresse(BAILLEUR, second)).issue).toBe('envoye')
  })

  test('le garant d un dossier sans lien avec celui-ci n est pas refuse', async () => {
    await nouveauDossier(agence, { email_garant: 'ailleurs@example.invalid' })
    expect((await refusDAdresse('ailleurs@example.invalid')).issue).toBe('envoye')
  })

  test('un dossier sans garant designe n empeche pas l envoi', async () => {
    const sansGarant = await nouveauDossier(agence, { email_garant: null }, null)
    expect((await refusDAdresse(BAILLEUR, sansGarant)).issue).toBe('envoye')
  })

  test('deux liens ne portent jamais le meme jeton', async () => {
    const { empreinte } = await envoyer()
    const r = await demander()
    await expect(emettre({ accord: r.id!, empreinte })).rejects.toThrow(/unique|duplicate/i)
  })

  test('l empreinte d une adresse ignore la casse et les espaces', async () => {
    const r = (
      await db.query<{ a: string; b: string }>(
        "select empreinte_adresse('  Pierre.Martin@Bailleur.invalid ') a, empreinte_adresse($1) b",
        [BAILLEUR],
      )
    ).rows[0]!
    expect(r.a).toBe(r.b)
    expect(r.a).toBe(sha(BAILLEUR))
  })
})

describe('la page du bailleur', () => {
  test('un jeton inconnu ou mal forme ne rend rien', async () => {
    await envoyer()
    for (const e of [sha('inconnu'), 'jeton', '', null, sha('x').toUpperCase()]) {
      expect(await lire(e)).toBeNull()
      expect(await ouvrir(e)).toBe(false)
      expect(await repondre(e, 'accepte', sha('x'))).toBe('absent')
    }
  })

  test('avant son geste, le bailleur ne lit rien du candidat', async () => {
    const { id, empreinte } = await envoyer()
    const page = (await lire(empreinte))!
    expect(page).toMatchObject({
      id,
      langue: 'fr',
      agence: 'Agence lilas.invalid',
      logement: 'T2 rue des Lilas',
      consultable: false,
      epuise: false,
      discussion_le: null,
      accepte_le: null,
      synthese: null,
      empreinte: null,
    })
    const texte = JSON.stringify(page)
    for (const secret of ['Camille', 'Durand', 'Dominique', '3.2', '320000', 'example.invalid'])
      expect(texte).not.toContain(secret)
    // Lire la page n'est pas l'ouvrir : aucune trace.
    expect(await journal()).toHaveLength(1)
    expect((await accord(id))!.ouvert_le).toBeNull()
  })

  test('son geste affiche la synthese et s inscrit au journal, sans identite', async () => {
    const { id, empreinte } = await envoyer()
    expect(await ouvrir(empreinte)).toBe(true)
    const ligne = (await accord(id))!
    expect(ligne.ouvertures).toBe(1)
    expect(ligne.ouvert_le).not.toBeNull()
    const reste = new Date(String(ligne.consultable_jusqu_au)).getTime() - Date.now()
    expect(reste).toBeGreaterThan(29 * 60_000)
    expect(reste).toBeLessThan(31 * 60_000)
    expect(await journal()).toEqual([
      { acteur: 'agence', acteur_id: membre, action: 'accord_bailleur_demande' },
      { acteur: 'bailleur', acteur_id: null, action: 'accord_bailleur_ouvert' },
    ])
  })

  test('ce qu il lit est exactement ce que la synthese imprime, sans revenu', async () => {
    await piece(dossier, 'bulletin_paie', 2)
    const { empreinte } = await envoyer()
    await ouvrir(empreinte)
    const page = (await lire(empreinte))!
    await devenir(db, 'authenticated', membre)
    const pdf = (
      await db.query<{ s: Record<string, unknown> }>('select preparer_synthese_bailleur($1) s', [
        dossier,
      ])
    ).rows[0]!.s
    await redevenirProprietaire(db)
    expect(page.synthese).toEqual(pdf)
    expect(donneesSynthese.safeParse(page.synthese).success).toBe(true)
    expect(page.synthese).toMatchObject({
      locataire: 'Camille Durand',
      loyer_cents: 100000,
      logement: 'T2 rue des Lilas',
      seuil: 2.85,
      engagement: { garant: 'Dominique Durand', ratio: 3.2 },
    })
    const texte = JSON.stringify(page)
    expect(texte).not.toMatch(/revenu/i)
    expect(texte).not.toContain('320000')
    expect(texte).not.toContain('3200')
    expect(texte).not.toContain('example.invalid')
    expect(page.empreinte).toMatch(/^[0-9a-f]{64}$/)
  })

  test('un second geste dans la demi-heure n ajoute rien', async () => {
    const { id, empreinte } = await envoyer()
    await ouvrir(empreinte)
    const avant = (await accord(id))!
    expect(await ouvrir(empreinte)).toBe(true)
    const apres = (await accord(id))!
    expect(apres.ouvertures).toBe(1)
    expect(apres.consultable_jusqu_au).toEqual(avant.consultable_jusqu_au)
    expect(await journal()).toHaveLength(2)
  })

  test('passe la demi-heure, la synthese se referme et un nouveau geste laisse une nouvelle ligne', async () => {
    const { id, empreinte } = await envoyer()
    await ouvrir(empreinte)
    const premier = (await accord(id))!.ouvert_le
    await vieillir(
      "update accords_bailleur set consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    const fermee = (await lire(empreinte))!
    expect(fermee).toMatchObject({
      consultable: false,
      synthese: null,
      empreinte: null,
      epuise: false,
    })
    expect(await ouvrir(empreinte)).toBe(true)
    const ligne = (await accord(id))!
    expect(ligne.ouvertures).toBe(2)
    expect(ligne.ouvert_le).toEqual(premier)
    expect((await journal()).filter((l) => l.action === 'accord_bailleur_ouvert')).toHaveLength(2)
    expect((await lire(empreinte))!.consultable).toBe(true)
  })

  test('cinquante affichages au plus par lien', async () => {
    const { id, empreinte } = await envoyer()
    await ouvrir(empreinte)
    await vieillir(
      "update accords_bailleur set ouvertures=49,consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    expect((await lire(empreinte))!.epuise).toBe(false)
    expect(await ouvrir(empreinte)).toBe(true)
    // Le cinquantieme reste lisible jusqu'a la fin de son affichage.
    expect((await lire(empreinte))!).toMatchObject({ consultable: true, epuise: false })
    await vieillir(
      "update accords_bailleur set consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    expect(await ouvrir(empreinte)).toBe(false)
    expect((await lire(empreinte))!).toMatchObject({ consultable: false, epuise: true })
    expect((await accord(id))!.ouvertures).toBe(50)
    expect((await journal()).filter((l) => l.action === 'accord_bailleur_ouvert')).toHaveLength(2)
  })

  test('un lien reserve mais jamais emis ne s ouvre avec aucun jeton', async () => {
    await demander()
    expect(await lire(sha(''))).toBeNull()
    expect(await lire(null)).toBeNull()
  })

  describe('un lien qui ne vaut plus', () => {
    const fermetures: [string, (id: string) => Promise<unknown>][] = [
      ['retire par l agence', (id) => retirer(id)],
      [
        'echu',
        (id) =>
          vieillir("update accords_bailleur set expire_le=now()-interval '1 second' where id=$1", [
            id,
          ]),
      ],
      [
        'd un dossier refuse',
        () => db.query("update dossiers set statut='refuse' where id=$1", [dossier]),
      ],
      [
        'd un dossier signe',
        () => db.query("update dossiers set statut='signe' where id=$1", [dossier]),
      ],
      [
        'd un dossier echu',
        () =>
          db.query(
            "update dossiers set cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute' where id=$1",
            [dossier],
          ),
      ],
      [
        'd une agence suspendue',
        () => db.query("update agences set statut='suspendue' where id=$1", [agence]),
      ],
      [
        'd un dossier passe en demonstration',
        () => db.query('update dossiers set demonstration=true where id=$1', [dossier]),
      ],
    ]
    test.each(fermetures)('%s : ni lecture, ni geste, ni reponse', async (_, fermer) => {
      const { id, empreinte } = await envoyer()
      const vue = await afficher(empreinte)
      await fermer(id)
      await redevenirProprietaire(db)
      expect(await lire(empreinte)).toBeNull()
      expect(await ouvrir(empreinte)).toBe(false)
      expect(await repondre(empreinte, 'accepte', vue)).toBe('absent')
      expect(await repondre(empreinte, 'discussion', vue)).toBe('absent')
      expect(await notifications()).toEqual([])
    })
  })
})

describe('la reponse du bailleur', () => {
  test('il ne repond pas a ce qu il n a pas affiche', async () => {
    const { id, empreinte } = await envoyer()
    await db.exec('set role postgres')
    const actuelle = (
      await db.query<{ e: string }>('select empreinte_synthese(synthese_du_dossier($1)) e', [
        dossier,
      ])
    ).rows[0]!.e
    expect(await repondre(empreinte, 'accepte', actuelle)).toBe('relire')
    expect(await repondre(empreinte, 'discussion', actuelle)).toBe('relire')
    expect((await accord(id))!).toMatchObject({ accepte_le: null, discussion_le: null })
    expect(await notifications()).toEqual([])
  })

  test.each([
    ['refuse', undefined],
    ['', undefined],
    [null, undefined],
    ['ACCEPTE', undefined],
    ['accepte', 'empreinte'],
    ['accepte', null],
  ])('la reponse %s avec l empreinte %s est refusee', async (reponse, vue) => {
    const { id, empreinte } = await envoyer()
    const affichee = await afficher(empreinte)
    expect(await repondre(empreinte, reponse, vue === undefined ? affichee : vue)).toBe('refus')
    expect((await accord(id))!).toMatchObject({ accepte_le: null, discussion_le: null })
  })

  test('il accepte : la reponse garde ce qu il avait sous les yeux et previent l agence', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    const page = (await lire(empreinte))!
    expect(await repondre(empreinte, 'accepte', vue)).toBe('accepte')
    const ligne = (await accord(id))!
    expect(ligne.accepte_le).not.toBeNull()
    expect(ligne.discussion_le).toBeNull()
    expect(ligne.empreinte_vue).toBe(vue)
    expect(ligne.vu).toEqual(page.synthese)
    expect(await notifications()).toEqual([{ statut: 'bailleur_accepte', accord_id: id }])
    // La reponse n'est pas un acces : le journal que lit le garant n'en dit rien.
    expect((await journal()).map((l) => l.action)).toEqual([
      'accord_bailleur_demande',
      'accord_bailleur_ouvert',
    ])
  })

  test('un accord ne se donne qu une fois et ne se retire pas en ligne', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'accepte', vue)
    const date = (await accord(id))!.accepte_le
    expect(await repondre(empreinte, 'accepte', vue)).toBe('deja')
    expect(await repondre(empreinte, 'discussion', vue)).toBe('deja')
    expect((await accord(id))!).toMatchObject({ accepte_le: date, discussion_le: null })
    expect(await notifications()).toHaveLength(1)
  })

  test('il demande a en parler : l agence est prevenue une fois, et l accord reste possible', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    expect(await repondre(empreinte, 'discussion', vue)).toBe('discussion')
    const date = (await accord(id))!.discussion_le
    expect(date).not.toBeNull()
    expect((await accord(id))!).toMatchObject({ accepte_le: null, vu: null, empreinte_vue: null })
    expect(await repondre(empreinte, 'discussion', vue)).toBe('deja')
    expect((await accord(id))!.discussion_le).toEqual(date)
    expect(await notifications()).toEqual([{ statut: 'bailleur_discussion', accord_id: id }])
    expect(await repondre(empreinte, 'accepte', vue)).toBe('accepte')
    expect((await accord(id))!.discussion_le).toEqual(date)
    expect((await notifications()).map((n) => n.statut)).toEqual([
      'bailleur_discussion',
      'bailleur_accepte',
    ])
  })

  test('la demi-heure passee, la reponse attend un nouvel affichage', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await vieillir(
      "update accords_bailleur set consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    expect(await repondre(empreinte, 'accepte', vue)).toBe('relire')
    expect(await repondre(empreinte, 'discussion', vue)).toBe('relire')
    expect((await accord(id))!).toMatchObject({ accepte_le: null, discussion_le: null })
  })

  test.each([
    ['le ratio', 'update engagements set ratio=2.10 where dossier_id=$1'],
    ['le loyer', 'loyer'],
    ['le nom du locataire', "update dossiers set locataire_nom='Camille Petit' where id=$1"],
    ['le nom du garant', "update engagements set nom='Petit' where dossier_id=$1"],
    [
      'le plafond de l engagement',
      'update engagements set montant_max_cents=1200000 where dossier_id=$1',
    ],
    ['la solidarite', 'update engagements set solidaire=false where dossier_id=$1'],
    ['la couverture', "update engagements set couvre='loyer' where dossier_id=$1"],
    [
      'le terme de l engagement',
      'update engagements set jusqu_au=current_date+400 where dossier_id=$1',
    ],
    ['le logement', 'update dossiers set logement_id=null where id=$1'],
  ])('si %s a change entre l affichage et le geste, la reponse est refusee', async (_, sql) => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    if (sql === 'loyer') {
      // Un loyer fige ne se corrige que sous l'identite de l'agence (0084).
      await db.query("select set_config('request.jwt.claims', $1, false)", [
        JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal2' }),
      ])
      await db.query('update dossiers set loyer_cents=120000 where id=$1', [dossier])
      await redevenirProprietaire(db)
    } else await db.query(sql, [dossier])
    await db.query("update dossiers set statut='complet' where id=$1", [dossier])
    expect(await repondre(empreinte, 'accepte', vue)).toBe('change')
    expect(await repondre(empreinte, 'discussion', vue)).toBe('change')
    expect((await accord(id))!).toMatchObject({ accepte_le: null, discussion_le: null })
    // La page rechargee porte la nouvelle empreinte : la reponse passe.
    const nouvelle = (await lire(empreinte))!.empreinte!
    expect(nouvelle).not.toBe(vue)
    expect(await repondre(empreinte, 'accepte', nouvelle)).toBe('accepte')
  })

  test('le seuil de l agence fait partie de ce sur quoi il se decide', async () => {
    const { empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    // Un seuil qui change rejuge les dossiers de l'agence (0011).
    await db.query('update agences set seuil_ratio=3.5 where id=$1', [agence])
    await db.query("update dossiers set statut='garant_insuffisant' where id=$1", [dossier])
    expect(await repondre(empreinte, 'accepte', vue)).toBe('change')
  })

  test('un examen de piece ou un passage a « transmis » ne redemande pas sa lecture', async () => {
    const bulletin = await piece(dossier, 'bulletin_paie')
    const { empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await db.query(
      "insert into examens_documentaires(dossier_id,piece_id,etat,acteur_id) values($1,$2,'examine',$3)",
      [dossier, bulletin, membre],
    )
    await db.query("update dossiers set statut='transmis' where id=$1", [dossier])
    const page = (await lire(empreinte))!
    expect(page.empreinte).toBe(vue)
    expect((page.synthese as { statut: string }).statut).toBe('transmis')
    expect(await repondre(empreinte, 'accepte', vue)).toBe('accepte')
  })

  test('apres son accord, la page reaffiche la synthese telle qu il l a acceptee', async () => {
    const { empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'accepte', vue)
    await db.query('update engagements set ratio=2.10 where dossier_id=$1', [dossier])
    await db.query("update dossiers set statut='complet' where id=$1", [dossier])
    const page = (await lire(empreinte))!
    expect(page.accepte_le).not.toBeNull()
    expect(page.empreinte).toBe(vue)
    expect((page.synthese as { engagement: { ratio: number } }).engagement.ratio).toBe(3.2)
  })

  test('la page dit ce qu il a deja repondu, meme refermee', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'discussion', vue)
    await vieillir(
      "update accords_bailleur set consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    const page = (await lire(empreinte))!
    expect(page.consultable).toBe(false)
    expect(page.discussion_le).not.toBeNull()
    expect(page.synthese).toBeNull()
  })
})

describe('ce que l agence relit', () => {
  test('rien pour une autre agence, sans second facteur, ou pour un dossier echu', async () => {
    await envoyer()
    const autre = await nouvelleAgence('autre.invalid')
    const etranger = await nouveauMembre(autre, 'x@autre.invalid')
    expect(await liens(dossier, etranger)).toBeNull()
    expect(await liens(randomUUID())).toBeNull()
    expect(await liens(null as unknown as string)).toBeNull()
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect((await db.query('select accords_bailleur_du_dossier($1) r', [dossier])).rows[0]).toEqual(
      { r: null },
    )
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute' where id=$1",
      [dossier],
    )
    expect(await liens()).toBeNull()
  })

  test('un dossier sans lien : l envoi est ouvert, la liste vide', async () => {
    expect(await liens()).toEqual({ envoi: 'ouvert', liens: [] })
  })

  test('une reservation n est pas un lien : elle n apparait pas', async () => {
    await demander()
    expect(await liens()).toEqual({ envoi: 'ouvert', liens: [] })
  })

  test('le lien envoye se relit avec son destinataire masque et son auteur', async () => {
    const { id } = await envoyer()
    const r = (await liens())!
    expect(r.envoi).toBe('ouvert')
    expect(r.liens).toHaveLength(1)
    expect(r.liens[0]).toMatchObject({
      id,
      destinataire: MASQUE,
      langue: 'fr',
      par: 'membre@lilas.invalid',
      etat: 'ouvert',
      ouvert_le: null,
      ouvertures: 0,
      discussion_le: null,
      accepte_le: null,
      a_jour: null,
      retire_le: null,
    })
    expect(r.liens[0]!.envoye_le).not.toBeNull()
    expect(Object.keys(r.liens[0]!).sort()).toEqual(
      [
        'a_jour',
        'accepte_le',
        'destinataire',
        'discussion_le',
        'envoye_le',
        'etat',
        'expire_le',
        'id',
        'langue',
        'ouvert_le',
        'ouvertures',
        'par',
        'retire_le',
      ].sort(),
    )
    // Ni jeton, ni empreinte, ni ce que le bailleur a vu.
    expect(JSON.stringify(r)).not.toMatch(/empreinte|jeton|vu"/)
  })

  test('les liens viennent du plus recent au plus ancien, avec leurs reponses', async () => {
    const premier = await envoyer()
    await vieillir(
      "update accords_bailleur set envoye_le=envoye_le-interval '1 hour',demande_le=demande_le-interval '1 hour' where id=$1",
      [premier.id],
    )
    const second = await envoyer()
    const vue = await afficher(premier.empreinte)
    await repondre(premier.empreinte, 'discussion', vue)
    await repondre(premier.empreinte, 'accepte', vue)
    const r = (await liens())!
    expect(r.liens.map((l) => l.id)).toEqual([second.id, premier.id])
    expect(r.liens[1]).toMatchObject({ ouvertures: 1, a_jour: true, etat: 'ouvert' })
    expect(r.liens[1]!.ouvert_le).not.toBeNull()
    expect(r.liens[1]!.discussion_le).not.toBeNull()
    expect(r.liens[1]!.accepte_le).not.toBeNull()
    expect(r.liens[0]).toMatchObject({ ouvertures: 0, a_jour: null, accepte_le: null })
  })

  test('l agence voit si le dossier a change depuis l accord', async () => {
    const { empreinte } = await envoyer()
    await repondre(empreinte, 'accepte', await afficher(empreinte))
    expect((await liens())!.liens[0]!.a_jour).toBe(true)
    await db.query('update engagements set ratio=2.10 where dossier_id=$1', [dossier])
    await db.query("update dossiers set statut='complet' where id=$1", [dossier])
    expect((await liens())!.liens[0]!.a_jour).toBe(false)
  })

  test('un lien echu, retire, ou d un dossier qui n attend plus de reponse se dit tel', async () => {
    const echu = await envoyer()
    const retire = await envoyer()
    const ouvert = await envoyer()
    await vieillir("update accords_bailleur set expire_le=now()-interval '1 second' where id=$1", [
      echu.id,
    ])
    expect(await retirer(retire.id)).toBe(true)
    const etats = async () => Object.fromEntries((await liens())!.liens.map((l) => [l.id, l.etat]))
    expect(await etats()).toEqual({
      [echu.id]: 'expire',
      [retire.id]: 'retire',
      [ouvert.id]: 'ouvert',
    })
    expect((await liens())!.liens.find((l) => l.id === retire.id)!.retire_le).not.toBeNull()
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
    expect(await etats()).toEqual({
      [echu.id]: 'expire',
      [retire.id]: 'retire',
      [ouvert.id]: 'ferme',
    })
    expect((await liens())!.envoi).toBe('ferme')
  })

  test.each(['refuse', 'signe', 'ouvert'])(
    'pour un dossier %s, l envoi est ferme',
    async (statut) => {
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      expect((await liens())!.envoi).toBe('ferme')
    },
  )

  test('au plafond, l envoi le dit', async () => {
    for (let i = 0; i < 3; i++) await envoyer()
    expect((await liens())!.envoi).toBe('plafond')
  })

  test('l auteur d un lien n est plus nomme quand il a quitte l agence', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    await envoyer(dossier, collegue)
    expect((await liens())!.liens[0]!.par).toBe('collegue@lilas.invalid')
    await db.query('delete from membres_agence where utilisateur_id=$1', [collegue])
    expect((await liens())!.liens[0]!.par).toBeNull()
    // Installe a son compte avec la meme adresse, il n'est pas davantage nomme
    // ici : c'est l'agence du lien qui compte, pas le domaine de l'adresse.
    const ailleurs = await nouvelleAgence('lilas.invalid', 'collegue@lilas.invalid')
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [ailleurs, collegue],
    )
    expect((await liens())!.liens[0]!.par).toBeNull()
  })

  test('l auteur n est nomme que par une adresse confirmee, au domaine de l agence', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    await envoyer(dossier, collegue)
    expect((await liens())!.liens[0]!.par).toBe('collegue@lilas.invalid')
    await db.query('update auth.users set email_confirmed_at=null where id=$1', [collegue])
    expect((await liens())!.liens[0]!.par).toBeNull()
    await db.query(
      "update auth.users set email_confirmed_at=now(),email='collegue@ailleurs.invalid' where id=$1",
      [collegue],
    )
    expect((await liens())!.liens[0]!.par).toBeNull()
    await db.query("update auth.users set email='Collegue@LILAS.invalid' where id=$1", [collegue])
    expect((await liens())!.liens[0]!.par).toBe('Collegue@LILAS.invalid')
  })

  test('les liens d un autre dossier ne s y melent pas', async () => {
    const autre = await nouveauDossier(agence)
    await envoyer(autre)
    expect((await liens())!.liens).toEqual([])
    expect((await liens(autre))!.liens).toHaveLength(1)
  })
})

describe('le retrait', () => {
  test('l agence retire un lien : il ne part plus, ne s ouvre plus, et la trace reste', async () => {
    const { id, empreinte, identifiant } = await envoyer()
    expect(await retirer(id)).toBe(true)
    const ligne = (await accord(id))!
    expect(ligne).toMatchObject({ etat: 'retire', retire_par: membre })
    expect(ligne.retire_le).not.toBeNull()
    const c = (await courriel(identifiant))!
    expect(c.contenu).toBeNull()
    expect(c.annule_le).not.toBeNull()
    expect(await lire(empreinte)).toBeNull()
    expect(await retirer(id)).toBe(false)
  })

  test('un courriel deja parti n est pas touche', async () => {
    const { id, identifiant } = await envoyer()
    await db.query('update courriels_sortants set envoye_le=now(),contenu=null where id=$1', [
      identifiant,
    ])
    expect(await retirer(id)).toBe(true)
    expect((await courriel(identifiant))!.annule_le).toBeNull()
  })

  test('une reponse deja donnee survit au retrait', async () => {
    const { id, empreinte } = await envoyer()
    await repondre(empreinte, 'accepte', await afficher(empreinte))
    expect(await retirer(id)).toBe(true)
    const r = (await liens())!.liens[0]!
    expect(r.etat).toBe('retire')
    expect(r.accepte_le).not.toBeNull()
    expect(r.a_jour).toBe(true)
  })

  test('ni une autre agence, ni une session sans second facteur ne retire', async () => {
    const { id } = await envoyer()
    const autre = await nouvelleAgence('autre.invalid')
    const etranger = await nouveauMembre(autre, 'x@autre.invalid')
    expect(await retirer(id, etranger)).toBe(false)
    expect(await retirer(randomUUID())).toBe(false)
    expect(await retirer(null)).toBe(false)
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect((await db.query('select retirer_accord_bailleur($1) r', [id])).rows[0]).toEqual({
      r: false,
    })
    await redevenirProprietaire(db)
    expect((await accord(id))!.etat).toBe('envoye')
  })

  test('une reservation ne se retire pas, un dossier echu non plus', async () => {
    const r = await demander()
    expect(await retirer(r.id!)).toBe(false)
    expect((await accord(r.id!))!.etat).toBe('reserve')
    const { id } = await envoyer()
    await db.query(
      "update dossiers set cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute' where id=$1",
      [dossier],
    )
    expect(await retirer(id)).toBe(false)
  })

  test('un collegue de la meme agence peut retirer le lien d un autre', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    const { id } = await envoyer()
    expect(await retirer(id, collegue)).toBe(true)
    expect((await accord(id))!.retire_par).toBe(collegue)
  })

  test('un lien reste retirable quand le dossier est signe', async () => {
    const { id } = await envoyer()
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
    expect(await retirer(id)).toBe(true)
  })
})

describe('ce qui ne se reecrit pas', () => {
  async function refuse(sql: string, parametres: unknown[]) {
    await db.exec('savepoint s')
    await expect(db.query(sql, parametres)).rejects.toThrow(/ne se reecrit pas/)
    await db.exec('rollback to savepoint s')
  }

  test('un lien emis ne change ni de dossier, ni d agence, ni de jeton, ni de destinataire', async () => {
    const { id } = await envoyer()
    const autre = await nouveauDossier(agence)
    const ailleurs = await nouvelleAgence('autre.invalid')
    await refuse('update accords_bailleur set dossier_id=$2 where id=$1', [id, autre])
    await refuse('update accords_bailleur set agence_id=$2 where id=$1', [id, ailleurs])
    await refuse('update accords_bailleur set empreinte_jeton=$2 where id=$1', [id, sha('z')])
    await refuse("update accords_bailleur set destinataire='z***@z.invalid' where id=$1", [id])
    await refuse('update accords_bailleur set courriel_id=gen_random_uuid() where id=$1', [id])
    await refuse("update accords_bailleur set envoye_le=now()-interval '1 day' where id=$1", [id])
    await refuse("update accords_bailleur set expire_le=now()+interval '30 days' where id=$1", [id])
    await refuse("update accords_bailleur set langue='en' where id=$1", [id])
    await refuse("update accords_bailleur set demande_le=now()-interval '1 day' where id=$1", [id])
    await refuse('update accords_bailleur set id=gen_random_uuid() where id=$1', [id])
    await refuse(
      "update accords_bailleur set etat='reserve',empreinte_jeton=null,destinataire=null,courriel_id=null,envoye_le=null where id=$1",
      [id],
    )
  })

  test('l auteur d un lien ne se remplace pas, mais s efface avec son compte', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    const { id } = await envoyer(dossier, collegue)
    await refuse('update accords_bailleur set demande_par=$2 where id=$1', [id, membre])
    await retirer(id, collegue)
    await refuse('update accords_bailleur set retire_par=$2 where id=$1', [id, membre])
    await db.query('delete from membres_agence where utilisateur_id=$1', [collegue])
    await db.query('delete from auth.users where id=$1', [collegue])
    expect((await accord(id))!).toMatchObject({
      demande_par: null,
      retire_par: null,
      etat: 'retire',
    })
  })

  test('une ouverture ne se redate pas et un compteur ne recule pas', async () => {
    const { id, empreinte } = await envoyer()
    await ouvrir(empreinte)
    await refuse("update accords_bailleur set ouvert_le=now()-interval '1 day' where id=$1", [id])
    await refuse(
      'update accords_bailleur set ouvertures=0,ouvert_le=null,consultable_jusqu_au=null where id=$1',
      [id],
    )
    // Deux affichages : le compteur seul, que rien d'autre ne retient, ne redescend pas a un.
    await vieillir(
      "update accords_bailleur set consultable_jusqu_au=now()-interval '1 second' where id=$1",
      [id],
    )
    expect(await ouvrir(empreinte)).toBe(true)
    expect((await accord(id))!.ouvertures).toBe(2)
    await refuse('update accords_bailleur set ouvertures=1 where id=$1', [id])
    expect((await accord(id))!.ouvertures).toBe(2)
  })

  test('une reponse ne se redate, ne s efface ni ne change de contenu', async () => {
    const { id, empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'discussion', vue)
    await refuse("update accords_bailleur set discussion_le=now()-interval '1 day' where id=$1", [
      id,
    ])
    await refuse('update accords_bailleur set discussion_le=null where id=$1', [id])
    await repondre(empreinte, 'accepte', vue)
    await refuse("update accords_bailleur set accepte_le=now()-interval '1 day' where id=$1", [id])
    await refuse(
      'update accords_bailleur set accepte_le=null,vu=null,empreinte_vue=null where id=$1',
      [id],
    )
    await refuse("update accords_bailleur set vu='{}'::jsonb where id=$1", [id])
    await refuse('update accords_bailleur set empreinte_vue=$2 where id=$1', [id, sha('z')])
  })

  test('un retrait ne se defait pas, et un lien retire ne recoit plus rien', async () => {
    const { id, empreinte } = await envoyer()
    await ouvrir(empreinte)
    await retirer(id)
    await refuse("update accords_bailleur set etat='envoye',retire_le=null where id=$1", [id])
    await refuse("update accords_bailleur set retire_le=now()-interval '1 day' where id=$1", [id])
    await refuse('update accords_bailleur set ouvertures=ouvertures+1 where id=$1', [id])
    await refuse(
      "update accords_bailleur set consultable_jusqu_au=now()+interval '1 hour' where id=$1",
      [id],
    )
    await refuse('update accords_bailleur set discussion_le=now() where id=$1', [id])
    await refuse(
      "update accords_bailleur set accepte_le=now(),vu='{}'::jsonb,empreinte_vue=$2 where id=$1",
      [id, sha('z')],
    )
  })

  test.each([
    ['une reponse sans ouverture', 'update accords_bailleur set discussion_le=now() where id=$1'],
    [
      'un accord sans ce qui a ete vu',
      'update accords_bailleur set ouvert_le=now(),consultable_jusqu_au=now(),ouvertures=1,accepte_le=now() where id=$1',
    ],
    ['un retrait sans date', "update accords_bailleur set etat='retire' where id=$1"],
    [
      'plus de cinquante affichages',
      'update accords_bailleur set ouvert_le=now(),consultable_jusqu_au=now(),ouvertures=51 where id=$1',
    ],
    [
      'une ouverture sans compteur',
      'update accords_bailleur set ouvert_le=now(),consultable_jusqu_au=now() where id=$1',
    ],
    ['un etat inconnu', "update accords_bailleur set etat='accepte' where id=$1"],
  ])('la table refuse %s', async (_, sql) => {
    const { id } = await envoyer()
    await db.exec('savepoint s')
    await expect(db.query(sql, [id])).rejects.toThrow(/violates check constraint/)
    await db.exec('rollback to savepoint s')
  })

  test('une reservation ne porte ni jeton ni ouverture', async () => {
    const r = await demander()
    for (const sql of [
      `update accords_bailleur set empreinte_jeton='${sha('z')}' where id=$1`,
      'update accords_bailleur set ouvert_le=now(),consultable_jusqu_au=now(),ouvertures=1 where id=$1',
    ]) {
      await db.exec('savepoint s')
      await expect(db.query(sql, [r.id])).rejects.toThrow(/violates check constraint/)
      await db.exec('rollback to savepoint s')
    }
  })
})

describe('ce qui efface les liens', () => {
  test('le dossier efface, ses liens partent et le courriel en file ne part plus', async () => {
    const { identifiant, empreinte } = await envoyer()
    await repondre(empreinte, 'accepte', await afficher(empreinte))
    await db.query('delete from dossiers where id=$1', [dossier])
    expect(await accords()).toEqual([])
    const c = (await courriel(identifiant))!
    expect(c.contenu).toBeNull()
    expect(c.annule_le).not.toBeNull()
    expect(
      (await db.query('select 1 from notifications_statut where dossier_id=$1', [dossier])).rows,
    ).toEqual([])
  })

  test('un courriel deja parti n est pas marque annule par l effacement', async () => {
    const { identifiant } = await envoyer()
    await db.query('update courriels_sortants set envoye_le=now(),contenu=null where id=$1', [
      identifiant,
    ])
    await db.query('delete from dossiers where id=$1', [dossier])
    expect((await courriel(identifiant))!.annule_le).toBeNull()
  })

  test('le dossier change d agence : la nouvelle ne lit rien des liens de la precedente', async () => {
    const { empreinte, identifiant } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'discussion', vue)
    const autre = await nouvelleAgence('autre.invalid')
    const etranger = await nouveauMembre(autre, 'x@autre.invalid')
    await db.query('update dossiers set agence_id=$2,logement_id=null where id=$1', [
      dossier,
      autre,
    ])
    await db.query("update dossiers set statut='complet' where id=$1", [dossier])
    expect(await accords()).toEqual([])
    expect(await notifications()).toEqual([])
    expect((await courriel(identifiant))!.annule_le).not.toBeNull()
    expect(await lire(empreinte)).toBeNull()
    expect(await liens(dossier, etranger)).toEqual({ envoi: 'ouvert', liens: [] })
    // L'historique du dossier, que le garant lit, ne perd rien : la nouvelle
    // agence y lit qu'un lien avait ete envoye et affiche, sans son auteur.
    await devenir(db, 'authenticated', etranger)
    const lignes = (
      await db.query<{ action: string; acteur: string; identite: string | null }>(
        'select action,acteur,identite from journal_du_dossier($1)',
        [dossier],
      )
    ).rows
      .filter((l) => l.action.startsWith('accord_bailleur'))
      .sort((x, y) => x.action.localeCompare(y.action))
    await redevenirProprietaire(db)
    expect(lignes).toEqual([
      { action: 'accord_bailleur_demande', acteur: 'agence', identite: null },
      { action: 'accord_bailleur_ouvert', acteur: 'bailleur', identite: null },
    ])
  })

  async function purger() {
    await devenir(db, 'serveur')
    const r = (await db.query<{ r: number }>('select purger_les_dossiers_expires() r')).rows[0]!.r
    await redevenirProprietaire(db)
    return r
  }

  test('la purge du coffre d un dossier signe garde sa ligne, ni ses liens ni la reponse du bailleur', async () => {
    const accepte = await envoyer()
    await repondre(accepte.empreinte, 'accepte', await afficher(accepte.empreinte))
    // Un second lien, dont le courriel attend encore dans la file.
    const second = await envoyer()
    expect(await notifications()).toEqual([{ statut: 'bailleur_accepte', accord_id: accepte.id }])
    expect((await journal()).map((l) => l.action)).toEqual([
      'accord_bailleur_demande',
      'accord_bailleur_demande',
      'accord_bailleur_ouvert',
    ])
    // Le bail est signe, puis le dossier arrive a son terme : sa ligne reste, pour l'acte.
    await db.query(
      "update dossiers set statut='signe', cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [dossier],
    )
    expect(await accords()).toHaveLength(2)
    expect(await purger()).toBe(1)
    const reste = (
      await db.query<Ligne>('select statut,coffre_purge_le from dossiers where id=$1', [dossier])
    ).rows[0]!
    expect(reste.statut).toBe('signe')
    expect(reste.coffre_purge_le).not.toBeNull()
    // La synthese acceptee nommait le locataire et le garant : elle part avec le coffre.
    expect(await accords()).toEqual([])
    expect(await notifications()).toEqual([])
    expect(await journal()).toEqual([])
    const c = (await courriel(second.identifiant))!
    expect(c.contenu).toBeNull()
    expect(c.annule_le).not.toBeNull()
    expect(await lire(accepte.empreinte)).toBeNull()
    expect(await lire(second.empreinte)).toBeNull()
    // L'agence relit le dossier signe sans plus rien de ses liens.
    expect((await liens())?.liens ?? []).toEqual([])
  })

  test('la purge d un dossier echu qui n est pas signe emporte sa ligne et ses liens', async () => {
    const { empreinte, identifiant } = await envoyer()
    await db.query(
      "update dossiers set cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [dossier],
    )
    expect(await purger()).toBe(1)
    expect((await db.query('select 1 from dossiers where id=$1', [dossier])).rows).toEqual([])
    expect(await accords()).toEqual([])
    expect((await courriel(identifiant))!.annule_le).not.toBeNull()
    expect(await lire(empreinte)).toBeNull()
  })

  test('une autre ecriture sur le dossier ne touche pas aux liens', async () => {
    const { id } = await envoyer()
    await db.query("update dossiers set locataire_nom='Camille Petit' where id=$1", [dossier])
    await db.query("update dossiers set statut='transmis' where id=$1", [dossier])
    expect((await accord(id))!.etat).toBe('envoye')
  })
})

describe('l agence est prevenue', () => {
  type Evenement = {
    dossier: { statut: string; secondaire: boolean; id: string }
    contacts: string[]
  }
  async function aLivrer(leDossier = dossier) {
    await devenir(db, 'serveur')
    const r = (
      await db.query<Evenement>('select dossier,contacts from notifications_a_livrer($1)', [
        leDossier,
      ])
    ).rows
    await redevenirProprietaire(db)
    // Dans la transaction d'un test, toutes les lignes portent la meme heure.
    return r.sort((a, b) => a.dossier.statut.localeCompare(b.dossier.statut))
  }
  async function accepter(leDossier = dossier, qui = membre) {
    const lien = await envoyer(leDossier, qui)
    await repondre(lien.empreinte, 'accepte', await afficher(lien.empreinte))
    return lien
  }

  beforeEach(async () => {
    // Les changements de statut du montage ont programme leurs propres lignes.
    await db.query('delete from notifications_statut')
  })

  test('l accord part aux collaborateurs qui suivent tout', async () => {
    await accepter()
    const r = await aLivrer()
    expect(r).toHaveLength(1)
    expect(r[0]!.dossier).toMatchObject({
      id: dossier,
      statut: 'bailleur_accepte',
      secondaire: false,
    })
    expect(r[0]!.contacts).toEqual(['membre@lilas.invalid'])
  })

  test('la demande d en parler part aussi, tant que l accord ne l a pas suivie', async () => {
    const { empreinte } = await envoyer()
    const vue = await afficher(empreinte)
    await repondre(empreinte, 'discussion', vue)
    expect((await aLivrer()).map((e) => e.dossier.statut)).toEqual(['bailleur_discussion'])
    await repondre(empreinte, 'accepte', vue)
    expect((await aLivrer()).map((e) => e.dossier.statut)).toEqual(['bailleur_accepte', 'obsolete'])
  })

  test('qui a demande le lien est prevenu meme s il ne suit que ses dossiers', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    const tiers = await nouveauMembre(agence, 'tiers@lilas.invalid', 'membre')
    const muet = await nouveauMembre(agence, 'muet@lilas.invalid', 'membre')
    await db.query(
      "insert into preferences_notifications(utilisateur_id,mode) values($1,'mes'),($2,'mes'),($3,'aucun'),($4,'aucun')",
      [collegue, tiers, muet, membre],
    )
    await accepter(dossier, collegue)
    expect((await aLivrer())[0]!.contacts).toEqual(['collegue@lilas.invalid'])
    // Qui suit ce dossier est prevenu aussi ; qui a tout coupe ne l'est pas, meme auteur.
    await db.query('insert into affectations_dossiers(dossier_id,membre_id) values($1,$2)', [
      dossier,
      tiers,
    ])
    expect((await aLivrer())[0]!.contacts.sort()).toEqual([
      'collegue@lilas.invalid',
      'tiers@lilas.invalid',
    ])
    await db.query('delete from notifications_statut')
    await accepter(dossier, muet)
    expect((await aLivrer())[0]!.contacts.sort()).toEqual(['tiers@lilas.invalid'])
  })

  test('le lien demande par un autre ne previent pas qui ne suit que ses dossiers', async () => {
    const collegue = await nouveauMembre(agence, 'collegue@lilas.invalid', 'membre')
    await db.query("insert into preferences_notifications(utilisateur_id,mode) values($1,'mes')", [
      collegue,
    ])
    const autre = await nouveauDossier(agence)
    await envoyer(autre, collegue)
    await accepter(dossier, membre)
    expect((await aLivrer())[0]!.contacts).toEqual(['membre@lilas.invalid'])
  })

  test('pour le dossier d un second garant, l agence est prevenue quand meme', async () => {
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 180000, ratio: 1.8 },
    )
    await db.query('delete from notifications_statut')
    await accepter(second)
    const r = await aLivrer(second)
    expect(r[0]!.dossier).toMatchObject({ statut: 'bailleur_accepte', secondaire: false })
    // Un changement de statut du meme dossier reste annonce par le principal.
    await db.query("update dossiers set statut='transmis' where id=$1", [second])
    const tous = await aLivrer(second)
    expect(tous.map((e) => [e.dossier.statut, e.dossier.secondaire])).toEqual([
      ['bailleur_accepte', false],
      ['transmis', true],
    ])
  })

  test.each(['refuse', 'expire', 'ouvert'])(
    'la reponse ne s annonce plus pour un dossier %s',
    async (statut) => {
      await accepter()
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      const r = (await aLivrer()).filter((e) => e.dossier.statut !== statut)
      expect(r.map((e) => e.dossier.statut)).toEqual(['obsolete'])
    },
  )

  test.each(['transmis', 'signe', 'garant_insuffisant'])(
    'la reponse s annonce encore pour un dossier %s',
    async (statut) => {
      await accepter()
      await db.query('delete from notifications_statut where accord_id is null')
      await db.query('update dossiers set statut=$2 where id=$1', [dossier, statut])
      const r = (await aLivrer()).filter((e) => e.dossier.statut !== statut)
      expect(r.map((e) => e.dossier.statut)).toEqual(['bailleur_accepte'])
    },
  )

  test('un accord donne puis un lien retire : l annonce part quand meme', async () => {
    const { id } = await accepter()
    await retirer(id)
    expect((await aLivrer()).map((e) => e.dossier.statut)).toEqual(['bailleur_accepte'])
  })

  test('la ligne d une reponse ne vaut que pour son lien et son dossier', async () => {
    const { id } = await accepter()
    const autre = await nouveauDossier(agence)
    await db.query('delete from notifications_statut')
    // Une ligne qui designerait le lien d'un autre dossier ne s'annonce pas.
    await db.query(
      "insert into notifications_statut(dossier_id,statut,accord_id) values($1,'bailleur_accepte',$2)",
      [autre, id],
    )
    expect((await aLivrer(autre)).map((e) => e.dossier.statut)).toEqual(['obsolete'])
    // Ni une demande d'en parler que le lien ne porte pas.
    await db.query('delete from notifications_statut')
    await db.query(
      "insert into notifications_statut(dossier_id,statut,accord_id) values($1,'bailleur_discussion',$2)",
      [dossier, id],
    )
    expect((await aLivrer()).map((e) => e.dossier.statut)).toEqual(['obsolete'])
  })

  test('les autres evenements gardent leur regle', async () => {
    await db.query("update dossiers set statut='transmis' where id=$1", [dossier])
    const r = await aLivrer()
    expect(r.map((e) => e.dossier.statut)).toEqual(['transmis'])
    expect(r[0]!.contacts).toEqual(['membre@lilas.invalid'])
    await db.query("update dossiers set statut='refuse' where id=$1", [dossier])
    expect((await aLivrer()).map((e) => e.dossier.statut)).toEqual(['obsolete', 'refuse'])
  })

  test('une agence qui n est plus verifiee n a plus de contact', async () => {
    await accepter()
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    expect((await aLivrer())[0]!.contacts).toEqual([])
  })
})

describe('la synthese partagee', () => {
  async function synthese(leDossier = dossier) {
    await db.exec('set role postgres')
    return (
      await db.query<{ s: Record<string, unknown>; e: string }>(
        'select synthese_du_dossier($1) s, empreinte_synthese(synthese_du_dossier($1)) e',
        [leDossier],
      )
    ).rows[0]!
  }

  test('le groupe de deux garants se lit comme l agence le lit, des deux cotes', async () => {
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 180000, ratio: 1.8 },
    )
    for (const [moi, autre] of [
      [dossier, second],
      [second, dossier],
    ] as const) {
      await devenir(db, 'authenticated', membre)
      const vuParLAgence = (
        await db.query<{ autre_reference: string; ratio_groupe: number }>(
          'select autre_reference, ratio_groupe::float8 ratio_groupe from groupe_du_dossier($1)',
          [moi],
        )
      ).rows[0]!
      await redevenirProprietaire(db)
      const reference = (
        await db.query<{ reference: string }>('select reference from dossiers where id=$1', [autre])
      ).rows[0]!.reference
      expect(vuParLAgence).toEqual({ autre_reference: reference, ratio_groupe: 5 })
      expect((await synthese(moi)).s.groupe).toEqual({ reference, ratio: 5 })
    }
  })

  test('le ratio du groupe attend les deux revenus, et un dossier seul n a pas de groupe', async () => {
    expect((await synthese()).s.groupe).toBeNull()
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      null,
    )
    expect(((await synthese()).s.groupe as { ratio: number | null }).ratio).toBeNull()
    expect(((await synthese(second)).s.groupe as { ratio: number | null }).ratio).toBeNull()
  })

  test('le dossier lie d une autre agence, ou echu, n entre pas dans le groupe', async () => {
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 180000, ratio: 1.8 },
    )
    expect((await synthese()).s.groupe).not.toBeNull()
    await db.exec('reset role')
    const ailleurs = await nouvelleAgence('autre.invalid')
    await db.query('update dossiers set agence_id=$2 where id=$1', [second, ailleurs])
    expect((await synthese()).s.groupe).toBeNull()
    await db.exec('reset role')
    await db.query('update dossiers set agence_id=$2 where id=$1', [second, agence])
    expect((await synthese()).s.groupe).not.toBeNull()
    await db.exec('reset role')
    await db.query(
      "update dossiers set cree_le=now()-interval '2 days',expire_le=now()-interval '1 minute' where id=$1",
      [second],
    )
    expect((await synthese()).s.groupe).toBeNull()
  })

  test('le groupe ne rend jamais un revenu, seulement un ratio borne', async () => {
    await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 99999999999, ratio: 999.99 },
    )
    const s = (await synthese()).s
    expect((s.groupe as { ratio: number }).ratio).toBe(999.99)
    expect(JSON.stringify(s)).not.toContain('99999999999')
  })

  test('un dossier inconnu n a pas de synthese', async () => {
    expect((await synthese(randomUUID())).s).toBeNull()
  })

  test('une piece ecartee par un remplacement ne figure pas, comme dans le PDF', async () => {
    const avis = await piece(dossier, 'avis_imposition')
    await piece(dossier, 'bulletin_paie')
    await db.query(
      "insert into complements_documentaires(dossier_id,piece_initiale,pieces_ecartees,nature,motif,demande_par) values($1,$2,array[$2::uuid],'avis_imposition','illisible',$3)",
      [dossier, avis, membre],
    )
    expect(((await synthese()).s.pieces as { type: string }[]).map((p) => p.type)).toEqual([
      'bulletin_paie',
    ])
  })

  /** Un acte de cautionnement de ce dossier, a l'etape et dans l'environnement voulus. */
  async function acte(
    etape: string,
    o: { environnement?: string; ilYA?: string; agence?: string; dossier?: string } = {},
  ) {
    const id = randomUUID()
    await db.exec('reset role')
    await db.query(
      `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte,cree_le)
       values($1,$2,$2,$3,$4,now()-$5::interval)`,
      [id, o.dossier ?? dossier, o.environnement ?? 'production', sha(id), o.ilYA ?? '0 seconds'],
    )
    await db.query(
      `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,etape,expire_signature,conserver_jusqu_au)
       values($1,$2,'recette',1,$3,$4,$5,now()+interval '1 day',now()+interval '1 year')`,
      [id, o.agence ?? agence, Buffer.alloc(64, 1), Buffer.alloc(40, 2), etape],
    )
    return id
  }

  test('sans acte, la synthese n en annonce aucun', async () => {
    expect((await synthese()).s.acte).toBeNull()
  })

  test('l acte de production se lit a son etape', async () => {
    await acte('a_valider')
    expect((await synthese()).s.acte).toBe('a_valider')
  })

  test('un acte d essai ne dit rien au bailleur', async () => {
    await acte('en_cours', { environnement: 'sandbox' })
    expect((await synthese()).s.acte).toBeNull()
    await acte('preparation', { ilYA: '1 hour' })
    expect((await synthese()).s.acte).toBe('preparation')
  })

  test('un acte refuse s efface devant celui qui l a precede', async () => {
    await acte('refuse')
    expect((await synthese()).s.acte).toBeNull()
    await acte('en_cours', { ilYA: '2 hours' })
    expect((await synthese()).s.acte).toBe('en_cours')
  })

  test('le plus recent des actes l emporte, sauf sur l acte archive', async () => {
    await acte('en_cours', { ilYA: '2 hours' })
    await acte('preparation', { ilYA: '1 hour' })
    expect((await synthese()).s.acte).toBe('preparation')
    await acte('archive', { ilYA: '3 hours' })
    expect((await synthese()).s.acte).toBe('archive')
  })

  test('l acte d un autre dossier de l agence ne se lit pas ici', async () => {
    await db.exec('reset role')
    const voisin = await nouveauDossier(agence, { email_locataire: 'voisin@example.invalid' })
    await acte('en_cours', { dossier: voisin })
    expect((await synthese()).s.acte).toBeNull()
    expect((await synthese(voisin)).s.acte).toBe('en_cours')
  })

  test('l acte qu une autre agence aurait prepare sur ce dossier ne compte pas', async () => {
    await db.exec('reset role')
    const ailleurs = await nouvelleAgence('autre.invalid')
    await acte('en_cours', { agence: ailleurs })
    expect((await synthese()).s.acte).toBeNull()
  })

  test('chaque element de la decision change l empreinte, et rien d autre', async () => {
    const engagement = {
      garant: 'Dominique Durand',
      couvre: 'loyer_charges',
      plafond_cents: 3600000,
      jusqu_au: '2029-12-31',
      solidaire: true,
      mention_le: null as string | null,
      ratio: 3.2,
      calcule_le: '2026-12-01T10:00:00+00:00',
    }
    const depart = {
      reference: 'CL-1',
      statut: 'complet',
      demonstration: false,
      locataire: 'Camille Durand',
      loyer_cents: 100000,
      logement: 'T2 rue des Lilas',
      agence: 'Agence des Lilas',
      seuil: 2.85,
      engagement,
      groupe: { reference: 'CL-2', ratio: 5 } as { reference: string; ratio: number } | null,
      pieces: [] as unknown[],
      acte: null as string | null,
    }
    await db.exec('set role postgres')
    const empreinte = async (s: unknown) =>
      (await db.query<{ e: string }>('select empreinte_synthese($1::jsonb) e', [JSON.stringify(s)]))
        .rows[0]!.e
    const reference = await empreinte(depart)
    const decisifs: Record<string, unknown> = {
      reference: { ...depart, reference: 'CL-9' },
      locataire: { ...depart, locataire: 'Camille Martin' },
      // Un centime : le ratio n'en bouge pas, l'accord porte pourtant sur un autre loyer.
      loyer: { ...depart, loyer_cents: 100001 },
      logement: { ...depart, logement: 'T3 rue des Lilas' },
      agence: { ...depart, agence: 'Agence des Tilleuls' },
      seuil: { ...depart, seuil: 3 },
      garant: { ...depart, engagement: { ...engagement, garant: 'Dominique Martin' } },
      couvre: { ...depart, engagement: { ...engagement, couvre: 'loyer' } },
      plafond: { ...depart, engagement: { ...engagement, plafond_cents: null } },
      duree: { ...depart, engagement: { ...engagement, jusqu_au: null } },
      solidaire: { ...depart, engagement: { ...engagement, solidaire: false } },
      ratio: { ...depart, engagement: { ...engagement, ratio: 3.19 } },
      'ratio du groupe': { ...depart, groupe: { reference: 'CL-2', ratio: 4.99 } },
      'second garant': { ...depart, groupe: null },
      'sans engagement': { ...depart, engagement: null },
    }
    const vues = new Map([[reference, 'depart']])
    for (const [nom, variante] of Object.entries(decisifs)) {
      const e = await empreinte(variante)
      expect(vues.get(e), nom).toBeUndefined()
      vues.set(e, nom)
    }
    const indifferents: Record<string, unknown> = {
      statut: { ...depart, statut: 'transmis' },
      demonstration: { ...depart, demonstration: true },
      pieces: { ...depart, pieces: [{ type: 'bulletin_paie', documents: 3 }] },
      acte: { ...depart, acte: 'en_cours' },
      mention: {
        ...depart,
        engagement: { ...engagement, mention_le: '2026-12-02T10:00:00+00:00' },
      },
      'date du calcul': {
        ...depart,
        engagement: { ...engagement, calcule_le: '2026-12-03T10:00:00+00:00' },
      },
    }
    for (const [nom, variante] of Object.entries(indifferents))
      expect(await empreinte(variante), nom).toBe(reference)
  })

  test('l empreinte ne depend que de ce sur quoi le bailleur se decide', async () => {
    const depart = (await synthese()).e
    expect(depart).toMatch(/^[0-9a-f]{64}$/)
    await db.exec('reset role')
    await piece(dossier, 'bulletin_paie')
    await db.query("update dossiers set statut='transmis' where id=$1", [dossier])
    expect((await synthese()).e).toBe(depart)
    await db.exec('reset role')
    await db.query("update agences set nom='Agence des Lilas' where id=$1", [agence])
    expect((await synthese()).e).not.toBe(depart)
  })

  test('deux garants : le ratio du groupe fait partie de l empreinte', async () => {
    const second = await nouveauDossier(
      agence,
      { dossier_principal: dossier, email_garant: 'second@example.invalid' },
      { prenom: 'Alex', nom: 'Martin', revenu: 180000, ratio: 1.8 },
    )
    const depart = (await synthese()).e
    await db.exec('reset role')
    await db.query('update engagements set revenu_net_mensuel_cents=200000 where dossier_id=$1', [
      second,
    ])
    expect((await synthese()).e).not.toBe(depart)
  })
})

describe('le journal', () => {
  test('le garant lit l envoi et l affichage, avec qui a envoye et sans identite pour le bailleur', async () => {
    const { empreinte } = await envoyer()
    await ouvrir(empreinte)
    await devenirPorteur(db, dossier, 'garant')
    const lignes = (
      await db.query<{ action: string; acteur: string; identite: string | null }>(
        'select action,acteur,identite from journal_du_dossier($1)',
        [dossier],
      )
    ).rows
      .filter((l) => l.action.startsWith('accord_bailleur'))
      .sort((a, b) => a.action.localeCompare(b.action))
    expect(lignes).toEqual([
      { action: 'accord_bailleur_demande', acteur: 'agence', identite: 'membre@lilas.invalid' },
      { action: 'accord_bailleur_ouvert', acteur: 'bailleur', identite: null },
    ])
  })

  test('les listes du journal gardent leurs valeurs et recoivent les nouvelles', async () => {
    const definitions = Object.fromEntries(
      (
        await db.query<{ conname: string; d: string }>(
          "select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.journal_acces'::regclass and contype='c'",
        )
      ).rows.map((l) => [l.conname, l.d]),
    )
    const lues = (contrainte: string) =>
      [...definitions[contrainte]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!)
    const acteurs = lues('journal_acces_acteur_check')
    const actions = lues('journal_acces_action_check')
    // Les listes se lisent, elles ne se comptent pas : les migrations suivantes
    // y ajoutent leurs valeurs, et un compte fige les ferait toutes echouer ici.
    expect(acteurs).toEqual(expect.arrayContaining(['agence', 'garant', 'locataire', 'bailleur']))
    expect(actions).toEqual(
      expect.arrayContaining([
        'dossier_consulte',
        'piece_deposee',
        'piece_retiree',
        'piece_ouverte',
        'dossier_transmis',
        'complement_demande',
        'complement_fourni',
        'complement_valide',
        'complement_refuse',
        'ocr_demande',
        'relances_reprises',
        'loyer_corrige',
        'dossier_refuse',
        'lecture_ia_garant',
        'synthese_bailleur',
        'code_2ddoc_verifie',
        'comparaison_revenus',
        'accord_bailleur_demande',
        'accord_bailleur_ouvert',
      ]),
    )
    expect(new Set(acteurs).size).toBe(acteurs.length)
    expect(new Set(actions).size).toBe(actions.length)
  })

  test('une ligne du bailleur ne porte jamais d identite', async () => {
    await db.exec('savepoint s')
    await expect(
      db.query(
        "insert into journal_acces(dossier_id,acteur,acteur_id,action) values($1,'bailleur',$2,'accord_bailleur_ouvert')",
        [dossier, membre],
      ),
    ).rejects.toThrow(/identite_seulement_pour_une_agence/)
    await db.exec('rollback to savepoint s')
    await db.exec('savepoint s')
    await expect(
      db.query(
        "insert into journal_acces(dossier_id,acteur,action) values($1,'proprietaire','accord_bailleur_ouvert')",
        [dossier],
      ),
    ).rejects.toThrow(/journal_acces_acteur_check/)
    await db.exec('rollback to savepoint s')
  })

  test('le journal reste en ecriture seule', async () => {
    const { empreinte } = await envoyer()
    await ouvrir(empreinte)
    await devenir(db, 'authenticated', membre)
    for (const requete of [
      "delete from journal_acces where action='accord_bailleur_ouvert'",
      "update journal_acces set acteur='agence' where action='accord_bailleur_ouvert'",
    ]) {
      await db.exec('savepoint s')
      await expect(db.query(requete)).rejects.toThrow()
      await db.exec('rollback to savepoint s')
    }
  })
})
