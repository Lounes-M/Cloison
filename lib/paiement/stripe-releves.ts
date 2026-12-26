import 'server-only'
import { createHash } from 'node:crypto'
import type Stripe from 'stripe'
import { z } from 'zod'

import { clientServeur } from '@/lib/acces/serveur'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { modeLiveAttendu, stripe } from './stripe'

/**
 * La facturation mensuelle cote prestataire : le mandat SEPA, le prelevement
 * d'un releve, sa carte en repli (migration 0116).
 *
 * Les regles sont celles du reglement d'un acte (`stripe.ts`) :
 *
 *   - la base reserve avant tout appel, et sa reservation donne la cle
 *     d'idempotence : un appel rejoue ne cree jamais un second objet ;
 *   - un evenement n'est qu'un reveil. La decision vient d'une lecture
 *     fraiche chez le prestataire, verifiee champ par champ ;
 *   - le mandat se signe sur la page hebergee : aucun IBAN ne passe par
 *     Cloison, qui n'en garde que les quatre derniers caracteres.
 *
 * Le prelevement SEPA n'est pas immediat : il reste « en cours » plusieurs
 * jours ouvres avant d'etre regle ou refuse, et peut encore etre conteste
 * ensuite. Rien ici ne tient un prelevement presente pour un paiement.
 */

const REF = {
  session: /^cs_[A-Za-z0-9_]{1,190}$/,
  paiement: /^pi_[A-Za-z0-9_]{1,190}$/,
  charge: /^(ch|py)_[A-Za-z0-9_]{1,190}$/,
  client: /^cus_[A-Za-z0-9_]{1,190}$/,
  moyen: /^pm_[A-Za-z0-9_]{1,190}$/,
  mandat: /^mandate_[A-Za-z0-9_]{1,190}$/,
}

/** L'identifiant d'un objet que le prestataire rend developpe ou non. */
function idDe(valeur: string | { id: string } | null | undefined): string | null {
  return typeof valeur === 'string' ? valeur : (valeur?.id ?? null)
}

/** La fenetre pendant laquelle une cle d'idempotence garde sa reponse. */
function reservationRecente(creeLe: string): boolean {
  const age = Date.now() - Date.parse(creeLe)
  return Number.isFinite(age) && age >= -300000 && age < 23 * 3600000
}

// ---------------------------------------------------------------------------
// Le mandat
// ---------------------------------------------------------------------------

/** Ce que `preparer_mandat` rend. */
export const demandeMandat = z.strictObject({
  id: z.uuid(),
  agence: z.uuid(),
  client: z.string().regex(REF.client).nullable(),
  raison_sociale: z.string().min(2).max(160),
  session: z.string().regex(REF.session).nullable(),
  cree_le: z.string(),
})
export type DemandeMandat = z.infer<typeof demandeMandat>

/**
 * Ouvre, ou reprend, la page ou l'agence signe son mandat. Rend son adresse,
 * ou nul si la demande est deja terminee.
 *
 * Le client du prestataire porte la raison sociale de l'agence et l'adresse
 * de l'administrateur qui signe : c'est a cette adresse que le prestataire
 * annonce chaque prelevement, comme la regle SEPA le demande.
 */
