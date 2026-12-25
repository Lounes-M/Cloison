import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, test } from 'vitest'
import { baseDEssai, devenir, redevenirProprietaire, refus, rejoindreAvecAccord } from './base'

/**
 * La facturation mensuelle, telle que la base la tient (migration 0116).
 *
 * Ce qu'on vient eprouver : une facture ne part jamais sans les mentions de
 * l'acheteur, sa numerotation est continue, ce qui est emis ne bouge plus, un
 * acte ne se regle jamais deux fois (seul puis sur son releve), et aucun role
 * ne touche aux tables.
 */

const MARIE = '11111111-1111-1111-1111-111111111111'
const PAUL = '22222222-2222-2222-2222-222222222222'
const SIREN = '552100554'
const VENDEUR = {
  denomination: 'LM Services',
  forme: 'SASU',
  capital: '1 000 EUR',
  siren: '994493435',
  rcs: '994 493 435 R.C.S. Paris',
  adresse: '231 rue Saint-Honore, 75001 Paris',
  courriel: 'contact@cloison.immo',
  tva: null as string | null,
}
const PDF = Buffer.concat([
  Buffer.from('%PDF-1.7\n'),
  Buffer.alloc(400, 0x20),
  Buffer.from('%%EOF'),
])

let db: PGlite
let agence: string

async function un<T>(sql: string, parametres: unknown[] = []): Promise<T> {
  const { rows } = await db.query<Record<string, T>>(sql, parametres)
  return Object.values(rows[0] ?? {})[0] as T
}

/** Le premier jour, a Paris, du mois situe `n` mois avant le mois courant. */
async function debutDuMois(n: number): Promise<string> {
  return un<string>(
    `select to_char(date_trunc('month', now() at time zone 'Europe/Paris') - make_interval(months => $1), 'YYYY-MM-DD')`,
    [n],
  )
}

/** Un acte signe par l'agence, `jours` jours apres le debut du mois d'il y a `n` mois. */
async function acte(n: number, jours = 3, pour = agence): Promise<string> {
  await redevenirProprietaire(db)
  const dossier = await un<string>(
    `insert into public.dossiers (agence_id, email_locataire) values ($1, 'locataire@exemple.fr') returning id`,
    [pour],
  )
  return un<string>(
    `insert into public.factures_actes (agence_id, dossier_id, montant_cents, cree_le)
     values ($1, $2, 2900,
       ((date_trunc('month', now() at time zone 'Europe/Paris') - make_interval(months => $3)
         + make_interval(days => $4, hours => 10)) at time zone 'Europe/Paris'))
     returning id`,
    [pour, dossier, n, jours],
  )
}

async function coordonnees(tva: string | null = null) {
  await devenir(db, 'authenticated', MARIE)
  return un<string>(
    `select public.enregistrer_facturation('Agence Lyon 3 SAS', '12 rue de la Charite', '69002', 'Lyon', $1)`,
    [tva],
  )
}

async function cloturer(
  options: { vendeur?: unknown; taux?: number | null; depuis?: string; maximum?: number } = {},
) {
  await devenir(db, 'serveur')
  const depuis = options.depuis ?? (await debutDuMois(12))
  return un<{ emis: number; reportes: number; incomplets: number; ecartes: number }>(
    `select public.cloturer_releves($1::jsonb, $2::numeric, $3::date, $4)`,
    [
      JSON.stringify(options.vendeur ?? VENDEUR),
      options.taux ?? null,
      depuis,
      options.maximum ?? 3,
    ],
  )
}

/** Un mandat signe pour l'agence, par le chemin reel : demande, page, lecture du prestataire. */
async function mandatActif(suffixe = 'A'): Promise<string> {
  await devenir(db, 'authenticated', MARIE)
  const r = await un<{ id: string; client: string | null }>(`select public.preparer_mandat()`)
  await devenir(db, 'serveur')
  if (!r.client)
    await db.query(`select public.rattacher_client_facturation($1, 'cus_agence')`, [agence])
  await db.query(`select public.rattacher_session_mandat($1, $2)`, [r.id, `cs_mandat_${suffixe}`])
  const fait = await un<boolean>(
    `select public.rapprocher_mandat($1, $2, 'cus_agence', 'actif', $3, $4, $5, '2606', 'FR')`,
    [r.id, `cs_mandat_${suffixe}`, `pm_${suffixe}`, `mandate_${suffixe}`, `CLOISON-${suffixe}1`],
  )
  expect(fait).toBe(true)
  return r.id
}

type Releve = {
  id: string
  numero: string
  rang: number
  actes: number
  total_ht_cents: number
  total_tva_cents: number
  total_ttc_cents: number
  tva_taux: string | null
  deja_regle_cents: number
  net_cents: number
  paye_le: string | null
  prelevement_prevu_le: string | null
  echeance_le: string
  mandat_id: string | null
  lignes: {
    facture: string
    reference: string | null
    ttc_cents: number
    ht_cents: number
    tva_cents: number
    regle: boolean
  }[]
}
async function releves(): Promise<Releve[]> {
  await redevenirProprietaire(db)
  const { rows } = await db.query<Releve>(
    `select id, numero, rang, actes, total_ht_cents, total_tva_cents, total_ttc_cents,
            tva_taux::text, deja_regle_cents, net_cents, paye_le::text,
            prelevement_prevu_le::text, echeance_le::text, mandat_id, lignes
       from public.releves_actes order by numero`,
  )
  return rows
}

/**
 * Recule les dates d'un releve, ce que seul un essai a besoin de faire : la date du
 * prelevement de `jours` jours, et l'annonce a `heures` heures d'ici (nul : pas d'annonce).
 */
async function vieillirReleve(id: string, jours: number, heures: number | null = jours * 24) {
  await redevenirProprietaire(db)
  await db.exec('alter table public.releves_actes disable trigger releve_fige')
  await db.query(
    `update public.releves_actes
        set prelevement_prevu_le = prelevement_prevu_le - $2::integer,
            annonce_le = clock_timestamp() - make_interval(hours => $3)
      where id = $1`,
    [id, jours, heures],
  )
  await db.exec('alter table public.releves_actes enable trigger releve_fige')
}

async function consigner(id: string, document = PDF) {
  await devenir(db, 'serveur')
  return un<boolean>(`select public.consigner_document_releve($1, $2, $3)`, [
    id,
    document.toString('base64'),
    createHash('sha256').update(document).digest('hex'),
  ])
}

beforeEach(async () => {
  db = await baseDEssai()
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${MARIE}', 'marie@agence-lyon3.fr', now()),
      ('${PAUL}', 'paul@agence-lyon3.fr', now())
  `)
  await devenir(db, 'authenticated', MARIE)
  await db.query(`select public.rejoindre_ou_creer_agence('Agence Lyon 3')`)
  await rejoindreAvecAccord(db, MARIE, PAUL)
  await redevenirProprietaire(db)
  agence = await un<string>('select id from public.agences')
  await db.query(
    `update public.agences set siren = $1, carte_pro = 'CPI 6901 2024 000 000 001' where id = $2`,
    [SIREN, agence],
  )
  await db.query(
    `update public.agences set statut = 'verifiee', verifiee_le = now() where id = $1`,
    [agence],
  )
})

describe('les coordonnees de facturation', () => {
  test('un administrateur les enregistre, nettoyees ; un membre ne le peut pas', async () => {
    await devenir(db, 'authenticated', PAUL)
    expect(
      await un(`select public.enregistrer_facturation('Agence', '1 rue A', '69002', 'Lyon', null)`),
    ).toBe('refuse')
    await devenir(db, 'authenticated', MARIE)
    expect(
      await un(
        `select public.enregistrer_facturation('  Agence   Lyon 3  SAS ', ' 12  rue de la Charite ', ' 69002 ', ' Lyon ', ' fr 40 ${SIREN} ')`,
      ),
    ).toBe('enregistre')
    await redevenirProprietaire(db)
    const { rows } = await db.query('select * from public.facturation_agences')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      raison_sociale: 'Agence Lyon 3 SAS',
      adresse: '12 rue de la Charite',
      code_postal: '69002',
      ville: 'Lyon',
      tva: `FR40${SIREN}`,
      client_ref: null,
    })
    // Une seconde saisie remplace la premiere, sans seconde ligne.
    expect(await coordonnees()).toBe('enregistre')
    await redevenirProprietaire(db)
    expect(await un('select count(*)::int from public.facturation_agences')).toBe(1)
    expect(await un('select tva from public.facturation_agences')).toBeNull()
  })

  test.each([
    ['une raison sociale trop courte', `'A', '12 rue A', '69002', 'Lyon', null`, 'invalide'],
    ['un code postal a quatre chiffres', `'Agence', '12 rue A', '6900', 'Lyon', null`, 'invalide'],
    ['une adresse vide', `'Agence', '  ', '69002', 'Lyon', null`, 'invalide'],
    ['une ville absente', `'Agence', '12 rue A', '69002', null, null`, 'invalide'],
    ['un caractere de controle', `'Agence', E'12 rue\\u0007A', '69002', 'Lyon', null`, 'invalide'],
    // Le cyrillique et le chinois existent, mais les polices de la facture ne les ecrivent pas.
    [
      'une raison sociale qui ne s imprime pas',
      `E'Agence \\u0416', '12 rue A', '69002', 'Lyon', null`,
      'invalide',
    ],
    [
      'une ville qui ne s imprime pas',
      `'Agence', '12 rue A', '69002', E'Lyon \\u4e2d', null`,
      'invalide',
    ],
    ['un numero de TVA mal forme', `'Agence', '12 rue A', '69002', 'Lyon', 'FR4055210055'`, 'tva'],
    ['la TVA d une autre societe', `'Agence', '12 rue A', '69002', 'Lyon', 'FR40123456789'`, 'tva'],
  ])('refuse %s', async (_nom, arguments_, code) => {
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.enregistrer_facturation(${arguments_})`)).toBe(code)
    await redevenirProprietaire(db)
    expect(await un('select count(*)::int from public.facturation_agences')).toBe(0)
  })

  test('une agence qui n est pas verifiee n enregistre rien', async () => {
    await redevenirProprietaire(db)
    await db.query(`update public.agences set statut = 'decouverte', verifiee_le = null`)
    expect(await coordonnees()).toBe('refuse')
  })

  test('la page lit les coordonnees, le mois en cours et les actes en attente de releve', async () => {
    await acte(0, 0)
    await acte(2)
    await acte(2, 5)
    await acte(14)
    await coordonnees()
    await devenir(db, 'authenticated', PAUL)
    const depuis = await debutDuMois(12)
    const lu = await un<Record<string, unknown>>(`select public.ma_facturation($1::date)`, [depuis])
    expect(lu).toMatchObject({
      admin: false,
      siren: SIREN,
      coordonnees: { raison_sociale: 'Agence Lyon 3 SAS', code_postal: '69002', tva: null },
      mandat: null,
      mandat_en_cours: false,
      mois: { actes: 1, total_cents: 2900, regle_cents: 0 },
      // L'acte d'il y a quatorze mois est d'avant la facturation mensuelle.
      attente: { actes: 2, total_cents: 5800 },
    })
    // Le premier mois releve est compris ; ouvert un mois plus tard, il ne l'est plus.
    const attente = async (n: number) =>
      (
        await un<{ attente: unknown }>(`select public.ma_facturation($1::date)`, [
          await debutDuMois(n),
        ])
      ).attente
    expect(await attente(2)).toEqual({ actes: 2, total_cents: 5800 })
    expect(await attente(1)).toEqual({ actes: 0, total_cents: 0 })
    await devenir(db, 'authenticated', MARIE)
    expect(await un<{ admin: boolean }>(`select public.ma_facturation()`)).toMatchObject({
      admin: true,
      attente: { actes: 3, total_cents: 8700 },
    })
  })
})

