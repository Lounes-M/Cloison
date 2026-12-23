import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { empreinteRefus, requeteRefus } from '../scripts/empreinte-refus-invitation.mjs'
import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire, refus } from './base'

/**
 * L'invitation d'une agence par un locataire (0114), eprouvee dans la base.
 *
 * Ce qui compte, dans l'ordre : rien du dossier ne rejoint une agence avant
 * sa verification, et seule l'agence que le locataire a designee le recoit ;
 * la base ne garde ni ne recoit l'adresse a laquelle le courriel part ; une
 * invitation ne fait partir qu'un courriel, et les plafonds tiennent ; le
 * rattachement se fait dans la transaction qui verifie l'agence, quel que soit
 * le chemin ; un refus est definitif ; la mesure et la console ne designent
 * personne.
 */

let db: PGlite
let exploitant: string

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
const TABLES = ['invitations_agence', 'courriels_invitation', 'oppositions_invitation']
const CHIFFRE = Buffer.alloc(90, 5).toString('base64')
/** Une empreinte plausible : soixante-quatre chiffres hexadecimaux. */
const empreinte = (n: number) => n.toString(16).padStart(64, '0')

async function rpc<T = unknown>(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (await db.query<{ r: T }>(`select public.${nom}(${noms}) r`, Object.values(args))).rows[0]!
    .r
}

type Colonnes = Record<string, string | number | boolean | null>

/** Un dossier ouvert par son locataire : reel, sans agence. */
async function dossierLibre(colonnes: Colonnes = {}) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const noms = Object.keys(colonnes)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,'locataire@example.invalid'${noms.map((_, i) => `,$${i + 2}`).join('')})`,
    [id, ...Object.values(colonnes)],
  )
  return id
}

/** Une agence a domaine propre, dans l'etat voulu. */
async function agenceADomaine(domaine: string, statut: 'decouverte' | 'verifiee' = 'decouverte') {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le)
     values($1,$2,$3,'123456789','CPI recette',$4,
            case when $4='verifiee' then now() end,now())`,
    [id, `Agence ${domaine}`, domaine, statut],
  )
  return id
}

/** Une agence independante : une adresse grand public, et elle seule. */
async function agenceIndependante(
  adresse: string,
  statut: 'decouverte' | 'verifiee' = 'decouverte',
) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,adresse_independante,siren,carte_pro,statut,
                         verifiee_le,controle_renforce_le,activation_demandee_le)
     values($1,$2,split_part($3,'@',2),$3,'123456789','CPI recette',$4,
            case when $4='verifiee' then now() end,
            case when $4='verifiee' then now() end,now())`,
    [id, `Independante ${adresse}`, adresse, statut],
  )
  return id
}

async function verifier(agence: string) {
  await redevenirProprietaire(db)
  await db.query(
    `update agences set statut='verifiee', verifiee_le=now(),
       controle_renforce_le=case when adresse_independante is null then null else now() end
     where id=$1`,
    [agence],
  )
}

type Invitation = { etat: string; cle?: string; code?: string; agence?: string } & {
  creee_le?: string
  courriel_le?: string | null
}
const inviter = async (dossier: string, designation: unknown) => {
  await devenirPorteur(db, dossier, 'locataire')
  return rpc<Invitation>('inviter_mon_agence', { la_designation: designation })
}
const refusInvitation = async (dossier: string, designation: string, partie = 'locataire') => {
  await devenirPorteur(db, dossier, partie)
  return echec(() => db.query('select public.inviter_mon_agence($1)', [designation]))
}
const retirer = async (dossier: string) => {
  await devenirPorteur(db, dossier, 'locataire')
  return rpc<boolean>('retirer_mon_invitation')
}
const monInvitation = async (dossier: string) => {
  await devenirPorteur(db, dossier, 'locataire')
  return rpc<{ cle: string; code: string; creee_le: string; courriel_le: string | null } | null>(
    'mon_invitation',
  )
}

type Ligne = { cle: string; code: string; courriel_le: Date | null }
async function invitation(dossier: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<Ligne>(
      'select cle,code,courriel_le from invitations_agence where dossier_id=$1',
      [dossier],
    )
  ).rows[0]
}
type Dossier = { agence_id: string | null; rattache_par_locataire: boolean; statut: string }
async function etat(dossier: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<Dossier>(
      'select agence_id,rattache_par_locataire,statut from dossiers where id=$1',
      [dossier],
    )
  ).rows[0]!
}
async function notifications(dossier: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ statut: string }>(
      'select statut from notifications_statut where dossier_id=$1 order by statut',
      [dossier],
    )
  ).rows.map((r) => r.statut)
}
async function etapes(dossier: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ etape: string; detail: string | null }>(
      `select j.etape,j.detail from journal_parcours j
         join parcours_dossiers p on p.parcours=j.parcours
        where p.dossier_id=$1 order by j.id`,
      [dossier],
    )
  ).rows
}

type Envoi = {
  identifiant?: string
  chiffre?: unknown
  dossier: string
  cle: unknown
  adresse?: unknown
  domaine?: unknown
  opposition?: unknown
}
const DEFAUT = { adresse: empreinte(1), domaine: empreinte(2), opposition: empreinte(3) }
const arguments_ = (e: Envoi) => ({
  identifiant: e.identifiant ?? randomUUID(),
  chiffre: e.chiffre === undefined ? CHIFFRE : e.chiffre,
  le_dossier: e.dossier,
  la_cle: e.cle,
  l_adresse: e.adresse === undefined ? DEFAUT.adresse : e.adresse,
  le_domaine: e.domaine === undefined ? DEFAUT.domaine : e.domaine,
  l_opposition: e.opposition === undefined ? DEFAUT.opposition : e.opposition,
})
async function mettreEnFile(e: Envoi) {
  await devenir(db, 'serveur')
  return rpc<string>('mettre_invitation_en_file', arguments_(e))
}
async function compter(table: string, condition = 'true') {
  await redevenirProprietaire(db)
  return (await db.query<{ n: number }>(`select count(*)::int n from ${table} where ${condition}`))
    .rows[0]!.n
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

/** Une requete qui doit echouer, sans condamner la transaction du test. */
async function echec(prepare: () => Promise<unknown>) {
  await db.exec('savepoint essai')
  try {
    await prepare()
  } catch (erreur) {
    return erreur instanceof Error ? erreur.message : String(erreur)
  } finally {
    await db.exec('rollback to savepoint essai')
  }
  throw new Error('Cette requete aurait du etre refusee.')
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  exploitant = randomUUID()
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'exploitant@cloison.invalid',now())",
    [exploitant],
  )
  await db.query('insert into exploitants(utilisateur_id) values($1)', [exploitant])
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('les droits', () => {
  test('aucun role ne lit ni n ecrit les trois tables', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    for (const role of ROLES)
      for (const table of TABLES) {
        expect(await refusSous(role, `select * from public.${table}`)).toMatch(/permission denied/)
        expect(await refusSous(role, `delete from public.${table}`)).toMatch(/permission denied/)
        expect(
          await refusSous(role, `insert into public.${table} default values`),
          `${role} ${table}`,
        ).toMatch(/permission denied/)
      }
  })

  test('chaque fonction n est ouverte qu a son role', async () => {
    await redevenirProprietaire(db)
    const attendu: Record<string, string[]> = {
      'public.inviter_mon_agence(text)': ['porteur_lien'],
      'public.retirer_mon_invitation()': ['porteur_lien'],
      'public.mon_invitation()': ['porteur_lien'],
      'public.mettre_invitation_en_file(uuid,text,uuid,text,text,text,text)': ['serveur'],
      'public.invitation_par_code(uuid)': ['serveur'],
      'public.signaler_bailleur_particulier(uuid)': ['serveur'],
      'public.opposer_invitation(text)': ['serveur'],
      'public.exploitation_invitations()': ['authenticated'],
      'public.cle_d_invitation(text)': [],
      'public.agence_de_la_cle(text)': [],
      'public.dossier_invitable(uuid)': [],
      'public.verrouiller_invitations(text)': [],
      'public.rattacher_dossiers_invites(uuid)': [],
      'public.honorer_invitations()': [],
      'public.nettoyer_invitation()': [],
      'public.suivre_parcours_invitation()': [],
      'public.pilote_regroupements(integer)': [],
      // Remplacees sans que leurs droits bougent : ceux d'avant la 0114.
      'public.notifications_a_livrer(uuid)': ['serveur', 'service_role'],
      'public.consommer_debit(text,text)': ['serveur', 'service_role'],
      'public.purger_les_dossiers_expires()': ['serveur', 'service_role'],
      'public.exploitation_synthese()': ['authenticated'],
      'public.suivre_parcours_dossier()': [],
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
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[])
        order by c.relname`,
      [TABLES],
    )
    expect(rows).toEqual([
      { relname: 'courriels_invitation', rls: true, politiques: 0 },
      { relname: 'invitations_agence', rls: true, politiques: 0 },
      { relname: 'oppositions_invitation', rls: true, politiques: 0 },
    ])
  })

  test('seul le locataire du dossier invite, retire et lit', async () => {
    const d = await dossierLibre({ email_garant: 'garant@example.invalid' })
    expect(await refusInvitation(d, 'logis.invalid', 'garant')).toMatch(/Acces refuse/)
    await inviter(d, 'logis.invalid')
    await devenirPorteur(db, d, 'garant')
    expect(await echec(() => db.query('select public.retirer_mon_invitation()'))).toMatch(
      /Acces refuse/,
    )
    expect(await rpc('mon_invitation')).toBeNull()
    expect(await invitation(d)).toMatchObject({ cle: 'logis.invalid' })
    // Le locataire d'un autre dossier ne lit pas celle-ci.
    const autre = await dossierLibre()
    expect(await monInvitation(autre)).toBeNull()
    expect(await retirer(autre)).toBe(false)
    expect(await invitation(d)).toBeDefined()
  })
})