export async function ouvrirSessionMandat(
  r: DemandeMandat,
  courriel: string,
  origine: string,
): Promise<string | null> {
  const api = stripe()
  const live = modeLiveAttendu()
  if (!reservationRecente(r.cree_le)) throw new Error('Mandat a reprendre')
  const db = await clientServeur()
  let client = r.client
  if (!client) {
    const empreinte = createHash('sha256').update(`${r.raison_sociale}\n${courriel}`).digest('hex')
    const cree = await api.customers.create(
      {
        name: r.raison_sociale,
        email: courriel,
        metadata: { produit: 'cloison_agence', agence_id: r.agence },
      },
      { idempotencyKey: `cloison-client:${r.agence}:${empreinte.slice(0, 24)}` },
    )
    if (cree.livemode !== live || !REF.client.test(cree.id)) throw new Error('Client incoherent')
    const lien = await db.rpc('rattacher_client_facturation', {
      l_agence: r.agence,
      le_client: cree.id,
    })
    if (lien.error || lien.data !== true) throw new Error('Client non rattache')
    client = cree.id
  } else if (!r.session) {
    // L'annonce des prelevements suit celui qui signe le nouveau mandat.
    const a_jour = await api.customers.update(client, { name: r.raison_sociale, email: courriel })
    if (a_jour.id !== client || a_jour.livemode !== live) throw new Error('Client incoherent')
  }
  let session: Stripe.Checkout.Session
  if (r.session) session = await api.checkout.sessions.retrieve(r.session)
  else
    session = await api.checkout.sessions.create(
      {
        mode: 'setup',
        customer: client,
        currency: 'eur',
        // Le prelevement SEPA seul : aucun autre moyen ne porte un mandat que le serveur presente.
        allowed_payment_method_types: ['sepa_debit'],
        client_reference_id: r.id,
        metadata: { produit: 'cloison_mandat', mandat_id: r.id, agence_id: r.agence },
        setup_intent_data: {
          metadata: { produit: 'cloison_mandat', mandat_id: r.id, agence_id: r.agence },
        },
        payment_method_options: {
          sepa_debit: { mandate_options: { reference_prefix: 'CLOISON-' } },
        },
        success_url: `${origine}/espace/facturation?mandat=retour`,
        cancel_url: `${origine}/espace/facturation`,
        locale: 'auto',
      },
      { idempotencyKey: `cloison-mandat:${r.id}` },
    )
  if (
    (r.session && session.id !== r.session) ||
    !REF.session.test(session.id) ||
    session.livemode !== live ||
    session.mode !== 'setup' ||
    session.metadata?.produit !== 'cloison_mandat' ||
    session.metadata.mandat_id !== r.id ||
    session.metadata.agence_id !== r.agence ||
    session.client_reference_id !== r.id ||
    idDe(session.customer) !== client
  )
    throw new Error('Mandat incoherent')
  if (session.status !== 'open') {
    await rapprocherMandat(session.id, r.id)
    return null
  }
  const lien = await db.rpc('rattacher_session_mandat', {
    le_mandat: r.id,
    la_session: session.id,
  })
  if (lien.error || typeof lien.data !== 'boolean') throw new Error('Mandat non confirme')
  if (!lien.data) {
    await rapprocherMandat(session.id, r.id)
    return null
  }
  if (!session.url || new URL(session.url).origin !== 'https://checkout.stripe.com')
    throw new Error('Destination invalide')
  return session.url
}