describe('le mandat de prelevement', () => {
  test('ne se demande pas sans coordonnees, ni par un membre', async () => {
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.preparer_mandat()`)).toBeNull()
    await coordonnees()
    await devenir(db, 'authenticated', PAUL)
    expect(await un(`select public.preparer_mandat()`)).toBeNull()
    // Ni par une agence dont la verification a ete retiree depuis.
    await redevenirProprietaire(db)
    await db.query(`update public.agences set statut = 'decouverte', verifiee_le = null`)
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.preparer_mandat()`)).toBeNull()
    await redevenirProprietaire(db)
    expect(await un('select count(*)::int from public.mandats_prelevement')).toBe(0)
  })

  test('la meme demande reprend apres une interruption, puis s abandonne au bout de 23 heures', async () => {
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const a = await un<{ id: string; client: null; session: null }>(
      `select public.preparer_mandat()`,
    )
    expect(a).toMatchObject({
      agence,
      client: null,
      session: null,
      raison_sociale: 'Agence Lyon 3 SAS',
    })
    // Tant que la page du prestataire n'existe pas, l'ecran n'annonce aucune demande.
    expect(await un(`select public.ma_facturation()`)).toMatchObject({ mandat_en_cours: false })
    await devenir(db, 'serveur')
    expect(await un(`select public.rattacher_session_mandat($1, 'cs_un')`, [a.id])).toBe(true)
    // Une autre session ne remplace pas la premiere.
    expect(await un(`select public.rattacher_session_mandat($1, 'cs_deux')`, [a.id])).toBe(false)
    await devenir(db, 'authenticated', MARIE)
    const b = await un<{ id: string; session: string }>(`select public.preparer_mandat()`)
    expect(b).toMatchObject({ id: a.id, session: 'cs_un' })
    expect(await un<{ mandat_en_cours: boolean }>(`select public.ma_facturation()`)).toMatchObject({
      mandat: null,
      mandat_en_cours: true,
    })

    await redevenirProprietaire(db)
    await db.query(
      `update public.mandats_prelevement set cree_le = clock_timestamp() - interval '24 hours'`,
    )
    await devenir(db, 'authenticated', MARIE)
    const c = await un<{ id: string; session: null }>(`select public.preparer_mandat()`)
    expect(c.id).not.toBe(a.id)
    expect(c.session).toBeNull()
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select etat, motif from public.mandats_prelevement order by cree_le',
    )
    expect(rows).toEqual([
      { etat: 'inactif', motif: 'abandonne' },
      { etat: 'en_cours', motif: null },
    ])
  })

  test('dix demandes par jour, pas une de plus', async () => {
    await coordonnees()
    for (let i = 0; i < 10; i++) {
      await devenir(db, 'authenticated', MARIE)
      expect(await un(`select public.preparer_mandat()`)).not.toBeNull()
      expect(await un(`select public.retirer_mandat()`)).toBe(true)
    }
    expect(await un(`select public.preparer_mandat()`)).toBeNull()
  })

  test('le mandat signe s affiche, et la meme lecture rejouee ne change rien', async () => {
    await coordonnees()
    const id = await mandatActif()
    await devenir(db, 'authenticated', PAUL)
    expect(await un<{ mandat: unknown }>(`select public.ma_facturation()`)).toMatchObject({
      mandat: { reference: 'CLOISON-A1', iban_fin: '2606', pays: 'FR' },
      mandat_en_cours: false,
    })
    await devenir(db, 'serveur')
    const rejouer = (moyen: string) =>
      un<boolean>(
        `select public.rapprocher_mandat($1, 'cs_mandat_A', 'cus_agence', 'actif', $2, 'mandate_A', 'CLOISON-A1', '2606', 'FR')`,
        [id, moyen],
      )
    expect(await rejouer('pm_A')).toBe(true)
    // Le meme mandat ne change pas de moyen de paiement.
    expect(await rejouer('pm_autre')).toBe(false)
    await redevenirProprietaire(db)
    expect(await un('select moyen_ref from public.mandats_prelevement')).toBe('pm_A')
  })

  test.each([
    [
      'une autre session',
      `'cs_autre', 'cus_agence', 'actif', 'pm_A', 'mandate_A', 'REF', '2606', 'FR'`,
    ],
    ['un autre client', `'cs_s', 'cus_autre', 'actif', 'pm_A', 'mandate_A', 'REF', '2606', 'FR'`],
    [
      'un moyen mal forme',
      `'cs_s', 'cus_agence', 'actif', 'card_A', 'mandate_A', 'REF', '2606', 'FR'`,
    ],
    ['un mandat mal forme', `'cs_s', 'cus_agence', 'actif', 'pm_A', 'mdt_A', 'REF', '2606', 'FR'`],
    [
      'une reference absente',
      `'cs_s', 'cus_agence', 'actif', 'pm_A', 'mandate_A', null, '2606', 'FR'`,
    ],
    [
      'un IBAN entier',
      `'cs_s', 'cus_agence', 'actif', 'pm_A', 'mandate_A', 'REF', 'FR7630006000011234567890189', 'FR'`,
    ],
    [
      'un pays en minuscules',
      `'cs_s', 'cus_agence', 'actif', 'pm_A', 'mandate_A', 'REF', '2606', 'fr'`,
    ],
    [
      'un statut inconnu',
      `'cs_s', 'cus_agence', 'valide', 'pm_A', 'mandate_A', 'REF', '2606', 'FR'`,
    ],
  ])('une lecture du prestataire avec %s n active rien', async (_nom, arguments_) => {
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const r = await un<{ id: string }>(`select public.preparer_mandat()`)
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_client_facturation($1, 'cus_agence')`, [agence])
    await db.query(`select public.rattacher_session_mandat($1, 'cs_s')`, [r.id])
    expect(await un(`select public.rapprocher_mandat('${r.id}', ${arguments_})`)).toBe(false)
    await redevenirProprietaire(db)
    expect(await un('select etat from public.mandats_prelevement')).toBe('en_cours')
  })

  test('l identifiant client s inscrit une fois', async () => {
    await coordonnees()
    await devenir(db, 'serveur')
    const rattacher = (ref: string) =>
      un<boolean>(`select public.rattacher_client_facturation($1, $2)`, [agence, ref])
    expect(await rattacher('client_1')).toBe(false)
    expect(await rattacher('cus_1')).toBe(true)
    expect(await rattacher('cus_1')).toBe(true)
    expect(await rattacher('cus_2')).toBe(false)
    expect(
      await un<boolean>(`select public.rattacher_client_facturation($1, 'cus_3')`, [randomUUID()]),
    ).toBe(false)
  })

  test('un nouveau mandat remplace le precedent, qui attend d etre detache', async () => {
    await coordonnees()
    const premier = await mandatActif('A')
    const second = await mandatActif('B')
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select id, etat, motif from public.mandats_prelevement order by cree_le',
    )
    expect(rows).toEqual([
      { id: premier, etat: 'inactif', motif: 'remplace' },
      { id: second, etat: 'actif', motif: null },
    ])
    await devenir(db, 'serveur')
    expect(await un(`select public.mandats_a_detacher()`)).toEqual([
      { id: premier, moyen_ref: 'pm_A' },
    ])
    // Le bail d'une heure : un second passage ne le reprend pas aussitot.
    expect(await un(`select public.mandats_a_detacher()`)).toEqual([])
    expect(await un(`select public.mandat_detache($1)`, [premier])).toBe(true)
    expect(await un(`select public.mandat_detache($1)`, [premier])).toBe(false)
    // Un mandat actif ne se dit jamais detache.
    expect(await un(`select public.mandat_detache($1)`, [second])).toBe(false)
  })

  test('une page expiree abandonne la demande ; terminee apres l abandon, elle n active rien', async () => {
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const r = await un<{ id: string }>(`select public.preparer_mandat()`)
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_client_facturation($1, 'cus_agence')`, [agence])
    await db.query(`select public.rattacher_session_mandat($1, 'cs_s')`, [r.id])
    const lire = (statut: string) =>
      un<boolean>(
        `select public.rapprocher_mandat($1, 'cs_s', 'cus_agence', $2, 'pm_Z', 'mandate_Z', 'REF-Z', '0001', 'FR')`,
        [r.id, statut],
      )
    expect(await lire('ouvert')).toBe(true)
    expect(await lire('expire')).toBe(true)
    expect(await lire('actif')).toBe(true)
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select etat, motif, moyen_ref, mandat_ref, reference from public.mandats_prelevement',
    )
    // Le moyen de paiement est garde pour etre detache, rien d'autre.
    expect(rows).toEqual([
      {
        etat: 'inactif',
        motif: 'abandonne',
        moyen_ref: 'pm_Z',
        mandat_ref: 'mandate_Z',
        reference: null,
      },
    ])
    await devenir(db, 'authenticated', MARIE)
    expect(await un<{ mandat: unknown }>(`select public.ma_facturation()`)).toMatchObject({
      mandat: null,
    })
  })

  test.each(['expire', 'refuse'])(
    'une lecture « %s » arrivee apres coup ne defait pas un mandat signe, ni le motif d un mandat eteint',
    async (statut) => {
      await coordonnees()
      const id = await mandatActif()
      const lire = async () => {
        await devenir(db, 'serveur')
        return un<boolean>(
          `select public.rapprocher_mandat($1, 'cs_mandat_A', 'cus_agence', $2, null, null, null, null, null)`,
          [id, statut],
        )
      }
      const etat = async () => {
        await redevenirProprietaire(db)
        return (await db.query('select etat, motif from public.mandats_prelevement')).rows
      }
      expect(await lire()).toBe(true)
      expect(await etat()).toEqual([{ etat: 'actif', motif: null }])
      await devenir(db, 'authenticated', MARIE)
      expect(await un(`select public.retirer_mandat()`)).toBe(true)
      expect(await lire()).toBe(true)
      expect(await etat()).toEqual([{ etat: 'inactif', motif: 'retire' }])
    },
  )

  test('l agence retire son mandat ; sa banque peut aussi le revoquer', async () => {
    await coordonnees()
    const premier = await mandatActif('A')
    await devenir(db, 'authenticated', PAUL)
    expect(await un(`select public.retirer_mandat()`)).toBe(false)
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.retirer_mandat()`)).toBe(true)
    expect(await un(`select public.retirer_mandat()`)).toBe(false)
    const second = await mandatActif('B')
    await devenir(db, 'serveur')
    expect(await un(`select public.desactiver_mandat('mandate_inconnu')`)).toBe(false)
    expect(await un(`select public.desactiver_mandat('mandate_B')`)).toBe(true)
    expect(await un(`select public.desactiver_mandat('mandate_B')`)).toBe(false)
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select id, etat, motif from public.mandats_prelevement order by cree_le',
    )
    expect(rows).toEqual([
      { id: premier, etat: 'inactif', motif: 'retire' },
      { id: second, etat: 'inactif', motif: 'revoque' },
    ])
  })

  test('les demandes a relire : deux par passage, et une demande sans page s abandonne', async () => {
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const r = await un<{ id: string }>(`select public.preparer_mandat()`)
    await devenir(db, 'serveur')
    expect(await un(`select public.mandats_a_rapprocher()`)).toEqual([])
    await db.query(`select public.rattacher_session_mandat($1, 'cs_s')`, [r.id])
    expect(await un(`select public.mandats_a_rapprocher()`)).toEqual([
      { id: r.id, session_ref: 'cs_s' },
    ])
    expect(await un(`select public.mandats_a_rapprocher()`)).toEqual([])
    await redevenirProprietaire(db)
    await db.query(
      `update public.mandats_prelevement set session_ref = null, cree_le = clock_timestamp() - interval '1 day'`,
    )
    await devenir(db, 'serveur')
    expect(await un(`select public.mandats_a_rapprocher()`)).toEqual([])
    await redevenirProprietaire(db)
    expect(await un('select motif from public.mandats_prelevement')).toBe('abandonne')
  })

  test('trois demandes a relire : les deux plus anciennes d abord, la troisieme au passage suivant', async () => {
    await redevenirProprietaire(db)
    for (const i of [1, 2, 3]) {
      const voisine = randomUUID()
      await db.query(`insert into public.agences (id, nom, domaine) values ($1, $2, $3)`, [
        voisine,
        `Agence voisine ${i}`,
        `agence-voisine-${i}.fr`,
      ])
      await db.query(
        `insert into public.mandats_prelevement (agence_id, session_ref, prochain_rapprochement)
         values ($1, $2, clock_timestamp() - make_interval(mins => $3))`,
        [voisine, `cs_voisine_${i}`, 10 - i],
      )
    }
    await devenir(db, 'serveur')
    const lues = async () =>
      (await un<{ session_ref: string }[]>(`select public.mandats_a_rapprocher()`))
        .map((x) => x.session_ref)
        .sort()
    expect(await lues()).toEqual(['cs_voisine_1', 'cs_voisine_2'])
    expect(await lues()).toEqual(['cs_voisine_3'])
    expect(await lues()).toEqual([])
  })
})

describe('la cloture du mois', () => {
  test.each<
    [string, { vendeur?: unknown; taux?: number | null; depuis?: string; maximum?: number }]
  >([
    ['un vendeur sans siege', { vendeur: { ...VENDEUR, adresse: undefined } }],
    ['un vendeur avec une cle de trop', { vendeur: { ...VENDEUR, telephone: '0102030405' } }],
    ['un SIREN avec des espaces', { vendeur: { ...VENDEUR, siren: '994 493 435' } }],
    [
      'une TVA qui n est pas celle du vendeur',
      { vendeur: { ...VENDEUR, tva: 'FR40552100554' }, taux: 20 },
    ],
    ['un taux sans numero de TVA', { taux: 20 }],
    ['un numero de TVA sans taux', { vendeur: { ...VENDEUR, tva: 'FR40994493435' } }],
    ['un taux a trois decimales', { vendeur: { ...VENDEUR, tva: 'FR40994493435' }, taux: 19.999 }],
    ['un taux nul', { vendeur: { ...VENDEUR, tva: 'FR40994493435' }, taux: 0 }],
    ['un premier mois qui n est pas un premier du mois', { depuis: '2026-01-15' }],
    ['un maximum de onze', { maximum: 11 }],
  ])('refuse %s', async (_nom, options) => {
    await acte(2)
    await coordonnees()
    await devenir(db, 'serveur')
    const depuis = options.depuis ?? (await debutDuMois(12))
    expect(
      await refus(
        db,
        `select public.cloturer_releves('${JSON.stringify(options.vendeur ?? VENDEUR)}'::jsonb, ${
          'taux' in options ? options.taux : 'null'
        }, '${depuis}'::date, ${'maximum' in options ? options.maximum : 3})`,
      ),
    ).toContain('Cloture mal parametree')
  })

  test('releve les mois finis, pas le mois en cours ni ceux d avant le premier mois', async () => {
    const a = await acte(2, 1)
    const b = await acte(2, 9)
    const c = await acte(2, 20)
    const courant = await acte(0, 0)
    const ancien = await acte(14)
    await coordonnees()
    expect(await cloturer()).toEqual({ emis: 1, reportes: 0, incomplets: 0, ecartes: 0 })
    const [r, ...autres] = await releves()
    expect(autres).toEqual([])
    const annee = await un<string>(`select to_char(now() at time zone 'Europe/Paris', 'YYYY')`)
    expect(r).toMatchObject({
      numero: `F${annee}-000001`,
      rang: 1,
      actes: 3,
      total_ht_cents: 8700,
      total_tva_cents: 0,
      total_ttc_cents: 8700,
      tva_taux: null,
      deja_regle_cents: 0,
      net_cents: 8700,
      paye_le: null,
      prelevement_prevu_le: null,
      mandat_id: null,
    })
    expect(r!.lignes.map((l) => l.facture)).toEqual([a, b, c])
    expect(r!.lignes[0]).toMatchObject({
      ttc_cents: 2900,
      ht_cents: 2900,
      tva_cents: 0,
      regle: false,
    })
    expect(r!.lignes[0]!.reference).toMatch(/^.{8,32}$/)
    expect(
      await un(
        `select (echeance_le - (emis_le at time zone 'Europe/Paris')::date) from public.releves_actes`,
      ),
    ).toBe(30)
    expect(
      await un(`select vendeur = $1::jsonb from public.releves_actes`, [JSON.stringify(VENDEUR)]),
    ).toBe(true)
    expect(await un(`select acheteur from public.releves_actes`)).toEqual({
      raison_sociale: 'Agence Lyon 3 SAS',
      adresse: '12 rue de la Charite',
      code_postal: '69002',
      ville: 'Lyon',
      pays: 'FR',
      siren: SIREN,
      tva: null,
    })
    const { rows } = await db.query<{ id: string; releve_id: string | null }>(
      'select id, releve_id from public.factures_actes',
    )
    const lie = new Map(rows.map((x) => [x.id, x.releve_id]))
    for (const id of [a, b, c]) expect(lie.get(id)).toBe(r!.id)
    expect(lie.get(courant)).toBeNull()
    expect(lie.get(ancien)).toBeNull()
    // Un second passage n'emet rien de plus.
    expect(await cloturer()).toEqual({ emis: 0, reportes: 0, incomplets: 0, ecartes: 0 })
  })

  test('le mois se compte a l heure de Paris', async () => {
    await redevenirProprietaire(db)
    const inserer = async (decalage: string) => {
      const dossier = await un<string>(
        `insert into public.dossiers (agence_id, email_locataire) values ($1, 'l@exemple.fr') returning id`,
        [agence],
      )
      return un<string>(
        `insert into public.factures_actes (agence_id, dossier_id, montant_cents, cree_le)
         values ($1, $2, 2900, ((date_trunc('month', now() at time zone 'Europe/Paris')
           - interval '2 months') at time zone 'Europe/Paris') + $3::interval) returning id`,
        [agence, dossier, decalage],
      )
    }
    // Une seconde avant minuit a Paris, puis une seconde apres : deux mois differents.
    const avant = await inserer('-1 second')
    const apres = await inserer('1 second')
    await coordonnees()
    expect((await cloturer()).emis).toBe(2)
    const liste = await releves()
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ mois: string; facture: string }>(
      `select mois::text, lignes -> 0 ->> 'facture' as facture from public.releves_actes order by mois`,
    )
    expect(rows.map((x) => x.facture)).toEqual([avant, apres])
    expect(rows[0]!.mois).toBe(await debutDuMois(3))
    expect(rows[1]!.mois).toBe(await debutDuMois(2))
    // Le mois le plus ancien prend le premier numero.
    expect(liste.map((x) => x.lignes[0]!.facture)).toEqual([avant, apres])
  })

  test('avec la TVA, chaque ligne porte la sienne et les totaux sont la somme des lignes', async () => {
    await acte(2, 1)
    await acte(2, 2)
    await acte(2, 3)
    await coordonnees(`FR40${SIREN}`)
    await cloturer({ vendeur: { ...VENDEUR, tva: 'FR40994493435' }, taux: 20 })
    const [r] = await releves()
    expect(r).toMatchObject({
      tva_taux: '20.00',
      total_ttc_cents: 8700,
      total_ht_cents: 7251,
      total_tva_cents: 1449,
    })
    for (const l of r!.lignes)
      expect(l).toMatchObject({ ttc_cents: 2900, ht_cents: 2417, tva_cents: 483 })
    expect(await un(`select acheteur ->> 'tva' from public.releves_actes`)).toBe(`FR40${SIREN}`)
  })

  test('sans coordonnees, aucune facture ne part ; elle part des qu elles sont saisies', async () => {
    await acte(2)
    expect(await cloturer()).toEqual({ emis: 0, reportes: 0, incomplets: 1, ecartes: 0 })
    expect(await releves()).toEqual([])
    await coordonnees()
    expect((await cloturer()).emis).toBe(1)
  })

  test('attend la fin d un reglement par carte en cours sur un acte du mois', async () => {
    const a = await acte(2, 1)
    await acte(2, 2)
    await coordonnees()
    await devenir(db, 'authenticated', PAUL)
    const r = await un<{ id: string }>(`select public.reserver_reglement_acte($1)`, [a])
    expect(r.id).toBeTruthy()
    expect(await cloturer()).toEqual({ emis: 0, reportes: 1, incomplets: 0, ecartes: 0 })
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_acte($1, 'cs_acte')`, [r.id])
    expect((await cloturer()).reportes).toBe(1)
    // La session expire : l'acte revient au releve, a regler.
    await devenir(db, 'serveur')
    expect(
      await un(
        `select public.rapprocher_reglement_acte($1, $2, 'cs_acte', null, 2900, 'eur', 'acte-2026-09-04', 'expire', 0, false)`,
        [r.id, a],
      ),
    ).toBe(true)
    expect(await cloturer()).toEqual({ emis: 1, reportes: 0, incomplets: 0, ecartes: 0 })
    const [v] = await releves()
    expect(v).toMatchObject({ actes: 2, deja_regle_cents: 0, net_cents: 5800 })
  })

  test('une carte en anomalie sur un acte ne retient pas le mois : l acte est ecarte, les autres partent', async () => {
    const douteux = await acte(2, 1)
    const sain = await acte(2, 2)
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const r = await un<{ id: string }>(`select public.reserver_reglement_acte($1)`, [douteux])
    await redevenirProprietaire(db)
    await db.query(`update public.reglements_actes set anomalie = true where id = $1`, [r.id])
    expect(await cloturer()).toEqual({ emis: 1, reportes: 0, incomplets: 0, ecartes: 1 })
    expect((await releves())[0]!.lignes.map((l) => l.facture)).toEqual([sain])
  })

  test('un acte deja regle par carte figure comme tel ; tout regle, le releve nait solde', async () => {
    const a = await acte(2, 1)
    const b = await acte(3, 1)
    await acte(2, 2)
    await coordonnees()
    await mandatActif()
    for (const [id, session, paiement] of [
      [a, 'cs_a', 'pi_a'],
      [b, 'cs_b', 'pi_b'],
    ] as const) {
      await devenir(db, 'authenticated', MARIE)
      const r = await un<{ id: string }>(`select public.reserver_reglement_acte($1)`, [id])
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_acte($1, $2)`, [r.id, session])
      expect(
        await un(
          `select public.rapprocher_reglement_acte($1, $2, $3, $4, 2900, 'eur', 'acte-2026-09-04', 'paye', 0, false)`,
          [r.id, id, session, paiement],
        ),
      ).toBe(true)
    }
    expect((await cloturer()).emis).toBe(2)
    const [solde, mixte] = await releves()
    expect(solde).toMatchObject({ actes: 1, deja_regle_cents: 2900, net_cents: 0 })
    expect(solde!.paye_le).not.toBeNull()
    expect(solde!.lignes[0]!.regle).toBe(true)
    expect(mixte).toMatchObject({
      actes: 2,
      deja_regle_cents: 2900,
      net_cents: 2900,
      paye_le: null,
    })
    expect(mixte!.lignes.map((l) => l.regle)).toEqual([true, false])
    // Rien a prelever sur un releve ne solde : ni date annoncee ni mandat retenu.
    expect(solde).toMatchObject({ prelevement_prevu_le: null, mandat_id: null })
    expect(mixte!.prelevement_prevu_le).not.toBeNull()
  })

  test('ecarte un acte dont le reglement est a examiner, puis le releve a part une fois regularise', async () => {
    const sain = await acte(2, 1)
    const rembourse = await acte(2, 2)
    const anomalie = await acte(2, 3)
    const sansIssue = await acte(2, 4)
    await coordonnees()
    const payer = async (id: string, suffixe: string, rembourseCents: number) => {
      await devenir(db, 'authenticated', MARIE)
      const r = await un<{ id: string }>(`select public.reserver_reglement_acte($1)`, [id])
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_acte($1, $2)`, [r.id, `cs_${suffixe}`])
      await db.query(
        `select public.rapprocher_reglement_acte($1, $2, $3, $4, 2900, 'eur', 'acte-2026-09-04', 'paye', $5, false)`,
        [r.id, id, `cs_${suffixe}`, `pi_${suffixe}`, rembourseCents],
      )
      return r.id
    }
    await payer(rembourse, 'r', 2900)
    const tentative = await payer(anomalie, 'x', 0)
    await redevenirProprietaire(db)
    await db.query(`update public.reglements_actes set anomalie = true where id = $1`, [tentative])
    await devenir(db, 'authenticated', MARIE)
    await db.query(`select public.reserver_reglement_acte($1)`, [sansIssue])
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_actes set cree_le = clock_timestamp() - interval '26 hours' where facture_id = $1`,
      [sansIssue],
    )
    expect(await cloturer()).toEqual({ emis: 1, reportes: 0, incomplets: 0, ecartes: 3 })
    let liste = await releves()
    expect(liste).toHaveLength(1)
    expect(liste[0]!.lignes.map((l) => l.facture)).toEqual([sain])
    // L'exploitant leve l'anomalie : l'acte part sur un releve complementaire du meme mois.
    await redevenirProprietaire(db)
    await db.query(`update public.reglements_actes set anomalie = false where id = $1`, [tentative])
    expect(await cloturer()).toEqual({ emis: 1, reportes: 0, incomplets: 0, ecartes: 2 })
    liste = await releves()
    expect(liste.map((x) => x.rang)).toEqual([1, 2])
    expect(liste[1]).toMatchObject({ actes: 1, deja_regle_cents: 2900, net_cents: 0 })
    expect(liste[1]!.lignes[0]!.facture).toBe(anomalie)
  })

  test('la numerotation est continue, dans l ordre des mois, et un passage en emet au plus le maximum', async () => {
    await redevenirProprietaire(db)
    const autre = randomUUID()
    await db.query(
      `insert into public.agences (id, nom, domaine, siren, carte_pro) values ($1, 'Autre agence', 'autre-agence.fr', '732829320', 'CPI autre')`,
      [autre],
    )
    await db.query(
      `update public.agences set statut = 'verifiee', verifiee_le = now() where id = $1`,
      [autre],
    )
    await db.query(
      `insert into public.facturation_agences (agence_id, raison_sociale, adresse, code_postal, ville)
       values ($1, 'Autre agence SARL', '3 place Bellecour', '69002', 'Lyon')`,
      [autre],
    )
    await coordonnees()
    await acte(2, 1)
    await acte(3, 1)
    await acte(4, 1)
    await acte(2, 1, autre)
    await acte(4, 1, autre)
    expect((await cloturer({ maximum: 2 })).emis).toBe(2)
    expect((await cloturer({ maximum: 2 })).emis).toBe(2)
    expect((await cloturer({ maximum: 2 })).emis).toBe(1)
    await redevenirProprietaire(db)
    const { rows } = await db.query<{ numero: string; mois: string; emis_le: string }>(
      `select numero, mois::text, emis_le::text from public.releves_actes order by numero`,
    )
    expect(rows.map((x) => x.numero.slice(-6))).toEqual([
      '000001',
      '000002',
      '000003',
      '000004',
      '000005',
    ])
    const mois = rows.map((x) => x.mois)
    expect(mois).toEqual([...mois].sort())
    const dates = rows.map((x) => x.emis_le)
    expect(dates).toEqual([...dates].sort())
    // Trois passages, donc au moins trois instants. Deux factures d'un meme
    // passage peuvent partager le leur, a la milliseconde ou compte l'horloge
    // du harnais : c'est leur numero qui les departage.
    expect(new Set(dates).size).toBeGreaterThanOrEqual(3)
    expect(await un(`select dernier from public.series_factures`)).toBe(5)
  })

  test('annonce le prelevement quand le mandat est signe a l emission, cinq jours plus tard', async () => {
    await acte(2)
    await acte(3)
    await coordonnees()
    const mandat = await mandatActif()
    expect((await cloturer({ maximum: 1 })).emis).toBe(1)
    // L'agence suspendue recoit sa facture, sans prelevement annonce.
    await redevenirProprietaire(db)
    await db.query(`update public.agences set statut = 'suspendue'`)
    expect((await cloturer({ maximum: 1 })).emis).toBe(1)
    const [premier, second] = await releves()
    expect(premier!.mandat_id).toBe(mandat)
    expect(
      await un(
        `select (prelevement_prevu_le - (emis_le at time zone 'Europe/Paris')::date) from public.releves_actes where id = $1`,
        [premier!.id],
      ),
    ).toBe(5)
    expect(second).toMatchObject({ mandat_id: null, prelevement_prevu_le: null })
  })

  test('un mandat retire avant l emission n annonce aucun prelevement', async () => {
    await acte(2)
    await coordonnees()
    await mandatActif()
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.retirer_mandat()`)).toBe(true)
    expect((await cloturer()).emis).toBe(1)
    expect((await releves())[0]).toMatchObject({ mandat_id: null, prelevement_prevu_le: null })
  })
})