describe('ce qui designe une agence', () => {
  const cle = async (saisie: string | null) => {
    await redevenirProprietaire(db)
    return (await db.query<{ c: string | null }>('select public.cle_d_invitation($1) c', [saisie]))
      .rows[0]!.c
  }

  test('un domaine propre se designe par lui-meme, une adresse par son domaine', async () => {
    expect(await cle('logis.invalid')).toBe('logis.invalid')
    expect(await cle('  Logis.INVALID ')).toBe('logis.invalid')
    expect(await cle('Marie.Durand@Logis.invalid')).toBe('logis.invalid')
    expect(await cle('contact@agence-lyon3.fr')).toBe('agence-lyon3.fr')
  })

  test('chez un fournisseur grand public, l adresse entiere et rien d autre', async () => {
    expect(await cle(' Anne.Immo@Gmail.com ')).toBe('anne.immo@gmail.com')
    expect(await cle('gmail.com')).toBeNull()
    expect(await cle('orange.fr')).toBeNull()
  })

  test('une saisie qui ne designe rien ne rend rien', async () => {
    for (const saisie of [
      null,
      '',
      'abc',
      'logis',
      '@logis.invalid',
      'a@b',
      'deux mots.fr',
      'a@b@c.fr',
      'logis.invalid/chemin',
      `${'a'.repeat(180)}.fr`,
    ])
      expect(await cle(saisie), String(saisie)).toBeNull()
  })

  test('une agence se retrouve par sa cle, jamais par le domaine d un fournisseur', async () => {
    const propre = await agenceADomaine('logis.invalid')
    const anne = await agenceIndependante('anne.immo@gmail.com')
    await agenceIndependante('paul.immo@gmail.com')
    await redevenirProprietaire(db)
    const de = async (c: string) =>
      (await db.query<{ a: string | null }>('select public.agence_de_la_cle($1) a', [c])).rows[0]!.a
    expect(await de('logis.invalid')).toBe(propre)
    expect(await de('anne.immo@gmail.com')).toBe(anne)
    expect(await de('gmail.com')).toBeNull()
    expect(await de('inconnue.invalid')).toBeNull()
    expect(await de('claire.immo@gmail.com')).toBeNull()
  })
})

