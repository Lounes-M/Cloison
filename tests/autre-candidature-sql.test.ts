import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  refus,
  reserverObjetDEssai,
} from './base'

/**
 * Candidater ailleurs sans tout refaire (0115), eprouve dans la base.
 *
 * Ce qui compte, dans l'ordre : les pieces du garant ne quittent sa
 * candidature d'origine que sous son accord, donne avec le lien qui les ouvre
 * deja ; rien ne passe d'une candidature a l'autre hors de la recherche que le
 * locataire a lui-meme formee ; aucune agence ne lit quoi que ce soit de la
 * recherche ; un paiement vaut pour toutes les candidatures, et pour elles
 * seules ; un refus du garant est tenu.
 */

let db: PGlite
let agenceA: string
let agenceB: string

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
const TABLES = ['recherches', 'candidatures_recherche', 'presentations_garant']
const LOCATAIRE = 'locataire@example.invalid'
const GARANT = 'garant@example.invalid'
const CODE = 'c'.repeat(32)
const EMPREINTE = 'a'.repeat(64)
const INDISPONIBLE = /Candidature indisponible/
const SANS_PRESENTATION = /Presentation indisponible/

type Valeur = string | number | boolean | null
type Colonnes = Record<string, Valeur>

async function scalaire<T = unknown>(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (await db.query<{ r: T }>(`select public.${nom}(${noms}) r`, Object.values(args))).rows[0]!
    .r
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

async function agence(domaine: string, statut: 'decouverte' | 'verifiee' = 'verifiee') {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le)
     values($1,$2,$3,'123456789','CPI recette',$4,case when $4='verifiee' then now() end,now())`,
    [id, `Agence ${domaine}`, domaine, statut],
  )
  return id
}

async function agenceIndependante(adresse: string) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,adresse_independante,siren,carte_pro,statut,
                         verifiee_le,controle_renforce_le,activation_demandee_le)
     values($1,$2,split_part($3,'@',2),$3,'123456789','CPI recette','verifiee',now(),now(),now())`,
    [id, `Independante ${adresse}`, adresse],
  )
  return id
}

async function logement(agenceId: string, code = CODE, libelle = 'T2 rue des Lilas') {
  await redevenirProprietaire(db)
  const id = randomUUID()
  await db.query(
    'insert into logements(id,agence_id,libelle,code_candidature) values($1,$2,$3,$4)',
    [id, agenceId, libelle, code],
  )
  return id
}

async function dossier(colonnes: Colonnes = {}) {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const tout: Colonnes = { email_locataire: LOCATAIRE, ...colonnes }
  const noms = Object.keys(tout)
  await db.query(
    `insert into dossiers(id,${noms.join(',')}) values($1,${noms.map((_, i) => `$${i + 2}`).join(',')})`,
    [id, ...Object.values(tout)],
  )
  return id
}

/** Une piece posee par le proprietaire : une fixture, sans depot ni Storage. */
async function piece(dossierId: string, type = 'piece_identite') {
  await redevenirProprietaire(db)
  const { rows } = await db.query<{ id: string }>(
    `insert into pieces(dossier_id,type,chemin,taille_octets,type_reel)
     values($1::uuid,$2,$1::text||'/'||gen_random_uuid(),100,'application/pdf') returning id`,
    [dossierId, type],
  )
  return rows[0]!.id
}

/**
 * La candidature d'origine : ouverte par son locataire, reglee, rattachee par
 * lui a l'agence A, avec un garant qui y a depose `pieces` pieces. `invitee`
 * la fait ouvrir par l'agence : rien n'y est alors regle.
 */
async function origine(colonnes: Colonnes = {}, pieces = 2, invitee = false) {
  const id = await dossier({
    agence_id: agenceA,
    email_garant: GARANT,
    locataire_nom: 'Camille Martin',
    rattache_par_locataire: !invitee,
    // Une transaction par test : sans cela, toutes les candidatures naitraient
    // au meme instant, et leur ordre a l'ecran se jouerait sur leur identifiant.
    cree_le: new Date(Date.now() - 3_600_000).toISOString(),
    ...colonnes,
  })
  for (let i = 0; i < pieces; i++) await piece(id, i === 0 ? 'piece_identite' : 'bulletin_paie')
  if (!invitee) await payer(id)
  return id
}

type Ouverture = {
  dossier: string
  reference: string
  jti: string
  expire_le: string
  agence: string
  demande: boolean
}
async function ouvrir(depuis: string, cible: { agence?: string; code?: string; origine?: string }) {
  await devenirPorteur(db, depuis, 'locataire')
  return scalaire<Ouverture>('ouvrir_autre_candidature', {
    l_agence: cible.agence ?? null,
    le_code: cible.code ?? null,
    l_origine: cible.origine ?? null,
  })
}
async function refusOuverture(
  depuis: string,
  cible: { agence?: string | null; code?: string | null },
  partie = 'locataire',
) {
  await devenirPorteur(db, depuis, partie)
  return echec(() =>
    db.query('select public.ouvrir_autre_candidature($1,$2)', [
      cible.agence ?? null,
      cible.code ?? null,
    ]),
  )
}

type Lu = Record<string, Valeur>
async function lire(table: string, condition: string, parametres: unknown[] = []) {
  await redevenirProprietaire(db)
  return (await db.query<Lu>(`select * from ${table} where ${condition}`, parametres)).rows
}
const ligne = async (id: string) => (await lire('dossiers', 'id=$1', [id]))[0]!
const presentation = async (id: string) =>
  (await lire('presentations_garant', 'dossier_id=$1', [id]))[0]
async function jeton(dossierId: string, partie: string) {
  const rows = await lire('jetons_actifs', 'dossier_id=$1 and partie=$2', [dossierId, partie])
  return rows[0] ? String(rows[0].jti) : null
}
async function aRegler(dossierId: string) {
  await redevenirProprietaire(db)
  return (await db.query<{ r: boolean }>('select public.dossier_a_regler($1) r', [dossierId]))
    .rows[0]!.r
}
async function payer(dossierId: string) {
  await devenir(db, 'serveur')
  await db.query('select public.marquer_dossier_paye($1,$2)', [dossierId, `pi_${randomUUID()}`])
}
async function etapes(dossierId: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ etape: string }>(
      `select j.etape from journal_parcours j
         join parcours_dossiers p on p.parcours=j.parcours
        where p.dossier_id=$1 order by j.id`,
      [dossierId],
    )
  ).rows.map((r) => r.etape)
}
async function notifications(dossierId: string) {
  return (await lire('notifications_statut', 'dossier_id=$1', [dossierId]))
    .map((r) => String(r.statut))
    .sort()
}

type Candidatures = {
  a_regler: boolean
  reglee: boolean
  ouvrable: boolean
  candidatures: {
    dossier: string
    reference: string
    agence: string | null
    logement: string | null
    statut: string
    ouverte_le: string
    courante: boolean
  }[]
  presentation: {
    etat: string
    demandee_le: string
    repondue_le: string | null
    agence: string
    garant: string | null
  } | null
  proposable: boolean
  garant_origine: string | null
}
async function mesCandidatures(dossierId: string, partie = 'locataire') {
  await devenirPorteur(db, dossierId, partie)
  return scalaire<Candidatures | null>('mes_candidatures')
}

type Presentations = {
  demandes: {
    dossier: string
    agence: string
    logement: string | null
    locataire: string
    etat: string
    demandee_le: string
    repondue_le: string | null
    terminee_le: string | null
    copiees: number
    echecs: number | null
    a_copier: number
  }[]
  recue: {
    agence: string
    acceptee_le: string
    terminee_le: string | null
    copiees: number | null
    echecs: number | null
    origine: string | null
  } | null
  attendue: string | null
}
async function mesPresentations(dossierId: string, partie = 'garant') {
  await devenirPorteur(db, dossierId, partie)
  return scalaire<Presentations | null>('mes_presentations')
}

/** Le garant agit avec le lien de sa candidature d'origine. */
async function garant(source: string, fonction: string, cible: string, ...suite: unknown[]) {
  if (!/^[a-z_]+$/.test(fonction)) throw new Error('Fonction invalide')
  await devenirPorteur(db, source, 'garant')
  const places = [cible, ...suite].map((_, i) => `$${i + 1}`).join(',')
  return (await db.query<Lu>(`select * from public.${fonction}(${places})`, [cible, ...suite])).rows
}
async function refusGarant(source: string, fonction: string, cible: string, ...suite: unknown[]) {
  return echec(() => garant(source, fonction, cible, ...suite))
}

/**
 * La copie d'une piece, telle que l'application la depose : le role de depot,
 * le lien du garant sur la destination, et l'attestation de la source.
 */