describe('ce qui est emis ne bouge plus', () => {
  let releve: string
  let ligne: string
  beforeEach(async () => {
    ligne = await acte(2)
    await coordonnees()
    await cloturer()
    releve = (await releves())[0]!.id
    await redevenirProprietaire(db)
  })

  test.each([
    `numero = 'F2020-000009'`,
    `emis_le = emis_le - interval '1 day'`,
    `mois = mois - interval '1 month'`,
    `rang = 2`,
    `total_ttc_cents = 5800, total_ht_cents = 5800, net_cents = 5800`,
    `deja_regle_cents = 100, net_cents = 2800`,
    `vendeur = vendeur || '{"denomination":"Autre"}'`,
    `acheteur = acheteur || '{"ville":"Paris"}'`,
    `lignes = jsonb_set(lignes, '{0,ttc_cents}', '1')`,
    `echeance_le = echeance_le + 10`,
    `agence_id = gen_random_uuid()`,
  ])('le proprietaire de la base lui-meme ne change pas : %s', async (changement) => {
    expect(await refus(db, `update public.releves_actes set ${changement}`)).toMatch(
      /Un releve emis ne se modifie pas|violates/,
    )
  })

  test('un releve ne se supprime pas, et ses dates ne s ecrivent qu une fois', async () => {
    expect(await refus(db, 'delete from public.releves_actes')).toContain(
      'Un releve emis ne se supprime pas',
    )
    await db.query(`update public.releves_actes set paye_le = now(), annonce_le = now()`)
    expect(await refus(db, `update public.releves_actes set paye_le = null`)).toContain(
      'Un releve emis ne se modifie pas',
    )
    expect(
      await refus(db, `update public.releves_actes set annonce_le = now() + interval '1 day'`),
    ).toContain('Un releve emis ne se modifie pas')
    await consigner(releve)
    await redevenirProprietaire(db)
    expect(
      await refus(db, `update public.releves_actes set document = document || '\\x20'::bytea`),
    ).toContain('Un releve emis ne se modifie pas')
  })

  test('la creance d un acte releve garde son montant, sa date et son releve', async () => {
    for (const changement of [
      'montant_cents = 100',
      'releve_id = null',
      `cree_le = now()`,
      `paiement_ref = 'pi_ajoute'`,
      'agence_id = gen_random_uuid()',
    ])
      expect(
        await refus(db, `update public.factures_actes set ${changement} where id = '${ligne}'`),
      ).toMatch(/Une creance facturee ne se modifie pas|violates/)
    expect(await refus(db, `delete from public.factures_actes where id = '${ligne}'`)).toContain(
      'Une creance facturee ne se supprime pas',
    )
    // Le dossier, lui, se detache toujours : la purge ne retient pas une facture.
    await db.query(`update public.factures_actes set dossier_id = null where id = $1`, [ligne])
    // Une creance qui n'est sur aucun releve reste libre.
    const libre = await acte(0, 0)
    await db.query(`update public.factures_actes set montant_cents = 100 where id = $1`, [libre])
    await db.query(`delete from public.factures_actes where id = $1`, [libre])
  })

  test('la date de reglement d une creance relevee s inscrit une fois', async () => {
    await db.query(`update public.factures_actes set paye_le = now() where id = $1`, [ligne])
    for (const changement of ['paye_le = null', `paye_le = now() + interval '1 day'`])
      expect(
        await refus(db, `update public.factures_actes set ${changement} where id = '${ligne}'`),
      ).toContain('Une creance facturee ne se modifie pas')
  })

  test('un acte releve ne se regle plus seul', async () => {
    const libre = await acte(0, 0)
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.reserver_reglement_acte($1)`, [ligne])).toBeNull()
    expect(await un(`select public.reserver_reglement_acte($1)`, [libre])).not.toBeNull()
    await redevenirProprietaire(db)
    expect(await un('select count(*)::int from public.reglements_actes')).toBe(1)
  })
})

describe('le document de la facture', () => {
  test('se rend une fois, se verifie a l entree et ne se lit que par son agence', async () => {
    await acte(2)
    await coordonnees()
    await mandatActif()
    await cloturer()
    const [v] = await releves()
    await devenir(db, 'serveur')
    const attendus = await un<Record<string, unknown>[]>(`select public.releves_sans_document()`)
    expect(attendus).toHaveLength(1)
    expect(attendus[0]).toMatchObject({
      id: v!.id,
      numero: v!.numero,
      actes: 1,
      total_ttc_cents: 2900,
      tva_taux: null,
      vendeur: VENDEUR,
      acheteur: { raison_sociale: 'Agence Lyon 3 SAS', siren: SIREN },
      mandat: { reference: 'CLOISON-A1', iban_fin: '2606' },
    })
    const empreinte = createHash('sha256').update(PDF).digest('hex')
    const base64 = PDF.toString('base64')
    const consignerBrut = (document: string, somme: string, id = v!.id) =>
      un<boolean>(`select public.consigner_document_releve($1, $2, $3)`, [id, document, somme])
    // Une empreinte qui ne correspond pas, un fichier qui n'est pas un PDF, un releve inconnu.
    expect(await consignerBrut(base64, 'a'.repeat(64))).toBe(false)
    const texte = Buffer.alloc(400, 0x41)
    expect(
      await consignerBrut(
        texte.toString('base64'),
        createHash('sha256').update(texte).digest('hex'),
      ),
    ).toBe(false)
    expect(await consignerBrut('pas du base64 !', empreinte)).toBe(false)
    expect(await consignerBrut(base64, empreinte, randomUUID())).toBe(false)
    expect(await un(`select public.releves_a_examiner()`)).toBe(0)
    expect(await consignerBrut(base64, empreinte)).toBe(true)
    // Le meme document est accepte une seconde fois, un autre est refuse.
    expect(await consignerBrut(base64, empreinte)).toBe(true)
    const autre = Buffer.concat([PDF, Buffer.from('\n')])
    expect(
      await consignerBrut(
        autre.toString('base64'),
        createHash('sha256').update(autre).digest('hex'),
      ),
    ).toBe(false)
    expect(await un(`select public.releves_sans_document()`)).toEqual([])

    await devenir(db, 'authenticated', PAUL)
    expect(await un(`select public.document_de_mon_releve($1)`, [v!.id])).toEqual({
      numero: v!.numero,
      document: base64,
      empreinte,
    })
    // Un membre d'une autre agence n'en lit rien.
    await redevenirProprietaire(db)
    const intrus = randomUUID()
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'intrus@autre-agence.fr', now())`,
      [intrus],
    )
    await devenir(db, 'authenticated', intrus)
    await db.query(`select public.rejoindre_ou_creer_agence('Autre agence')`)
    expect(await un(`select public.document_de_mon_releve($1)`, [v!.id])).toBeNull()
    expect(await un(`select public.releves_de_mon_agence()`)).toEqual([])
  })

  test('un releve reste sans document plus d une heure : l exploitant le voit', async () => {
    await acte(2)
    await coordonnees()
    await cloturer()
    const [v] = await releves()
    await devenir(db, 'serveur')
    expect(await un(`select public.releves_a_examiner()`)).toBe(0)
    await redevenirProprietaire(db)
    await db.exec('alter table public.releves_actes disable trigger releve_fige')
    await db.query(`update public.releves_actes set emis_le = emis_le - interval '2 hours'`)
    await db.exec('alter table public.releves_actes enable trigger releve_fige')
    await devenir(db, 'serveur')
    expect(await un(`select public.releves_a_examiner()`)).toBe(1)
    await consigner(v!.id)
    expect(await un(`select public.releves_a_examiner()`)).toBe(0)
  })
})

