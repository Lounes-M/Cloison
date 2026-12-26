import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'

import type * as StripeReleves from '@/lib/paiement/stripe-releves'
import { baseDEssai, devenir, redevenirProprietaire, rejoindreAvecAccord } from './base'

/**
 * La facturation mensuelle de bout en bout, sans reseau : la vraie base
 * (migration 0116), le vrai rendu de la facture, les vrais gestes de l'agence
 * et le vrai passage du serveur. Seul le prestataire de paiement est une
 * doublure, qui rend a la base ce qu'il lui rendrait.
 *
 * Ce qu'on vient eprouver ici, c'est la couture : chaque fonction de la base
 * est appelee avec les noms que le serveur lui donne, et ce qu'elle rend
 * passe les schemas stricts qui le lisent. Une cle de trop ou de moins
 * laisserait une facture sans document ou un prelevement sans depart.
 */

class Redirection extends Error {
  constructor(readonly vers: string) {
    super(`redirection vers ${vers}`)
  }
}

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  envoyer: vi.fn(),
  ouvrirSessionMandat: vi.fn(),
  rapprocherMandat: vi.fn(),
  detacherMoyen: vi.fn(),
  presenterPrelevement: vi.fn(),
  rapprocherPrelevement: vi.fn(),
  creerSessionReleve: vi.fn(),
  rapprocherSessionReleve: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('next/navigation', () => ({
  redirect: (vers: string) => {
    throw new Redirection(vers)
  },
  notFound: () => {
    throw new Error('introuvable')
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/env', () => ({ env: { stripeSecretKey: 'sk_test_fixture' } }))
vi.mock('@/lib/acces/serveur', () => ({
  clientServeur: async () => {
    throw new Error('Aucun client serveur dans cet essai')
  },
}))
vi.mock('@/lib/courriels/envoi', () => ({
  envoyer: h.envoyer,
  adresseDuSite: () => 'https://www.cloison.immo',
}))
vi.mock('@/lib/langue-preferee', () => ({ languesCourriels: async () => () => 'fr' }))
vi.mock('@/lib/paiement/stripe-releves', async (original) => ({
  ...(await original<typeof StripeReleves>()),
  ouvrirSessionMandat: h.ouvrirSessionMandat,
  rapprocherMandat: h.rapprocherMandat,
  detacherMoyen: h.detacherMoyen,
  presenterPrelevement: h.presenterPrelevement,
  rapprocherPrelevement: h.rapprocherPrelevement,
  creerSessionReleve: h.creerSessionReleve,
  rapprocherSessionReleve: h.rapprocherSessionReleve,
}))

import { GET as telecharger } from '@/app/(agence)/espace/facturation/releves/[id]/facture/route'
import { annoncerReleves } from '@/lib/courriels/releves'
import {
  enregistrerFacturation,
  ouvrirMandat,
  payerReleve,
  retirerMandat,
} from '@/lib/paiement/action-facturation'
import { lireFacturationMensuelle, situationDuReleve } from '@/lib/paiement/facturation-agence'
import { traiterReleves } from '@/lib/paiement/releves'

const MARIE = '11111111-1111-1111-1111-111111111111'
const PAUL = '22222222-2222-2222-2222-222222222222'
const SIREN = '552100554'

let db: PGlite
let agence: string
let depuis: string

async function un<T>(sql: string, parametres: unknown[] = []): Promise<T> {
  const { rows } = await db.query<Record<string, T>>(sql, parametres)
  return Object.values(rows[0] ?? {})[0] as T
}

async function rpc(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  // Comme PostgREST : un objet part en JSON, la signature de la fonction fait le reste.
  const valeurs = Object.values(args).map((v) =>
    v !== null && typeof v === 'object' ? JSON.stringify(v) : v,
  )
  return (await db.query<{ r: unknown }>(`select public.${nom}(${noms}) r`, valeurs)).rows[0]!.r
}

/**
 * Un client PostgREST de poche : il prend le role avant chaque appel, et rend
 * l'erreur au lieu de la lever. Chaque appel est sa propre transaction, comme
 * une requete HTTP : un refus n'emporte rien d'autre.
 */
function client(prendreLeRole: () => Promise<void>) {
  return {
    rpc: async (nom: string, args?: Record<string, unknown>) => {
      await prendreLeRole()
      try {
        return { data: await rpc(nom, args), error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  } as unknown as SupabaseClient
}
const marie = client(() => devenir(db, 'authenticated', MARIE))
const paul = client(() => devenir(db, 'authenticated', PAUL))
const serveur = client(() => devenir(db, 'serveur'))
/** Ce que le prestataire rend a la base : toujours par le role du serveur, et toujours accepte. */
async function prestataire(nom: string, args: Record<string, unknown>) {
  const r = await serveur.rpc(nom, args)
  expect(r.error).toBeNull()
  expect(r.data).toBe(true)
}

const signal = () => AbortSignal.timeout(20000)
const formulaire = (champs: Record<string, string>) => {
  const f = new FormData()
  for (const [nom, valeur] of Object.entries(champs)) f.set(nom, valeur)
  return f
}
/** Joue un geste qui se termine par une redirection, et rend sa destination. */
async function destination(geste: () => Promise<unknown>): Promise<string> {
  try {
    await geste()
  } catch (e) {
    if (e instanceof Redirection) return e.vers
    throw e
  }
  throw new Error('Le geste n a redirige nulle part')
}

/** Un acte signe par l'agence, `jours` jours apres le debut du mois d'il y a `n` mois. */
async function acte(n: number, jours = 3): Promise<string> {
  await redevenirProprietaire(db)
  const dossier = await un<string>(
    `insert into public.dossiers (agence_id, email_locataire) values ($1, 'locataire@exemple.fr') returning id`,
    [agence],
  )
  return un<string>(
    `insert into public.factures_actes (agence_id, dossier_id, montant_cents, cree_le)
     values ($1, $2, 2900,
       ((date_trunc('month', now() at time zone 'Europe/Paris') - make_interval(months => $3)
         + make_interval(days => $4, hours => 10)) at time zone 'Europe/Paris'))
     returning id`,
    [agence, dossier, n, jours],
  )
}

/** Recule les dates d'un releve, ce que seul un essai a besoin de faire. */
async function vieillirReleve(id: string, jours: number) {
  await redevenirProprietaire(db)
  await db.exec('alter table public.releves_actes disable trigger releve_fige')
  await db.query(
    `update public.releves_actes
        set prelevement_prevu_le = prelevement_prevu_le - $2::integer,
            annonce_le = clock_timestamp() - make_interval(days => $2)
      where id = $1`,
    [id, jours],
  )
  await db.exec('alter table public.releves_actes enable trigger releve_fige')
}

/** Rend dus tout de suite les rapprochements que la base a remis a plus tard. */
async function echoirLesRapprochements() {
  await redevenirProprietaire(db)
  await db.exec(`
    update public.reglements_releves set prochain_rapprochement = clock_timestamp() - interval '1 minute';
    update public.mandats_prelevement set prochain_rapprochement = clock_timestamp() - interval '1 minute';
  `)
}

const contexte = (qui: SupabaseClient, role: 'admin' | 'membre', courriel: string) => ({
  etat: 'rattache',
  role,
  email: courriel,
  agence: { id: agence, statut: 'verifiee' },
  supabase: qui,
})

/** La doublure du prestataire signe le mandat demande, comme sa page le ferait. */
function signerLesMandats() {
  let n = 0
  h.ouvrirSessionMandat.mockImplementation(async (r: { id: string; agence: string }) => {
    n++
    const lien = await serveur.rpc('rattacher_client_facturation', {
      l_agence: r.agence,
      le_client: 'cus_agence',
    })
    expect(lien.error).toBeNull()
    await prestataire('rattacher_session_mandat', { le_mandat: r.id, la_session: `cs_mandat_${n}` })
    return `https://checkout.stripe.com/c/setup/mandat_${n}`
  })
  h.rapprocherMandat.mockImplementation(async (session: string, mandat: string) => {
    const suffixe = session.replace('cs_mandat_', '')
    await prestataire('rapprocher_mandat', {
      le_mandat: mandat,
      la_session: session,
      le_client: 'cus_agence',
      le_statut: 'actif',
      le_moyen: `pm_${suffixe}`,
      la_ref_mandat: `mandate_${suffixe}`,
      la_reference: `CLOISON-${suffixe}`,
      l_iban_fin: '2606',
      le_pays: 'FR',
    })
  })
  h.detacherMoyen.mockImplementation(async (mandat: string) => {
    await prestataire('mandat_detache', { le_mandat: mandat })
  })
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.envoyer.mockResolvedValue(true)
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
  depuis = await un<string>(
    `select to_char(date_trunc('month', now() at time zone 'Europe/Paris') - interval '6 months', 'YYYY-MM-DD')`,
  )
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', depuis.slice(0, 7))
  vi.stubEnv('EDITEUR_TVA', '')
  h.contexte.mockImplementation(async () => contexte(marie, 'admin', 'marie@agence-lyon3.fr'))
  signerLesMandats()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const COORDONNEES = {
  raison: 'Agence Lyon 3 SAS',
  adresse: '12 rue de la Charité',
  codePostal: '69002',
  ville: 'Lyon',
  tva: '',
}

test('un mois entier : coordonnees, mandat, facture, annonce, prelevement refuse, carte', async () => {
  // 1. L'administratrice enregistre les mentions de ses factures, puis signe un mandat.
  expect(await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))).toEqual({
    statut: 'enregistre',
  })
  expect(await destination(() => ouvrirMandat())).toBe(
    'https://checkout.stripe.com/c/setup/mandat_1',
  )
  // Ce que le serveur porte au prestataire : la demande, le signataire, le site.
  expect(h.ouvrirSessionMandat).toHaveBeenCalledWith(
    expect.objectContaining({
      agence,
      client: null,
      raison_sociale: 'Agence Lyon 3 SAS',
      session: null,
    }),
    'marie@agence-lyon3.fr',
    'https://www.cloison.immo',
  )
  // La page ouverte, la demande se relit au passage suivant : le mandat devient actif.
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 1, echecs: 0 })
  expect(h.rapprocherMandat).toHaveBeenCalledWith(
    'cs_mandat_1',
    expect.stringMatching(/^[0-9a-f-]{36}$/),
    expect.any(AbortSignal),
  )

  // 2. Trois actes il y a deux mois, un ce mois-ci. Le passage emet la facture et la rend.
  const actes = [await acte(2, 2), await acte(2, 9), await acte(2, 20)]
  await acte(0, 0)
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 2, echecs: 0 })
  await redevenirProprietaire(db)
  const emis = (
    await db.query<{
      id: string
      numero: string
      actes: number
      total_ttc_cents: number
      net_cents: number
      tva_taux: string | null
      vendeur: Record<string, unknown>
      acheteur: Record<string, unknown>
      empreinte: string
      taille: number
      prevu: string | null
      echeance: string
    }>(
      `select id, numero, actes, total_ttc_cents, net_cents, tva_taux::text, vendeur, acheteur,
              document_empreinte as empreinte, octet_length(document) as taille,
              prelevement_prevu_le::text as prevu, echeance_le::text as echeance
         from public.releves_actes`,
    )
  ).rows
  expect(emis).toHaveLength(1)
  const releve = emis[0]!
  expect(releve).toMatchObject({ actes: 3, total_ttc_cents: 8700, net_cents: 8700, tva_taux: null })
  expect(releve.numero).toMatch(/^F20[0-9]{2}-000001$/)
  // Le vendeur est celui des mentions legales ; l'acheteur, celui que l'agence a saisi.
  expect(releve.vendeur).toMatchObject({
    denomination: 'LM Services',
    siren: '994493435',
    tva: null,
  })
  expect(releve.acheteur).toEqual({
    raison_sociale: 'Agence Lyon 3 SAS',
    adresse: '12 rue de la Charité',
    code_postal: '69002',
    ville: 'Lyon',
    pays: 'FR',
    siren: SIREN,
    tva: null,
  })
  expect(releve.empreinte).toMatch(/^[0-9a-f]{64}$/)
  expect(releve.taille).toBeGreaterThan(1000)
  expect(releve.prevu).not.toBeNull()

  // 3. Ce que la page lit, pour l'administratrice comme pour un simple membre.
  const page = await lireFacturationMensuelle(marie, depuis, null)
  expect(page?.etat).toMatchObject({
    admin: true,
    siren: SIREN,
    coordonnees: { raison_sociale: 'Agence Lyon 3 SAS', ville: 'Lyon', tva: null },
    mandat: { reference: 'CLOISON-1', iban_fin: '2606', pays: 'FR' },
    mandat_en_cours: false,
    mois: { actes: 1, total_cents: 2900, regle_cents: 0 },
    attente: { actes: 0, total_cents: 0 },
  })
  expect(page?.releves).toHaveLength(1)
  expect(page?.releves[0]).toMatchObject({
    id: releve.id,
    numero: releve.numero,
    actes: 3,
    net_cents: 8700,
    document: true,
    reglement: null,
    prelevements: 0,
  })
  expect(situationDuReleve(page!.releves[0]!, true)).toEqual({
    situation: { etat: 'prelevementPrevu', le: releve.prevu },
    carte: true,
    prelevement: false,
    epuise: false,
  })
  expect((await lireFacturationMensuelle(paul, depuis, null))?.etat.admin).toBe(false)

  // 4. La facture se telecharge telle que la base l'a scellee.
  const reponse = await telecharger(new Request('https://www.cloison.immo/x'), {
    params: Promise.resolve({ id: releve.id }),
  })
  expect(reponse.status).toBe(200)
  expect(reponse.headers.get('content-type')).toBe('application/pdf')
  expect(reponse.headers.get('content-disposition')).toBe(
    `attachment; filename="facture-${releve.numero}.pdf"`,
  )
  expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  const pdf = Buffer.from(await reponse.arrayBuffer())
  expect(pdf.length).toBe(releve.taille)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')

  // 5. L'annonce part une fois, aux administrateurs seulement, et annonce le prelevement.
  expect(await annoncerReleves(serveur, signal())).toEqual({ echecs: 0 })
  expect(h.envoyer).toHaveBeenCalledTimes(1)
  const [destinataires, sujet, corps, cle] = h.envoyer.mock.calls[0]!
  expect(destinataires).toEqual(['marie@agence-lyon3.fr'])
  expect(sujet).toMatch(/^Votre facture Cloison de [a-zéû]+ 20[0-9]{2}$/)
  expect(corps.text).toContain(`Votre facture n° ${releve.numero} regroupe les 3 actes signés en`)
  expect(corps.text).toMatch(/87,00\s€ seront présentés au prélèvement à partir du/)
  expect(corps.text).toContain('sur le compte se terminant par 2606, au titre du mandat CLOISON-1')
  expect(corps.text).toContain('https://www.cloison.immo/espace/facturation')
  expect(cle).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  expect(await annoncerReleves(serveur, signal())).toEqual({ echecs: 0 })
  expect(h.envoyer).toHaveBeenCalledTimes(1)

  // 6. Rien ne part a la banque avant que l'annonce ait deux jours et que la date soit venue.
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 0, echecs: 0 })
  expect(h.presenterPrelevement).not.toHaveBeenCalled()
  await vieillirReleve(releve.id, 6)
  h.presenterPrelevement.mockImplementation(async (r: { id: string; releve: string }) => {
    await prestataire('rattacher_reglement_releve', {
      le_id: r.id,
      la_session: null,
      le_paiement: 'pi_prelevement',
    })
  })
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 1, echecs: 0 })
  expect(h.presenterPrelevement).toHaveBeenCalledTimes(1)
  const reserve = h.presenterPrelevement.mock.calls[0]![0]
  expect(reserve).toMatchObject({
    releve: releve.id,
    numero: releve.numero,
    montant: 8700,
    moyen: 'prelevement',
    session: null,
    paiement: null,
    client: 'cus_agence',
    moyen_ref: 'pm_1',
    mandat_ref: 'mandate_1',
  })
  let lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(lue).toMatchObject({ moyen: 'prelevement', reglement: 'en_cours', prelevements: 1 })
  expect(situationDuReleve(lue, true).situation).toEqual({ etat: 'prelevementEnCours' })

  // 7. Le passage suivant relit le prelevement : la banque l'a refuse, faute de provision.
  await echoirLesRapprochements()
  h.rapprocherPrelevement.mockImplementation(async (paiement: string, essai: string) => {
    await prestataire('rapprocher_reglement_releve', {
      le_id: essai,
      le_releve: releve.id,
      la_session: null,
      le_paiement: paiement,
      montant: 8700,
      devise: 'eur',
      statut: 'echec',
      le_motif: 'provision',
      rembourse: 0,
      conteste: false,
    })
  })
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 1, echecs: 0 })
  expect(h.rapprocherPrelevement).toHaveBeenCalledWith(
    'pi_prelevement',
    reserve.id,
    expect.any(AbortSignal),
  )
  lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(lue).toMatchObject({ reglement: null, dernier_echec: 'provision', prelevements: 1 })
  expect(situationDuReleve(lue, true)).toEqual({
    situation: { etat: 'aRegler' },
    carte: true,
    prelevement: true,
    epuise: false,
  })

  // 8. Le refus est annonce une fois, avec son motif.
  expect(await annoncerReleves(serveur, signal())).toEqual({ echecs: 0 })
  expect(h.envoyer).toHaveBeenCalledTimes(2)
  const refus = h.envoyer.mock.calls[1]!
  expect(refus[0]).toEqual(['marie@agence-lyon3.fr'])
  expect(refus[1]).toBe(`Le prélèvement de la facture ${releve.numero} n’a pas abouti`)
  expect(refus[2].text).toContain('provision insuffisante')
  expect(refus[2].text).toContain('Vous pouvez la régler par carte depuis votre espace, avant le')
  expect(await annoncerReleves(serveur, signal())).toEqual({ echecs: 0 })
  expect(h.envoyer).toHaveBeenCalledTimes(2)

  // 9. L'administratrice regle par carte : la base reserve, le serveur porte, la page s'ouvre.
  h.creerSessionReleve.mockImplementation(async (r: { id: string }) => {
    await prestataire('rattacher_reglement_releve', {
      le_id: r.id,
      la_session: 'cs_carte',
      le_paiement: null,
    })
    return 'https://checkout.stripe.com/c/pay/carte'
  })
  expect(
    await destination(() =>
      payerReleve(formulaire({ releve: releve.id, moyen: 'carte', montant: '8700' })),
    ),
  ).toBe('https://checkout.stripe.com/c/pay/carte')
  const carte = h.creerSessionReleve.mock.calls[0]![0]
  expect(carte).toMatchObject({ releve: releve.id, montant: 8700, moyen: 'carte', session: null })
  expect(h.creerSessionReleve.mock.calls[0]![1]).toBe('https://www.cloison.immo')
  lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(situationDuReleve(lue, true)).toMatchObject({
    situation: { etat: 'carteEnCours' },
    carte: true,
    prelevement: false,
  })

  // 10. Le passage relit la session : elle est payee. La facture et ses actes sont regles.
  await echoirLesRapprochements()
  h.rapprocherSessionReleve.mockImplementation(async (session: string, essai: string) => {
    await prestataire('rapprocher_reglement_releve', {
      le_id: essai,
      le_releve: releve.id,
      la_session: session,
      le_paiement: 'pi_carte',
      montant: 8700,
      devise: 'eur',
      statut: 'paye',
      le_motif: null,
      rembourse: 0,
      conteste: false,
    })
  })
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 1, echecs: 0 })
  expect(h.rapprocherSessionReleve).toHaveBeenCalledWith(
    'cs_carte',
    carte.id,
    expect.any(AbortSignal),
  )
  lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(lue.paye_le).not.toBeNull()
  expect(situationDuReleve(lue, true).situation).toEqual({ etat: 'regle' })
  await redevenirProprietaire(db)
  expect(
    await un<number>(
      `select count(*)::integer from public.factures_actes
        where id = any($1::uuid[]) and paye_le is not null and releve_id = $2`,
      [actes, releve.id],
    ),
  ).toBe(3)

  // 11. La liste des actes dit sur quelle facture chacun figure, dans la forme que la page lit.
  const liste = await marie.rpc('factures_de_mon_agence', { avant: null })
  const lignes = z
    .array(
      z.object({
        id: z.uuid(),
        montant_cents: z.number().int().positive(),
        cree_le: z.string(),
        paye_le: z.string().nullable(),
        tarif_version: z.string(),
        etat: z.string(),
        anomalie: z.boolean().nullable(),
        releve: z.string().nullish(),
      }),
    )
    .parse(liste.data)
  expect(lignes.filter((l) => l.releve === releve.numero && l.etat === 'paye')).toHaveLength(3)
  expect(lignes.filter((l) => l.releve == null && l.etat === 'a_regler')).toHaveLength(1)

  // 12. Plus rien a faire, et rien a examiner.
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 0, echecs: 0 })
  expect(console.error).not.toHaveBeenCalled()
})