describe('le locataire invite', () => {
  test('une agence inconnue : l invitation nait, sans courriel, avec son code', async () => {
    const d = await dossierLibre()
    const r = await inviter(d, ' Contact@Logis.invalid ')
    expect(r).toMatchObject({ etat: 'invitee', cle: 'logis.invalid', courriel_le: null })
    expect(r.code).toMatch(UUID)
    expect(await invitation(d)).toMatchObject({ cle: 'logis.invalid', code: r.code })
    expect(await monInvitation(d)).toMatchObject({
      cle: 'logis.invalid',
      code: r.code,
      courriel_le: null,
    })
    // Rien n'a bouge sur le dossier : il n'a toujours pas d'agence.
    expect(await etat(d)).toEqual({
      agence_id: null,
      rattache_par_locataire: false,
      statut: 'ouvert',
    })
    expect(await notifications(d)).toEqual([])
  })

  test('la meme designation rend la meme invitation, une autre la remplace', async () => {
    const d = await dossierLibre()
    const premiere = await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query('update invitations_agence set courriel_le=now() where dossier_id=$1', [d])
    const encore = await inviter(d, 'accueil@logis.invalid')
    expect(encore.code).toBe(premiere.code)
    expect(encore.courriel_le).not.toBeNull()
    const autre = await inviter(d, 'autre.invalid')
    expect(autre).toMatchObject({ etat: 'invitee', cle: 'autre.invalid', courriel_le: null })
    expect(autre.code).not.toBe(premiere.code)
    expect(await compter('invitations_agence')).toBe(1)
  })

  test('une agence inscrite mais pas verifiee est invitee comme une inconnue', async () => {
    await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    expect(await inviter(d, 'logis.invalid')).toMatchObject({ etat: 'invitee' })
    expect((await etat(d)).agence_id).toBeNull()
  })

  test('une agence deja verifiee recoit le dossier tout de suite', async () => {
    const agence = await agenceADomaine('logis.invalid', 'verifiee')
    const d = await dossierLibre()
    // Une invitation vers une autre agence attendait : elle tombe.
    await inviter(d, 'autre.invalid')
    const r = await inviter(d, 'marie@logis.invalid')
    expect(r).toEqual({ etat: 'rattache', agence: 'Agence logis.invalid' })
    expect(await etat(d)).toMatchObject({ agence_id: agence, rattache_par_locataire: true })
    expect(await invitation(d)).toBeUndefined()
    // Le rattachement immediat est celui du locataire : l'agence est prevenue,
    // lui n'a pas a l'etre.
    expect(await notifications(d)).toEqual(['rattache'])
    expect(await etapes(d)).toContainEqual({ etape: 'rattache', detail: 'domaine' })
  })

  test('une agence independante se designe par son adresse entiere', async () => {
    const anne = await agenceIndependante('anne.immo@gmail.com', 'verifiee')
    const d = await dossierLibre()
    expect(await inviter(d, 'paul.immo@gmail.com')).toMatchObject({
      etat: 'invitee',
      cle: 'paul.immo@gmail.com',
    })
    expect(await inviter(d, 'Anne.Immo@gmail.com')).toMatchObject({ etat: 'rattache' })
    expect((await etat(d)).agence_id).toBe(anne)
  })

  test('une designation illisible est refusee, sans rien ecrire', async () => {
    const d = await dossierLibre()
    for (const saisie of ['gmail.com', 'logis', 'a@b'])
      expect(await refusInvitation(d, saisie), saisie).toMatch(/Agence a designer/)
    expect(await compter('invitations_agence')).toBe(0)
  })

  test('un dossier qui ne peut pas rejoindre une agence ne peut pas en inviter', async () => {
    const agence = await agenceADomaine('prise.invalid', 'verifiee')
    const cas: Colonnes[] = [
      { agence_id: agence },
      { demonstration: true },
      { statut: 'refuse' },
      { statut: 'transmis' },
      { statut: 'signe' },
      { statut: 'expire' },
    ]
    for (const colonnes of cas) {
      const d = await dossierLibre(colonnes)
      expect(await refusInvitation(d, 'logis.invalid'), JSON.stringify(colonnes)).toMatch(
        /Invitation indisponible/,
      )
    }
    expect(await compter('invitations_agence')).toBe(0)
  })

  test('le dossier d un second garant suit son principal : il n invite ni ne rejoint', async () => {
    // Il n'a pas de lien de locataire (0067) : la regle se lit dans la base.
    const principal = await dossierLibre()
    const second = await dossierLibre({ dossier_principal: principal })
    await redevenirProprietaire(db)
    const invitable = async (d: string) =>
      (await db.query<{ ok: boolean }>('select public.dossier_invitable($1) ok', [d])).rows[0]!.ok
    expect(await invitable(principal)).toBe(true)
    expect(await invitable(second)).toBe(false)
    expect(await invitable(randomUUID())).toBe(false)
    // Meme ecrite de force, son invitation n'est pas honoree.
    await db.query("insert into invitations_agence(dossier_id,cle) values($1,'logis.invalid')", [
      second,
    ])
    await verifier(await agenceADomaine('logis.invalid'))
    expect((await etat(second)).agence_id).toBeNull()
    expect(await invitation(second)).toBeUndefined()
  })

  test('un dossier ouvert a tout stade de depot peut inviter', async () => {
    for (const statut of ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant']) {
      const d = await dossierLibre({ statut })
      expect(await inviter(d, 'logis.invalid'), statut).toMatchObject({ etat: 'invitee' })
    }
  })

  test('le locataire retire son invitation : le code ne mene plus nulle part', async () => {
    const d = await dossierLibre()
    const { code } = await inviter(d, 'logis.invalid')
    expect(await retirer(d)).toBe(true)
    expect(await retirer(d)).toBe(false)
    expect(await monInvitation(d)).toBeNull()
    await devenir(db, 'serveur')
    expect(await rpc('invitation_par_code', { le_code: code })).toBeNull()
    // L'agence verifiee ensuite ne recoit rien.
    const agence = await agenceADomaine('logis.invalid')
    await verifier(agence)
    expect((await etat(d)).agence_id).toBeNull()
  })
})