describe('le reglement d un releve', () => {
  let v: Releve
  async function preparer(options: { mandat?: boolean; actes?: number } = {}) {
    for (let i = 0; i < (options.actes ?? 2); i++) await acte(2, i + 1)
    await coordonnees()
    if (options.mandat) await mandatActif()
    else {
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_client_facturation($1, 'cus_agence')`, [agence])
    }
    await cloturer()
    v = (await releves())[0]!
    await consigner(v.id)
  }
  const reserver = async (moyen: string, qui = MARIE) => {
    await devenir(db, 'authenticated', qui)
    return un<Record<string, unknown> | null>(`select public.reserver_reglement_releve($1, $2)`, [
      v.id,
      moyen,
    ])
  }
  const lire = async (
    id: unknown,
    champs: {
      session?: string | null
      paiement?: string | null
      montant?: number
      devise?: string
      statut: string
      motif?: string | null
      rembourse?: number
      conteste?: boolean
    },
  ) => {
    await devenir(db, 'serveur')
    return un<boolean>(
      `select public.rapprocher_reglement_releve($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        v.id,
        champs.session ?? null,
        champs.paiement ?? null,
        champs.montant ?? v.net_cents,
        champs.devise ?? 'eur',
        champs.statut,
        champs.motif ?? null,
        champs.rembourse ?? 0,
        champs.conteste ?? false,
      ],
    )
  }
  const essais = async () => {
    await redevenirProprietaire(db)
    return (
      await db.query<Record<string, unknown>>(
        `select moyen, etat, motif_echec, automatique, anomalie, rembourse_cents from public.reglements_releves order by cree_le, id`,
      )
    ).rows
  }
  const page = async () => {
    await devenir(db, 'authenticated', PAUL)
    return (await un<Record<string, unknown>[]>(`select public.releves_de_mon_agence()`))[0]!
  }

  test('par carte : un administrateur reserve, la session s ouvre, le paiement solde le releve et ses actes', async () => {
    await preparer()
    expect(await reserver('carte', PAUL)).toBeNull()
    expect(await reserver('virement')).toBeNull()
    // Sans mandat, pas de prelevement a la demande.
    expect(await reserver('prelevement')).toBeNull()
    const r = (await reserver('carte'))!
    expect(r).toMatchObject({
      releve: v.id,
      numero: v.numero,
      montant: 5800,
      moyen: 'carte',
      session: null,
      paiement: null,
    })
    await devenir(db, 'serveur')
    const rattacher = (session: string | null, paiement: string | null) =>
      un<boolean>(`select public.rattacher_reglement_releve($1, $2, $3)`, [r.id, session, paiement])
    expect(await rattacher(null, 'pi_x')).toBe(false)
    expect(await rattacher('cs_x', 'pi_x')).toBe(false)
    expect(await rattacher('session', null)).toBe(false)
    expect(await rattacher('cs_releve', null)).toBe(true)
    expect(await rattacher('cs_autre', null)).toBe(false)
    // La meme reservation reprend ; un autre moyen attend.
    expect(await reserver('carte')).toMatchObject({ id: r.id, session: 'cs_releve' })
    expect(await reserver('prelevement')).toBeNull()
    expect(await page()).toMatchObject({ moyen: 'carte', reglement: 'ouvert', paye_le: null })

    expect(await lire(r.id, { session: 'cs_releve', statut: 'ouvert' })).toBe(true)
    expect(await lire(r.id, { session: 'cs_releve', paiement: 'pi_releve', statut: 'paye' })).toBe(
      true,
    )
    // Une lecture ancienne ne defait pas le paiement confirme.
    expect(
      await lire(r.id, { session: 'cs_releve', paiement: 'pi_releve', statut: 'ouvert' }),
    ).toBe(false)
    expect(await essais()).toEqual([
      {
        moyen: 'carte',
        etat: 'paye',
        motif_echec: null,
        automatique: false,
        anomalie: false,
        rembourse_cents: 0,
      },
    ])
    const lu = await page()
    expect(lu).toMatchObject({ moyen: 'carte', reglement: 'paye', anomalie: false, document: true })
    expect(lu.paye_le).not.toBeNull()
    await redevenirProprietaire(db)
    expect(
      await un(
        `select count(*)::int from public.factures_actes where releve_id = $1 and paye_le is not null`,
        [v.id],
      ),
    ).toBe(2)
    expect(await reserver('carte')).toBeNull()
    await devenir(db, 'authenticated', PAUL)
    const actes = await un<Record<string, unknown>[]>(`select public.factures_de_mon_agence()`)
    expect(actes.map((x) => [x.etat, x.releve])).toEqual([
      ['paye', v.numero],
      ['paye', v.numero],
    ])
  })

  test('une agence dont la verification a ete retiree ne reserve aucun reglement', async () => {
    await preparer({ mandat: true })
    await redevenirProprietaire(db)
    await db.query(`update public.agences set statut = 'decouverte', verifiee_le = null`)
    expect(await reserver('carte')).toBeNull()
    expect(await reserver('prelevement')).toBeNull()
    expect(await essais()).toEqual([])
  })

  test('l administrateur d une autre agence verifiee ne reserve rien sur ce releve', async () => {
    await preparer()
    await redevenirProprietaire(db)
    const intrus = randomUUID()
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'intrus@autre-agence.fr', now())`,
      [intrus],
    )
    await devenir(db, 'authenticated', intrus)
    await db.query(`select public.rejoindre_ou_creer_agence('Autre agence')`)
    await redevenirProprietaire(db)
    await db.query(
      `update public.agences set siren = '732829320', carte_pro = 'CPI autre' where id <> $1`,
      [agence],
    )
    await db.query(
      `update public.agences set statut = 'verifiee', verifiee_le = now() where id <> $1`,
      [agence],
    )
    expect(await reserver('carte', intrus)).toBeNull()
    expect(await essais()).toEqual([])
  })

  test('un essai par carte en anomalie ne se reprend pas', async () => {
    await preparer()
    const r = (await reserver('carte'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_releve', null)`, [r.id])
    // Le prestataire annonce un autre montant : l'essai attend l'exploitant.
    expect(await lire(r.id, { session: 'cs_releve', statut: 'ouvert', montant: 100 })).toBe(false)
    expect(await essais()).toMatchObject([{ moyen: 'carte', etat: 'ouvert', anomalie: true }])
    expect(await reserver('carte')).toBeNull()
  })

  test('douze essais au plus par releve', async () => {
    await preparer()
    for (let i = 1; i <= 12; i++) {
      const r = (await reserver('carte'))!
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_releve($1, $2, null)`, [r.id, `cs_${i}`])
      expect(await lire(r.id, { session: `cs_${i}`, statut: 'expire' })).toBe(true)
    }
    expect(await reserver('carte')).toBeNull()
    expect(await essais()).toHaveLength(12)
  })

  test.each<[string, Record<string, unknown>, boolean]>([
    ['une autre session que celle reservee', { session: 'cs_autre', statut: 'ouvert' }, false],
    ['un paiement sans sa reference', { session: 'cs_releve', statut: 'paye' }, false],
    [
      'une autre reference de paiement que celle inscrite',
      { session: 'cs_releve', paiement: 'pi_autre', statut: 'paye' },
      true,
    ],
  ])('par carte, une lecture avec %s marque l essai en anomalie', async (_nom, champs, paye) => {
    await preparer()
    const r = (await reserver('carte'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_releve', null)`, [r.id])
    if (paye)
      expect(
        await lire(r.id, { session: 'cs_releve', paiement: 'pi_releve', statut: 'paye' }),
      ).toBe(true)
    expect(await lire(r.id, champs as Parameters<typeof lire>[1])).toBe(false)
    expect(await essais()).toMatchObject([{ etat: paye ? 'paye' : 'ouvert', anomalie: true }])
    await redevenirProprietaire(db)
    expect(await un(`select paiement_ref from public.reglements_releves`)).toBe(
      paye ? 'pi_releve' : null,
    )
    expect((await page()).paye_le === null).toBe(!paye)
  })

  test('un remboursement inscrit ne s efface pas a la lecture suivante', async () => {
    await preparer()
    const r = (await reserver('carte'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_releve', null)`, [r.id])
    const lu = (rembourse: number) =>
      lire(r.id, { session: 'cs_releve', paiement: 'pi_releve', statut: 'paye', rembourse })
    expect(await lu(0)).toBe(true)
    expect(await lu(100)).toBe(true)
    expect(await lu(0)).toBe(true)
    expect(await essais()).toMatchObject([{ etat: 'rembourse', rembourse_cents: 100 }])
  })

  test('une lecture ne vaut que pour le releve de son essai', async () => {
    await acte(3)
    await preparer({ mandat: true })
    const [ancien, recent] = await releves()
    v = recent!
    const r = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])
    // Le bon essai, le bon montant, mais le releve d'un autre mois : rien ne se regle.
    expect(
      await un(
        `select public.rapprocher_reglement_releve($1, $2, null, 'pi_1', $3, 'eur', 'paye', null, 0, false)`,
        [r.id, ancien!.id, recent!.net_cents],
      ),
    ).toBe(false)
    expect(await essais()).toMatchObject([{ etat: 'en_cours', anomalie: false }])
    expect((await releves()).map((x) => x.paye_le)).toEqual([null, null])
  })

  test('quatre essais a relire : trois au premier passage, le quatrieme au suivant', async () => {
    for (const mois of [2, 3, 4, 5]) await acte(mois)
    await coordonnees()
    expect((await cloturer({ maximum: 4 })).emis).toBe(4)
    for (const [i, x] of (await releves()).entries()) {
      v = x
      const r = (await reserver('carte'))!
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_releve($1, $2, null)`, [r.id, `cs_${i}`])
    }
    await devenir(db, 'serveur')
    const aRelire = async () =>
      (await un<unknown[]>(`select public.reglements_releves_a_rapprocher()`)).length
    expect(await aRelire()).toBe(3)
    expect(await aRelire()).toBe(1)
    expect(await aRelire()).toBe(0)
  })

  test('un reglement confirme se relit pendant quatorze mois, pas au-dela', async () => {
    await preparer()
    const r = (await reserver('carte'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_releve', null)`, [r.id])
    expect(await lire(r.id, { session: 'cs_releve', paiement: 'pi_releve', statut: 'paye' })).toBe(
      true,
    )
    const aRelire = async (mois: number) => {
      await redevenirProprietaire(db)
      await db.query(
        `update public.reglements_releves
            set prochain_rapprochement = clock_timestamp(),
                cree_le = clock_timestamp() - make_interval(months => $1)`,
        [mois],
      )
      await devenir(db, 'serveur')
      return (await un<unknown[]>(`select public.reglements_releves_a_rapprocher()`)).length
    }
    expect(await aRelire(13)).toBe(1)
    expect(await aRelire(15)).toBe(0)
  })

  test('par carte : une session expiree laisse la place a un nouvel essai', async () => {
    await preparer()
    const r = (await reserver('carte'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_un', null)`, [r.id])
    expect(await lire(r.id, { session: 'cs_un', statut: 'expire' })).toBe(true)
    // Une session expiree ne se paie plus : la lecture contraire est une anomalie.
    const suivant = (await reserver('carte'))!
    expect(suivant.id).not.toBe(r.id)
    expect(await lire(r.id, { session: 'cs_un', paiement: 'pi_tard', statut: 'paye' })).toBe(false)
    expect((await essais()).map((x) => [x.etat, x.anomalie])).toEqual([
      ['expire', true],
      ['reserve', false],
    ])
    await devenir(db, 'serveur')
    expect(await un(`select public.releves_a_examiner()`)).toBe(1)
  })

  test('le prelevement annonce part a sa date, deux jours apres l annonce, une seule fois', async () => {
    await preparer({ mandat: true })
    await devenir(db, 'serveur')
    const presenter = () =>
      un<Record<string, unknown>[]>(`select public.prelevements_a_presenter()`)
    // Ni annonce ni date : rien ne part.
    expect(await presenter()).toEqual([])
    // La date est venue (la veille), sans annonce : rien.
    await vieillirReleve(v.id, 6, null)
    await devenir(db, 'serveur')
    expect(await presenter()).toEqual([])
    // Annonce depuis trois jours, mais la date n'est pas venue (dans quatre jours) : rien.
    await vieillirReleve(v.id, -5, 72)
    await devenir(db, 'serveur')
    expect(await presenter()).toEqual([])
    // La date est venue, mais l'annonce n'a que 47 heures : rien encore.
    await vieillirReleve(v.id, 5, 47)
    await devenir(db, 'serveur')
    expect(await presenter()).toEqual([])
    await vieillirReleve(v.id, 0, 49)
    await devenir(db, 'serveur')
    const [r, ...reste] = await presenter()
    expect(reste).toEqual([])
    expect(r).toMatchObject({
      releve: v.id,
      numero: v.numero,
      montant: 5800,
      moyen: 'prelevement',
      client: 'cus_agence',
      moyen_ref: 'pm_A',
      mandat_ref: 'mandate_A',
      paiement: null,
    })
    // Le bail de cinq minutes : un passage voisin ne presente pas le meme essai.
    expect(await presenter()).toEqual([])
    expect(await un(`select public.rattacher_reglement_releve($1, 'cs_x', null)`, [r!.id])).toBe(
      false,
    )
    expect(await un(`select public.rattacher_reglement_releve($1, null, 'pi_sepa')`, [r!.id])).toBe(
      true,
    )
    // La reference s'inscrit une fois : la meme se rejoue, une autre est refusee.
    expect(await un(`select public.rattacher_reglement_releve($1, null, 'pi_sepa')`, [r!.id])).toBe(
      true,
    )
    expect(
      await un(`select public.rattacher_reglement_releve($1, null, 'pi_autre')`, [r!.id]),
    ).toBe(false)
    expect(await page()).toMatchObject({
      moyen: 'prelevement',
      reglement: 'en_cours',
      prelevements: 1,
    })
    await devenir(db, 'authenticated', PAUL)
    expect(
      (await un<Record<string, unknown>[]>(`select public.factures_de_mon_agence()`)).map(
        (x) => x.etat,
      ),
    ).toEqual(['ouvert', 'ouvert'])
    // Pendant le prelevement, ni carte ni second prelevement.
    expect(await reserver('carte')).toBeNull()
    expect(await reserver('prelevement')).toBeNull()

    expect(await lire(r!.id, { paiement: 'pi_sepa', statut: 'en_cours' })).toBe(true)
    expect(await lire(r!.id, { paiement: 'pi_sepa', statut: 'paye' })).toBe(true)
    expect(await essais()).toEqual([
      {
        moyen: 'prelevement',
        etat: 'paye',
        motif_echec: null,
        automatique: true,
        anomalie: false,
        rembourse_cents: 0,
      },
    ])
    expect((await page()).paye_le).not.toBeNull()
    await devenir(db, 'serveur')
    expect(await presenter()).toEqual([])
  })

  test('le prelevement annonce attend la fin d un essai par carte, puis part', async () => {
    await preparer({ mandat: true })
    await vieillirReleve(v.id, 6)
    const carte = (await reserver('carte'))!
    await devenir(db, 'serveur')
    const presenter = () =>
      un<Record<string, unknown>[]>(`select public.prelevements_a_presenter()`)
    expect(await presenter()).toEqual([])
    await db.query(`select public.rattacher_reglement_releve($1, 'cs_releve', null)`, [carte.id])
    expect(await presenter()).toEqual([])
    expect(await lire(carte.id, { session: 'cs_releve', statut: 'expire' })).toBe(true)
    expect(await presenter()).toMatchObject([{ releve: v.id, moyen: 'prelevement' }])
    expect(await essais()).toMatchObject([
      { moyen: 'carte', etat: 'expire' },
      { moyen: 'prelevement', etat: 'reserve', automatique: true },
    ])
  })

  test.each([
    ['une agence suspendue', `update public.agences set statut = 'suspendue'`],
    [
      'une agence dont la verification a ete retiree',
      `update public.agences set statut = 'decouverte', verifiee_le = null`,
    ],
    ['un client inconnu du prestataire', `update public.facturation_agences set client_ref = null`],
  ])('%s n est pas prelevee : l essai s inscrit en echec', async (_nom, changement) => {
    await preparer({ mandat: true })
    await vieillirReleve(v.id, 6)
    await db.query(changement)
    await devenir(db, 'serveur')
    expect(await un(`select public.prelevements_a_presenter()`)).toEqual([])
    expect(await essais()).toMatchObject([
      { moyen: 'prelevement', etat: 'echec', motif_echec: 'mandat', automatique: true },
    ])
  })

  test('trois prelevements annonces : deux par passage, les reservations interrompues d abord', async () => {
    await acte(2)
    await acte(3)
    await acte(4)
    await coordonnees()
    await mandatActif()
    expect((await cloturer()).emis).toBe(3)
    const tous = await releves()
    for (const x of tous) {
      await consigner(x.id)
      await vieillirReleve(x.id, 6)
    }
    const presenter = async () => {
      await devenir(db, 'serveur')
      return (
        await un<{ id: string; releve: string }[]>(`select public.prelevements_a_presenter()`)
      ).map((x) => x.releve)
    }
    const premiers = await presenter()
    expect(premiers).toHaveLength(2)
    // Le passage s'interrompt avant d'avoir presente : les deux memes reviennent, et le
    // troisieme releve attend encore, pour ne pas depasser deux par passage.
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_releves set prochain_rapprochement = clock_timestamp()`,
    )
    expect((await presenter()).sort()).toEqual([...premiers].sort())
    await redevenirProprietaire(db)
    expect(await un('select count(*)::int from public.reglements_releves')).toBe(2)
    // Presentes pour de bon, ils laissent la place au troisieme.
    const reserves = (
      await db.query<{ id: string }>(
        `select id from public.reglements_releves order by cree_le, id`,
      )
    ).rows
    await devenir(db, 'serveur')
    for (const [i, q] of reserves.entries())
      expect(
        await un(`select public.rattacher_reglement_releve($1, null, $2)`, [q.id, `pi_${i}`]),
      ).toBe(true)
    const dernier = await presenter()
    expect(dernier).toHaveLength(1)
    expect([...premiers, ...dernier].sort()).toEqual(tous.map((x) => x.id).sort())
    expect(await presenter()).toEqual([])
  })

  test('sans mandat, deux releves au plus sont examines par passage', async () => {
    await acte(2)
    await acte(3)
    await acte(4)
    await coordonnees()
    await mandatActif()
    expect((await cloturer()).emis).toBe(3)
    for (const x of await releves()) await vieillirReleve(x.id, 6)
    await devenir(db, 'authenticated', MARIE)
    expect(await un(`select public.retirer_mandat()`)).toBe(true)
    // Chaque releve sans mandat s'inscrit en echec : deux au premier passage, le dernier ensuite.
    for (const inscrits of [2, 3, 3]) {
      await devenir(db, 'serveur')
      expect(await un(`select public.prelevements_a_presenter()`)).toEqual([])
      expect(await essais()).toHaveLength(inscrits)
    }
  })

  test('un prelevement en anomalie ne recoit plus de reference', async () => {
    await preparer({ mandat: true })
    const r = (await reserver('prelevement'))!
    // Une lecture arrivee avant toute reference contredit la reservation.
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'en_cours' })).toBe(false)
    await devenir(db, 'serveur')
    expect(await un(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])).toBe(
      false,
    )
    expect(await essais()).toMatchObject([{ etat: 'reserve', anomalie: true }])
  })

  test('une reservation interrompue se represente, pas au-dela de 23 heures', async () => {
    await preparer({ mandat: true })
    await vieillirReleve(v.id, 6)
    await devenir(db, 'serveur')
    const presenter = () =>
      un<Record<string, unknown>[]>(`select public.prelevements_a_presenter()`)
    const [r] = await presenter()
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_releves set prochain_rapprochement = clock_timestamp()`,
    )
    await devenir(db, 'serveur')
    expect(await presenter()).toMatchObject([{ id: r!.id }])
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_releves set prochain_rapprochement = clock_timestamp(), cree_le = clock_timestamp() - interval '24 hours'`,
    )
    await devenir(db, 'serveur')
    expect(await presenter()).toEqual([])
    expect(await un(`select public.releves_a_examiner()`)).toBe(1)
  })

  test('sans mandat actif a la date annoncee, l essai est inscrit en echec sans rien presenter', async () => {
    await preparer({ mandat: true })
    await devenir(db, 'authenticated', MARIE)
    await db.query(`select public.retirer_mandat()`)
    await vieillirReleve(v.id, 6)
    await devenir(db, 'serveur')
    expect(await un(`select public.prelevements_a_presenter()`)).toEqual([])
    expect(await essais()).toEqual([
      {
        moyen: 'prelevement',
        etat: 'echec',
        motif_echec: 'mandat',
        automatique: true,
        anomalie: false,
        rembourse_cents: 0,
      },
    ])
    expect(await page()).toMatchObject({
      reglement: null,
      dernier_echec: 'mandat',
      prelevements: 1,
    })
    // Une seule fois : le passage suivant n'inscrit rien de plus.
    await devenir(db, 'serveur')
    expect(await un(`select public.prelevements_a_presenter()`)).toEqual([])
    expect(await essais()).toHaveLength(1)
  })

  test('un prelevement refuse rend la main : trois prelevements au plus, puis la carte', async () => {
    await preparer({ mandat: true })
    for (let i = 1; i <= 3; i++) {
      const r = (await reserver('prelevement'))!
      expect(r).toMatchObject({ moyen: 'prelevement', moyen_ref: 'pm_A', mandat_ref: 'mandate_A' })
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_releve($1, null, $2)`, [r.id, `pi_${i}`])
      expect(await lire(r.id, { paiement: `pi_${i}`, statut: 'echec', motif: 'provision' })).toBe(
        true,
      )
      expect(await page()).toMatchObject({
        reglement: null,
        dernier_echec: 'provision',
        prelevements: i,
      })
    }
    expect(await reserver('prelevement')).toBeNull()
    const carte = (await reserver('carte'))!
    expect(carte.moyen).toBe('carte')
    // La carte ouverte, le dernier essai n'est plus l'echec.
    expect(await page()).toMatchObject({ reglement: 'reserve', dernier_echec: null })
    // Meme inscrits au meme instant, l'essai vivant l'emporte sur le dernier refus.
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_releves
          set cree_le = (select max(cree_le) from public.reglements_releves where etat = 'echec')
        where etat = 'reserve'`,
    )
    expect(await page()).toMatchObject({ reglement: 'reserve', dernier_echec: null })
    // L'annonce automatique ne repart pas apres un prelevement deja tente.
    await vieillirReleve(v.id, 6)
    await devenir(db, 'serveur')
    expect(await un(`select public.prelevements_a_presenter()`)).toEqual([])
  })

  test('un refus au nom du mandat l eteint', async () => {
    await preparer({ mandat: true })
    const r = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])
    // Le moyen d'un mandat encore utilise par un prelevement en vol ne se detache pas.
    await devenir(db, 'authenticated', MARIE)
    await db.query(`select public.retirer_mandat()`)
    await devenir(db, 'serveur')
    expect(await un(`select public.mandats_a_detacher()`)).toEqual([])
    await mandatActif('B')
    const second = await reserver('carte')
    expect(second).toBeNull()
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'echec', motif: 'mandat' })).toBe(true)
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select etat, motif from public.mandats_prelevement order by cree_le',
    )
    // Le mandat de l'essai etait deja retire ; le nouveau, lui, reste actif.
    expect(rows).toEqual([
      { etat: 'inactif', motif: 'retire' },
      { etat: 'actif', motif: null },
    ])
    const troisieme = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_2')`, [troisieme.id])
    expect(await lire(troisieme.id, { paiement: 'pi_2', statut: 'echec', motif: 'mandat' })).toBe(
      true,
    )
    await redevenirProprietaire(db)
    expect(
      await un(`select motif from public.mandats_prelevement where mandat_ref = 'mandate_B'`),
    ).toBe('revoque')
  })

  test.each([
    ['un autre montant', { paiement: 'pi_1', statut: 'paye', montant: 100 }],
    ['une autre devise', { paiement: 'pi_1', statut: 'paye', devise: 'usd' }],
    ['un autre paiement', { paiement: 'pi_autre', statut: 'paye' }],
    ['un statut de carte', { paiement: 'pi_1', statut: 'ouvert' }],
    ['une session sur un prelevement', { paiement: 'pi_1', session: 'cs_x', statut: 'paye' }],
    ['un echec sans motif', { paiement: 'pi_1', statut: 'echec' }],
    ['un motif inconnu', { paiement: 'pi_1', statut: 'echec', motif: 'caprice' }],
    ['un motif sur un paiement', { paiement: 'pi_1', statut: 'paye', motif: 'provision' }],
    [
      'un remboursement superieur au montant',
      { paiement: 'pi_1', statut: 'paye', rembourse: 99999 },
    ],
    ['un remboursement sans paiement', { paiement: 'pi_1', statut: 'en_cours', rembourse: 100 }],
    [
      'une contestation sans paiement',
      { paiement: 'pi_1', statut: 'echec', motif: 'conteste', conteste: true },
    ],
  ])('une lecture avec %s marque l essai en anomalie et ne regle rien', async (_nom, champs) => {
    await preparer({ mandat: true })
    const r = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])
    expect(await lire(r.id, champs)).toBe(false)
    expect(await essais()).toMatchObject([{ etat: 'en_cours', anomalie: true }])
    // Une fois en anomalie, meme une lecture juste ne regle plus : l'exploitant tranche.
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'paye' })).toBe(false)
    expect((await page()).paye_le).toBeNull()
    await devenir(db, 'serveur')
    expect(await un(`select public.releves_a_examiner()`)).toBe(1)
    expect(await un(`select public.reglements_releves_a_rapprocher()`)).toEqual([])
    expect(await reserver('carte')).toBeNull()
  })

  test('un prelevement regle puis conteste : le releve reste a examiner, sans nouvel essai', async () => {
    await preparer({ mandat: true })
    const r = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'paye' })).toBe(true)
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'paye', rembourse: 5800 })).toBe(true)
    expect(await essais()).toMatchObject([{ etat: 'rembourse', rembourse_cents: 5800 }])
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'paye', conteste: true })).toBe(true)
    // Une lecture suivante sans contestation ne revient pas en arriere.
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'paye' })).toBe(true)
    expect(await essais()).toMatchObject([{ etat: 'litige', rembourse_cents: 5800 }])
    expect(await page()).toMatchObject({ reglement: 'litige', moyen: 'prelevement' })
    expect(await reserver('carte')).toBeNull()
    expect(await reserver('prelevement')).toBeNull()
    await devenir(db, 'authenticated', PAUL)
    expect(
      (await un<Record<string, unknown>[]>(`select public.factures_de_mon_agence()`)).map(
        (x) => x.etat,
      ),
    ).toEqual(['litige', 'litige'])
  })

  test('les essais a relire : trois par passage, ni les echecs ni les anomalies', async () => {
    await preparer({ mandat: true })
    const r = (await reserver('prelevement'))!
    await devenir(db, 'serveur')
    const aRelire = () =>
      un<Record<string, unknown>[]>(`select public.reglements_releves_a_rapprocher()`)
    // Une reservation sans reference n'a rien a relire chez le prestataire.
    expect(await aRelire()).toEqual([])
    await db.query(`select public.rattacher_reglement_releve($1, null, 'pi_1')`, [r.id])
    expect(await aRelire()).toEqual([
      { id: r.id, moyen: 'prelevement', session_ref: null, paiement_ref: 'pi_1' },
    ])
    expect(await aRelire()).toEqual([])
    expect(await lire(r.id, { paiement: 'pi_1', statut: 'echec', motif: 'compte' })).toBe(true)
    await redevenirProprietaire(db)
    await db.query(
      `update public.reglements_releves set prochain_rapprochement = clock_timestamp()`,
    )
    await devenir(db, 'serveur')
    expect(await aRelire()).toEqual([])
  })

  test('un releve solde a la naissance ne se regle pas', async () => {
    const a = await acte(2, 1)
    await coordonnees()
    await devenir(db, 'authenticated', MARIE)
    const r = await un<{ id: string }>(`select public.reserver_reglement_acte($1)`, [a])
    await devenir(db, 'serveur')
    await db.query(`select public.rattacher_reglement_acte($1, 'cs_a')`, [r.id])
    await db.query(
      `select public.rapprocher_reglement_acte($1, $2, 'cs_a', 'pi_a', 2900, 'eur', 'acte-2026-09-04', 'paye', 0, false)`,
      [r.id, a],
    )
    await mandatActif()
    await cloturer()
    v = (await releves())[0]!
    expect(v).toMatchObject({ net_cents: 0, prelevement_prevu_le: null })
    expect(await reserver('carte')).toBeNull()
    expect(await reserver('prelevement')).toBeNull()
  })
})