test('un mandat remplace puis retire est detache chez le prestataire', async () => {
  await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))
  await destination(() => ouvrirMandat())
  await traiterReleves(serveur, signal())
  // Un second mandat remplace le premier, dont le compte est alors detache.
  expect(await destination(() => ouvrirMandat())).toBe(
    'https://checkout.stripe.com/c/setup/mandat_2',
  )
  // Le client existe deja : le serveur le dit au prestataire.
  expect(h.ouvrirSessionMandat.mock.calls[1]![0]).toMatchObject({ client: 'cus_agence' })
  // Un compte ne se detache qu'apres le delai de relecture de son mandat : on l'avance.
  await echoirLesRapprochements()
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 2, echecs: 0 })
  expect(h.rapprocherMandat).toHaveBeenLastCalledWith(
    'cs_mandat_2',
    expect.any(String),
    expect.any(AbortSignal),
  )
  expect(h.detacherMoyen).toHaveBeenCalledTimes(1)
  expect(h.detacherMoyen.mock.calls[0]![1]).toBe('pm_1')
  expect((await lireFacturationMensuelle(marie, depuis, null))?.etat.mandat).toMatchObject({
    reference: 'CLOISON-2',
  })

  // Un membre ne retire rien ; l'administratrice, si.
  h.contexte.mockImplementation(async () => contexte(paul, 'membre', 'paul@agence-lyon3.fr'))
  expect(await destination(() => retirerMandat())).toBe('/espace/facturation?mandat=indisponible')
  h.contexte.mockImplementation(async () => contexte(marie, 'admin', 'marie@agence-lyon3.fr'))
  expect(await destination(() => retirerMandat())).toBe('/espace/facturation?mandat=retire')
  expect((await lireFacturationMensuelle(marie, depuis, null))?.etat.mandat).toBeNull()
  // Sans avancer le delai, rien ne part encore.
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 0, echecs: 0 })
  await echoirLesRapprochements()
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 1, echecs: 0 })
  expect(h.detacherMoyen.mock.calls[1]![1]).toBe('pm_2')
  await redevenirProprietaire(db)
  expect(
    await un<number>(
      `select count(*)::integer from public.mandats_prelevement
        where etat = 'inactif' and detache_le is not null`,
    ),
  ).toBe(2)
  // Rien de plus a retirer : le geste le dit sans message.
  expect(await destination(() => retirerMandat())).toBe('/espace/facturation')
})