describe('l agence verifiee recoit les dossiers qui l attendaient', () => {
  test('la verification rattache, previent le locataire et l agence, et le mesure', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await verifier(agence)
    expect(await etat(d)).toMatchObject({ agence_id: agence, rattache_par_locataire: true })
    expect(await invitation(d)).toBeUndefined()
    expect(await notifications(d)).toEqual(['agence_rejointe', 'rattache'])
    expect(await etapes(d)).toEqual([
      { etape: 'cree', detail: 'locataire' },
      { etape: 'agence_invitee', detail: null },
      { etape: 'rattache', detail: 'invitation' },
    ])
  })

  test('par la console : meme transaction que la decision de l exploitant', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await devenir(db, 'authenticated', exploitant)
    expect(
      await rpc('exploitation_decider_agence', {
        l_agence: agence,
        le_geste: 'verifier',
        statut_attendu: 'decouverte',
      }),
    ).toBe('verifiee')
    expect((await etat(d)).agence_id).toBe(agence)
  })

  test('une agence nee verifiee honore aussi ses invitations', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    const agence = await agenceADomaine('logis.invalid', 'verifiee')
    expect((await etat(d)).agence_id).toBe(agence)
  })

  test('appelee pour une agence qui n est pas verifiee, la fonction ne rattache rien', async () => {
    // Les declencheurs ne l'appellent que pour une agence verifiee. La
    // fonction le reverifie : elle ne depend pas de qui l'appelle.
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    expect(await rpc('rattacher_dossiers_invites', { l_agence: agence })).toBe(0)
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    expect(await rpc('rattacher_dossiers_invites', { l_agence: agence })).toBe(0)
    expect(await rpc('rattacher_dossiers_invites', { l_agence: randomUUID() })).toBe(0)
    expect((await etat(d)).agence_id).toBeNull()
    expect(await invitation(d)).toBeDefined()
  })

  test('le retablissement apres une suspension les honore', async () => {
    const agence = await agenceADomaine('logis.invalid', 'verifiee')
    await redevenirProprietaire(db)
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    const d = await dossierLibre()
    expect(await inviter(d, 'logis.invalid')).toMatchObject({ etat: 'invitee' })
    await devenir(db, 'authenticated', exploitant)
    expect(
      await rpc('exploitation_decider_agence', {
        l_agence: agence,
        le_geste: 'retablir',
        statut_attendu: 'suspendue',
      }),
    ).toBe('verifiee')
    expect((await etat(d)).agence_id).toBe(agence)
  })

  test('une modification qui ne verifie pas ne rattache rien', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query("update agences set nom='Autre nom' where id=$1", [agence])
    await db.query("update agences set statut='suspendue' where id=$1", [agence])
    expect((await etat(d)).agence_id).toBeNull()
    expect(await invitation(d)).toBeDefined()
    // Une agence deja verifiee qu'on retouche ne rejoue rien non plus.
    await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [agence])
    const apres = await dossierLibre()
    await redevenirProprietaire(db)
    await db.query("insert into invitations_agence(dossier_id,cle) values($1,'logis.invalid')", [
      apres,
    ])
    await db.query("update agences set nom='Encore un nom' where id=$1", [agence])
    expect((await etat(apres)).agence_id).toBeNull()
  })

  test('une agence verifiee dont le domaine est corrige recoit ceux qui attendaient ce domaine', async () => {
    const agence = await agenceADomaine('ancien.invalid', 'verifiee')
    const d = await dossierLibre()
    expect(await inviter(d, 'logis.invalid')).toMatchObject({ etat: 'invitee' })
    await redevenirProprietaire(db)
    await db.query("update agences set domaine='logis.invalid' where id=$1", [agence])
    expect(await etat(d)).toMatchObject({ agence_id: agence, rattache_par_locataire: true })
    expect(await invitation(d)).toBeUndefined()
    expect(await notifications(d)).toEqual(['agence_rejointe', 'rattache'])
  })

  test('seule l agence designee recoit le dossier', async () => {
    const d1 = await dossierLibre()
    const d2 = await dossierLibre()
    const d3 = await dossierLibre()
    await inviter(d1, 'logis.invalid')
    await inviter(d2, 'anne.immo@gmail.com')
    await inviter(d3, 'paul.immo@gmail.com')
    // Une agence d'un autre domaine, puis une independante d'une autre adresse.
    await verifier(await agenceADomaine('voisine.invalid'))
    const paul = await agenceIndependante('paul.immo@gmail.com')
    await verifier(paul)
    expect((await etat(d1)).agence_id).toBeNull()
    expect((await etat(d2)).agence_id).toBeNull()
    expect((await etat(d3)).agence_id).toBe(paul)
    const propre = await agenceADomaine('logis.invalid')
    await verifier(propre)
    expect((await etat(d1)).agence_id).toBe(propre)
    expect((await etat(d2)).agence_id).toBeNull()
    expect(await invitation(d2)).toMatchObject({ cle: 'anne.immo@gmail.com' })
  })

  test('tous les dossiers qui attendaient sont rattaches, les autres non', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const attendus = [await dossierLibre(), await dossierLibre(), await dossierLibre()]
    for (const d of attendus) await inviter(d, 'logis.invalid')
    const ailleurs = await dossierLibre()
    await inviter(ailleurs, 'autre.invalid')
    await verifier(agence)
    for (const d of attendus) expect((await etat(d)).agence_id).toBe(agence)
    expect((await etat(ailleurs)).agence_id).toBeNull()
    expect(await compter('invitations_agence')).toBe(1)
  })

  test('un dossier arrive a echeance entre-temps n est pas rattache', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '40 days', expire_le=now()-interval '1 day' where id=$1",
      [d],
    )
    await verifier(agence)
    expect((await etat(d)).agence_id).toBeNull()
    // L'invitation perimee est retiree au passage.
    expect(await invitation(d)).toBeUndefined()
    expect(await notifications(d)).toEqual([])
  })

  test('le statut du dossier est recalcule avec le seuil de l agence', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre({ statut: 'complet' })
    await inviter(d, 'logis.invalid')
    await verifier(agence)
    // Sans engagement, le recalcul ramene le dossier a ce que disent ses pieces.
    const apres = await etat(d)
    expect(apres.agence_id).toBe(agence)
    await redevenirProprietaire(db)
    const direct = await dossierLibre({ statut: 'complet' })
    await db.query('update dossiers set agence_id=$1 where id=$2', [agence, direct])
    await db.query('select public.recalculer_dossier($1)', [direct])
    expect(apres.statut).toBe((await etat(direct)).statut)
  })
})

