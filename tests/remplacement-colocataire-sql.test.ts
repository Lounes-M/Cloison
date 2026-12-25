import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  baseDEssai,
  devenir,
  devenirDepot,
  devenirPorteur,
  redevenirProprietaire,
  refus,
  reserverObjetDEssai,
} from './base'

// Le remplacement d'un colocataire (0113) vu de la base : le depart note sur
// les actes du colocataire, la fin de solidarite qui en decoule dans le
// registre, l'entree du remplacant dans une colocation signee, et ce que
// personne d'autre que l'agence ne peut faire ni lire.
let db: PGlite
let agence: string, membre: string, domaine: string

const MENTION = 'Mention personnelle de recette uniquement, sans engagement reel.'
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
const NATURES = ['bulletin_paie', 'avis_imposition', 'piece_identite', 'justificatif_domicile']

async function rpc<T = unknown>(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (await db.query<{ r: T }>(`select public.${nom}(${noms}) r`, Object.values(args))).rows[0]!
    .r
}

/** Le jour de Paris, decale de `n` jours, tel que la base le compte. */
async function jour(n = 0) {
  return (
    await db.query<{ j: string }>(
      "select ((now() at time zone 'Europe/Paris')::date + $1::integer)::text j",
      [n],
    )
  ).rows[0]!.j
}

/** Six mois apres un jour, de quantieme a quantieme, comme la base les compte. */
async function sixMoisApres(j: string) {
  return (
    await db.query<{ j: string }>("select (($1::date + interval '6 months')::date)::text j", [j])
  ).rows[0]!.j
}

const enAgence = (qui = membre) => devenir(db, 'authenticated', qui)

async function colocation(
  o: {
    etendue?: 'part' | 'loyer_entier'
    total?: number
    solvabilite?: 'individuelle' | 'commune'
    logement?: string | null
    agence?: string
  } = {},
) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ id: string }>(
      `insert into colocations(agence_id,loyer_total_cents,etendue,solvabilite,logement_id)
       values($1,$2,$3,$4,$5) returning id`,
      [
        o.agence ?? agence,
        o.total ?? 120000,
        o.etendue ?? 'part',
        o.solvabilite ?? 'individuelle',
        o.logement ?? null,
      ],
    )
  ).rows[0]!.id
}

/** Un dossier en cours, dans une colocation ou seul. */
async function ouvrir(
  c: string | null,
  locataire: string,
  colonnes: Record<string, unknown> = {},
): Promise<string> {
  await redevenirProprietaire(db)
  const id = randomUUID()
  const tout: Record<string, unknown> = {
    agence_id: agence,
    loyer_cents: 40000,
    email_garant: `garant-${locataire}`,
    ...(c ? { colocation_id: c } : {}),
    ...colonnes,
  }
  const noms = Object.keys(tout)
  await db.query(
    `insert into dossiers(id,email_locataire${noms.map((n) => ',' + n).join('')})
     values($1,$2${noms.map((_, i) => `,$${i + 3}`).join('')})`,
    [id, locataire, ...Object.values(tout)],
  )
  return id
}

type Signature = {
  /** L'age de l'archivage, en jours. */
  ilYA?: number
  environnement?: 'production' | 'sandbox'
  /** Absent : duree indeterminee. */
  jusquAu?: string | null
  agence?: string
  /** Le dossier reste pris, son acte n'est pas archive. */
  archive?: boolean
}

/**
 * Le dossier est pris, son acte signe et archive. Comme
 * `publier_archive_signature` (0058), seule une signature de production fait
 * passer le dossier a `signe`. Rend l'acte.
 */
async function signer(d: string, o: Signature = {}): Promise<string> {
  await redevenirProprietaire(db)
  const a = randomUUID()
  await db.query(
    `insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le)
     values($1,'loyer',100000,$2,true,'Fictif','Essai',$3,now())
     on conflict (dossier_id) do update
       set couvre=excluded.couvre, montant_max_cents=excluded.montant_max_cents,
           jusqu_au=excluded.jusqu_au, solidaire=excluded.solidaire, nom=excluded.nom,
           prenom=excluded.prenom, mention=excluded.mention,
           mention_saisie_le=excluded.mention_saisie_le`,
    [d, o.jusquAu ?? null, MENTION],
  )
  await db.query("update dossiers set statut='transmis' where id=$1", [d])
  await db.query(
    `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
     values($1,$2,$2,$3,$4)`,
    [a, d, o.environnement ?? 'production', 'a'.repeat(64)],
  )
  await db.query(
    `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,expire_signature,conserver_jusqu_au)
     values($1,$2,'recette-v1',1,$3,$4,now()+interval '2 days',now()+interval '10 years')`,
    [a, o.agence ?? agence, Buffer.alloc(64, 1), Buffer.alloc(40, 2)],
  )
  if (o.archive === false) return a
  await db.query(
    `update actes_signature set etape='archive',valide_le=now(),
       archive_le=now()-make_interval(days => $2::integer) where id=$1`,
    [a, o.ilYA ?? 200],
  )
  if ((o.environnement ?? 'production') === 'production')
    await db.query("update dossiers set statut='signe' where id=$1", [d])
  return a
}

/** Le coffre d'un dossier signe est purge a trois mois : sa ligne reste. */
async function purger(...ids: string[]) {
  await redevenirProprietaire(db)
  await db.query('delete from engagements where dossier_id=any($1::uuid[])', [ids])
  await db.query(
    `update dossiers set cree_le=least(cree_le,now()-interval '100 days'),
       expire_le=now()-interval '1 day',coffre_purge_le=now() where id=any($1::uuid[])`,
    [ids],
  )
}

/** La date du dossier est passee, la maintenance ne l'a pas encore marque. */
async function echoir(id: string) {
  await redevenirProprietaire(db)
  await db.query(
    `update dossiers set cree_le=least(cree_le,now()-interval '2 days'),
       expire_le=now()-interval '1 minute' where id=$1`,
    [id],
  )
}

type Trio = {
  c: string
  a: { dossier: string; acte: string }
  b: { dossier: string; acte: string }
  k: { dossier: string; acte: string }
}

/** Une colocation de trois, signee il y a deux cents jours. */
async function trois(o: Parameters<typeof colocation>[0] = {}, s: Signature = {}): Promise<Trio> {
  const c = await colocation(o)
  const ids = []
  for (const nom of ['a', 'b', 'k']) ids.push(await ouvrir(c, `${nom}@example.invalid`))
  const actes = []
  for (const id of ids) actes.push(await signer(id, s))
  return {
    c,
    a: { dossier: ids[0]!, acte: actes[0]! },
    b: { dossier: ids[1]!, acte: actes[1]! },
    k: { dossier: ids[2]!, acte: actes[2]! },
  }
}

const noter = (d: unknown, nature: unknown, j: unknown) =>
  rpc<number>('noter_evenement_colocataire', { le_dossier: d, la_nature: nature, le_jour: j })
const annuler = (d: unknown, nature: unknown) =>
  rpc<number>('annuler_evenement_colocataire', { le_dossier: d, la_nature: nature })