test('les gestes refusent ce que la base refuse, meme a un contexte qui se dit administrateur', async () => {
  // Paul n'est que membre : la base le sait, quoi que dise le contexte.
  h.contexte.mockImplementation(async () => contexte(paul, 'admin', 'paul@agence-lyon3.fr'))
  expect(await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))).toEqual({
    statut: 'erreur',
    code: 'refuse',
    valeurs: COORDONNEES,
  })
  expect(await destination(() => ouvrirMandat())).toBe('/espace/facturation?mandat=indisponible')
  expect(h.ouvrirSessionMandat).not.toHaveBeenCalled()

  // Marie : une saisie refusee revient telle quelle, avec son motif.
  h.contexte.mockImplementation(async () => contexte(marie, 'admin', 'marie@agence-lyon3.fr'))
  const fautive = { ...COORDONNEES, codePostal: '6900' }
  expect(await enregistrerFacturation({ statut: 'inactif' }, formulaire(fautive))).toEqual({
    statut: 'erreur',
    code: 'invalide',
    valeurs: fautive,
  })
  const tva = { ...COORDONNEES, tva: 'FR40123456789' }
  expect(await enregistrerFacturation({ statut: 'inactif' }, formulaire(tva))).toMatchObject({
    statut: 'erreur',
    code: 'tva',
  })
  // Sans coordonnees, aucun mandat ne s'ouvre.
  expect(await destination(() => ouvrirMandat())).toBe('/espace/facturation?mandat=indisponible')
  expect(h.ouvrirSessionMandat).not.toHaveBeenCalled()

  // Une facture, sans mandat : pas de prelevement possible, et le montant doit etre le bon.
  await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))
  await acte(2)
  await traiterReleves(serveur, signal())
  const lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(lue).toMatchObject({ net_cents: 2900, prelevement_prevu_le: null })
  expect(situationDuReleve(lue, false)).toEqual({
    situation: { etat: 'aRegler' },
    carte: true,
    prelevement: false,
    epuise: false,
  })
  const payer = (champs: Record<string, string>) =>
    destination(() => payerReleve(formulaire({ releve: lue.id, ...champs })))
  expect(await payer({ moyen: 'prelevement', montant: '2900' })).toBe(
    '/espace/facturation?paiement=indisponible',
  )
  expect(await payer({ moyen: 'carte', montant: '100' })).toBe(
    '/espace/facturation?paiement=indisponible',
  )
  expect(await payer({ moyen: 'virement', montant: '2900' })).toBe(
    '/espace/facturation?paiement=indisponible',
  )
  expect(h.creerSessionReleve).not.toHaveBeenCalled()
  expect(h.presenterPrelevement).not.toHaveBeenCalled()

  // Un membre ne regle pas, et l'agence d'une autre ne voit pas la facture.
  h.contexte.mockImplementation(async () => contexte(paul, 'admin', 'paul@agence-lyon3.fr'))
  expect(await payer({ moyen: 'carte', montant: '2900' })).toBe(
    '/espace/facturation?paiement=indisponible',
  )
  expect(h.creerSessionReleve).not.toHaveBeenCalled()
})