async function copier(
  source: string,
  cible: string,
  pieceSource: string,
  version: unknown = 'presentation-v1',
) {
  await devenirPorteur(db, source, 'garant')
  const jtiSource = (
    await db.query<{ j: string }>("select current_setting('request.jwt.claims')::jsonb->>'jti' j")
  ).rows[0]!.j
  const jtiCible = await jeton(cible, 'garant')
  if (!jtiCible) throw new Error('Aucun lien de garant sur la destination.')
  const type = (await lire('pieces', 'id=$1', [pieceSource]))[0]!.type
  const chemin = `${cible}/${randomUUID()}`
  await reserverObjetDEssai(db, cible, chemin)
  await db.query("select set_config('request.jwt.claims',$1,false)", [
    JSON.stringify({
      role: 'depot_piece',
      dossier_id: cible,
      role_partie: 'garant',
      jti: jtiCible,
      copie_version: version,
      copie_dossier: source,
      copie_jti: jtiSource,
      copie_piece: pieceSource,
      copie_empreinte: EMPREINTE,
    }),
  ])
  await db.exec('set role depot_piece')
  await db.query(
    "insert into pieces(dossier_id,type,chemin,taille_octets,type_reel) values($1,$2,$3,100,'application/pdf')",
    [cible, type, chemin],
  )
}