describe('l invitation suit le dossier', () => {
  test('un rattachement par un autre chemin la retire', async () => {
    await agenceADomaine('prise.invalid', 'verifiee')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await devenirPorteur(db, d, 'locataire')
    await db.query("select public.rattacher_mon_dossier('prise.invalid')")
    expect(await invitation(d)).toBeUndefined()
    // L'agence invitee, verifiee plus tard, ne recoit rien.
    await verifier(await agenceADomaine('logis.invalid'))
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ domaine: string }>(
      'select a.domaine from dossiers d join agences a on a.id=d.agence_id where d.id=$1',
      [d],
    )
    expect(rows[0]!.domaine).toBe('prise.invalid')
  })

  test('un dossier qui n est plus ouvert n invite plus', async () => {
    for (const statut of ['refuse', 'expire', 'transmis', 'signe']) {
      const d = await dossierLibre()
      await inviter(d, 'logis.invalid')
      await redevenirProprietaire(db)
      await db.query('update dossiers set statut=$2 where id=$1', [d, statut])
      expect(await invitation(d), statut).toBeUndefined()
    }
  })

  test('un changement de statut entre deux etats ouverts la garde', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [d])
    await db.query("update dossiers set statut='complet' where id=$1", [d])
    await db.query('update dossiers set loyer_cents=90000 where id=$1', [d])
    expect(await invitation(d)).toBeDefined()
  })

  test('elle part avec le dossier', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [d])
    expect(await compter('invitations_agence')).toBe(0)
  })

  test('une invitation echue ne se lit plus, sans attendre la purge', async () => {
    const d = await dossierLibre()
    const { code } = await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '40 days', expire_le=now()-interval '1 day' where id=$1",
      [d],
    )
    await devenir(db, 'serveur')
    expect(await rpc('invitation_par_code', { le_code: code })).toBeNull()
    expect(await rpc('signaler_bailleur_particulier', { le_code: code })).toBe(false)
    expect(await mettreEnFile({ dossier: d, cle: 'logis.invalid' })).toBe('absente')
  })
})