test('un prelevement demande par l administratrice part tout de suite, au titre du mandat', async () => {
  await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))
  await acte(2)
  // La facture sort sans mandat : aucun prelevement n'est annonce.
  await traiterReleves(serveur, signal())
  await destination(() => ouvrirMandat())
  await traiterReleves(serveur, signal())
  const lue = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(lue.prelevement_prevu_le).toBeNull()
  expect(situationDuReleve(lue, true)).toMatchObject({
    situation: { etat: 'aRegler' },
    prelevement: true,
  })
  h.presenterPrelevement.mockImplementation(async (r: { id: string }) => {
    await prestataire('rattacher_reglement_releve', {
      le_id: r.id,
      la_session: null,
      le_paiement: 'pi_demande',
    })
  })
  expect(
    await destination(() =>
      payerReleve(formulaire({ releve: lue.id, moyen: 'prelevement', montant: '2900' })),
    ),
  ).toBe('/espace/facturation?paiement=presente')
  expect(h.presenterPrelevement.mock.calls[0]![0]).toMatchObject({
    releve: lue.id,
    montant: 2900,
    moyen: 'prelevement',
    client: 'cus_agence',
    moyen_ref: 'pm_1',
    mandat_ref: 'mandate_1',
  })
  const apres = (await lireFacturationMensuelle(marie, depuis, null))!.releves[0]!
  expect(situationDuReleve(apres, true).situation).toEqual({ etat: 'prelevementEnCours' })
})