/** Deux candidatures et une demande en cours : le cas ordinaire. */
async function demandeEnCours(nombreDePieces = 2) {
  const a = await origine({}, nombreDePieces)
  const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
  return { a, b }
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  agenceA = await agence('agence-a.invalid')
  agenceB = await agence('agence-b.invalid')
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('les droits', () => {
  test('aucun role ne lit ni n ecrit les trois tables', async () => {
    await demandeEnCours()
    for (const role of ROLES)
      for (const table of TABLES) {
        expect(await refusSous(role, `select * from public.${table}`)).toMatch(/permission denied/)
        expect(await refusSous(role, `delete from public.${table}`)).toMatch(/permission denied/)
        expect(
          await refusSous(role, `insert into public.${table} default values`),
          `${role} ${table}`,
        ).toMatch(/permission denied/)
      }
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class
        where relnamespace='public'::regnamespace and relname = any($1)`,
      [TABLES],
    )
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.relrowsecurity)).toBe(true)
  })

  test('chaque fonction n est ouverte qu a son role', async () => {
    await redevenirProprietaire(db)
    const attendu: Record<string, string[]> = {
      'public.ouvrir_autre_candidature(text,text,text)': ['porteur_lien'],
      'public.entrer_dans_candidature(uuid)': ['porteur_lien'],
      'public.demander_presentation()': ['porteur_lien'],
      'public.retirer_demande_presentation()': ['porteur_lien'],
      'public.mes_candidatures()': ['porteur_lien'],
      'public.accepter_presentation(uuid)': ['porteur_lien'],
      'public.refuser_presentation(uuid)': ['porteur_lien'],
      'public.ouvrir_presentation(uuid)': ['porteur_lien'],
      'public.terminer_presentation(uuid,integer)': ['porteur_lien'],
      'public.mes_presentations()': ['porteur_lien'],
      'public.demande_de_presentation(uuid,boolean)': ['serveur'],
      'public.presentation_recue(uuid)': ['serveur'],
      'public.fermer_recherche_vide()': [],
      'public.oublier_candidature_purgee()': [],
      'public.regler_la_recherche()': [],
      'public.candidature_ouvrable(uuid)': [],
      'public.presentation_possible(uuid)': [],
      'public.preparer_presentation(uuid)': [],
      'public.retirer_presentation_caduque()': [],
      'public.pilote_regroupements(integer)': [],
      // Remplacees sans que leurs droits bougent : ceux d'avant la 0115.
      'public.dossier_a_regler(uuid)': [],
      'public.inscrire_provenance_piece()': [],
      'public.notifications_a_livrer(uuid)': ['serveur', 'service_role'],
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
    // Toutes en `security definer`, sans chemin de recherche a detourner.
    const { rows } = await db.query<{ proname: string; prosecdef: boolean; proconfig: string[] }>(
      `select proname, prosecdef, proconfig from pg_proc
        where pronamespace='public'::regnamespace and proname = any($1)`,
      [Object.keys(attendu).map((f) => f.slice('public.'.length, f.indexOf('(')))],
    )
    expect(rows).toHaveLength(Object.keys(attendu).length)
    for (const f of rows) {
      expect(f.prosecdef, f.proname).toBe(true)
      expect(f.proconfig, f.proname).toEqual(['search_path=""'])
    }
  })

  test('une agence ne lit rien de la recherche, ni par ses fonctions ni par ses colonnes', async () => {
    const { b } = await demandeEnCours()
    const membre = randomUUID()
    await redevenirProprietaire(db)
    await db.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,'agent@agence-b.invalid',now())",
      [membre],
    )
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [agenceB, membre],
    )
    await devenir(db, 'authenticated', membre)
    // Elle lit sa candidature comme n'importe quel dossier, et rien qui dise
    // qu'il en existe une autre.
    const vu = (await db.query<Lu>('select * from dossiers where id=$1', [b])).rows
    expect(vu).toHaveLength(1)
    expect(Object.keys(vu[0]!).some((c) => /recherche|origine|presentation/.test(c))).toBe(false)
    for (const fonction of ['mes_candidatures()', 'mes_presentations()'])
      expect(await echec(() => db.query(`select public.${fonction}`))).toMatch(/permission denied/)
  })
})

describe('le locataire ouvre une autre candidature', () => {
  test('par le domaine d une agence verifiee : un dossier neuf, rattache, dans la meme recherche', async () => {
    const a = await origine()
    await redevenirProprietaire(db)
    await db.query(
      "insert into langues_dossiers(dossier_id,partie,langue) values($1,'locataire','en'),($1,'garant','fr')",
      [a],
    )
    const ouvert = await ouvrir(a, { agence: ' Agence-B.invalid ' })
    expect(ouvert.agence).toBe('Agence agence-b.invalid')
    expect(ouvert.dossier).not.toBe(a)

    const b = await ligne(ouvert.dossier)
    expect(b.email_locataire).toBe(LOCATAIRE)
    expect(b.locataire_nom).toBe('Camille Martin')
    expect(b.agence_id).toBe(agenceB)
    expect(b.rattache_par_locataire).toBe(true)
    expect(b.logement_id).toBeNull()
    expect(b.loyer_cents).toBeNull()
    expect(b.reference).toBe(ouvert.reference)

    const membres = await lire('candidatures_recherche', 'true order by inscrite_le')
    expect(membres).toHaveLength(2)
    expect(new Set(membres.map((m) => m.recherche_id)).size).toBe(1)
    expect(membres.find((m) => m.dossier_id === a)!.origine_id).toBeNull()
    expect(membres.find((m) => m.dossier_id === ouvert.dossier)!.origine_id).toBe(a)

    // Le lien du locataire : la base tire le `jti`, et sa livraison est en file.
    expect(await jeton(ouvert.dossier, 'locataire')).toBe(ouvert.jti)
    expect(
      await lire('livraisons_liens', "dossier_id=$1 and partie='locataire'", [ouvert.dossier]),
    ).toHaveLength(1)
    // La langue de chacun suit, l'agence est prevenue comme de tout rattachement.
    expect(
      (await lire('langues_dossiers', 'dossier_id=$1 order by partie', [ouvert.dossier])).map(
        (l) => `${l.partie}:${l.langue}`,
      ),
    ).toEqual(['garant:fr', 'locataire:en'])
    expect(await notifications(ouvert.dossier)).toContain('rattache')
    expect(await etapes(ouvert.dossier)).toEqual(
      expect.arrayContaining(['cree', 'rattache', 'candidature_ailleurs']),
    )
    // Rien n'a bouge dans la candidature d'origine.
    expect((await ligne(a)).agence_id).toBe(agenceA)
  })

  test('par le lien de candidature d un logement : rattachee au logement, sans paiement', async () => {
    const l = await logement(agenceB)
    const a = await origine()
    const ouvert = await ouvrir(a, { code: CODE })
    const b = await ligne(ouvert.dossier)
    expect(b.agence_id).toBe(agenceB)
    expect(b.logement_id).toBe(l)
    expect(b.rattache_par_locataire).toBe(false)
    expect(await aRegler(ouvert.dossier)).toBe(false)
    expect(ouvert.agence).toBe('Agence agence-b.invalid')
  })

  test('par l adresse d une agence independante, ou une adresse au domaine de l agence', async () => {
    const independante = await agenceIndependante('cabinet.durand@gmail.com')
    const a = await origine()
    const un = await ouvrir(a, { agence: 'Cabinet.Durand@gmail.com' })
    expect((await ligne(un.dossier)).agence_id).toBe(independante)
    const deux = await ouvrir(a, { agence: 'contact@agence-b.invalid' })
    expect((await ligne(deux.dossier)).agence_id).toBe(agenceB)
  })

  test('une seconde ouverture rejoint la meme recherche, depuis n importe laquelle de ses candidatures', async () => {
    await agence('agence-c.invalid')
    const a = await origine()
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    const c = (await ouvrir(b, { agence: 'agence-c.invalid' })).dossier
    const membres = await lire('candidatures_recherche', 'true')
    expect(membres).toHaveLength(3)
    expect(new Set(membres.map((m) => m.recherche_id)).size).toBe(1)
    expect(membres.find((m) => m.dossier_id === c)!.origine_id).toBe(b)
    expect(await lire('recherches', 'true')).toHaveLength(1)
  })

  test('refuse sans agence, hors du role de locataire, et pour un dossier qui ne s y prete pas', async () => {
    const a = await origine()
    expect(await refusOuverture(a, { agence: 'agence-b.invalid' }, 'garant')).toMatch(
      /Acces refuse/,
    )
    expect(await refusOuverture(a, {})).toMatch(INDISPONIBLE)
    expect(await refusOuverture(a, { agence: 'agence-b.invalid', code: CODE })).toMatch(
      INDISPONIBLE,
    )
    const cas: [string, Colonnes][] = [
      ['sans agence', { agence_id: null }],
      ['demonstration', { demonstration: true }],
      ['signe', { statut: 'signe' }],
      ['expire', { statut: 'expire' }],
    ]
    for (const [nom, colonnes] of cas) {
      const d = await origine(colonnes, 0)
      expect(await refusOuverture(d, { agence: 'agence-b.invalid' }), nom).toMatch(INDISPONIBLE)
    }
    // Le dossier d'un second garant n'a pas de lien de locataire (0067) : la
    // regle se lit donc sur la fonction elle-meme.
    const principal = await origine({}, 0)
    const second = await dossier({ agence_id: agenceA, dossier_principal: principal })
    const ouvrable = async (id: string) => {
      await redevenirProprietaire(db)
      return (await db.query<{ r: boolean }>('select public.candidature_ouvrable($1) r', [id]))
        .rows[0]!.r
    }
    expect(await ouvrable(principal)).toBe(true)
    expect(await ouvrable(second)).toBe(false)
    // Deux autres etats que le lien du locataire n'atteint pas.
    const hors: [string, Colonnes][] = [
      ['coffre purge', { coffre_purge_le: new Date().toISOString() }],
      [
        'echu',
        {
          cree_le: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          expire_le: new Date(Date.now() - 1000).toISOString(),
        },
      ],
    ]
    for (const [nom, colonnes] of hors)
      expect(await ouvrable(await dossier({ agence_id: agenceA, ...colonnes })), nom).toBe(false)
    expect(await lire('recherches', 'true')).toHaveLength(0)
  })

  test('apres un refus de l agence, le locataire peut encore candidater ailleurs', async () => {
    const a = await origine()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [a])
    const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
    expect((await ligne(ouvert.dossier)).agence_id).toBe(agenceB)
    // Et son garant peut y presenter le dossier que l'agence a refuse.
    expect(ouvert.demande).toBe(true)
  })

  test('refuse une agence inconnue, non verifiee, un domaine grand public et un code sans logement', async () => {
    await agence('pas-encore.invalid', 'decouverte')
    const l = await logement(agenceB, 'd'.repeat(32))
    await redevenirProprietaire(db)
    await db.query('update logements set archive=true where id=$1', [l])
    const a = await origine()
    for (const designation of [
      'inconnue.invalid',
      'pas-encore.invalid',
      'gmail.com',
      'pas un domaine',
    ])
      expect(await refusOuverture(a, { agence: designation }), designation).toMatch(
        /Agence verifiee introuvable/,
      )
    for (const code of ['e'.repeat(32), 'd'.repeat(32), 'trop-court'])
      expect(await refusOuverture(a, { code }), code).toMatch(INDISPONIBLE)
    // Un refus n'a rien laisse : ni recherche, ni dossier.
    expect(await lire('recherches', 'true')).toHaveLength(0)
    expect(await lire('dossiers', 'email_locataire=$1 and id<>$2', [LOCATAIRE, a])).toHaveLength(0)
  })

  test('refuse deux candidatures en cours pour le meme logement, et la rouvre apres un refus', async () => {
    await logement(agenceB)
    const a = await origine()
    const b = (await ouvrir(a, { code: CODE })).dossier
    expect(await refusOuverture(a, { code: CODE })).toMatch(/deja en cours pour ce logement/)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [b])
    expect((await ouvrir(a, { code: CODE })).dossier).not.toBe(b)
  })

  test('cinq candidatures en cours au plus par recherche, les refusees ne comptent pas', async () => {
    const a = await origine()
    const ouvertes: string[] = []
    for (let i = 0; i < 4; i++)
      ouvertes.push((await ouvrir(a, { agence: 'agence-b.invalid' })).dossier)
    expect(await refusOuverture(a, { agence: 'agence-b.invalid' })).toMatch(INDISPONIBLE)
    expect(await refusOuverture(ouvertes[0]!, { agence: 'agence-b.invalid' })).toMatch(INDISPONIBLE)
    expect((await mesCandidatures(a))!.ouvrable).toBe(false)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [ouvertes[0]])
    expect((await mesCandidatures(a))!.ouvrable).toBe(true)
    expect((await ouvrir(a, { agence: 'agence-b.invalid' })).dossier).toBeTruthy()
  })
})

describe('un paiement vaut pour toute la recherche', () => {
  test('hors de toute recherche, la regle de la 0085 ne change pas', async () => {
    const libre = await dossier()
    const invite = await dossier({ agence_id: agenceA })
    const seul = await dossier({ agence_id: agenceA, rattache_par_locataire: true })
    const demonstration = await dossier({ demonstration: true })
    expect(await aRegler(libre)).toBe(true)
    expect(await aRegler(invite)).toBe(false)
    expect(await aRegler(seul)).toBe(true)
    expect(await aRegler(demonstration)).toBe(false)
    await payer(seul)
    expect(await aRegler(seul)).toBe(false)
    expect(await aRegler(randomUUID())).toBe(false)
  })

  test('une origine reglee dispense la nouvelle candidature, qui reste sans paiement propre', async () => {
    const a = await origine({}, 0)
    // Avant meme la premiere ouverture, l'ecran peut l'annoncer : la recherche naitra reglee.
    expect((await mesCandidatures(a))!).toMatchObject({
      reglee: true,
      a_regler: false,
      candidatures: [],
    })
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    expect(await aRegler(b)).toBe(false)
    expect((await ligne(b)).paye_le).toBeNull()
    expect((await lire('recherches', 'true'))[0]!.reglee_le).not.toBeNull()
    expect(await etapes(b)).not.toContain('paye')
    // Le lien de son garant part donc sans attendre (0018).
    await devenirPorteur(db, b, 'locataire')
    await db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')")
    expect(await jeton(b, 'garant')).not.toBeNull()
  })

  test('une origine invitee par son agence ne dispense de rien : le paiement de la seconde vaut pour la troisieme', async () => {
    await agence('agence-c.invalid')
    const a = await origine({}, 0, true)
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    expect(await aRegler(a)).toBe(false)
    expect(await aRegler(b)).toBe(true)
    expect(await mesCandidatures(b)).toMatchObject({ a_regler: true, reglee: false })
    expect((await mesCandidatures(a))!.reglee).toBe(false)
    // Tant qu'elle n'est pas reglee, le lien de son garant ne part pas.
    await devenirPorteur(db, b, 'locataire')
    expect(
      await echec(() =>
        db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')"),
      ),
    ).toMatch(/pas encore regle/)

    await payer(b)
    expect(await aRegler(b)).toBe(false)
    const c = (await ouvrir(a, { agence: 'agence-c.invalid' })).dossier
    expect(await aRegler(c)).toBe(false)
    expect(await mesCandidatures(c)).toMatchObject({ a_regler: false, reglee: true })
    // L'origine, que son agence avait ouverte, le lit aussi : une candidature
    // de plus n'y couterait rien.
    expect(await mesCandidatures(a)).toMatchObject({ a_regler: false, reglee: true })

    // Le paiement survit au dossier qui l'a porte.
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [b])
    expect(await aRegler(c)).toBe(false)
    expect(await lire('recherches', 'true')).toHaveLength(1)
  })

  test('le dossier d un second garant suit son principal jusque dans la recherche', async () => {
    const a = await origine({}, 0)
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    const second = await dossier({ agence_id: agenceB, dossier_principal: b })
    expect(await aRegler(second)).toBe(false)
  })

  test('le paiement d un dossier hors recherche ne touche aucune recherche', async () => {
    const a = await origine({}, 0, true)
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    const ailleurs = await dossier({ email_locataire: 'autre@example.invalid' })
    await payer(ailleurs)
    expect((await lire('recherches', 'true'))[0]!.reglee_le).toBeNull()
    expect(await aRegler(b)).toBe(true)
  })
})

describe('la demande faite au garant', () => {
  test('nait avec la candidature quand le garant a deja commence son dossier', async () => {
    const a = await origine()
    const avant = await jeton(a, 'garant')
    const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
    expect(ouvert.demande).toBe(true)
    const p = (await presentation(ouvert.dossier))!
    expect(p.etat).toBe('demandee')
    expect(p.source_id).toBe(a)
    expect(p.agence_id).toBe(agenceB)
    expect(p.repondue_le).toBeNull()
    expect(p.consentement_version).toBeNull()
    // Le garant est celui de l'origine, et aucun lien n'ouvre encore la
    // nouvelle candidature de son cote : il repondra depuis l'origine.
    expect((await ligne(ouvert.dossier)).email_garant).toBe(GARANT)
    expect((await ligne(ouvert.dossier)).garant_verrouille).toBe(false)
    expect(await jeton(ouvert.dossier, 'garant')).toBeNull()
    // Le lien de sa candidature d'origine repart, et c'est lui qui porte la demande.
    const apres = await jeton(a, 'garant')
    expect(apres).not.toBeNull()
    expect(apres).not.toBe(avant)
    expect(await lire('livraisons_liens', "dossier_id=$1 and partie='garant'", [a])).toHaveLength(1)
    // Chaque courriel lit la demande de son cote : le lien de l'origine la
    // porte, la relance de la nouvelle candidature la rappelle.
    await devenir(db, 'serveur')
    const lue = (dossierLu: string, aLaSource: boolean | null) =>
      scalaire('demande_de_presentation', { le_dossier: dossierLu, a_la_source: aLaSource })
    expect(await lue(a, true)).toBe('Agence agence-b.invalid')
    expect(await lue(ouvert.dossier, false)).toBe('Agence agence-b.invalid')
    expect(await lue(a, false)).toBeNull()
    expect(await lue(ouvert.dossier, true)).toBeNull()
    expect(await lue(a, null)).toBeNull()
    expect(await etapes(ouvert.dossier)).toContain('garant_designe')
  })

  test('n existe pas quand le garant de l origine n a rien commence, ou qu elle n en a pas', async () => {
    for (const colonnes of [{ email_garant: GARANT }, { email_garant: null }]) {
      const a = await origine(colonnes, 0)
      const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
      expect(ouvert.demande).toBe(false)
      expect(await presentation(ouvert.dossier)).toBeUndefined()
      expect((await ligne(ouvert.dossier)).email_garant).toBeNull()
      const vue = (await mesCandidatures(ouvert.dossier))!
      expect(vue.presentation).toBeNull()
      expect(vue.proposable).toBe(false)
      expect(vue.garant_origine).toBeNull()
    }
  })

  test('attend le paiement de la candidature, puis se demande d un geste', async () => {
    const a = await origine({}, 2, true)
    const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
    // L'origine a ete ouverte par son agence : rien n'est regle dans la recherche.
    expect(ouvert.demande).toBe(false)
    expect((await mesCandidatures(ouvert.dossier))!.proposable).toBe(false)
    await devenirPorteur(db, ouvert.dossier, 'locataire')
    expect(await echec(() => db.query('select public.demander_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    await payer(ouvert.dossier)
    const vue = (await mesCandidatures(ouvert.dossier))!
    expect(vue.proposable).toBe(true)
    expect(vue.garant_origine).toBe(GARANT)
    await devenirPorteur(db, ouvert.dossier, 'locataire')
    expect(await scalaire('demander_presentation')).toBe(a)
    expect((await presentation(ouvert.dossier))!.etat).toBe('demandee')
  })

  test('remplace le garant que le locataire avait d abord designe, et retire son lien', async () => {
    const a = await origine()
    // La demande retiree, le locataire designe quelqu'un d'autre, puis se ravise.
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    await devenirPorteur(db, b, 'locataire')
    expect(await scalaire('retirer_demande_presentation')).toBe(true)
    expect(await presentation(b)).toBeUndefined()
    expect((await ligne(b)).email_garant).toBeNull()
    await devenirPorteur(db, b, 'locataire')
    await db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')")
    expect(await jeton(b, 'garant')).not.toBeNull()
    await devenirPorteur(db, b, 'locataire')
    expect(await scalaire('demander_presentation')).toBe(a)
    expect((await ligne(b)).email_garant).toBe(GARANT)
    expect(await jeton(b, 'garant')).toBeNull()
    expect(await lire('livraisons_liens', "dossier_id=$1 and partie='garant'", [b])).toHaveLength(0)
  })

  test('se retire tant que le garant n a pas repondu, par le locataire seulement', async () => {
    const { a, b } = await demandeEnCours()
    // Ni le garant de l'une, ni celui de l'autre : demander et retirer sont au locataire.
    for (const dossierId of [a, b]) {
      await devenirPorteur(db, dossierId, 'garant')
      for (const fonction of ['demander_presentation', 'retirer_demande_presentation'])
        expect(await echec(() => db.query(`select public.${fonction}()`)), fonction).toMatch(
          /Acces refuse/,
        )
    }
    expect((await presentation(b))!.etat).toBe('demandee')
    await devenirPorteur(db, a, 'locataire')
    expect(await echec(() => db.query('select public.retirer_demande_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    await devenirPorteur(db, b, 'locataire')
    expect(await scalaire('retirer_demande_presentation')).toBe(true)
    expect(await echec(() => db.query('select public.retirer_demande_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    await devenir(db, 'serveur')
    expect(
      await scalaire('demande_de_presentation', { le_dossier: a, a_la_source: true }),
    ).toBeNull()
  })

  test('designer un garant par le formulaire habituel, c est y renoncer', async () => {
    const { b } = await demandeEnCours()
    await devenirPorteur(db, b, 'locataire')
    await db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')")
    expect(await presentation(b)).toBeUndefined()
    expect((await ligne(b)).email_garant).toBe('autre@example.invalid')
  })

  test('tombe quand le garant de la candidature d origine change', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query('update dossiers set garant_verrouille=false where id=$1', [a])
    await db.query("update dossiers set email_garant='nouveau@example.invalid' where id=$1", [a])
    expect(await presentation(b)).toBeUndefined()
  })

  test('ne se propose ni au garant qui serait le locataire, ni pour une demonstration', async () => {
    const a = await origine({ email_garant: 'Locataire@Example.invalid' })
    expect((await ouvrir(a, { agence: 'agence-b.invalid' })).demande).toBe(false)
  })

  test('ce que le locataire voit : ses candidatures, la demande, et rien de plus', async () => {
    await logement(agenceB)
    const a = await origine()
    const b = (await ouvrir(a, { code: CODE })).dossier
    const depuisB = (await mesCandidatures(b))!
    expect(depuisB.a_regler).toBe(false)
    expect(depuisB.ouvrable).toBe(true)
    expect(depuisB.candidatures.map((c) => [c.dossier, c.agence, c.logement, c.courante])).toEqual([
      [a, 'Agence agence-a.invalid', null, false],
      [b, 'Agence agence-b.invalid', 'T2 rue des Lilas', true],
    ])
    expect(depuisB.presentation).toMatchObject({
      etat: 'demandee',
      agence: 'Agence agence-b.invalid',
      garant: GARANT,
      repondue_le: null,
    })
    expect(depuisB.proposable).toBe(false)
    expect(JSON.stringify(depuisB)).not.toMatch(/piece|chemin|jti/)

    const depuisA = (await mesCandidatures(a))!
    expect(depuisA.candidatures.map((c) => c.courante)).toEqual([true, false])
    expect(depuisA.presentation).toBeNull()

    // Un dossier hors de toute recherche : la lecture repond quand meme.
    const seul = await dossier({ agence_id: agenceA })
    expect(await mesCandidatures(seul)).toEqual({
      a_regler: false,
      reglee: false,
      ouvrable: true,
      candidatures: [],
      presentation: null,
      proposable: false,
      garant_origine: null,
    })
    expect(await mesCandidatures(a, 'garant')).toBeNull()
  })
})

describe('le garant repond depuis sa candidature d origine', () => {
  test('il voit la demande : l agence, le logement, le locataire, et ce qui serait copie', async () => {
    await logement(agenceB)
    const a = await origine({}, 3)
    const b = (await ouvrir(a, { code: CODE })).dossier
    const vue = (await mesPresentations(a))!
    expect(vue.recue).toBeNull()
    expect(vue.demandes).toHaveLength(1)
    expect(vue.demandes[0]).toMatchObject({
      dossier: b,
      agence: 'Agence agence-b.invalid',
      logement: 'T2 rue des Lilas',
      locataire: LOCATAIRE,
      etat: 'demandee',
      repondue_le: null,
      terminee_le: null,
      copiees: 0,
      echecs: null,
      a_copier: 3,
    })
    expect(await mesPresentations(a, 'locataire')).toBeNull()
  })

  test('arrive dans la nouvelle candidature par un autre chemin, il lit qu une demande l attend ailleurs', async () => {
    const { a, b } = await demandeEnCours()
    // Du cote de la source, rien ne « l'attend ailleurs » : la demande est la.
    expect((await mesPresentations(a))!.attendue).toBeNull()
    const vue = (await mesPresentations(b))!
    expect(vue).toEqual({ demandes: [], recue: null, attendue: 'Agence agence-b.invalid' })
    // Le locataire de cette candidature n'en lit rien par cette fonction.
    expect(await mesPresentations(b, 'locataire')).toBeNull()

    // Une fois la reponse donnee, plus rien n'attend.
    await garant(a, 'accepter_presentation', b)
    const apres = (await mesPresentations(b))!
    expect(apres.attendue).toBeNull()
    expect(apres.recue).toMatchObject({ agence: 'Agence agence-b.invalid', terminee_le: null })
  })

  test('une demande refusee, ou dont l origine a disparu, n attend plus personne', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='expire' where id=$1", [a])
    expect((await mesPresentations(b))!.attendue).toBeNull()
    // Le courriel de relance ne la lui rappelle plus non plus, d'aucun cote.
    const rappels = async () => {
      await devenir(db, 'serveur')
      return [
        await scalaire('demande_de_presentation', { le_dossier: a, a_la_source: true }),
        await scalaire('demande_de_presentation', { le_dossier: b, a_la_source: false }),
      ]
    }
    expect(await rappels()).toEqual([null, null])
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [a])
    expect((await mesPresentations(b))!.attendue).toBe('Agence agence-b.invalid')
    expect(await rappels()).toEqual(['Agence agence-b.invalid', 'Agence agence-b.invalid'])
    // La candidature refermee par son agence : il n'a plus rien a y presenter.
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [b])
    expect((await mesPresentations(b))!.attendue).toBeNull()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='ouvert' where id=$1", [b])
    await garant(a, 'refuser_presentation', b)
    // Le refus a retire le garant de la nouvelle candidature : son lien n'y
    // ouvre plus rien, et la base ne lui annonce plus rien non plus.
    await redevenirProprietaire(db)
    expect((await presentation(b))!.etat).toBe('refusee')
    expect((await mesPresentations(b))!.attendue).toBeNull()
  })

  test('une demande dont la candidature n attend plus rien ne s affiche plus', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [b])
    expect((await mesPresentations(a))!.demandes).toEqual([])
    await devenir(db, 'serveur')
    expect(
      await scalaire('demande_de_presentation', { le_dossier: a, a_la_source: true }),
    ).toBeNull()
    expect(
      await scalaire('demande_de_presentation', { le_dossier: b, a_la_source: false }),
    ).toBeNull()
  })

  test('une demande que l accord refuserait ne s affiche pas non plus', async () => {
    // Les memes etats que l'accord refuse : la liste ne propose jamais un
    // geste qui echouerait. Aucun ne nait de lui-meme aujourd'hui.
    const cas: [string, string, boolean][] = [
      ['autre agence', `update dossiers set agence_id='${agenceA}' where id=$1`, false],
      ['demonstration', 'update dossiers set demonstration=true where id=$1', false],
      [
        'a regler',
        `update recherches set reglee_le=null
          where id=(select recherche_id from candidatures_recherche where dossier_id=$1)`,
        false,
      ],
      [
        'autre garant',
        "update dossiers set email_garant='autre@example.invalid' where id=$1",
        true,
      ],
    ]
    for (const [nom, requete, sansDeclencheur] of cas) {
      const { a, b } = await demandeEnCours()
      expect((await mesPresentations(a))!.demandes, nom).toHaveLength(1)
      await redevenirProprietaire(db)
      if (sansDeclencheur)
        await db.query('alter table public.dossiers disable trigger presentation_suit_le_garant')
      try {
        await db.query(requete, [b])
      } finally {
        if (sansDeclencheur)
          await db.query('alter table public.dossiers enable trigger presentation_suit_le_garant')
      }
      expect((await presentation(b))?.etat, nom).toBe('demandee')
      expect((await mesPresentations(a))!.demandes, nom).toEqual([])
    }
  })

  test('son accord : note avec sa version, il fige le garant de la nouvelle candidature', async () => {
    const { a, b } = await demandeEnCours()
    expect((await garant(a, 'accepter_presentation', b))[0]).toEqual({
      accepter_presentation: true,
    })
    const p = (await presentation(b))!
    expect(p.etat).toBe('acceptee')
    expect(p.consentement_version).toBe('presentation-v1')
    expect(p.repondue_le).not.toBeNull()
    expect(p.terminee_le).toBeNull()
    expect((await ligne(b)).garant_verrouille).toBe(true)
    expect(await etapes(b)).toContain('dossier_presente')
    // Le locataire ne peut plus designer quelqu'un d'autre, ni retirer la demande.
    await devenirPorteur(db, b, 'locataire')
    expect(
      await echec(() =>
        db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')"),
      ),
    ).toMatch(/ne peut pas etre remplace/)
    expect(await echec(() => db.query('select public.retirer_demande_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    expect((await mesCandidatures(b))!.presentation).toMatchObject({ etat: 'acceptee' })
    // Un accord ne se donne qu'une fois.
    expect(await refusGarant(a, 'accepter_presentation', b)).toMatch(SANS_PRESENTATION)
    expect(await refusGarant(a, 'refuser_presentation', b)).toMatch(SANS_PRESENTATION)
  })

  test('seul le garant de la candidature d origine repond', async () => {
    const { a, b } = await demandeEnCours()
    const etranger = await origine({ email_locataire: 'voisin@example.invalid' })
    for (const fonction of ['accepter_presentation', 'refuser_presentation']) {
      expect(await refusGarant(etranger, fonction, b), fonction).toMatch(SANS_PRESENTATION)
      expect(await refusGarant(a, fonction, randomUUID()), fonction).toMatch(SANS_PRESENTATION)
      await devenirPorteur(db, a, 'locataire')
      expect(await echec(() => db.query(`select public.${fonction}($1)`, [b])), fonction).toMatch(
        /Acces refuse/,
      )
    }
    // Le garant de la destination elle-meme n'a aucun lien pour repondre d'ici.
    expect(await refusGarant(b, 'accepter_presentation', b)).toMatch(SANS_PRESENTATION)
    expect((await presentation(b))!.etat).toBe('demandee')
  })

  test('le lien de copie et la fin de la copie ne se demandent que par ce garant', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    const etranger = await origine({ email_locataire: 'voisin@example.invalid' })
    const appels: [string, unknown[]][] = [
      ['ouvrir_presentation', []],
      ['terminer_presentation', [0]],
    ]
    for (const [fonction, suite] of appels) {
      expect(await refusGarant(etranger, fonction, b, ...suite), fonction).toMatch(
        SANS_PRESENTATION,
      )
      const places = [b, ...suite].map((_, i) => `$${i + 1}`).join(',')
      for (const dossierId of [a, b]) {
        await devenirPorteur(db, dossierId, 'locataire')
        expect(
          await echec(() => db.query(`select * from public.${fonction}(${places})`, [b, ...suite])),
          fonction,
        ).toMatch(/Acces refuse/)
      }
    }
    expect((await presentation(b))!.terminee_le).toBeNull()
    expect(await jeton(b, 'garant')).toBeNull()
  })

  test('l accord est refuse quand la candidature a change entre-temps', async () => {
    const cas: [string, string][] = [
      ['refusee par l agence', "update dossiers set statut='refuse' where id=$1"],
      [
        'echue',
        "update dossiers set cree_le=now()-interval '2 days', expire_le=now()-interval '1 second' where id=$1",
      ],
      ['autre agence', `update dossiers set agence_id='${agenceA}' where id=$1`],
      // Deux etats que rien ne produit aujourd'hui : l'accord les refuse quand meme.
      ['demonstration', 'update dossiers set demonstration=true where id=$1'],
      [
        'a regler',
        `update recherches set reglee_le=null
          where id=(select recherche_id from candidatures_recherche where dossier_id=$1)`,
      ],
    ]
    for (const [nom, requete] of cas) {
      const { a, b } = await demandeEnCours()
      await redevenirProprietaire(db)
      await db.query(requete, [b])
      if (nom === 'a regler') expect(await aRegler(b), nom).toBe(true)
      expect(await refusGarant(a, 'accepter_presentation', b), nom).toMatch(
        nom === 'echue' ? /Presentation indisponible|Acces refuse/ : SANS_PRESENTATION,
      )
      expect((await presentation(b))?.etat, nom).toBe('demandee')
    }
  })

  test('l accord est refuse quand les deux candidatures n ont plus le meme garant, meme si la demande est restee', async () => {
    // Un etat qui ne nait pas de lui-meme : la demande tombe des que le garant
    // de l'une des deux candidatures change. L'accord le refuse quand meme,
    // pour le jour ou ce declencheur ne passerait pas.
    const cas: [string, string][] = [
      ['autre garant ici', "update dossiers set email_garant='autre@example.invalid' where id=$1"],
      ['plus de garant ici', 'update dossiers set email_garant=null where id=$1'],
    ]
    for (const [nom, requete] of cas) {
      const { a, b } = await demandeEnCours()
      await redevenirProprietaire(db)
      await db.query('alter table public.dossiers disable trigger presentation_suit_le_garant')
      try {
        await db.query(requete, [b])
      } finally {
        await db.query('alter table public.dossiers enable trigger presentation_suit_le_garant')
      }
      expect((await presentation(b))?.etat, nom).toBe('demandee')
      expect(await refusGarant(a, 'accepter_presentation', b), nom).toMatch(SANS_PRESENTATION)
      expect((await presentation(b))?.etat, nom).toBe('demandee')
      expect((await ligne(b)).garant_verrouille, nom).toBe(false)
    }
  })

  test('le lien vers la nouvelle candidature n existe que le temps de la copie', async () => {
    const { a, b } = await demandeEnCours()
    expect(await refusGarant(a, 'ouvrir_presentation', b)).toMatch(SANS_PRESENTATION)
    await garant(a, 'accepter_presentation', b)
    const premier = (await garant(a, 'ouvrir_presentation', b))[0]!
    expect(premier.jti).toBe(await jeton(b, 'garant'))
    // Un second appel rend le meme lien : rien n'est revoque en chemin.
    const second = (await garant(a, 'ouvrir_presentation', b))[0]!
    expect(second.jti).toBe(premier.jti)
    expect(await lire('livraisons_liens', "dossier_id=$1 and partie='garant'", [b])).toHaveLength(1)

    const fin = (await garant(a, 'terminer_presentation', b, 0))[0]!
    expect(fin.jti).toBe(premier.jti)
    expect(await refusGarant(a, 'ouvrir_presentation', b)).toMatch(SANS_PRESENTATION)
    expect(await refusGarant(a, 'terminer_presentation', b, 0)).toMatch(SANS_PRESENTATION)
  })

  test('ce lien part avec les mots de l accord : la base nomme l agence, apres l accord seulement', async () => {
    const { a, b } = await demandeEnCours()
    const recue = async (dossierLu: string) => {
      await devenir(db, 'serveur')
      return scalaire('presentation_recue', { le_dossier: dossierLu })
    }
    // Tant que le garant n'a pas repondu, rien : un lien de garant garderait
    // ses mots habituels.
    expect(await recue(b)).toBeNull()
    await garant(a, 'accepter_presentation', b)
    await garant(a, 'ouvrir_presentation', b)
    expect(await recue(b)).toBe('Agence agence-b.invalid')
    // La candidature d'origine n'a rien recu : son lien ne change pas de mots.
    expect(await recue(a)).toBeNull()
    // Ni le garant ni le locataire ne lisent cette fonction, d'aucun cote.
    for (const dossierLu of [a, b])
      expect(
        await refusSous('porteur_lien', `select public.presentation_recue('${dossierLu}')`),
      ).toMatch(/permission denied/)
    // La copie finie, le lien garde ces mots tant que la candidature est ouverte.
    await garant(a, 'terminer_presentation', b, 0)
    expect(await recue(b)).toBe('Agence agence-b.invalid')
    const cas: [string, string, string][] = [
      [
        'prise par l agence',
        "update dossiers set statut='transmis' where id=$1",
        "update dossiers set statut='depot_en_cours' where id=$1",
      ],
      [
        'refusee par l agence',
        "update dossiers set statut='refuse' where id=$1",
        "update dossiers set statut='depot_en_cours' where id=$1",
      ],
      // Un etat que rien ne produit aujourd'hui : sans ce verrou, l'adresse du
      // garant aurait pu changer depuis l'accord.
      [
        'au garant libere',
        'update dossiers set garant_verrouille=false where id=$1',
        'update dossiers set garant_verrouille=true where id=$1',
      ],
    ]
    for (const [nom, changer, remettre] of cas) {
      await redevenirProprietaire(db)
      await db.query(changer, [b])
      expect(await recue(b), nom).toBeNull()
      await redevenirProprietaire(db)
      await db.query(remettre, [b])
      expect(await recue(b), nom).toBe('Agence agence-b.invalid')
    }
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '2 days', expire_le=now()-interval '1 second' where id=$1",
      [b],
    )
    expect(await recue(b)).toBeNull()

    // Un refus ne change les mots d'aucun lien.
    const { a: c, b: d } = await demandeEnCours()
    await garant(c, 'refuser_presentation', d)
    expect(await recue(d)).toBeNull()
    expect(await recue(c)).toBeNull()
  })

  test('la candidature refermee par l agence pendant la copie ne rend plus de lien, et quitte la liste du garant', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    await garant(a, 'ouvrir_presentation', b)
    expect((await mesPresentations(a))!.demandes).toHaveLength(1)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [b])
    expect(await refusGarant(a, 'ouvrir_presentation', b)).toMatch(SANS_PRESENTATION)
    expect((await mesPresentations(a))!.demandes).toEqual([])
    // Une copie menee a son terme reste dans ses reponses, quoi que devienne la candidature.
    const { a: c, b: d } = await demandeEnCours()
    await garant(c, 'accepter_presentation', d)
    await garant(c, 'terminer_presentation', d, 0)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [d])
    expect((await mesPresentations(c))!.demandes).toHaveLength(1)
  })

  test('une copie de presentation n entre que sous un accord en cours, pour ces deux candidatures', async () => {
    const a = await origine({}, 3)
    const [p1, p2, p3] = (await lire('pieces', 'dossier_id=$1 order by depose_le,id', [a])).map(
      (p) => String(p.id),
    )
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier

    // Avant l'accord : aucun lien de garant sur la destination, donc rien a
    // signer ; et meme avec un lien, la provenance serait refusee.
    await redevenirProprietaire(db)
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values($1,'garant',gen_random_uuid(),now()+interval '1 day')",
      [b],
    )
    expect(await echec(() => copier(a, b, p1!))).toMatch(/Copie non autorisee/)

    await garant(a, 'accepter_presentation', b)
    await garant(a, 'ouvrir_presentation', b)
    await copier(a, b, p1!)
    await copier(a, b, p2!)
    const provenances = await lire('provenances_pieces', 'dossier_id=$1', [b])
    expect(provenances.map((p) => p.consentement_version)).toEqual([
      'presentation-v1',
      'presentation-v1',
    ])
    expect(new Set(provenances.map((p) => p.source_piece_id))).toEqual(new Set([p1, p2]))
    // La meme piece n'entre pas deux fois, et une autre source n'entre pas du tout.
    expect(await echec(() => copier(a, b, p1!))).toMatch(/unique/)
    const etranger = await origine({ email_locataire: 'voisin@example.invalid' }, 1)
    const pieceEtrangere = String((await lire('pieces', 'dossier_id=$1', [etranger]))[0]!.id)
    expect(await echec(() => copier(etranger, b, pieceEtrangere))).toMatch(/Copie non autorisee/)

    const vue = (await mesPresentations(a))!.demandes[0]!
    expect(vue).toMatchObject({ etat: 'acceptee', copiees: 2, a_copier: 1, terminee_le: null })

    // La fin de la copie compte ce qui est inscrit, et ferme la porte.
    await garant(a, 'terminer_presentation', b, 1)
    const p = (await presentation(b))!
    expect(p.pieces_copiees).toBe(2)
    expect(p.pieces_en_echec).toBe(1)
    expect(p.terminee_le).not.toBeNull()
    expect(await echec(() => copier(a, b, p3!))).toMatch(/Copie non autorisee/)
    expect((await mesPresentations(a))!.demandes[0]).toMatchObject({
      copiees: 2,
      echecs: 1,
      a_copier: 0,
    })
    expect((await mesPresentations(b))!.recue).toMatchObject({
      agence: 'Agence agence-b.invalid',
      copiees: 2,
      echecs: 1,
      origine: (await ligne(a)).reference,
    })
    // La copie volontaire de la 0056, piece par piece, ne depend d'aucun accord.
    await copier(a, b, p3!, 'copie-v1')
    expect(
      (await lire('provenances_pieces', 'dossier_id=$1 and source_piece_id=$2', [b, p3]))[0]!
        .consentement_version,
    ).toBe('copie-v1')
  })

  test('le bilan de la copie se borne, et ne s ecrit qu une fois', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    for (const echecs of [-1, 21, null])
      expect(await refusGarant(a, 'terminer_presentation', b, echecs)).toMatch(SANS_PRESENTATION)
    await garant(a, 'terminer_presentation', b, 2)
    const p = (await presentation(b))!
    expect([p.pieces_copiees, p.pieces_en_echec]).toEqual([0, 2])
  })

  test('le bilan ne compte que les copies de la presentation, pas une copie volontaire faite a cote', async () => {
    const a = await origine({}, 2)
    const [p1, p2] = (await lire('pieces', 'dossier_id=$1 order by depose_le,id', [a])).map((p) =>
      String(p.id),
    )
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    await garant(a, 'accepter_presentation', b)
    await garant(a, 'ouvrir_presentation', b)
    // Le garant copie lui-meme une piece, par la reutilisation de la 0056 :
    // elle n'est plus a copier, et elle ne se compte pas dans la presentation.
    await copier(a, b, p1!, 'copie-v1')
    await copier(a, b, p2!)
    expect((await mesPresentations(a))!.demandes[0]).toMatchObject({ copiees: 1, a_copier: 0 })
    await garant(a, 'terminer_presentation', b, 0)
    expect((await presentation(b))!.pieces_copiees).toBe(1)
    expect((await mesPresentations(a))!.demandes[0]).toMatchObject({ copiees: 1, echecs: 0 })
    expect((await mesPresentations(b))!.recue).toMatchObject({ copiees: 1, echecs: 0 })
  })

  test('son refus : tenu, le locataire prevenu, et la demande ne se refait pas', async () => {
    const { a, b } = await demandeEnCours()
    expect((await garant(a, 'refuser_presentation', b))[0]).toEqual({ refuser_presentation: true })
    const p = (await presentation(b))!
    expect(p.etat).toBe('refusee')
    expect(p.consentement_version).toBeNull()
    expect((await ligne(b)).email_garant).toBeNull()
    expect(await jeton(b, 'garant')).toBeNull()
    expect(await etapes(b)).toContain('presentation_refusee')
    expect(await notifications(b)).toContain('presentation_refusee')

    await devenir(db, 'serveur')
    const livrables = (
      await db.query<{ dossier: { statut: string; email_garant: string | null } }>(
        'select * from public.notifications_a_livrer($1)',
        [b],
      )
    ).rows.map((n) => n.dossier.statut)
    expect(livrables).toContain('presentation_refusee')

    // La nouvelle ne vaut que tant que le refus est la et que la candidature
    // attend encore un garant : sinon, elle ne part pas.
    for (const requete of [
      'delete from presentations_garant where dossier_id=$1',
      "update dossiers set statut='refuse' where id=$1",
    ]) {
      await redevenirProprietaire(db)
      await db.exec('savepoint sans_objet')
      await db.query(requete, [b])
      await devenir(db, 'serveur')
      expect(
        (
          await db.query<{ dossier: { statut: string } }>(
            'select * from public.notifications_a_livrer($1)',
            [b],
          )
        ).rows.map((n) => n.dossier.statut),
        requete,
      ).not.toContain('presentation_refusee')
      await redevenirProprietaire(db)
      await db.exec('rollback to savepoint sans_objet')
    }

    const vue = (await mesCandidatures(b))!
    expect(vue.presentation).toMatchObject({ etat: 'refusee' })
    expect(vue.proposable).toBe(false)
    await devenirPorteur(db, b, 'locataire')
    expect(await echec(() => db.query('select public.demander_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    expect(await refusGarant(a, 'accepter_presentation', b)).toMatch(SANS_PRESENTATION)
    expect((await mesPresentations(a))!.demandes[0]).toMatchObject({ etat: 'refusee', a_copier: 0 })

    // Le locataire designe quelqu'un d'autre : la nouvelle n'a plus lieu de partir.
    await devenirPorteur(db, b, 'locataire')
    await db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')")
    expect((await presentation(b))!.etat).toBe('refusee')
    await devenir(db, 'serveur')
    const apres = (
      await db.query<{ dossier: { statut: string } }>(
        'select * from public.notifications_a_livrer($1)',
        [b],
      )
    ).rows.map((n) => n.dossier.statut)
    expect(apres).not.toContain('presentation_refusee')
  })
})

describe('son refus quand la candidature ne s y prete plus', () => {
  test('refermee par son agence, elle garde son garant, et personne n est prevenu', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [b])
    expect((await garant(a, 'refuser_presentation', b))[0]).toEqual({ refuser_presentation: true })
    expect((await presentation(b))!.etat).toBe('refusee')
    expect((await ligne(b)).email_garant).toBe(GARANT)
    expect(await notifications(b)).not.toContain('presentation_refusee')
  })

  test('une demonstration ne fait partir aucun courriel', async () => {
    // Aucune candidature ouverte d'ici n'est une demonstration : le refus s'en garde quand meme.
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query('update dossiers set demonstration=true where id=$1', [b])
    expect((await garant(a, 'refuser_presentation', b))[0]).toEqual({ refuser_presentation: true })
    expect((await ligne(b)).email_garant).toBeNull()
    expect(await notifications(b)).not.toContain('presentation_refusee')
  })
})

describe('le garant a deja commence son dossier dans la nouvelle candidature', () => {
  test('son refus ne le retire pas de la candidature, et ne previent personne', async () => {
    const { a, b } = await demandeEnCours()
    // Arrive dans la nouvelle candidature par un autre chemin, il y a depose
    // une piece : la candidature le garde, quoi qu'il reponde a la demande.
    await piece(b)
    expect((await ligne(b)).garant_verrouille).toBe(true)
    expect((await presentation(b))!.etat).toBe('demandee')
    // Son lien de cette candidature ne parle pas d'un accord qu'il n'a pas
    // donne : ni avant sa reponse, ni apres son refus.
    const recue = async () => {
      await devenir(db, 'serveur')
      return scalaire('presentation_recue', { le_dossier: b })
    }
    expect(await recue()).toBeNull()
    expect((await garant(a, 'refuser_presentation', b))[0]).toEqual({ refuser_presentation: true })
    expect((await presentation(b))!.etat).toBe('refusee')
    expect((await ligne(b)).email_garant).toBe(GARANT)
    expect(await notifications(b)).not.toContain('presentation_refusee')
    expect(await recue()).toBeNull()
  })

  test('le retrait de la demande par le locataire ne le retire pas non plus', async () => {
    const { b } = await demandeEnCours()
    await piece(b)
    await devenirPorteur(db, b, 'locataire')
    expect(await scalaire('retirer_demande_presentation')).toBe(true)
    expect(await presentation(b)).toBeUndefined()
    expect((await ligne(b)).email_garant).toBe(GARANT)
  })

  test('la demande ne se propose plus, et ne remplace pas ce garant', async () => {
    const { b } = await demandeEnCours()
    await devenirPorteur(db, b, 'locataire')
    await db.query('select public.retirer_demande_presentation()')
    expect((await mesCandidatures(b))!.proposable).toBe(true)
    // Le locataire designe quelqu'un d'autre, qui depose une premiere piece.
    await devenirPorteur(db, b, 'locataire')
    await db.query("select * from public.designer_garant_avec_lien('autre@example.invalid')")
    await piece(b)
    expect((await ligne(b)).garant_verrouille).toBe(true)
    const vue = (await mesCandidatures(b))!
    expect([vue.proposable, vue.garant_origine]).toEqual([false, null])
    await devenirPorteur(db, b, 'locataire')
    expect(await echec(() => db.query('select public.demander_presentation()'))).toMatch(
      SANS_PRESENTATION,
    )
    expect((await ligne(b)).email_garant).toBe('autre@example.invalid')
    expect(await presentation(b)).toBeUndefined()
  })
})

describe('passer d une candidature a l autre', () => {
  test('rend le lien qui vit encore, sans rien revoquer ni rien envoyer', async () => {
    const a = await origine()
    const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
    await redevenirProprietaire(db)
    await db.query('delete from livraisons_liens where dossier_id=$1', [ouvert.dossier])
    await devenirPorteur(db, a, 'locataire')
    const { rows } = await db.query<{ jti: string }>(
      'select * from public.entrer_dans_candidature($1)',
      [ouvert.dossier],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.jti).toBe(ouvert.jti)
    expect(await lire('livraisons_liens', 'dossier_id=$1', [ouvert.dossier])).toHaveLength(0)
  })

  test('emet un lien neuf quand il n en reste pas', async () => {
    const a = await origine()
    const ouvert = await ouvrir(a, { agence: 'agence-b.invalid' })
    await redevenirProprietaire(db)
    await db.query("delete from jetons_actifs where dossier_id=$1 and partie='locataire'", [
      ouvert.dossier,
    ])
    await devenirPorteur(db, a, 'locataire')
    const { rows } = await db.query<{ jti: string }>(
      'select * from public.entrer_dans_candidature($1)',
      [ouvert.dossier],
    )
    expect(rows[0]!.jti).not.toBe(ouvert.jti)
    expect(await jeton(ouvert.dossier, 'locataire')).toBe(rows[0]!.jti)
  })

  test('refuse un dossier hors de la recherche, le sien, une candidature echue, et le garant', async () => {
    const a = await origine()
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    const ailleurs = await dossier({ agence_id: agenceA })
    await devenirPorteur(db, a, 'locataire')
    for (const cible of [ailleurs, a, randomUUID()])
      expect(
        await echec(() => db.query('select * from public.entrer_dans_candidature($1)', [cible])),
      ).toMatch(INDISPONIBLE)
    await devenirPorteur(db, a, 'garant')
    expect(
      await echec(() => db.query('select * from public.entrer_dans_candidature($1)', [b])),
    ).toMatch(/Acces refuse/)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='expire' where id=$1", [b])
    await devenirPorteur(db, a, 'locataire')
    expect(
      await echec(() => db.query('select * from public.entrer_dans_candidature($1)', [b])),
    ).toMatch(INDISPONIBLE)
    // Un dossier etranger ne passe pas non plus par sa propre recherche.
    const autre = await origine({ email_locataire: 'voisin@example.invalid' })
    const sienne = (await ouvrir(autre, { agence: 'agence-b.invalid' })).dossier
    await devenirPorteur(db, a, 'locataire')
    expect(
      await echec(() => db.query('select * from public.entrer_dans_candidature($1)', [sienne])),
    ).toMatch(INDISPONIBLE)
  })
})

describe('la vie de la recherche', () => {
  test('une candidature au coffre purge ne se liste plus et ne s ouvre plus, meme restee dans la recherche', async () => {
    // Le declencheur de la purge la retire de la recherche ; les deux lectures
    // l'ecartent quand meme, pour le jour ou il ne passerait pas.
    const a = await origine()
    const b = (await ouvrir(a, { agence: 'agence-b.invalid' })).dossier
    await redevenirProprietaire(db)
    await db.query('alter table public.dossiers disable trigger candidature_purgee')
    try {
      await db.query('update dossiers set coffre_purge_le=now() where id=$1', [b])
    } finally {
      await db.query('alter table public.dossiers enable trigger candidature_purgee')
    }
    expect(await lire('candidatures_recherche', 'dossier_id=$1', [b])).toHaveLength(1)
    expect((await mesCandidatures(a))!.candidatures.map((c) => c.dossier)).toEqual([a])
    await devenirPorteur(db, a, 'locataire')
    expect(
      await echec(() => db.query('select * from public.entrer_dans_candidature($1)', [b])),
    ).toMatch(INDISPONIBLE)
  })

  test('une candidature emporte sa ligne et sa demande ; la derniere emporte la recherche', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [b])
    expect(await lire('presentations_garant', 'true')).toHaveLength(0)
    expect(await lire('candidatures_recherche', 'true')).toHaveLength(1)
    expect(await lire('recherches', 'true')).toHaveLength(1)
    await db.query('delete from dossiers where id=$1', [a])
    expect(await lire('candidatures_recherche', 'true')).toHaveLength(0)
    expect(await lire('recherches', 'true')).toHaveLength(0)
  })

  test('l accord survit a la candidature d origine ; une demande sans origine ne dit plus rien', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    const attente = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id = any($1)', [[a, attente.a]])
    const garde = (await presentation(b))!
    expect(garde.etat).toBe('acceptee')
    expect(garde.source_id).toBeNull()
    expect((await mesCandidatures(b))!.presentation).toMatchObject({ etat: 'acceptee' })
    expect((await presentation(attente.b))!.source_id).toBeNull()
    expect((await mesCandidatures(attente.b))!.presentation).toBeNull()
    await devenir(db, 'serveur')
    expect(
      await scalaire('demande_de_presentation', { le_dossier: attente.b, a_la_source: false }),
    ).toBeNull()
  })

  test('la purge d une candidature echue ne laisse rien derriere elle', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [b],
    )
    await devenir(db, 'serveur')
    expect(await scalaire('purger_les_dossiers_expires')).toBe(1)
    expect(await lire('dossiers', 'id=$1', [b])).toHaveLength(0)
    expect(await lire('presentations_garant', 'true')).toHaveLength(0)
    expect((await lire('candidatures_recherche', 'true')).map((m) => m.dossier_id)).toEqual([a])
  })

  test('la purge du coffre d un dossier signe garde sa ligne, pas sa place dans la recherche ni l accord de son garant', async () => {
    // La candidature qui a recu les pieces est signee, puis son coffre purge.
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    // Une autre candidature de la meme recherche, ouverte depuis celle-ci.
    await redevenirProprietaire(db)
    await agence('agence-c.invalid')
    const { dossier: c } = await ouvrir(b, { agence: 'agence-c.invalid' })
    await redevenirProprietaire(db)
    expect((await lire('candidatures_recherche', 'dossier_id=$1', [c]))[0]!.origine_id).toBe(b)
    await db.query(
      "update dossiers set statut='signe', cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [b],
    )
    await devenir(db, 'serveur')
    expect(await scalaire('purger_les_dossiers_expires')).toBe(1)
    const signe = await ligne(b)
    expect(signe.statut).toBe('signe')
    expect(signe.coffre_purge_le).not.toBeNull()
    // Ni l'accord du garant, ni la place dans la recherche ne survivent au coffre.
    expect(await presentation(b)).toBeUndefined()
    expect(
      (await lire('candidatures_recherche', 'true'))
        .map((m) => [m.dossier_id, m.origine_id])
        .sort(),
    ).toEqual(
      [
        [a, null],
        [c, null],
      ].sort(),
    )
    // Les candidatures en vie restent couvertes par le paiement de la recherche.
    expect(await aRegler(c)).toBe(false)
    expect((await mesCandidatures(c))!.candidatures.map((x) => x.dossier).sort()).toEqual(
      [a, c].sort(),
    )
  })

  test('la purge du coffre de la candidature d origine, signee, detache les accords et les demandes qui en viennent', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    const attente = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query(
      "update dossiers set statut='signe', cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=any($1)",
      [[a, attente.a]],
    )
    await devenir(db, 'serveur')
    expect(await scalaire('purger_les_dossiers_expires')).toBe(2)
    // Comme apres la disparition de l'origine : l'accord reste, sans sa source.
    const garde = (await presentation(b))!
    expect(garde.etat).toBe('acceptee')
    expect(garde.source_id).toBeNull()
    expect((await presentation(attente.b))!.source_id).toBeNull()
    expect((await mesCandidatures(attente.b))!.presentation).toBeNull()
    expect(await lire('candidatures_recherche', 'dossier_id = any($1)', [[a, attente.a]])).toEqual(
      [],
    )
    expect(
      (await lire('candidatures_recherche', 'dossier_id = any($1)', [[b, attente.b]])).map(
        (m) => m.origine_id,
      ),
    ).toEqual([null, null])
    // Les deux lignes signees restent, pour leur acte.
    expect(await lire('dossiers', 'id = any($1)', [[a, attente.a]])).toHaveLength(2)
    // Le paiement de l'origine vaut toujours pour la candidature qui reste.
    expect((await ligne(b)).paye_le).toBeNull()
    expect(await aRegler(b)).toBe(false)
  })

  test('la derniere candidature d une recherche, signee puis purgee, emporte la recherche', async () => {
    const { a, b } = await demandeEnCours()
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [b])
    expect(await lire('recherches', 'true')).toHaveLength(1)
    await db.query(
      "update dossiers set statut='signe', cree_le=now()-interval '4 months', expire_le=now()-interval '1 day' where id=$1",
      [a],
    )
    await devenir(db, 'serveur')
    expect(await scalaire('purger_les_dossiers_expires')).toBe(1)
    expect(await lire('dossiers', 'id=$1', [a])).toHaveLength(1)
    expect(await lire('candidatures_recherche', 'true')).toHaveLength(0)
    expect(await lire('recherches', 'true')).toHaveLength(0)
  })

  test('les contraintes tiennent la demande dans ses etats', async () => {
    const { b } = await demandeEnCours()
    await redevenirProprietaire(db)
    const interdits = [
      "etat='acceptee'",
      "etat='acceptee', repondue_le=now()",
      "etat='refusee'",
      "etat='refusee', repondue_le=now(), consentement_version='presentation-v1'",
      'terminee_le=now()',
      "etat='acceptee', repondue_le=now(), consentement_version='presentation-v1', terminee_le=now()",
      "etat='acceptee', repondue_le=now(), consentement_version='autre'",
      "etat='ailleurs'",
      'source_id=dossier_id',
    ]
    for (const modification of interdits)
      expect(
        await echec(() =>
          db.query(`update presentations_garant set ${modification} where dossier_id=$1`, [b]),
        ),
        modification,
      ).toMatch(/violates check constraint/)
    expect(
      await echec(() =>
        db.query('update candidatures_recherche set origine_id=dossier_id where dossier_id=$1', [
          b,
        ]),
      ),
    ).toMatch(/violates check constraint/)
  })
})

describe('la mesure du parcours', () => {
  test('trois faits de plus, sans detail, et rien qui relie deux parcours', async () => {
    const { a, b } = await demandeEnCours()
    await garant(a, 'accepter_presentation', b)
    const autre = await demandeEnCours()
    await garant(autre.a, 'refuser_presentation', autre.b)
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ etape: string; detail: string | null; n: number }>(
      `select etape, detail, count(*)::int n from journal_parcours
        where etape in ('candidature_ailleurs','dossier_presente','presentation_refusee')
        group by etape, detail order by etape`,
    )
    expect(rows).toEqual([
      { etape: 'candidature_ailleurs', detail: null, n: 2 },
      { etape: 'dossier_presente', detail: null, n: 1 },
      { etape: 'presentation_refusee', detail: null, n: 1 },
    ])
    // Chaque candidature a son propre parcours.
    const parcours = await lire('parcours_dossiers', 'dossier_id = any($1)', [[a, b]])
    expect(new Set(parcours.map((p) => p.parcours)).size).toBe(2)
    expect(
      await echec(() =>
        db.query(
          `insert into journal_parcours(parcours, etape, detail, heure)
           values (gen_random_uuid(), 'candidature_ailleurs', 'agence-b.invalid', date_trunc('hour', now(), 'UTC'))`,
        ),
      ),
    ).toMatch(/journal_parcours_detail/)

    const total = (
      await db.query<Record<string, number>>(
        "select * from public.pilote_regroupements(1) where regroupement='total'",
      )
    ).rows[0]!
    expect(total.candidatures_ailleurs).toBe(2)
    expect(total.dossiers_presentes).toBe(1)
    expect(total.presentations_refusees).toBe(1)
  })
})