const rattacher = (d: unknown, s: unknown, loyer: unknown = null) =>
  rpc<boolean>('rattacher_remplacant', { le_dossier: d, le_sortant: s, le_loyer: loyer })

type Membre = {
  dossier: string
  garantis: number
  actes: number
  signe_le: string | null
  conge_le: string | null
  remplace_le: string | null
  fin_le: string | null
  au_plus_tard: string | null
  places: number
  remplacants: string[]
}
type Departs = { colocataires: number; membres: Membre[] } | null
const departs = (c: unknown) => rpc<Departs>('departs_de_la_colocation', { la_colocation: c })
async function depart(c: string, d: string) {
  return (await departs(c))?.membres.find((m) => m.dossier === d)
}

type Lue = {
  id: string
  fin_le: string | null
  motif: string | null
  etat: string
  evenements: { id: string; nature: string; effet_le: string; recu_le: string | null }[]
}
async function ligne(a: string) {
  return rpc<Lue | null>('cautionnement_de_l_acte', { le_id: a })
}

type Saisie = {
  acte_id: string
  nature: string
  effet_le: string
  recu_le: string | null
  saisi_par: string | null
  annule: boolean
  annule_par: string | null
}
async function saisies(...actes: string[]) {
  await redevenirProprietaire(db)
  return (
    await db.query<Saisie>(
      `select acte_id,nature,effet_le::text,recu_le::text,saisi_par,annule_le is not null as annule,annule_par
         from evenements_cautionnement where acte_id=any($1::uuid[])
        order by saisi_le,nature,acte_id`,
      [actes],
    )
  ).rows
}

async function dossierDe(id: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{
      colocation_id: string | null
      logement_id: string | null
      loyer_cents: number | null
      statut: string
      colocataires_garantis: number
    }>(
      'select colocation_id,logement_id,loyer_cents::integer,statut,colocataires_garantis from dossiers where id=$1',
      [id],
    )
  ).rows[0]
}

async function appariements() {
  await redevenirProprietaire(db)
  return (
    await db.query<{ dossier_id: string; sortant: string }>(
      'select dossier_id,sortant from remplacements_colocataire order by cree_le,dossier_id',
    )
  ).rows
}