test('drapeau ferme : rien ne s emet, rien ne s annonce, aucun geste n aboutit', async () => {
  await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))
  await acte(2)
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'false')
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: false, traites: 0, echecs: 0 })
  expect(await annoncerReleves(serveur, signal())).toEqual({ echecs: 0 })
  expect(await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))).toEqual({
    statut: 'erreur',
    code: 'indisponible',
    valeurs: COORDONNEES,
  })
  expect(await destination(() => ouvrirMandat())).toBe('/espace/facturation?mandat=indisponible')
  expect(
    await destination(() =>
      payerReleve(formulaire({ releve: MARIE, moyen: 'carte', montant: '2900' })),
    ),
  ).toBe('/espace/facturation?paiement=indisponible')
  await redevenirProprietaire(db)
  expect(await un<number>('select count(*)::integer from public.releves_actes')).toBe(0)
  // Un premier mois illisible ferme tout autant.
  vi.stubEnv('FACTURATION_MENSUELLE_ENABLED', 'true')
  vi.stubEnv('FACTURATION_MENSUELLE_DEPUIS', 'janvier')
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: false, traites: 0, echecs: 0 })
})

test('avec un numero de TVA, la facture detaille la taxe et le document la porte', async () => {
  vi.stubEnv('EDITEUR_TVA', 'FR 40 994493435')
  await enregistrerFacturation(
    { statut: 'inactif' },
    formulaire({ ...COORDONNEES, tva: `fr 12 ${SIREN}` }),
  )
  await acte(2)
  await acte(2, 5)
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 2, echecs: 0 })
  await redevenirProprietaire(db)
  const { rows } = await db.query<{
    total_ht_cents: number
    total_tva_cents: number
    total_ttc_cents: number
    tva_taux: string
    vendeur: { tva: string }
    acheteur: { tva: string }
  }>(
    `select total_ht_cents, total_tva_cents, total_ttc_cents, tva_taux::text, vendeur, acheteur
       from public.releves_actes`,
  )
  expect(rows[0]).toMatchObject({
    total_ht_cents: 4834,
    total_tva_cents: 966,
    total_ttc_cents: 5800,
    tva_taux: '20.00',
    vendeur: { tva: 'FR40994493435' },
    acheteur: { tva: `FR12${SIREN}` },
  })
})

test('un numero de TVA de l editeur qui ne suit pas son SIREN arrete la cloture, pas le reste', async () => {
  vi.stubEnv('EDITEUR_TVA', 'FR40123456789')
  await enregistrerFacturation({ statut: 'inactif' }, formulaire(COORDONNEES))
  await acte(2)
  expect(await traiterReleves(serveur, signal())).toEqual({ actif: true, traites: 0, echecs: 1 })
  expect(console.error).toHaveBeenCalledWith('[releves] cloture en echec')
  await redevenirProprietaire(db)
  expect(await un<number>('select count(*)::integer from public.releves_actes')).toBe(0)
})