/** Lit la demande de mandat chez le prestataire, et dit a la base ou elle en est. */
export async function rapprocherMandat(
  reference: string,
  mandat?: string,
  signal = AbortSignal.timeout(20000),
) {
  signal.throwIfAborted()
  if (!REF.session.test(reference)) throw new Error('Reference invalide')
  const live = modeLiveAttendu()
  const s = await stripe().checkout.sessions.retrieve(reference, {
    expand: ['setup_intent.payment_method', 'setup_intent.mandate'],
  })
  const m = s.metadata
  const client = idDe(s.customer)
  if (
    s.id !== reference ||
    s.livemode !== live ||
    s.mode !== 'setup' ||
    m?.produit !== 'cloison_mandat' ||
    !estUuidCanonique(m.mandat_id) ||
    !estUuidCanonique(m.agence_id) ||
    (mandat && mandat !== m.mandat_id) ||
    s.client_reference_id !== m.mandat_id ||
    !client ||
    !REF.client.test(client)
  )
    throw new Error('Mandat incoherent')
  let statut: 'ouvert' | 'expire' | 'refuse' | 'actif'
  let signe: {
    moyen: string
    mandat: string
    reference: string
    fin: string
    pays: string
  } | null = null
  if (s.status === 'open') statut = 'ouvert'
  else if (s.status === 'expired') statut = 'expire'
  else if (s.status === 'complete') {
    const si = s.setup_intent && typeof s.setup_intent === 'object' ? s.setup_intent : null
    if (
      !si ||
      si.livemode !== live ||
      si.metadata?.produit !== 'cloison_mandat' ||
      si.metadata.mandat_id !== m.mandat_id ||
      idDe(si.customer) !== client
    )
      throw new Error('Mandat incoherent')
    if (si.status === 'succeeded') {
      const pm =
        si.payment_method && typeof si.payment_method === 'object' ? si.payment_method : null
      const md = si.mandate && typeof si.mandate === 'object' ? si.mandate : null
      const sepa = pm?.sepa_debit
      const referenceSepa = md?.payment_method_details.sepa_debit?.reference
      if (
        !pm ||
        !md ||
        !REF.moyen.test(pm.id) ||
        !REF.mandat.test(md.id) ||
        pm.type !== 'sepa_debit' ||
        pm.livemode !== live ||
        md.livemode !== live ||
        idDe(pm.customer) !== client ||
        idDe(md.payment_method) !== pm.id ||
        md.type !== 'multi_use' ||
        !sepa?.last4 ||
        !sepa.country ||
        !referenceSepa
      )
        throw new Error('Mandat incomplet')
      if (md.status === 'active') {
        statut = 'actif'
        signe = {
          moyen: pm.id,
          mandat: md.id,
          reference: referenceSepa,
          fin: sepa.last4,
          pays: sepa.country,
        }
      } else statut = md.status === 'pending' ? 'ouvert' : 'refuse'
    } else if (si.status === 'canceled' || si.status === 'requires_payment_method')
      statut = 'refuse'
    // La banque n'a pas encore repondu : la demande se relit plus tard.
    else statut = 'ouvert'
  } else throw new Error('Mandat a revoir')
  signal.throwIfAborted()
  const db = await clientServeur(signal)
  const r = await db.rpc('rapprocher_mandat', {
    le_mandat: m.mandat_id,
    la_session: s.id,
    le_client: client,
    le_statut: statut,
    le_moyen: signe?.moyen ?? null,
    la_ref_mandat: signe?.mandat ?? null,
    la_reference: signe?.reference ?? null,
    l_iban_fin: signe?.fin ?? null,
    le_pays: signe?.pays ?? null,
  })
  if (r.error || r.data !== true) throw new Error('Mandat non rapproche')
}

/**
 * Detache chez le prestataire le moyen de paiement d'un mandat eteint : le
 * compte de l'agence n'y reste pas enregistre sans raison. Un moyen deja
 * detache est une reussite.
 */
export async function detacherMoyen(
  mandat: string,
  moyen: string,
  signal = AbortSignal.timeout(20000),
) {
  signal.throwIfAborted()
  if (!REF.moyen.test(moyen)) throw new Error('Reference invalide')
  const api = stripe()
  const live = modeLiveAttendu()
  let pm = await api.paymentMethods.retrieve(moyen)
  if (pm.id !== moyen || pm.livemode !== live) throw new Error('Moyen incoherent')
  if (pm.customer !== null) pm = await api.paymentMethods.detach(moyen)
  if (pm.id !== moyen || pm.customer !== null) throw new Error('Moyen non detache')
  signal.throwIfAborted()
  const db = await clientServeur(signal)
  const r = await db.rpc('mandat_detache', { le_mandat: mandat })
  if (r.error || typeof r.data !== 'boolean') throw new Error('Mandat non confirme')
}

// ---------------------------------------------------------------------------
// Le reglement d'un releve
// ---------------------------------------------------------------------------