describe('le courriel', () => {
  test('il entre en file avec l invitation, une fois', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    const identifiant = randomUUID()
    expect(await mettreEnFile({ identifiant, dossier: d, cle: 'logis.invalid' })).toBe('envoye')
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ contenu: string; juste: boolean }>(
      `select c.contenu, c.expire_le = d.expire_le juste
         from courriels_sortants c, dossiers d where c.id=$1 and d.id=$2`,
      [identifiant, d],
    )
    expect(rows).toEqual([{ contenu: CHIFFRE, juste: true }])
    expect((await invitation(d))!.courriel_le).not.toBeNull()
    expect(
      (await db.query('select dossier_id,adresse,domaine from courriels_invitation')).rows,
    ).toEqual([{ dossier_id: d, adresse: DEFAUT.adresse, domaine: DEFAUT.domaine }])
    // Un second appel, meme avec un autre identifiant, ne fait rien partir.
    expect(await mettreEnFile({ dossier: d, cle: 'logis.invalid' })).toBe('deja')
    expect(await compter('courriels_sortants')).toBe(1)
    expect(await compter('courriels_invitation')).toBe(1)
    expect(await monInvitation(d)).toMatchObject({ courriel_le: expect.any(String) })
  })

  test('sans invitation, ou pour une autre designation, rien ne part', async () => {
    const d = await dossierLibre()
    expect(await mettreEnFile({ dossier: d, cle: 'logis.invalid' })).toBe('absente')
    await inviter(d, 'logis.invalid')
    // Le locataire a change d'agence entre la saisie et l'envoi.
    expect(await mettreEnFile({ dossier: d, cle: 'autre.invalid' })).toBe('absente')
    expect(await mettreEnFile({ dossier: randomUUID(), cle: 'logis.invalid' })).toBe('absente')
    expect(await compter('courriels_sortants')).toBe(0)
    expect(await compter('courriels_invitation')).toBe(0)
  })

  test('la base refuse ce qui n a pas la forme attendue', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    const independant = await dossierLibre()
    await inviter(independant, 'anne.immo@gmail.com')
    const mauvais: Envoi[] = [
      { dossier: d, cle: 'logis.invalid', chiffre: '' },
      { dossier: d, cle: 'logis.invalid', chiffre: null },
      { dossier: d, cle: 'logis.invalid', adresse: 'contact@logis.invalid' },
      { dossier: d, cle: 'logis.invalid', adresse: null },
      { dossier: d, cle: 'logis.invalid', adresse: empreinte(1).toUpperCase().replace('0', 'A') },
      { dossier: d, cle: 'logis.invalid', opposition: null },
      { dossier: d, cle: 'logis.invalid', opposition: 'abc' },
      { dossier: d, cle: 'logis.invalid', domaine: 'logis.invalid' },
      // Un domaine propre a toujours son empreinte, une independante jamais.
      { dossier: d, cle: 'logis.invalid', domaine: null },
      { dossier: independant, cle: 'anne.immo@gmail.com', domaine: empreinte(2) },
      { dossier: d, cle: null },
    ]
    for (const e of mauvais) {
      await devenir(db, 'serveur')
      expect(
        await echec(() => rpc('mettre_invitation_en_file', arguments_(e))),
        JSON.stringify(e),
      ).toMatch(/Contenu chiffre requis|Empreintes attendues/)
    }
    expect(await compter('courriels_sortants')).toBe(0)
    // Une independante part sans empreinte de domaine.
    expect(
      await mettreEnFile({ dossier: independant, cle: 'anne.immo@gmail.com', domaine: null }),
    ).toBe('envoye')
  })

  test('une adresse qui a refuse ne recoit plus rien', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await devenir(db, 'serveur')
    expect(await rpc('opposer_invitation', { l_empreinte: DEFAUT.opposition })).toBe(true)
    expect(await rpc('opposer_invitation', { l_empreinte: DEFAUT.opposition })).toBe(true)
    expect(await rpc('opposer_invitation', { l_empreinte: 'abc' })).toBe(false)
    expect(await rpc('opposer_invitation', { l_empreinte: null })).toBe(false)
    expect(await compter('oppositions_invitation')).toBe(1)
    expect(await mettreEnFile({ dossier: d, cle: 'logis.invalid' })).toBe('opposition')
    expect(await compter('courriels_sortants')).toBe(0)
    expect((await invitation(d))!.courriel_le).toBeNull()
    // Une autre adresse de la meme agence n'a rien refuse.
    expect(await mettreEnFile({ dossier: d, cle: 'logis.invalid', opposition: empreinte(9) })).toBe(
      'envoye',
    )
  })

  test('un refus recu par courriel s inscrit a la main, par la ligne que le script affiche', async () => {
    // Le lien d'un vieux courriel peut ne plus etre valide : la page renvoie
    // alors a l'adresse de contact, et l'exploitant inscrit le refus lui-meme.
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await redevenirProprietaire(db)
    await db.exec(requeteRefus('Contact@Logis.invalid'))
    // Rejouee, la ligne ne fait rien de plus.
    await db.exec(requeteRefus('contact@logis.invalid'))
    expect(await compter('oppositions_invitation')).toBe(1)
    expect(
      await mettreEnFile({
        dossier: d,
        cle: 'logis.invalid',
        opposition: empreinteRefus('contact@logis.invalid'),
      }),
    ).toBe('opposition')
    expect(await compter('courriels_sortants')).toBe(0)
  })

  test('deux courriels par dossier en trente jours, pas trois', async () => {
    const d = await dossierLibre()
    for (const [rang, domaine] of ['un.invalid', 'deux.invalid'].entries()) {
      await inviter(d, domaine)
      expect(
        await mettreEnFile({
          dossier: d,
          cle: domaine,
          adresse: empreinte(10 + rang),
          domaine: empreinte(20 + rang),
        }),
      ).toBe('envoye')
    }
    await inviter(d, 'trois.invalid')
    expect(
      await mettreEnFile({
        dossier: d,
        cle: 'trois.invalid',
        adresse: empreinte(12),
        domaine: empreinte(22),
      }),
    ).toBe('plafond')
    expect(await compter('courriels_sortants')).toBe(2)
    expect((await invitation(d))!.courriel_le).toBeNull()
    // Le plafond se compte sur le registre, dont les lignes partent a trente
    // jours : passe ce delai, le dossier peut de nouveau faire ecrire.
    await redevenirProprietaire(db)
    await db.query("update courriels_invitation set envoye_le=now()-interval '31 days'")
    expect(
      await mettreEnFile({
        dossier: d,
        cle: 'trois.invalid',
        adresse: empreinte(12),
        domaine: empreinte(22),
      }),
    ).toBe('envoye')
    expect(await compter('courriels_invitation')).toBe(1)
  })

  test('une adresse ne recoit qu un courriel en trente jours, de qui que ce soit', async () => {
    const premier = await dossierLibre()
    const second = await dossierLibre()
    await inviter(premier, 'logis.invalid')
    await inviter(second, 'logis.invalid')
    expect(await mettreEnFile({ dossier: premier, cle: 'logis.invalid' })).toBe('envoye')
    expect(await mettreEnFile({ dossier: second, cle: 'logis.invalid' })).toBe('plafond')
    // Trente jours plus tard, la ligne est partie et l'adresse peut etre invitee.
    await redevenirProprietaire(db)
    await db.query("update courriels_invitation set envoye_le=now()-interval '31 days'")
    expect(await mettreEnFile({ dossier: second, cle: 'logis.invalid' })).toBe('envoye')
    expect(await compter('courriels_invitation')).toBe(1)
  })

  test('trois courriels par domaine propre en trente jours', async () => {
    const dossiers = [
      await dossierLibre(),
      await dossierLibre(),
      await dossierLibre(),
      await dossierLibre(),
    ]
    for (const [rang, d] of dossiers.entries()) {
      await inviter(d, 'logis.invalid')
      expect(
        await mettreEnFile({ dossier: d, cle: 'logis.invalid', adresse: empreinte(30 + rang) }),
        String(rang),
      ).toBe(rang < 3 ? 'envoye' : 'plafond')
    }
    // Les independantes d'un meme fournisseur ne partagent aucun plafond de domaine.
    for (const [rang, adresse] of [
      'a.immo@gmail.com',
      'b.immo@gmail.com',
      'c.immo@gmail.com',
      'd.immo@gmail.com',
    ].entries()) {
      const d = await dossierLibre()
      await inviter(d, adresse)
      expect(
        await mettreEnFile({
          dossier: d,
          cle: adresse,
          adresse: empreinte(40 + rang),
          domaine: null,
        }),
      ).toBe('envoye')
    }
  })

  test('quarante courriels par jour pour tout Cloison', async () => {
    await redevenirProprietaire(db)
    await db.query(
      `insert into courriels_invitation(adresse,domaine,envoye_le)
       select lpad(to_hex(1000+n),64,'0'), lpad(to_hex(2000+n),64,'0'), now()-interval '2 hours'
         from generate_series(1,39) n`,
    )
    const avant = await dossierLibre()
    const apres = await dossierLibre()
    await inviter(avant, 'un.invalid')
    await inviter(apres, 'deux.invalid')
    expect(
      await mettreEnFile({
        dossier: avant,
        cle: 'un.invalid',
        adresse: empreinte(50),
        domaine: empreinte(60),
      }),
    ).toBe('envoye')
    expect(
      await mettreEnFile({
        dossier: apres,
        cle: 'deux.invalid',
        adresse: empreinte(51),
        domaine: empreinte(61),
      }),
    ).toBe('plafond')
    // Le lendemain, le compte du jour est reparti.
    await redevenirProprietaire(db)
    await db.query("update courriels_invitation set envoye_le=envoye_le-interval '1 day'")
    expect(
      await mettreEnFile({
        dossier: apres,
        cle: 'deux.invalid',
        adresse: empreinte(51),
        domaine: empreinte(61),
      }),
    ).toBe('envoye')
  })

  test('la purge retire les empreintes de plus de trente jours', async () => {
    const d = await dossierLibre()
    await redevenirProprietaire(db)
    await db.query(
      `insert into courriels_invitation(dossier_id,adresse,envoye_le) values
         ($1,$2,now()-interval '31 days'),($1,$3,now()-interval '29 days')`,
      [d, empreinte(70), empreinte(71)],
    )
    await devenir(db, 'serveur')
    await rpc('purger_les_dossiers_expires')
    await redevenirProprietaire(db)
    expect((await db.query('select adresse from courriels_invitation')).rows).toEqual([
      { adresse: empreinte(71) },
    ])
    // Le dossier parti, l'empreinte reste jusqu'a son terme, sans lui.
    await db.query('delete from dossiers where id=$1', [d])
    expect((await db.query('select dossier_id from courriels_invitation')).rows).toEqual([
      { dossier_id: null },
    ])
  })
})