/** Une seconde agence verifiee, avec son membre. */
async function autreAgence() {
  await redevenirProprietaire(db)
  const a = randomUUID()
  const u = randomUUID()
  const d = `autre-${a.replaceAll('-', '')}.invalid`
  await db.query("insert into agences(id,nom,domaine) values($1,'Autre agence',$2)", [a, d])
  await db.query("update agences set siren='987654321',carte_pro='CPI autre' where id=$1", [a])
  await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [a])
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    u,
    `intrus@${d}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [a, u],
  )
  return { agence: a, membre: u }
}

/**
 * Le refus d'une requete jouee sous un role, sans condamner la transaction du
 * test : une erreur Postgres l'interrompt, le point de reprise la rend.
 */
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

/** Le refus d'une requete de l'agence, sans condamner la transaction du test. */
async function refusAgence(sql: string, params: unknown[] = []) {
  await enAgence()
  await db.exec('savepoint agence')
  let message: string | null = null
  try {
    await db.query(sql, params)
  } catch (erreur) {
    message = erreur instanceof Error ? erreur.message : String(erreur)
  } finally {
    await db.exec('rollback to savepoint agence')
  }
  if (message === null) throw new Error(`Cette requete aurait du etre refusee : ${sql}`)
  return message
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
  membre = randomUUID()
  domaine = `coloc-${agence.replaceAll('-', '')}.invalid`
  await db.query("insert into agences(id,nom,domaine) values($1,'Agence des colocations',$2)", [
    agence,
    domaine,
  ])
  await db.query("update agences set siren='123456789',carte_pro='CPI recette' where id=$1", [
    agence,
  ])
  await db.query("update agences set statut='verifiee',verifiee_le=now() where id=$1", [agence])
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    membre,
    `admin@${domaine}`,
  ])
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, membre],
  )
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

describe('la fin de la solidarite', () => {
  test.each([
    // Sans remplacant note : au plus tard six mois apres la date d'effet du conge.
    ['2027-03-31', null, '2027-09-30'],
    // De quantieme a quantieme : faute de 31 ou de 30, le dernier jour du mois.
    ['2026-08-31', null, '2027-02-28'],
    ['2027-08-31', null, '2028-02-29'],
    ['2027-08-30', null, '2028-02-29'],
    // Un remplacant deja au bail a la date d'effet : la solidarite cesse ce jour-la.
    ['2027-03-31', '2027-03-01', '2027-03-31'],
    ['2027-03-31', '2027-03-31', '2027-03-31'],
    // Un remplacant arrive dans les six mois : le jour ou il figure au bail.
    ['2027-03-31', '2027-04-01', '2027-04-01'],
    ['2027-03-31', '2027-09-29', '2027-09-29'],
    ['2027-03-31', '2027-09-30', '2027-09-30'],
    // Arrive plus tard, il ne prolonge rien : six mois au plus.
    ['2027-03-31', '2027-10-01', '2027-09-30'],
    ['2027-03-31', '2029-01-01', '2027-09-30'],
  ])('conge au %s, remplacant au %s : fin le %s', async (conge, remplacement, fin) => {
    const { rows } = await db.query<{ j: string }>(
      'select public.fin_de_solidarite($1::date,$2::date)::text j',
      [conge, remplacement],
    )
    expect(rows[0]!.j).toBe(fin)
  })

  test('sans conge, pas de fin, meme avec une arrivee', async () => {
    const { rows } = await db.query<{ a: string | null; b: string | null }>(
      "select public.fin_de_solidarite(null,null)::text a, public.fin_de_solidarite(null,'2027-01-01')::text b",
    )
    expect(rows[0]).toEqual({ a: null, b: null })
  })

  test('un conge note devient une fin du cautionnement : en cours, proche, terminee', async () => {
    const { a, b, k } = await trois()
    await enAgence()
    // A effet dans trente jours : fin dans sept mois, encore loin.
    const loin = await jour(30)
    expect(await noter(a.dossier, 'conge', loin)).toBe(1)
    expect(await ligne(a.acte)).toMatchObject({
      fin_le: await sixMoisApres(loin),
      motif: 'fin_solidarite',
      etat: 'en_cours',
    })
    // A effet il y a cent cinquante jours : la fin tombe dans le mois qui vient.
    const proche = await jour(-150)
    expect(await noter(b.dossier, 'conge', proche)).toBe(1)
    expect(await ligne(b.acte)).toMatchObject({
      fin_le: await sixMoisApres(proche),
      motif: 'fin_solidarite',
      etat: 'fin_proche',
    })
    // A effet il y a cent quatre-vingt-dix jours : les six mois sont passes.
    const passe = await jour(-190)
    expect(await noter(k.dossier, 'conge', passe)).toBe(1)
    expect(await ligne(k.acte)).toMatchObject({
      fin_le: await sixMoisApres(passe),
      motif: 'fin_solidarite',
      etat: 'termine',
    })
    // Le registre range chaque ligne sous son filtre, et le rappel du tableau de bord compte la proche.
    const sous = async (filtre: string) =>
      (
        await rpc<{ id: string }[]>('cautionnements_de_mon_agence', {
          le_filtre: filtre,
          avant: null,
          la_limite: 20,
        })
      )
        .map((l) => l.id)
        .sort()
    expect(await sous('en_cours')).toEqual([a.acte, b.acte].sort())
    expect(await sous('fin_proche')).toEqual([b.acte])
    expect(await sous('termines')).toEqual([k.acte])
    expect(await rpc('cautionnements_a_surveiller')).toBe(1)
  })

  test("l'evenement se lit dans la ligne du registre, sans date de reception", async () => {
    const { a } = await trois()
    await enAgence()
    const conge = await jour(-20)
    const arrivee = await jour(-5)
    await noter(a.dossier, 'conge', conge)
    await noter(a.dossier, 'remplacement', arrivee)
    const lue = await ligne(a.acte)
    expect(lue?.evenements.map((e) => [e.nature, e.effet_le, e.recu_le])).toEqual([
      ['conge', conge, null],
      ['remplacement', arrivee, null],
    ])
    expect(lue).toMatchObject({ fin_le: arrivee, motif: 'fin_solidarite', etat: 'termine' })
  })

  test("la fin la plus proche l'emporte : echeance, fin du bail, fin de solidarite", async () => {
    // Une duree determinee qui s'acheve avant les six mois : l'echeance d'abord.
    const c = await colocation()
    const d1 = await ouvrir(c, 'un@example.invalid')
    const d2 = await ouvrir(c, 'deux@example.invalid')
    const d3 = await ouvrir(c, 'trois@example.invalid')
    const a1 = await signer(d1, { jusquAu: await jour(40) })
    const a2 = await signer(d2)
    const a3 = await signer(d3)
    await enAgence()
    const conge = await jour(-10)
    const fin = await sixMoisApres(conge)
    expect(await noter(d1, 'conge', conge)).toBe(1)
    expect(await ligne(a1)).toMatchObject({ fin_le: await jour(40), motif: 'echeance' })
    // La fin du bail le meme jour que la fin de solidarite : elle passe devant.
    expect(await noter(d2, 'conge', conge)).toBe(1)
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: a2,
        la_nature: 'fin_bail',
        l_effet: fin,
      }),
    ).not.toBeNull()
    expect(await ligne(a2)).toMatchObject({ fin_le: fin, motif: 'fin_bail' })
    // La resiliation le meme jour : la fin de solidarite passe devant elle.
    expect(await noter(d3, 'conge', conge)).toBe(1)
    expect(
      await rpc('noter_evenement_cautionnement', {
        le_id: a3,
        la_nature: 'resiliation',
        l_effet: fin,
        la_reception: await jour(-1),
      }),
    ).not.toBeNull()
    expect(await ligne(a3)).toMatchObject({ fin_le: fin, motif: 'fin_solidarite' })
  })

  test("un conge avant l'echeance fait taire l'alerte de renouvellement", async () => {
    const c = await colocation()
    const d1 = await ouvrir(c, 'un@example.invalid')
    const d2 = await ouvrir(c, 'deux@example.invalid')
    const a1 = await signer(d1, { jusquAu: await jour(60) })
    const a2 = await signer(d2, { jusquAu: await jour(70) })
    const alertes = async () => {
      await devenir(db, 'serveur')
      const lues = await rpc<{ actes: string[] }[]>('echeances_cautionnement_a_alerter')
      return lues.flatMap((l) => l.actes).sort()
    }
    expect(await alertes()).toEqual([a1, a2].sort())
    await enAgence()
    expect(await noter(d1, 'conge', await jour(10))).toBe(1)
    expect(await alertes()).toEqual([a2])
  })
})

describe('noter le depart', () => {
  test('le conge se note sur l acte du colocataire, avec qui et quand', async () => {
    const { c, a, b } = await trois()
    await enAgence()
    const conge = await jour(30)
    expect(await noter(a.dossier, 'conge', conge)).toBe(1)
    expect(await saisies(a.acte, b.acte)).toEqual([
      {
        acte_id: a.acte,
        nature: 'conge',
        effet_le: conge,
        recu_le: null,
        saisi_par: membre,
        annule: false,
        annule_par: null,
      },
    ])
    await enAgence()
    expect(await depart(c, a.dossier)).toMatchObject({
      actes: 1,
      conge_le: conge,
      remplace_le: null,
      fin_le: await sixMoisApres(conge),
      au_plus_tard: await sixMoisApres(conge),
      places: 1,
      remplacants: [],
    })
    // Les autres colocataires n'ont rien de note.
    expect(await depart(c, b.dossier)).toMatchObject({ conge_le: null, fin_le: null, places: 0 })
    expect(await ligne(b.acte)).toMatchObject({ fin_le: null, motif: null, etat: 'en_cours' })
  })

  test('un colocataire a deux garants : ses deux actes sont notes ensemble', async () => {
    const c = await colocation()
    const d = await ouvrir(c, 'a@example.invalid')
    const autre = await ouvrir(c, 'b@example.invalid')
    const second = await ouvrir(null, 'a@example.invalid', {
      dossier_principal: d,
      email_garant: 'second-garant@example.invalid',
    })
    const a1 = await signer(d)
    const a2 = await signer(second, { ilYA: 150 })
    await signer(autre)
    await enAgence()
    const conge = await jour(-20)
    expect(await noter(d, 'conge', conge)).toBe(2)
    expect((await saisies(a1, a2)).map((s) => [s.acte_id, s.nature, s.effet_le]).sort()).toEqual(
      [
        [a1, 'conge', conge],
        [a2, 'conge', conge],
      ].sort(),
    )
    await enAgence()
    expect(await depart(c, d)).toMatchObject({ actes: 2, conge_le: conge })
    for (const acte of [a1, a2])
      expect(await ligne(acte)).toMatchObject({
        fin_le: await sixMoisApres(conge),
        motif: 'fin_solidarite',
      })
    // L'arrivee du remplacant, puis l'annulation, portent aussi sur les deux.
    expect(await noter(d, 'remplacement', await jour(-1))).toBe(2)
    expect(await annuler(d, 'conge')).toBe(4)
    expect((await saisies(a1, a2)).every((s) => s.annule && s.annule_par === membre)).toBe(true)
  })

  test("les deux actes, ou aucun : un conge deja porte par l'un refuse tout", async () => {
    const c = await colocation()
    const d = await ouvrir(c, 'a@example.invalid')
    const autre = await ouvrir(c, 'b@example.invalid')
    const second = await ouvrir(null, 'a@example.invalid', {
      dossier_principal: d,
      email_garant: 'second-garant@example.invalid',
    })
    const a1 = await signer(d)
    const a2 = await signer(second)
    await signer(autre)
    await redevenirProprietaire(db)
    await db.query(
      "insert into evenements_cautionnement(acte_id,nature,effet_le) values($1,'conge',current_date)",
      [a2],
    )
    await enAgence()
    expect(await noter(d, 'conge', await jour(5))).toBe(0)
    expect((await saisies(a1, a2)).map((s) => s.acte_id)).toEqual([a2])
  })

  test('la date du conge : pas avant la signature, pas a plus de deux ans', async () => {
    const { a, b, k } = await trois({}, { ilYA: 10 })
    await enAgence()
    expect(await noter(a.dossier, 'conge', await jour(-11))).toBe(0)
    expect(await noter(a.dossier, 'conge', await jour(732))).toBe(0)
    expect(await saisies(a.acte)).toEqual([])
    await enAgence()
    // Les bornes acceptees : le jour de la signature, et deux ans jour pour jour.
    expect(await noter(a.dossier, 'conge', await jour(-10))).toBe(1)
    expect(await noter(b.dossier, 'conge', await jour(731))).toBe(1)
    expect(await noter(k.dossier, 'conge', await jour(0))).toBe(1)
  })

  test('avec deux actes, aucune date ne precede le plus recent', async () => {
    const c = await colocation()
    const d = await ouvrir(c, 'a@example.invalid')
    const autre = await ouvrir(c, 'b@example.invalid')
    const second = await ouvrir(null, 'a@example.invalid', {
      dossier_principal: d,
      email_garant: 'second-garant@example.invalid',
    })
    await signer(d, { ilYA: 100 })
    await signer(second, { ilYA: 20 })
    await signer(autre)
    await enAgence()
    expect(await noter(d, 'conge', await jour(-21))).toBe(0)
    expect((await depart(c, d))?.signe_le).toBe(await jour(-20))
    expect(await noter(d, 'conge', await jour(-20))).toBe(2)
  })

  test('un conge deja note ne se note pas deux fois : on annule, puis on corrige', async () => {
    const { c, a } = await trois()
    await enAgence()
    const premier = await jour(10)
    const second = await jour(40)
    expect(await noter(a.dossier, 'conge', premier)).toBe(1)
    expect(await noter(a.dossier, 'conge', second)).toBe(0)
    expect((await depart(c, a.dossier))?.conge_le).toBe(premier)
    expect(await annuler(a.dossier, 'conge')).toBe(1)
    expect(await noter(a.dossier, 'conge', second)).toBe(1)
    expect((await depart(c, a.dossier))?.conge_le).toBe(second)
    // L'annulation reste, avec qui et quand.
    expect((await saisies(a.acte)).map((s) => [s.effet_le, s.annule, s.annule_par])).toEqual([
      [premier, true, membre],
      [second, false, null],
    ])
  })

  test('refuse : ce qui n est pas le dossier signe d un colocataire de l agence', async () => {
    const { a } = await trois()
    const c2 = await colocation()
    const pris = await ouvrir(c2, 'pris@example.invalid')
    const voisin = await ouvrir(c2, 'voisin@example.invalid')
    const second = await ouvrir(null, 'pris@example.invalid', {
      dossier_principal: pris,
      email_garant: 'second-garant@example.invalid',
    })
    await signer(pris, { archive: false })
    await signer(second)
    await signer(voisin)
    const seul = await ouvrir(null, 'seul@example.invalid')
    await signer(seul)
    const j = await jour(5)
    await enAgence()
    // Pris sans etre signe, second garant, signe hors de toute colocation, inconnu.
    for (const d of [pris, second, seul, randomUUID()])
      expect(await noter(d, 'conge', j), d).toBe(0)
    // Une nature qui se note acte par acte, une nature inconnue, des arguments absents.
    for (const nature of ['fin_bail', 'resiliation', 'autre', '', null])
      expect(await noter(a.dossier, nature, j), String(nature)).toBe(0)
    expect(await noter(null, 'conge', j)).toBe(0)
    expect(await noter(a.dossier, 'conge', null)).toBe(0)
    expect(await saisies(a.acte)).toEqual([])
  })

  test('refuse : un acte de test, un acte efface, une conservation passee', async () => {
    const c = await colocation()
    const essai = await ouvrir(c, 'essai@example.invalid')
    const efface = await ouvrir(c, 'efface@example.invalid')
    const passe = await ouvrir(c, 'passe@example.invalid')
    await signer(essai, { environnement: 'sandbox' })
    const aEfface = await signer(efface)
    const aPasse = await signer(passe)
    await redevenirProprietaire(db)
    // Un dossier dit signe alors que son seul acte est un acte de test.
    await db.query("update dossiers set statut='signe' where id=$1", [essai])
    await db.query('update actes_signature set cle_scellee=null where id=$1', [aEfface])
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [aPasse],
    )
    await enAgence()
    const j = await jour(5)
    for (const d of [essai, efface, passe]) expect(await noter(d, 'conge', j), d).toBe(0)
    expect((await departs(c))?.membres.map((m) => m.actes)).toEqual([0, 0, 0])
  })

  test.each(['decouverte', 'suspendue'])('une agence %s ne note plus rien', async (statut) => {
    const { c, a, b } = await trois()
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await noter(a.dossier, 'conge', await jour(-5))).toBe(1)
    await redevenirProprietaire(db)
    await db.query('update agences set statut=$2 where id=$1', [agence, statut])
    await enAgence()
    expect(await noter(a.dossier, 'remplacement', await jour(-1))).toBe(0)
    expect(await noter(b.dossier, 'conge', await jour(-1))).toBe(0)
    expect(await annuler(a.dossier, 'conge')).toBe(0)
    expect(await rattacher(x, a.dossier, 40000)).toBe(false)
    expect(await departs(c)).toBeNull()
    expect(await appariements()).toEqual([])
    expect((await saisies(a.acte, b.acte)).map((s) => [s.nature, s.annule])).toEqual([
      ['conge', false],
    ])
  })

  test('sans second facteur, un membre ne note ni ne lit rien', async () => {
    const { c, a } = await trois()
    await redevenirProprietaire(db)
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal1' }),
    ])
    expect(await noter(a.dossier, 'conge', await jour(5))).toBe(0)
    expect(await annuler(a.dossier, 'conge')).toBe(0)
    expect(await departs(c)).toBeNull()
    expect(await saisies(a.acte)).toEqual([])
  })

  test("une autre agence ne note rien, n'annule rien, ne lit rien", async () => {
    const { c, a } = await trois()
    await enAgence()
    expect(await noter(a.dossier, 'conge', await jour(-5))).toBe(1)
    const autre = await autreAgence()
    await enAgence(autre.membre)
    expect(await noter(a.dossier, 'remplacement', await jour(-1))).toBe(0)
    expect(await annuler(a.dossier, 'conge')).toBe(0)
    expect(await annuler(a.dossier, 'remplacement')).toBe(0)
    expect(await departs(c)).toBeNull()
    expect((await saisies(a.acte)).map((s) => [s.nature, s.annule])).toEqual([['conge', false]])
  })
})

describe("l'arrivee du remplacant au bail", () => {
  test('elle se note apres le conge, et avance la fin de la solidarite', async () => {
    const { c, a } = await trois()
    await enAgence()
    const conge = await jour(-30)
    const arrivee = await jour(-10)
    // Sans conge note, pas d'arrivee.
    expect(await noter(a.dossier, 'remplacement', arrivee)).toBe(0)
    expect(await noter(a.dossier, 'conge', conge)).toBe(1)
    expect(await noter(a.dossier, 'remplacement', arrivee)).toBe(1)
    expect(await depart(c, a.dossier)).toMatchObject({
      conge_le: conge,
      remplace_le: arrivee,
      fin_le: arrivee,
      au_plus_tard: await sixMoisApres(conge),
    })
    // Deja notee : on annule avant de corriger.
    expect(await noter(a.dossier, 'remplacement', await jour(-9))).toBe(0)
    expect(await annuler(a.dossier, 'remplacement')).toBe(1)
    expect(await depart(c, a.dossier)).toMatchObject({
      conge_le: conge,
      remplace_le: null,
      fin_le: await sixMoisApres(conge),
    })
    // Arrive avant la date d'effet du conge : la solidarite cesse a cette date.
    expect(await noter(a.dossier, 'remplacement', await jour(-45))).toBe(1)
    expect(await depart(c, a.dossier)).toMatchObject({
      remplace_le: await jour(-45),
      fin_le: conge,
    })
    expect(await ligne(a.acte)).toMatchObject({ fin_le: conge, motif: 'fin_solidarite' })
  })

  test("c'est un fait : ni a venir, ni avant la signature", async () => {
    const { a } = await trois({}, { ilYA: 50 })
    await enAgence()
    expect(await noter(a.dossier, 'conge', await jour(20))).toBe(1)
    expect(await noter(a.dossier, 'remplacement', await jour(1))).toBe(0)
    expect(await noter(a.dossier, 'remplacement', await jour(-51))).toBe(0)
    // Aujourd'hui, et le jour de la signature, sont acceptes.
    expect(await noter(a.dossier, 'remplacement', await jour(0))).toBe(1)
    expect(await annuler(a.dossier, 'remplacement')).toBe(1)
    expect(await noter(a.dossier, 'remplacement', await jour(-50))).toBe(1)
  })
})

describe('annuler', () => {
  test("annuler le conge emporte l'arrivee, et rouvre le cautionnement", async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-30))
    await noter(a.dossier, 'remplacement', await jour(-10))
    expect(await ligne(a.acte)).toMatchObject({ etat: 'termine' })
    expect(await annuler(a.dossier, 'conge')).toBe(2)
    expect(await ligne(a.acte)).toMatchObject({
      fin_le: null,
      motif: null,
      etat: 'en_cours',
      evenements: [],
    })
    expect(await depart(c, a.dossier)).toMatchObject({
      conge_le: null,
      remplace_le: null,
      fin_le: null,
      au_plus_tard: null,
      places: 0,
    })
    // Rien a annuler : zero, et rien ne bouge.
    expect(await annuler(a.dossier, 'conge')).toBe(0)
    expect(await annuler(a.dossier, 'remplacement')).toBe(0)
    expect((await saisies(a.acte)).map((s) => [s.nature, s.annule, s.annule_par])).toEqual([
      ['conge', true, membre],
      ['remplacement', true, membre],
    ])
  })

  test('le conge et l arrivee ne s annulent pas acte par acte', async () => {
    const { a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-30))
    await noter(a.dossier, 'remplacement', await jour(-10))
    const fin = await rpc<string | null>('noter_evenement_cautionnement', {
      le_id: a.acte,
      la_nature: 'fin_bail',
      l_effet: await jour(60),
    })
    expect(fin).not.toBeNull()
    const lue = await ligne(a.acte)
    for (const e of lue!.evenements.filter((x) => x.nature !== 'fin_bail'))
      expect(await rpc('annuler_evenement_cautionnement', { l_evenement: e.id }), e.nature).toBe(
        false,
      )
    // La fin du bail, elle, s'annule toujours ainsi.
    expect(await rpc('annuler_evenement_cautionnement', { l_evenement: fin })).toBe(true)
    expect((await saisies(a.acte)).map((s) => [s.nature, s.annule])).toEqual([
      ['conge', false],
      ['remplacement', false],
      ['fin_bail', true],
    ])
  })

  test("un depart ne s'annule plus tant que son remplacant est la", async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    expect(await annuler(a.dossier, 'conge')).toBe(0)
    expect((await depart(c, a.dossier))?.conge_le).toBe(await jour(-5))
    // L'arrivee notee, elle, s'annule toujours : ce n'est qu'une date.
    expect(await noter(a.dossier, 'remplacement', await jour(-1))).toBe(1)
    expect(await annuler(a.dossier, 'remplacement')).toBe(1)
    // Le remplacant refuse, le depart redevient annulable.
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [x])
    await enAgence()
    expect(await annuler(a.dossier, 'conge')).toBe(1)
  })

  test('un remplacant signe fige le depart pour de bon', async () => {
    const { a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    await signer(x, { ilYA: 0 })
    await purger(x)
    await enAgence()
    expect(await annuler(a.dossier, 'conge')).toBe(0)
  })
})

describe('le remplacant entre dans la colocation signee', () => {
  test('une colocation signee reste fermee a tout autre dossier', async () => {
    const { c, a } = await trois()
    const y = await ouvrir(null, 'y@example.invalid')
    // Aucun depart note : ni par la fonction, ni par une mise a jour directe.
    await enAgence()
    expect(await rattacher(y, a.dossier, 40000)).toBe(false)
    expect(await refusAgence('update dossiers set colocation_id=$1 where id=$2', [c, y])).toMatch(
      /deja signee/,
    )
    // Un depart note n'ouvre la porte qu'au dossier apparie.
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    expect(await refusAgence('update dossiers set colocation_id=$1 where id=$2', [c, y])).toMatch(
      /deja signee/,
    )
    expect(await appariements()).toEqual([])
    expect((await dossierDe(y))?.colocation_id).toBeNull()
  })

  test('en engagement sur la part : la part proposee, le bien de la colocation', async () => {
    await redevenirProprietaire(db)
    const logement = randomUUID()
    await db.query(
      "insert into logements(id,agence_id,libelle) values($1,$2,'T4 rue des Essais')",
      [logement, agence],
    )
    const { c, a, b, k } = await trois({ logement })
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid', { loyer_cents: null })
    await enAgence()
    expect(await rattacher(x, a.dossier, 45000)).toBe(true)
    expect(await dossierDe(x)).toMatchObject({
      colocation_id: c,
      logement_id: logement,
      loyer_cents: 45000,
      statut: 'ouvert',
    })
    expect(await appariements()).toEqual([{ dossier_id: x, sortant: a.dossier }])
    await enAgence()
    const lus = await departs(c)
    // Le sortant ne compte plus, son remplacant compte.
    expect(lus?.colocataires).toBe(3)
    expect(lus?.membres.find((m) => m.dossier === a.dossier)).toMatchObject({
      places: 0,
      remplacants: [x],
    })
    expect(lus?.membres.map((m) => m.dossier).sort()).toEqual(
      [a.dossier, b.dossier, k.dossier].sort(),
    )
  })

  test('sans part proposee, le loyer du dossier reste ce qu il etait', async () => {
    const { a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid', { loyer_cents: 38000 })
    await enAgence()
    expect(await rattacher(x, a.dossier)).toBe(true)
    expect((await dossierDe(x))?.loyer_cents).toBe(38000)
  })

  test('en bail solidaire : le loyer entier, quelle que soit la part proposee', async () => {
    const { c, a } = await trois({ etendue: 'loyer_entier', total: 150000 })
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid', { loyer_cents: 30000 })
    await enAgence()
    expect(await rattacher(x, a.dossier, 1)).toBe(true)
    expect(await dossierDe(x)).toMatchObject({ colocation_id: c, loyer_cents: 150000 })
  })

  test('un dossier deja avance peut entrer, tant qu il n est pas pris', async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid', {
      statut: 'depot_en_cours',
      cree_le: new Date(Date.now() - 20 * 86400000).toISOString(),
    })
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    expect((await dossierDe(x))?.colocation_id).toBe(c)
  })

  test('refuse : ce qui n est pas un dossier en cours, seul, de l agence', async () => {
    const { a } = await trois()
    const c2 = await colocation()
    const ailleurs = await ouvrir(c2, 'ailleurs@example.invalid')
    const principal = await ouvrir(null, 'principal@example.invalid')
    const second = await ouvrir(null, 'principal@example.invalid', {
      dossier_principal: principal,
      email_garant: 'second-garant@example.invalid',
    })
    const demo = await ouvrir(null, 'demo@example.invalid', { demonstration: true })
    const pris = await ouvrir(null, 'pris@example.invalid', { statut: 'transmis' })
    const refuse = await ouvrir(null, 'refuse@example.invalid', { statut: 'refuse' })
    const echu = await ouvrir(null, 'echu@example.invalid')
    await echoir(echu)
    const autre = await autreAgence()
    const etranger = await ouvrir(null, 'etranger@example.invalid', { agence_id: autre.agence })
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    for (const d of [ailleurs, second, demo, pris, refuse, echu, etranger, randomUUID()])
      expect(await rattacher(d, a.dossier, 40000), d).toBe(false)
    expect(await rattacher(a.dossier, a.dossier, 40000)).toBe(false)
    expect(await rattacher(null, a.dossier, 40000)).toBe(false)
    expect(await rattacher(principal, null, 40000)).toBe(false)
    expect(await appariements()).toEqual([])
  })

  test('refuse : un sortant qui n est pas un colocataire signe dont le conge est note', async () => {
    const { a, b, k } = await trois()
    const c2 = await colocation()
    const pris = await ouvrir(c2, 'pris@example.invalid')
    const voisin = await ouvrir(c2, 'voisin@example.invalid')
    await signer(pris, { archive: false })
    await signer(voisin)
    const autre = await autreAgence()
    const cAutre = await colocation({ agence: autre.agence })
    const leur = await ouvrir(cAutre, 'leur@example.invalid', { agence_id: autre.agence })
    const leur2 = await ouvrir(cAutre, 'leur2@example.invalid', { agence_id: autre.agence })
    await signer(leur, { agence: autre.agence })
    await signer(leur2, { agence: autre.agence })
    await enAgence(autre.membre)
    expect(await noter(leur, 'conge', await jour(-5))).toBe(1)
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    // Sans conge, pris sans etre signe, d'une autre agence, inconnu.
    for (const s of [b.dossier, pris, leur, randomUUID()])
      expect(await rattacher(x, s, 40000), s).toBe(false)
    // Un conge note, sur un dossier qui ne serait plus signe.
    expect(await noter(k.dossier, 'conge', await jour(-5))).toBe(1)
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='expire' where id=$1", [k.dossier])
    await enAgence()
    expect(await rattacher(x, k.dossier, 40000)).toBe(false)
    expect(await appariements()).toEqual([])
    // Le bon sortant, lui, est accepte.
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
  })

  test('refuse : une part nulle, negative, ou superieure au loyer du bail', async () => {
    const { a } = await trois({ total: 120000 })
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    for (const part of [0, -1, 120001]) expect(await rattacher(x, a.dossier, part)).toBe(false)
    expect(await appariements()).toEqual([])
    await enAgence()
    expect(await rattacher(x, a.dossier, 120000)).toBe(true)
  })

  test('un sortant, un remplacant : la place prise ne se prend pas deux fois', async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    expect(await rattacher(y, a.dossier, 40000)).toBe(false)
    expect((await depart(c, a.dossier))?.places).toBe(0)
    // Le premier refuse, la place se libere.
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [x])
    await enAgence()
    expect(await depart(c, a.dossier)).toMatchObject({ places: 1, remplacants: [] })
    expect(await rattacher(y, a.dossier, 40000)).toBe(true)
    expect(await depart(c, a.dossier)).toMatchObject({ places: 0, remplacants: [y] })
  })

  test('un remplacant echu ne tient plus la place, avant meme que son statut le dise', async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    await echoir(x)
    await enAgence()
    expect((await depart(c, a.dossier))?.places).toBe(1)
    expect(await rattacher(y, a.dossier, 40000)).toBe(true)
  })

  test('le remplacant qui quitte la colocation rend la place, et la retrouve si elle est libre', async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    await db.query('update dossiers set colocation_id=null where id=$1', [x])
    expect((await depart(c, a.dossier))?.places).toBe(1)
    expect(await rattacher(y, a.dossier, 40000)).toBe(true)
    // La place est prise : le premier ne revient pas, ni par la fonction ni directement.
    expect(await rattacher(x, a.dossier, 40000)).toBe(false)
    expect(await refusAgence('update dossiers set colocation_id=$1 where id=$2', [c, x])).toMatch(
      /deja remplace/,
    )
    // Le second clos, le premier peut revenir par la fonction.
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [y])
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    expect(await depart(c, a.dossier)).toMatchObject({ places: 0, remplacants: [x] })
  })

  test('le dossier supprime emporte son appariement', async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    await redevenirProprietaire(db)
    await db.query('delete from dossiers where id=$1', [x])
    expect(await appariements()).toEqual([])
    await enAgence()
    expect(await depart(c, a.dossier)).toMatchObject({ places: 1, remplacants: [] })
  })

  test('une adresse deja presente est refusee par le declencheur, et rien n est garde', async () => {
    const { a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-5))
    // L'adresse d'un colocataire en place, puis celle de son garant.
    const meme = await ouvrir(null, 'b@example.invalid', {
      email_garant: 'autre-garant@example.invalid',
    })
    const garant = await ouvrir(null, 'garant-b@example.invalid')
    for (const d of [meme, garant])
      expect(
        await refusAgence('select public.rattacher_remplacant($1,$2,40000)', [d, a.dossier]),
      ).toMatch(/figure deja dans la colocation/)
    expect(await appariements()).toEqual([])
  })

  test('huit colocataires : le remplacant prend la place du sortant, il ne s y ajoute pas', async () => {
    const c = await colocation()
    const ids = []
    for (let i = 0; i < 8; i++) ids.push(await ouvrir(c, `coloc${i}@example.invalid`))
    for (const id of ids) await signer(id, { ilYA: 5 })
    await enAgence()
    expect(await noter(ids[0], 'conge', await jour(10))).toBe(1)
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    await enAgence()
    expect(await rattacher(x, ids[0], 15000)).toBe(true)
    expect((await departs(c))?.colocataires).toBe(8)
    // Un neuvieme n'entre pas : sa place n'existe pas.
    expect(await rattacher(y, ids[0], 15000)).toBe(false)
  })

  test('garant commun : le sortant couvrait deux colocataires, deux places s ouvrent', async () => {
    const c = await colocation()
    const commun = await ouvrir(c, 'commun@example.invalid', { colocataires_garantis: 2 })
    const autre = await ouvrir(c, 'autre@example.invalid')
    await signer(commun)
    await signer(autre)
    await enAgence()
    expect(await noter(commun, 'conge', await jour(-5))).toBe(1)
    expect(await depart(c, commun)).toMatchObject({ garantis: 2, places: 2 })
    expect((await departs(c))?.colocataires).toBe(1)
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    const z = await ouvrir(null, 'z@example.invalid')
    await enAgence()
    expect(await rattacher(x, commun, 40000)).toBe(true)
    expect((await depart(c, commun))?.places).toBe(1)
    expect(await rattacher(y, commun, 40000)).toBe(true)
    expect(await rattacher(z, commun, 40000)).toBe(false)
    expect(await depart(c, commun)).toMatchObject({ places: 0, remplacants: [x, y] })
    expect((await departs(c))?.colocataires).toBe(3)
    // Un remplacant ne peut pas couvrir plus de colocataires qu'il ne reste de places.
    expect(
      await refusAgence('update dossiers set colocataires_garantis=2 where id=$1', [x]),
    ).toMatch(/deja remplace/)
  })

  test('garant commun : un seul remplacant peut couvrir les deux places', async () => {
    const c = await colocation()
    const commun = await ouvrir(c, 'commun@example.invalid', { colocataires_garantis: 2 })
    const autre = await ouvrir(c, 'autre@example.invalid')
    await signer(commun)
    await signer(autre)
    await enAgence()
    await noter(commun, 'conge', await jour(-5))
    const x = await ouvrir(null, 'x@example.invalid')
    const y = await ouvrir(null, 'y@example.invalid')
    await enAgence()
    expect(await rattacher(x, commun, 40000)).toBe(true)
    await db.query('update dossiers set colocataires_garantis=2 where id=$1', [x])
    expect(await depart(c, commun)).toMatchObject({ places: 0, remplacants: [x] })
    expect(await rattacher(y, commun, 40000)).toBe(false)
    expect((await departs(c))?.colocataires).toBe(3)
  })
})

describe('les comptes de colocataires', () => {
  const maColocation = async (d: string, partie: 'locataire' | 'garant' = 'locataire') => {
    await devenirPorteur(db, d, partie)
    const { rows } = await db.query<{ colocataires: number }>(
      'select * from public.ma_colocation()',
    )
    await redevenirProprietaire(db)
    return rows[0]?.colocataires
  }

  test('sans depart, le compte est celui d avant', async () => {
    const { c, a } = await trois({}, { ilYA: 5 })
    expect(await maColocation(a.dossier)).toBe(3)
    await enAgence()
    expect((await departs(c))?.colocataires).toBe(3)
  })

  test('le remplacant lit le nombre de colocataires de son bail, meme les dossiers purges', async () => {
    const { c, a, b, k } = await trois()
    await purger(a.dossier, b.dossier, k.dossier)
    await enAgence()
    expect((await departs(c))?.colocataires).toBe(3)
    expect(await noter(a.dossier, 'conge', await jour(-5))).toBe(1)
    expect((await departs(c))?.colocataires).toBe(2)
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await rattacher(x, a.dossier, 40000)).toBe(true)
    expect((await departs(c))?.colocataires).toBe(3)
    expect(await maColocation(x)).toBe(3)
    expect(await maColocation(x, 'garant')).toBe(3)
  })

  test('celui qui part se compte encore lui-meme, les autres ne le comptent plus', async () => {
    const { a, b } = await trois({}, { ilYA: 5 })
    await enAgence()
    expect(await noter(a.dossier, 'conge', await jour(20))).toBe(1)
    expect(await maColocation(a.dossier)).toBe(3)
    expect(await maColocation(b.dossier)).toBe(2)
  })

  test('un dossier refuse ou echu ne compte pas, un dossier signe purge compte', async () => {
    const c = await colocation()
    const ids = []
    for (const nom of ['a', 'b', 'k', 'r', 'e']) ids.push(await ouvrir(c, `${nom}@example.invalid`))
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [ids[3]])
    await echoir(ids[4]!)
    await signer(ids[0]!)
    await signer(ids[1]!)
    await purger(ids[0]!)
    await enAgence()
    expect((await departs(c))?.colocataires).toBe(3)
    expect(await maColocation(ids[2]!)).toBe(3)
  })

  test("la fiche : chaque colocataire signe, ses actes, sa signature, rien d'autre", async () => {
    const { c, a, b, k } = await trois({}, { ilYA: 30 })
    const encours = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-1))
    expect(await rattacher(encours, a.dossier, 40000)).toBe(true)
    const lus = await departs(c)
    expect(lus?.membres.map((m) => m.dossier)).toEqual([a.dossier, b.dossier, k.dossier].sort())
    expect(Object.keys(lus!.membres[0]!).sort()).toEqual([
      'actes',
      'au_plus_tard',
      'conge_le',
      'dossier',
      'fin_le',
      'garantis',
      'places',
      'remplacants',
      'remplace_le',
      'signe_le',
    ])
    for (const m of lus!.membres)
      expect(m).toMatchObject({ actes: 1, garantis: 1, signe_le: await jour(-30) })
    // Une colocation inconnue, ou sans dossier signe.
    expect(await departs(randomUUID())).toBeNull()
    expect(await departs(null)).toBeNull()
    const vide = await colocation()
    await ouvrir(vide, 'seul@example.invalid')
    await enAgence()
    expect(await departs(vide)).toEqual({ colocataires: 1, membres: [] })
  })

  test('solvabilite commune : les revenus du garant d un sortant ne comptent plus', async () => {
    const declarer = async (id: string, cents: number) => {
      await devenirPorteur(db, id, 'garant')
      await db.query(
        `insert into engagements(dossier_id,revenu_net_mensuel_cents) values($1,$2)
         on conflict (dossier_id) do update set revenu_net_mensuel_cents=excluded.revenu_net_mensuel_cents`,
        [id, cents],
      )
      await devenirDepot(db, id)
      for (const nature of NATURES) {
        await reserverObjetDEssai(db, id, `${id}/${nature}`)
        await db.query(
          `insert into pieces(dossier_id,type,chemin,taille_octets,type_reel,nombre_documents)
           values($1,$2,$3,1024,'application/pdf',case when $2='bulletin_paie' then 3 else 1 end)`,
          [id, nature, `${id}/${nature}`],
        )
      }
      await redevenirProprietaire(db)
    }
    const ratio = async (col: string) => {
      await enAgence()
      const r = await rpc<string | null>('solvabilite_commune', { la_colocation: col })
      return r == null ? null : Number(r)
    }
    const c = await colocation({ etendue: 'loyer_entier', solvabilite: 'commune', total: 150000 })
    const a = await ouvrir(c, 'a@example.invalid')
    const b = await ouvrir(c, 'b@example.invalid')
    await declarer(a, 300000)
    await declarer(b, 300000)
    await signer(a, { ilYA: 5 })
    await signer(b, { ilYA: 5 })
    expect(await ratio(c)).toBe(4)
    await enAgence()
    expect(await noter(a, 'conge', await jour(-1))).toBe(1)
    // Le garant du sortant ne repond plus du loyer : il sort du ratio.
    expect(await ratio(c)).toBe(2)
    const x = await ouvrir(null, 'x@example.invalid')
    await enAgence()
    expect(await rattacher(x, a)).toBe(true)
    await declarer(x, 100000)
    // 300 000 + 100 000 sur 150 000 : 2,66, sous le seuil de 3. Avec les
    // revenus du garant sorti, le remplacant aurait ete juge solvable.
    expect((await dossierDe(x))?.statut).toBe('garant_insuffisant')
    expect(await ratio(c)).toBe(2.66)
    // Le depart annule apres le refus du remplacant : le garant compte a nouveau.
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='refuse' where id=$1", [x])
    await enAgence()
    expect(await annuler(a, 'conge')).toBe(1)
    expect(await ratio(c)).toBe(4)
  })
})

describe('personne d autre', () => {
  test.each(ROLES)('%s ne lit ni n ecrit la table des remplacements', async (role) => {
    const { a } = await trois()
    const x = await ouvrir(null, 'x@example.invalid')
    for (const sql of [
      'select * from public.remplacements_colocataire',
      'delete from public.remplacements_colocataire',
      `insert into public.remplacements_colocataire(dossier_id,sortant) values('${x}','${a.dossier}')`,
      `update public.remplacements_colocataire set sortant='${a.dossier}'`,
    ])
      expect(await refusSous(role, sql), sql).toMatch(/permission denied/)
  })

  test.each(ROLES.filter((r) => r !== 'authenticated'))(
    "%s n'appelle aucune fonction de l'agence",
    async (role) => {
      const { c, a } = await trois()
      const x = await ouvrir(null, 'x@example.invalid')
      for (const appel of [
        `public.noter_evenement_colocataire('${a.dossier}','conge',current_date)`,
        `public.annuler_evenement_colocataire('${a.dossier}','conge')`,
        `public.rattacher_remplacant('${x}','${a.dossier}',40000)`,
        `public.departs_de_la_colocation('${c}')`,
      ])
        expect(await refusSous(role, `select ${appel}`), appel).toMatch(/permission denied/)
    },
  )

  test.each(ROLES)('%s n appelle aucune fonction interne', async (role) => {
    const { c, a } = await trois()
    for (const appel of [
      `public.fin_de_solidarite(current_date,null)`,
      `public.actes_du_colocataire('${a.dossier}')`,
      `public.conge_du_colocataire('${a.dossier}')`,
      `public.remplacants_du_sortant('${a.dossier}')`,
      `public.colocataires_au_bail('${c}')`,
    ])
      expect(await refusSous(role, `select ${appel}`), appel).toMatch(/permission denied/)
    await redevenirProprietaire(db)
    const droits = (
      await db.query<{ n: number }>(
        `select count(*)::int n from pg_proc p
          where p.pronamespace='public'::regnamespace
            and p.proname in ('fin_de_solidarite','actes_du_colocataire','conge_du_colocataire',
                              'remplacants_du_sortant','colocataires_au_bail',
                              'verifier_colocation_du_dossier','recalculer_colocation')
            and has_function_privilege($1, p.oid, 'execute')`,
        [role],
      )
    ).rows[0]!.n
    expect(droits).toBe(0)
  })

  test('le colocataire et son garant, sous leur lien, ne notent ni ne lisent rien', async () => {
    const { c, a } = await trois({}, { ilYA: 5 })
    for (const partie of ['locataire', 'garant']) {
      await devenirPorteur(db, a.dossier, partie)
      await db.exec('savepoint porteur')
      expect(await refus(db, `select public.departs_de_la_colocation('${c}')`)).toMatch(
        /permission denied/,
      )
      await db.exec('rollback to savepoint porteur')
    }
  })
})

describe('les contraintes et l effacement', () => {
  test('les deux nouvelles natures sont acceptees, sans date de reception', async () => {
    const { a } = await trois()
    await redevenirProprietaire(db)
    for (const nature of ['conge', 'remplacement'])
      await db.query(
        'insert into evenements_cautionnement(acte_id,nature,effet_le) values($1,$2,current_date)',
        [a.acte, nature],
      )
    for (const valeurs of [
      `'${a.acte}','depart',current_date,null`,
      `'${a.acte}','conge',current_date,current_date`,
      `'${a.acte}','remplacement',current_date,current_date`,
    ]) {
      await db.exec('savepoint contrainte')
      expect(
        await refus(
          db,
          `insert into evenements_cautionnement(acte_id,nature,effet_le,recu_le) values(${valeurs})`,
        ),
      ).toMatch(/violates check constraint|duplicate key/)
      await db.exec('rollback to savepoint contrainte')
    }
  })

  test('un dossier ne se remplace pas lui-meme', async () => {
    const { a } = await trois()
    await redevenirProprietaire(db)
    await db.exec('savepoint contrainte')
    expect(
      await refus(
        db,
        `insert into remplacements_colocataire(dossier_id,sortant) values('${a.dossier}','${a.dossier}')`,
      ),
    ).toMatch(/violates check constraint/)
    await db.exec('rollback to savepoint contrainte')
  })

  test("le conge et l'arrivee partent avec la cle de l'acte, et le depart avec eux", async () => {
    const { c, a } = await trois()
    await enAgence()
    await noter(a.dossier, 'conge', await jour(-30))
    await noter(a.dossier, 'remplacement', await jour(-10))
    expect((await departs(c))?.colocataires).toBe(2)
    await redevenirProprietaire(db)
    await db.query(
      "update actes_signature set expire_signature=now()-interval '2 days',conserver_jusqu_au=now()-interval '1 day' where id=$1",
      [a.acte],
    )
    await devenir(db, 'serveur')
    expect(await rpc('expirer_archives_signature')).toBe(1)
    expect(await saisies(a.acte)).toEqual([])
    await enAgence()
    expect(await depart(c, a.dossier)).toMatchObject({
      actes: 0,
      conge_le: null,
      remplace_le: null,
      fin_le: null,
      places: 0,
    })
  })
})