/** Ce que `reserver_reglement_releve` et `prelevements_a_presenter` rendent. */
export const reservationReleve = z.strictObject({
  id: z.uuid(),
  releve: z.uuid(),
  numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
  montant: z.number().int().min(1).max(2_000_000_000),
  moyen: z.enum(['carte', 'prelevement']),
  session: z.string().regex(REF.session).nullable(),
  paiement: z.string().regex(REF.paiement).nullable(),
  client: z.string().regex(REF.client).nullable(),
  moyen_ref: z.string().regex(REF.moyen).nullable(),
  mandat_ref: z.string().regex(REF.mandat).nullable(),
  cree_le: z.string(),
})
export type ReservationReleve = z.infer<typeof reservationReleve>

export type MotifEchec = 'provision' | 'mandat' | 'compte' | 'conteste' | 'autre'

/** Le motif d'un prelevement refuse, ramene a la liste fermee de la base. */
export function motifEchec(code: string | null | undefined): MotifEchec {
  switch (code) {
    case 'insufficient_funds':
      return 'provision'
    case 'debit_not_authorized':
    case 'authorization_revoked':
    case 'debit_authorization_not_match':
      return 'mandat'
    case 'account_closed':
    case 'bank_account_restricted':
      return 'compte'
    case 'debit_disputed':
      return 'conteste'
    default:
      return 'autre'
  }
}

/** Le paiement que le prestataire joint a une erreur de confirmation, s'il existe. */
function paiementDeLErreur(erreur: unknown): string | null {
  if (!erreur || typeof erreur !== 'object' || !('payment_intent' in erreur)) return null
  const pi = erreur.payment_intent
  if (!pi || typeof pi !== 'object' || !('id' in pi) || typeof pi.id !== 'string') return null
  return REF.paiement.test(pi.id) ? pi.id : null
}

/**
 * Presente le prelevement d'un releve, au titre du mandat de l'agence.
 *
 * La cle d'idempotence est la reservation : un passage interrompu se rejoue
 * sans second prelevement. Si la confirmation echoue d'emblee (mandat
 * revoque), le prestataire rend quand meme le paiement cree : il est
 * rattache puis relu, et l'essai finit en echec au lieu de rester en suspens.
 */
export async function presenterPrelevement(
  r: ReservationReleve,
  signal = AbortSignal.timeout(20000),
) {
  signal.throwIfAborted()
  if (
    r.moyen !== 'prelevement' ||
    !r.client ||
    !REF.client.test(r.client) ||
    !r.moyen_ref ||
    !REF.moyen.test(r.moyen_ref) ||
    !r.mandat_ref ||
    !REF.mandat.test(r.mandat_ref) ||
    !Number.isSafeInteger(r.montant) ||
    r.montant < 1
  )
    throw new Error('Prelevement mal reserve')
  let reference = r.paiement
  if (!reference) {
    if (!reservationRecente(r.cree_le)) throw new Error('Prelevement a rapprocher')
    try {
      const pi = await stripe().paymentIntents.create(
        {
          amount: r.montant,
          currency: 'eur',
          customer: r.client,
          payment_method: r.moyen_ref,
          mandate: r.mandat_ref,
          // Le prelevement SEPA seul, au titre du mandat signe.
          allowed_payment_method_types: ['sepa_debit'],
          confirm: true,
          off_session: true,
          description: `Cloison, facture ${r.numero}`,
          metadata: {
            produit: 'cloison_prelevement',
            releve_id: r.releve,
            tentative: r.id,
            numero: r.numero,
          },
        },
        { idempotencyKey: `cloison-prelevement:${r.id}` },
      )
      reference = pi.id
    } catch (erreur) {
      reference = paiementDeLErreur(erreur)
      if (!reference) throw new Error('Prelevement non presente')
    }
  }
  await rapprocherPrelevement(reference, r.id, signal)
}