describe('la page du lien', () => {
  test('elle dit a qui l invitation s adresse, et masque une adresse', async () => {
    const propre = await dossierLibre()
    const independante = await dossierLibre()
    const a = await inviter(propre, 'logis.invalid')
    const b = await inviter(independante, 'anne.immo@gmail.com')
    await devenir(db, 'serveur')
    expect(await rpc('invitation_par_code', { le_code: a.code })).toEqual({
      cle: 'logis.invalid',
      independante: false,
    })
    expect(await rpc('invitation_par_code', { le_code: b.code })).toEqual({
      cle: 'a***@gmail.com',
      independante: true,
    })
    expect(await rpc('invitation_par_code', { le_code: randomUUID() })).toBeNull()
    expect(await rpc('invitation_par_code', { le_code: null })).toBeNull()
  })

  test('un bailleur particulier se signale : une etape, une fois, sans rien d autre', async () => {
    const d = await dossierLibre()
    const { code } = await inviter(d, 'logis.invalid')
    await devenir(db, 'serveur')
    expect(await rpc('signaler_bailleur_particulier', { le_code: code })).toBe(true)
    expect(await rpc('signaler_bailleur_particulier', { le_code: code })).toBe(true)
    expect(await rpc('signaler_bailleur_particulier', { le_code: randomUUID() })).toBe(false)
    expect(await etapes(d)).toEqual([
      { etape: 'cree', detail: 'locataire' },
      { etape: 'agence_invitee', detail: null },
      { etape: 'bailleur_particulier', detail: null },
    ])
    // L'invitation n'a pas bouge.
    expect(await invitation(d)).toMatchObject({ cle: 'logis.invalid', code })
  })

  test('le debit de la page : dix gestes par quart d heure', async () => {
    await devenir(db, 'serveur')
    for (let i = 0; i < 10; i++)
      expect(
        await rpc('consommer_debit', { le_sujet: 'invitation_ip', l_empreinte: empreinte(80) }),
      ).toBe(true)
    expect(
      await rpc('consommer_debit', { le_sujet: 'invitation_ip', l_empreinte: empreinte(80) }),
    ).toBe(false)
    expect(
      await rpc('consommer_debit', { le_sujet: 'invitation_ip', l_empreinte: empreinte(81) }),
    ).toBe(true)
  })
})

describe('le locataire est prevenu', () => {
  type Evenement = { dossier: { id: string; statut: string; email_locataire: string } }
  const aLivrer = async (d: string) => {
    await devenir(db, 'serveur')
    return (
      await db.query<Evenement>('select dossier from notifications_a_livrer($1)', [d])
    ).rows.map((r) => r.dossier.statut)
  }

  test('l evenement est livre tant que le dossier est en cours aupres de l agence', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await verifier(agence)
    expect((await aLivrer(d)).sort()).toEqual(['agence_rejointe', 'rattache'])
  })

  test('il est obsolete des que le dossier est pris, refuse ou clos', async () => {
    for (const statut of ['transmis', 'refuse', 'expire']) {
      const agence = await agenceADomaine(`${statut}.invalid`)
      const d = await dossierLibre()
      await inviter(d, `${statut}.invalid`)
      await verifier(agence)
      await redevenirProprietaire(db)
      await db.query('update dossiers set statut=$2 where id=$1', [d, statut])
      const livres = await aLivrer(d)
      expect(livres, statut).not.toContain('agence_rejointe')
      expect(livres, statut).not.toContain('rattache')
    }
  })
})