describe('la liste des factures de l agence', () => {
  test('douze par page, de la plus recente a la plus ancienne, puis la suite', async () => {
    for (let mois = 1; mois <= 13; mois++) await acte(mois)
    await coordonnees()
    const depuis = await debutDuMois(14)
    expect((await cloturer({ depuis, maximum: 10 })).emis).toBe(10)
    expect((await cloturer({ depuis, maximum: 10 })).emis).toBe(3)
    await devenir(db, 'authenticated', PAUL)
    const page = async (avant: string | null) =>
      (
        await un<{ id: string; numero: string }[]>(`select public.releves_de_mon_agence($1)`, [
          avant,
        ])
      ).map((x) => ({ id: x.id, rang: Number(x.numero.slice(-6)) }))
    const premiere = await page(null)
    expect(premiere.map((x) => x.rang)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
    expect((await page(premiere.at(-1)!.id)).map((x) => x.rang)).toEqual([1])
  })

  test('des factures emises au meme instant se rangent par leur numero', async () => {
    for (let mois = 1; mois <= 13; mois++) await acte(mois)
    await coordonnees()
    const depuis = await debutDuMois(14)
    expect((await cloturer({ depuis, maximum: 10 })).emis).toBe(10)
    expect((await cloturer({ depuis, maximum: 10 })).emis).toBe(3)
    // Une horloge a la milliseconde donne deja le meme instant a deux factures
    // d'une meme cloture. Ici toutes le partagent : seul le numero les range.
    await redevenirProprietaire(db)
    await db.exec('alter table public.releves_actes disable trigger releve_fige')
    await db.exec(
      'update public.releves_actes set emis_le = (select min(x.emis_le) from public.releves_actes x)',
    )
    await db.exec('alter table public.releves_actes enable trigger releve_fige')
    expect(await un('select count(distinct emis_le)::integer from public.releves_actes')).toBe(1)
    const rang = (x: { numero: string }) => Number(x.numero.slice(-6))
    await devenir(db, 'authenticated', PAUL)
    const page = (avant: string | null) =>
      un<{ id: string; numero: string }[]>(`select public.releves_de_mon_agence($1)`, [avant])
    const premiere = await page(null)
    expect(premiere.map(rang)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
    expect((await page(premiere.at(-1)!.id)).map(rang)).toEqual([1])
    // Les deux files du serveur avancent dans le meme ordre, la plus ancienne d'abord.
    await devenir(db, 'serveur')
    expect(
      (await un<{ numero: string }[]>(`select public.releves_sans_document()`)).map(rang),
    ).toEqual([1, 2, 3])
    const tous = await releves()
    for (const n of [13, 2, 7, 5]) expect(await consigner(tous[n - 1]!.id)).toBe(true)
    expect(
      (await un<{ numero: string }[]>(`select public.releves_a_annoncer()`)).map(rang),
    ).toEqual([2, 5, 7])
  })

  test('le curseur ne se lit que parmi les factures de l agence', async () => {
    await acte(2)
    await coordonnees()
    expect((await cloturer()).emis).toBe(1)
    // Une agence voisine recoit sa facture ensuite.
    await redevenirProprietaire(db)
    const voisine = randomUUID()
    await db.query(
      `insert into public.agences (id, nom, domaine, siren, carte_pro) values ($1, 'Autre agence', 'autre-agence.fr', '732829320', 'CPI autre')`,
      [voisine],
    )
    await db.query(
      `insert into public.facturation_agences (agence_id, raison_sociale, adresse, code_postal, ville)
       values ($1, 'Autre agence SARL', '3 place Bellecour', '69002', 'Lyon')`,
      [voisine],
    )
    await acte(2, 1, voisine)
    expect((await cloturer()).emis).toBe(1)
    const [mienne, sienne] = await releves()
    await devenir(db, 'authenticated', PAUL)
    const page = (avant: string | null) =>
      un<{ id: string }[]>(`select public.releves_de_mon_agence($1)`, [avant])
    expect((await page(null)).map((x) => x.id)).toEqual([mienne!.id])
    // La facture d'une autre agence ne sert pas de repere, meme emise apres la mienne.
    expect(await page(sienne!.id)).toEqual([])
    expect(await page(randomUUID())).toEqual([])
  })
})

describe('les courriels de facturation', () => {
  test('la facture s annonce une fois son document rendu, aux administrateurs seulement', async () => {
    await acte(2)
    await coordonnees()
    await mandatActif()
    await cloturer()
    const [v] = await releves()
    await devenir(db, 'serveur')
    expect(await un(`select public.releves_a_annoncer()`)).toEqual([])
    expect(await un(`select public.annoncer_releve($1)`, [v!.id])).toBe(false)
    await consigner(v!.id)
    // Un administrateur dont l'adresse n'est pas confirmee ne recoit rien.
    await redevenirProprietaire(db)
    const sophie = randomUUID()
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'sophie@agence-lyon3.fr', null)`,
      [sophie],
    )
    await db.query(
      `insert into public.membres_agence (agence_id, utilisateur_id, role) values ($1, $2, 'admin')`,
      [agence, sophie],
    )
    // Ni un administrateur dont l'adresse n'est plus au domaine de l'agence.
    const karim = randomUUID()
    await db.query(
      `insert into auth.users (id, email, email_confirmed_at) values ($1, 'karim@ailleurs.fr', now())`,
      [karim],
    )
    await db.query(
      `insert into public.membres_agence (agence_id, utilisateur_id, role) values ($1, $2, 'admin')`,
      [agence, karim],
    )
    // Les preferences de notification ne font pas taire une facture.
    await db.query(
      `insert into public.preferences_notifications (utilisateur_id, mode) values ($1, 'aucun')`,
      [MARIE],
    )
    await devenir(db, 'serveur')
    const [a, ...reste] = await un<Record<string, unknown>[]>(`select public.releves_a_annoncer()`)
    expect(reste).toEqual([])
    expect(a).toMatchObject({
      id: v!.id,
      numero: v!.numero,
      actes: 1,
      total_cents: 2900,
      net_cents: 2900,
      reference: 'CLOISON-A1',
      iban_fin: '2606',
      contacts: ['marie@agence-lyon3.fr'],
    })
    expect(a!.prelevement_prevu_le).toBe(v!.prelevement_prevu_le)
    expect(await un(`select public.annoncer_releve($1)`, [v!.id])).toBe(true)
    expect(await un(`select public.annoncer_releve($1)`, [v!.id])).toBe(false)
    expect(await un(`select public.releves_a_annoncer()`)).toEqual([])
  })

  test('une agence independante n est prevenue qu a l adresse qui la tient', async () => {
    await acte(2)
    await coordonnees()
    await cloturer()
    const [v] = await releves()
    await consigner(v!.id)
    await redevenirProprietaire(db)
    await db.query(`update auth.users set email = 'marie.agent@gmail.com' where id = $1`, [MARIE])
    await db.query(`update auth.users set email = 'paul.voisin@gmail.com' where id = $1`, [PAUL])
    await db.query(`update public.membres_agence set role = 'admin' where utilisateur_id = $1`, [
      PAUL,
    ])
    await db.query(
      `update public.agences
          set domaine = 'gmail.com', adresse_independante = 'marie.agent@gmail.com',
              controle_renforce_le = now()
        where id = $1`,
      [agence],
    )
    await devenir(db, 'serveur')
    const [a] = await un<{ contacts: string[] }[]>(`select public.releves_a_annoncer()`)
    expect(a!.contacts).toEqual(['marie.agent@gmail.com'])
  })

  test('un prelevement refuse s annonce une fois, et plus du tout si le releve est regle depuis', async () => {
    await acte(2)
    await acte(3)
    await coordonnees()
    await mandatActif()
    await cloturer()
    const liste = await releves()
    const refuser = async (releve: Releve, paiement: string) => {
      await devenir(db, 'authenticated', MARIE)
      const r = await un<{ id: string }>(
        `select public.reserver_reglement_releve($1, 'prelevement')`,
        [releve.id],
      )
      await devenir(db, 'serveur')
      await db.query(`select public.rattacher_reglement_releve($1, null, $2)`, [r.id, paiement])
      await db.query(
        `select public.rapprocher_reglement_releve($1, $2, null, $3, 2900, 'eur', 'echec', 'provision', 0, false)`,
        [r.id, releve.id, paiement],
      )
      return r.id
    }
    const premier = await refuser(liste[0]!, 'pi_1')
    await refuser(liste[1]!, 'pi_2')
    // Le second releve se regle par carte avant le passage des courriels.
    await devenir(db, 'authenticated', MARIE)
    const carte = await un<{ id: string }>(`select public.reserver_reglement_releve($1, 'carte')`, [
      liste[1]!.id,
    ])
    await devenir(db, 'serveur')
    const annonces = await un<Record<string, unknown>[]>(
      `select public.echecs_prelevement_a_annoncer()`,
    )
    expect(annonces).toHaveLength(1)
    expect(annonces[0]).toMatchObject({
      id: premier,
      releve: liste[0]!.id,
      numero: liste[0]!.numero,
      net_cents: 2900,
      motif: 'provision',
      contacts: ['marie@agence-lyon3.fr'],
    })
    expect(await un(`select public.annoncer_echec_prelevement($1)`, [premier])).toBe(true)
    expect(await un(`select public.annoncer_echec_prelevement($1)`, [premier])).toBe(false)
    expect(await un(`select public.annoncer_echec_prelevement($1)`, [carte.id])).toBe(false)
    expect(await un(`select public.echecs_prelevement_a_annoncer()`)).toEqual([])
  })
})

describe('personne ne passe a cote des fonctions', () => {
  const TABLES = [
    'facturation_agences',
    'mandats_prelevement',
    'series_factures',
    'releves_actes',
    'reglements_releves',
  ]
  const AGENCE = [
    `enregistrer_facturation('A', 'B', '69002', 'Lyon', null)`,
    `ma_facturation()`,
    `preparer_mandat()`,
    `retirer_mandat()`,
    `reserver_reglement_releve(gen_random_uuid(), 'carte')`,
    `releves_de_mon_agence()`,
    `document_de_mon_releve(gen_random_uuid())`,
  ]
  const SERVEUR = [
    `rattacher_client_facturation(gen_random_uuid(), 'cus_x')`,
    `rattacher_session_mandat(gen_random_uuid(), 'cs_x')`,
    `rapprocher_mandat(gen_random_uuid(), 'cs_x', 'cus_x', 'ouvert', null, null, null, null, null)`,
    `desactiver_mandat('mandate_x')`,
    `mandats_a_rapprocher()`,
    `mandats_a_detacher()`,
    `mandat_detache(gen_random_uuid())`,
    `cloturer_releves('{}'::jsonb, null, '2026-01-01', 3)`,
    `releves_sans_document()`,
    `consigner_document_releve(gen_random_uuid(), 'AAAA', 'a')`,
    `prelevements_a_presenter()`,
    `rattacher_reglement_releve(gen_random_uuid(), 'cs_x', null)`,
    `rapprocher_reglement_releve(gen_random_uuid(), gen_random_uuid(), null, null, 1, 'eur', 'paye', null, 0, false)`,
    `reglements_releves_a_rapprocher()`,
    `releves_a_examiner()`,
    `releves_a_annoncer()`,
    `annoncer_releve(gen_random_uuid())`,
    `echecs_prelevement_a_annoncer()`,
    `annoncer_echec_prelevement(gen_random_uuid())`,
  ]
  const INTERNES = [
    `administre_agence_courante()`,
    `vendeur_de_facture_valide('{}'::jsonb)`,
    `contacts_facturation(gen_random_uuid())`,
  ]
  const ROLES = ['anon', 'authenticated', 'porteur_lien', 'serveur', 'depot_piece', 'porteur_acte']

  test('aucun role ne lit ni n ecrit les tables', async () => {
    for (const role of ROLES) {
      await db.exec(`set role ${role}`)
      for (const table of TABLES) {
        expect(await refus(db, `select * from public.${table}`), `${role} lit ${table}`).toContain(
          'permission denied',
        )
        expect(await refus(db, `delete from public.${table}`), `${role} efface ${table}`).toContain(
          'permission denied',
        )
      }
    }
  })

  test('chaque fonction n appartient qu a son role', async () => {
    for (const role of ROLES) {
      await db.exec(`set role ${role}`)
      for (const appel of AGENCE)
        if (role !== 'authenticated')
          expect(await refus(db, `select public.${appel}`), `${role} : ${appel}`).toContain(
            'permission denied',
          )
      for (const appel of SERVEUR)
        if (role !== 'serveur')
          expect(await refus(db, `select public.${appel}`), `${role} : ${appel}`).toContain(
            'permission denied',
          )
      for (const appel of INTERNES)
        expect(await refus(db, `select public.${appel}`), `${role} : ${appel}`).toContain(
          'permission denied',
        )
    }
  })

  test('sans double authentification, un membre ne lit rien et n enregistre rien', async () => {
    await acte(2)
    await coordonnees()
    await cloturer()
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: MARIE, aal: 'aal1' }),
    ])
    expect(await un(`select public.ma_facturation()`)).toBeNull()
    expect(await un(`select public.releves_de_mon_agence()`)).toEqual([])
    expect(await un(`select public.preparer_mandat()`)).toBeNull()
    expect(await un(`select public.retirer_mandat()`)).toBe(false)
    expect(
      await un(
        `select public.enregistrer_facturation('Agence', '12 rue A', '69002', 'Lyon', null)`,
      ),
    ).toBe('refuse')
  })
})