/** Lit le prelevement chez le prestataire, et dit a la base ou il en est. */
export async function rapprocherPrelevement(
  reference: string,
  tentative?: string,
  signal = AbortSignal.timeout(20000),
) {
  signal.throwIfAborted()
  if (!REF.paiement.test(reference)) throw new Error('Reference invalide')
  const live = modeLiveAttendu()
  const pi = await stripe().paymentIntents.retrieve(reference, { expand: ['latest_charge'] })
  const m = pi.metadata
  if (
    pi.id !== reference ||
    pi.livemode !== live ||
    m?.produit !== 'cloison_prelevement' ||
    !estUuidCanonique(m.releve_id) ||
    !estUuidCanonique(m.tentative) ||
    (tentative && tentative !== m.tentative) ||
    pi.currency !== 'eur' ||
    !Number.isSafeInteger(pi.amount) ||
    pi.amount < 1
  )
    throw new Error('Prelevement incoherent')
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null
  let statut: 'en_cours' | 'echec' | 'paye'
  let motif: MotifEchec | null = null
  if (pi.status === 'succeeded') {
    if (
      !charge ||
      !REF.charge.test(charge.id) ||
      idDe(charge.payment_intent) !== pi.id ||
      charge.livemode !== live ||
      pi.amount_received !== pi.amount ||
      charge.status !== 'succeeded' ||
      charge.paid !== true ||
      charge.amount !== pi.amount ||
      charge.currency !== 'eur' ||
      charge.payment_method_details?.type !== 'sepa_debit' ||
      !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 0 ||
      charge.amount_refunded > pi.amount ||
      typeof charge.disputed !== 'boolean'
    )
      throw new Error('Prelevement incomplet')
    statut = 'paye'
  } else if (pi.status === 'processing') statut = 'en_cours'
  else if (pi.status === 'requires_payment_method' || pi.status === 'canceled') {
    statut = 'echec'
    motif = motifEchec(pi.last_payment_error?.code ?? charge?.failure_code)
  }
  // Un prelevement hors session ne demande jamais d'action : tout autre etat se regarde.
  else throw new Error('Prelevement a revoir')
  signal.throwIfAborted()
  const db = await clientServeur(signal)
  const lien = await db.rpc('rattacher_reglement_releve', {
    le_id: m.tentative,
    la_session: null,
    le_paiement: pi.id,
  })
  // Un essai deja termine ne se rattache plus : la lecture reste idempotente.
  if (lien.error || typeof lien.data !== 'boolean') throw new Error('Reglement indisponible')
  const r = await db.rpc('rapprocher_reglement_releve', {
    le_id: m.tentative,
    le_releve: m.releve_id,
    la_session: null,
    le_paiement: pi.id,
    montant: pi.amount,
    devise: pi.currency,
    statut,
    le_motif: motif,
    rembourse: statut === 'paye' ? charge!.amount_refunded : 0,
    conteste: statut === 'paye' ? charge!.disputed : false,
  })
  if (r.error || r.data !== true) throw new Error('Reglement non rapproche')
}