describe('la mesure du parcours', () => {
  test('une invitation se compte une fois, meme retiree puis refaite', async () => {
    const d = await dossierLibre()
    await inviter(d, 'logis.invalid')
    await inviter(d, 'autre.invalid')
    await retirer(d)
    await inviter(d, 'logis.invalid')
    expect((await etapes(d)).filter((e) => e.etape === 'agence_invitee')).toHaveLength(1)
  })

  test('le journal ne porte ni la cle ni le code', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const d = await dossierLibre()
    const { code } = await inviter(d, 'logis.invalid')
    await devenir(db, 'serveur')
    await rpc('signaler_bailleur_particulier', { le_code: code })
    await verifier(agence)
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ ligne: string }>(
      'select to_jsonb(j)::text ligne from journal_parcours j',
    )
    expect(rows.length).toBeGreaterThan(3)
    for (const { ligne } of rows) {
      expect(ligne).not.toContain('logis.invalid')
      expect(ligne).not.toContain(code)
      expect(ligne).not.toContain(d)
    }
  })

  test('les regroupements comptent les trois faits', async () => {
    const agence = await agenceADomaine('logis.invalid')
    const honore = await dossierLibre()
    const enAttente = await dossierLibre()
    const direct = await dossierLibre()
    const { code } = await inviter(enAttente, 'autre.invalid')
    await inviter(honore, 'logis.invalid')
    await devenir(db, 'serveur')
    await rpc('signaler_bailleur_particulier', { le_code: code })
    await verifier(agence)
    await devenirPorteur(db, direct, 'locataire')
    await db.query("select public.rattacher_mon_dossier('logis.invalid')")
    await redevenirProprietaire(db)
    const { rows } = await db.query<Record<string, number | string | null>>(
      "select * from public.pilote_regroupements(4) where regroupement = 'total'",
    )
    expect(rows[0]).toMatchObject({
      crees: 3,
      origine_domaine: 1,
      origine_invitation: 1,
      agences_invitees: 2,
      bailleurs_particuliers: 1,
    })
    const parAgence = await db.query<Record<string, number | string | null>>(
      "select * from public.pilote_regroupements(4) where regroupement = 'agence' and agence_id = $1",
      [agence],
    )
    expect(parAgence.rows[0]).toMatchObject({
      crees: 2,
      origine_invitation: 1,
      agences_invitees: 1,
      bailleurs_particuliers: 0,
    })
  })

  test('une etape ou une origine inconnue reste refusee par le journal', async () => {
    await redevenirProprietaire(db)
    const inserer = (etape: string, detail: string | null) =>
      echec(() =>
        db.query(
          "insert into journal_parcours(parcours,etape,detail,heure) values(gen_random_uuid(),$1,$2,date_trunc('hour',now(),'UTC'))",
          [etape, detail],
        ),
      )
    expect(await inserer('agence_relancee', null)).toMatch(/journal_parcours_etape_check/)
    expect(await inserer('rattache', 'courriel')).toMatch(/journal_parcours_detail/)
    expect(await inserer('agence_invitee', 'logis.invalid')).toMatch(/journal_parcours_detail/)
    expect(await inserer('bailleur_particulier', 'x')).toMatch(/journal_parcours_detail/)
  })
})

describe('la console d exploitation', () => {
  type Invitee = {
    cle: string
    independante: boolean
    dossiers: number
    courriels: number
    agence_id: string | null
    agence: string | null
    statut: string | null
  }
  const invitees = async () => {
    await devenir(db, 'authenticated', exploitant)
    return (await db.query<Invitee>('select * from public.exploitation_invitations()')).rows
  }

  test('elle est reservee a l exploitant', async () => {
    const quelquUn = randomUUID()
    await redevenirProprietaire(db)
    await db.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,'autre@example.invalid',now())",
      [quelquUn],
    )
    await devenir(db, 'authenticated', quelquUn)
    expect(await echec(() => db.query('select * from public.exploitation_invitations()'))).toMatch(
      /Console reservee/,
    )
    // Sans second facteur, l'exploitant lui-meme est refuse.
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: exploitant, aal: 'aal1' }),
    ])
    expect(await echec(() => db.query('select * from public.exploitation_invitations()'))).toMatch(
      /Console reservee/,
    )
  })

  test('une ligne par agence invitee, la plus attendue d abord', async () => {
    for (const cle of ['un.invalid', 'deux.invalid', 'deux.invalid', 'anne.immo@gmail.com']) {
      await inviter(await dossierLibre(), cle)
    }
    const d = await dossierLibre()
    await inviter(d, 'deux.invalid')
    await mettreEnFile({ dossier: d, cle: 'deux.invalid' })
    const lignes = await invitees()
    expect(lignes.map((l) => [l.cle, l.dossiers, l.courriels, l.independante])).toEqual([
      ['deux.invalid', 3, 1, false],
      // A egalite, la plus ancienne d'abord.
      ['un.invalid', 1, 0, false],
      ['a***@gmail.com', 1, 0, true],
    ])
    expect(lignes.every((l) => l.agence_id === null && l.statut === null)).toBe(true)
  })

  test('une agence qui a demande son activation passe devant, avec sa fiche', async () => {
    const attendue = await agenceADomaine('activation.invalid')
    const anne = await agenceIndependante('anne.immo@gmail.com')
    await redevenirProprietaire(db)
    await db.query('update agences set activation_demandee_le=null where id=$1', [anne])
    for (const cle of ['populaire.invalid', 'populaire.invalid', 'activation.invalid']) {
      await inviter(await dossierLibre(), cle)
    }
    await inviter(await dossierLibre(), 'anne.immo@gmail.com')
    const lignes = await invitees()
    expect(lignes.map((l) => l.cle)).toEqual([
      'activation.invalid',
      'populaire.invalid',
      // L'agence a un compte : son adresse n'est plus masquee.
      'anne.immo@gmail.com',
    ])
    expect(lignes[0]).toMatchObject({
      agence_id: attendue,
      agence: 'Agence activation.invalid',
      statut: 'decouverte',
    })
    expect(lignes[2]).toMatchObject({ agence_id: anne, statut: 'decouverte' })
  })

  test('les invitations echues ne comptent plus, la synthese les suit', async () => {
    const synthese = async () => {
      await devenir(db, 'authenticated', exploitant)
      return (
        (await rpc<{ invitations_en_attente: number }>('exploitation_synthese')) ?? {
          invitations_en_attente: -1,
        }
      ).invitations_en_attente
    }
    expect(await synthese()).toBe(0)
    const d1 = await dossierLibre()
    await inviter(d1, 'un.invalid')
    await inviter(await dossierLibre(), 'un.invalid')
    await inviter(await dossierLibre(), 'deux.invalid')
    expect(await synthese()).toBe(2)
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '40 days', expire_le=now()-interval '1 day' where id<>$1",
      [d1],
    )
    expect(await synthese()).toBe(1)
    expect((await invitees()).map((l) => [l.cle, l.dossiers])).toEqual([['un.invalid', 1]])
  })
})