/** La carte en repli : la meme session reprend apres une interruption, comme pour un acte. */
export async function creerSessionReleve(
  r: ReservationReleve,
  origine: string,
): Promise<string | null> {
  if (r.moyen !== 'carte') throw new Error('Reglement mal reserve')
  const api = stripe()
  const live = modeLiveAttendu()
  let session: Stripe.Checkout.Session
  if (r.session) session = await api.checkout.sessions.retrieve(r.session)
  else {
    if (!reservationRecente(r.cree_le)) throw new Error('Reglement a rapprocher')
    session = await api.checkout.sessions.create(
      {
        mode: 'payment',
        // La carte seule : aucun moyen differe que cette session ne saurait pas suivre.
        allowed_payment_method_types: ['card'],
        client_reference_id: r.releve,
        metadata: {
          produit: 'cloison_releve',
          releve_id: r.releve,
          tentative: r.id,
          numero: r.numero,
        },
        payment_intent_data: {
          metadata: { produit: 'cloison_releve', releve_id: r.releve, tentative: r.id },
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: r.montant,
              product_data: { name: `Cloison, facture ${r.numero}` },
            },
          },
        ],
        success_url: `${origine}/espace/facturation`,
        cancel_url: `${origine}/espace/facturation`,
        locale: 'auto',
      },
      { idempotencyKey: `cloison-releve:${r.id}` },
    )
  }
  if (
    (r.session && session.id !== r.session) ||
    session.livemode !== live ||
    session.metadata?.produit !== 'cloison_releve' ||
    session.metadata.releve_id !== r.releve ||
    session.metadata.tentative !== r.id ||
    session.metadata.numero !== r.numero ||
    session.amount_total !== r.montant ||
    session.currency !== 'eur' ||
    session.mode !== 'payment' ||
    session.client_reference_id !== r.releve
  )
    throw new Error('Reglement incoherent')
  if (session.status !== 'open' || session.payment_status !== 'unpaid') {
    // Un webhook peut avoir deja confirme le reglement pendant cette reprise.
    await rapprocherSessionReleve(session.id, r.id)
    return null
  }
  const db = await clientServeur()
  const lien = await db.rpc('rattacher_reglement_releve', {
    le_id: r.id,
    la_session: session.id,
    le_paiement: null,
  })
  if (lien.error || typeof lien.data !== 'boolean') throw new Error('Reglement non confirme')
  if (!lien.data) {
    await rapprocherSessionReleve(session.id, r.id)
    return null
  }
  if (!session.url || new URL(session.url).origin !== 'https://checkout.stripe.com')
    throw new Error('Destination invalide')
  return session.url
}

/** Lit la session de carte d'un releve, et dit a la base ou elle en est. */
export async function rapprocherSessionReleve(
  reference: string,
  tentative?: string,
  signal = AbortSignal.timeout(20000),
) {
  signal.throwIfAborted()
  if (!REF.session.test(reference)) throw new Error('Reference invalide')
  const live = modeLiveAttendu()
  const s = await stripe().checkout.sessions.retrieve(reference, {
    expand: ['payment_intent.latest_charge'],
  })
  const m = s.metadata
  if (
    s.id !== reference ||
    s.livemode !== live ||
    s.mode !== 'payment' ||
    m?.produit !== 'cloison_releve' ||
    !estUuidCanonique(m.releve_id) ||
    !estUuidCanonique(m.tentative) ||
    (tentative && tentative !== m.tentative) ||
    s.client_reference_id !== m.releve_id ||
    s.currency !== 'eur' ||
    !Number.isSafeInteger(s.amount_total) ||
    s.amount_total! < 1
  )
    throw new Error('Reglement incoherent')
  const paiement =
    s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent : null
  const charge =
    paiement?.latest_charge && typeof paiement.latest_charge === 'object'
      ? paiement.latest_charge
      : null
  const paye = s.payment_status === 'paid'
  if (
    paye &&
    (s.status !== 'complete' ||
      !paiement ||
      !charge ||
      !REF.paiement.test(paiement.id) ||
      !REF.charge.test(charge.id) ||
      idDe(charge.payment_intent) !== paiement.id ||
      paiement.livemode !== live ||
      charge.livemode !== live ||
      paiement.metadata?.produit !== 'cloison_releve' ||
      paiement.metadata.releve_id !== m.releve_id ||
      paiement.metadata.tentative !== m.tentative ||
      paiement.status !== 'succeeded' ||
      paiement.amount !== s.amount_total ||
      paiement.amount_received !== s.amount_total ||
      paiement.currency !== 'eur' ||
      charge.status !== 'succeeded' ||
      charge.paid !== true ||
      charge.captured !== true ||
      charge.amount !== s.amount_total ||
      charge.amount_captured !== s.amount_total ||
      charge.currency !== 'eur' ||
      !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 0 ||
      charge.amount_refunded > s.amount_total! ||
      typeof charge.disputed !== 'boolean')
  )
    throw new Error('Paiement incomplet')
  const statut = paye
    ? 'paye'
    : s.payment_status !== 'unpaid'
      ? null
      : s.status === 'expired'
        ? 'expire'
        : s.status === 'open'
          ? 'ouvert'
          : null
  if (!statut) throw new Error('Paiement a revoir')
  signal.throwIfAborted()
  const db = await clientServeur(signal)
  const lien = await db.rpc('rattacher_reglement_releve', {
    le_id: m.tentative,
    la_session: s.id,
    le_paiement: null,
  })
  // Un reglement deja paye ne se rattache plus : la confirmation reste idempotente.
  if (lien.error || typeof lien.data !== 'boolean') throw new Error('Reglement indisponible')
  const r = await db.rpc('rapprocher_reglement_releve', {
    le_id: m.tentative,
    le_releve: m.releve_id,
    la_session: s.id,
    le_paiement: paiement?.id ?? null,
    montant: s.amount_total,
    devise: s.currency,
    statut,
    le_motif: null,
    rembourse: paye ? charge!.amount_refunded : 0,
    conteste: paye ? charge!.disputed : false,
  })
  if (r.error || r.data !== true) throw new Error('Reglement non rapproche')
}

/** Les produits de la facturation mensuelle, tels que les metadonnees les nomment. */
export const PRODUITS_RELEVES = ['cloison_mandat', 'cloison_releve', 'cloison_prelevement'] as const

/**
 * Un evenement du prestataire qui concerne la facturation mensuelle. Rend
 * vrai s'il a ete traite, faux s'il ne la concerne pas.
 */
export async function traiterEvenementReleve(
  e: Stripe.Event,
  signal = AbortSignal.timeout(20000),
): Promise<boolean> {
  signal.throwIfAborted()
  if (e.type.startsWith('checkout.session.')) {
    const s = e.data.object as Stripe.Checkout.Session
    if (s.metadata?.produit === 'cloison_mandat') {
      await rapprocherMandat(s.id, undefined, signal)
      return true
    }
    if (s.metadata?.produit === 'cloison_releve') {
      await rapprocherSessionReleve(s.id, undefined, signal)
      return true
    }
    return false
  }
  if (e.type.startsWith('payment_intent.')) {
    const pi = e.data.object as Stripe.PaymentIntent
    if (pi.metadata?.produit !== 'cloison_prelevement') return false
    await rapprocherPrelevement(pi.id, undefined, signal)
    return true
  }
  if (e.type === 'mandate.updated') {
    const recu = e.data.object as Stripe.Mandate
    if (!REF.mandat.test(recu.id)) return false
    const mandat = await stripe().mandates.retrieve(recu.id)
    if (mandat.id !== recu.id || mandat.livemode !== modeLiveAttendu())
      throw new Error('Mandat incoherent')
    if (mandat.status !== 'inactive') return false
    signal.throwIfAborted()
    const db = await clientServeur(signal)
    const r = await db.rpc('desactiver_mandat', { la_ref_mandat: mandat.id })
    if (r.error || typeof r.data !== 'boolean') throw new Error('Mandat non confirme')
    // Faux : ce mandat n'est pas des notres, ou il etait deja eteint.
    return r.data
  }
  if (e.type === 'charge.refunded' || e.type.startsWith('charge.dispute.')) {
    const o = e.data.object as Stripe.Charge | Stripe.Dispute
    const reference = idDe(o.payment_intent)
    if (!reference || !REF.paiement.test(reference)) return false
    const pi = await stripe().paymentIntents.retrieve(reference)
    if (pi.metadata?.produit === 'cloison_prelevement') {
      await rapprocherPrelevement(pi.id, undefined, signal)
      return true
    }
    if (pi.metadata?.produit !== 'cloison_releve') return false
    const sessions = await stripe().checkout.sessions.list({ payment_intent: pi.id, limit: 2 })
    const s = sessions.data.find((x) => x.metadata?.produit === 'cloison_releve')
    if (!s) return false
    if (sessions.has_more || sessions.data.length !== 1) throw new Error('Reglement ambigu')
    await rapprocherSessionReleve(s.id, undefined, signal)
    return true
  }
  return false
}
