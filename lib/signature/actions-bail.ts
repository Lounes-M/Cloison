'use server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { consommerDebit } from '@/lib/acces/debit'
import { clientServeur } from '@/lib/acces/serveur'
import { contexteAgence } from '@/lib/agences/contexte'
import { signature as signatureEn } from '@/lib/content/en/signature'
import { signature as signatureFr } from '@/lib/content/signature'
import { prevenirGarant } from '@/lib/courriels/actes'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import type { EtatActe } from './actions'
import { bauxDeLActe, confirmerBail, deposerMorceau, lireBailRemis, reservationBail } from './bail'
import { TAILLE_MAX_BAIL, TAILLE_MORCEAU_BAIL } from './bail-limites'
import { configurationParcours } from './configuration-parcours'
import { ouvrirContexteActe } from './parcours'
import { dossierActe } from './parcours-types'

/**
 * La remise du bail par l'agence (migration 0107).
 *
 * Le navigateur decoupe le PDF en morceaux de 3 Mio, parce qu'une action
 * serveur n'en recoit pas davantage. Trois actions se suivent : reserver le
 * depot, deposer chaque morceau, clore. Chacune relit l'acte sous la session
 * du membre : c'est la base qui dit, a chaque fois, s'il en a le droit. Une
 * action rejouee retrouve ce qui est deja fait.
 */
export type ReservationDepot =
  { ok: true; bail: string; morceaux: number; confirmes: number[] } | { ok: false; message: string }
export type EtapeDepot = { ok: boolean; message: string }

const entier = (max: number) =>
  z
    .string()
    .regex(/^(0|[1-9][0-9]{0,8})$/)
    .transform(Number)
    .refine((n) => n <= max)

async function acteDeLAgence(id: string) {
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee') throw new Error()
  const lecture = await c.supabase.rpc('lire_acte_signature', { le_id: id })
  if (lecture.error) throw new Error()
  const d = dossierActe.parse(lecture.data)
  if (d.acte.id !== id) throw new Error()
  return { c, d }
}

export async function reserverDepotBail(form: FormData): Promise<ReservationDepot> {
  const t = choisir(await langueEspace(), signatureFr, signatureEn)
  try {
    if (!configurationParcours()) return { ok: false, message: t.indisponible }
    const p = z
      .object({
        acte: z.uuid(),
        empreinte: z.string().regex(/^[a-f0-9]{64}$/),
        taille: entier(Number.MAX_SAFE_INTEGER),
      })
      .parse({
        acte: form.get('acte'),
        empreinte: form.get('empreinte'),
        taille: form.get('taille'),
      })
    if (p.taille > TAILLE_MAX_BAIL) return { ok: false, message: t.bail.tropGros }
    if (p.taille < 8) return { ok: false, message: t.bail.pdfInvalide }
    const { c } = await acteDeLAgence(p.acte)
    const serveur = await clientServeur(AbortSignal.timeout(3000))
    const limites = await Promise.all([
      consommerDebit(serveur, 'depot_dossier', `bail:${c.utilisateurId}`),
      consommerDebit(serveur, 'depot_global', 'tous-les-depots'),
    ])
    if (!limites.every(Boolean)) return { ok: false, message: t.bail.limite }
    const r = await c.supabase.rpc('reserver_bail', {
      le_id: p.acte,
      l_empreinte: p.empreinte,
      la_taille: p.taille,
    })
    // Entre le deploiement et l'application de la 0107, la fonction n'existe pas.
    if (r.error) return { ok: false, message: t.bail.indisponible }
    if (!r.data) return { ok: false, message: t.bail.refus }
    const reservation = reservationBail.parse(r.data)
    if (reservation.acte_id !== p.acte || reservation.empreinte !== p.empreinte) throw new Error()
    return {
      ok: true,
      bail: reservation.id,
      morceaux: reservation.morceaux,
      confirmes: reservation.confirmes,
    }
  } catch {
    return { ok: false, message: t.bail.erreur }
  }
}

export async function deposerMorceauBail(form: FormData): Promise<EtapeDepot> {
  const t = choisir(await langueEspace(), signatureFr, signatureEn)
  let cle: Buffer | undefined
  let octets: Buffer | undefined
  try {
    if (!configurationParcours()) return { ok: false, message: t.indisponible }
    const p = z
      .object({ acte: z.uuid(), bail: z.uuid(), rang: entier(6) })
      .parse({ acte: form.get('acte'), bail: form.get('bail'), rang: form.get('rang') })
    const morceau = form.get('morceau')
    if (!(morceau instanceof File) || morceau.size < 1 || morceau.size > TAILLE_MORCEAU_BAIL)
      throw new Error()
    const { c, d } = await acteDeLAgence(p.acte)
    const lu = await lireBailRemis(c.supabase, p.bail)
    if (lu.bail.acte_id !== p.acte || lu.bail.confirme_le) throw new Error()
    octets = Buffer.from(await morceau.arrayBuffer())
    // Un bail est un PDF : le premier morceau le dit, avant toute ecriture.
    if (p.rang === 0 && octets.subarray(0, 5).toString('latin1') !== '%PDF-')
      return { ok: false, message: t.bail.pdfInvalide }
    cle = ouvrirContexteActe(d).cle
    await deposerMorceau(c.supabase, lu.bail, p.rang, octets, cle, AbortSignal.timeout(25000))
    return { ok: true, message: '' }
  } catch {
    return { ok: false, message: t.bail.erreur }
  } finally {
    cle?.fill(0)
    octets?.fill(0)
  }
}

export async function cloreDepotBail(form: FormData): Promise<EtapeDepot> {
  const t = choisir(await langueEspace(), signatureFr, signatureEn)
  let cle: Buffer | undefined
  try {
    if (!configurationParcours()) return { ok: false, message: t.indisponible }
    const p = z
      .object({ acte: z.uuid(), bail: z.uuid() })
      .parse({ acte: form.get('acte'), bail: form.get('bail') })
    const { c, d } = await acteDeLAgence(p.acte)
    const ouvert = ouvrirContexteActe(d)
    cle = ouvert.cle
    const signal = AbortSignal.timeout(45000)
    const serveur = await clientServeur(signal)
    // Le serveur relit tout le fichier et recalcule son empreinte avant de
    // le declarer remis : c'est elle que l'attestation rapportera.
    await confirmerBail(c.supabase, serveur, p.acte, p.bail, cle, signal)
    const { data: dossier } = await c.supabase
      .from('dossiers')
      .select('reference')
      .eq('id', ouvert.contexte.dossier)
      .maybeSingle()
    const prevenu = await prevenirGarant(
      serveur,
      {
        acte: p.acte,
        dossier: ouvert.contexte.dossier,
        email: ouvert.contexte.email,
        // Projet a valider : l'avis dit d'ouvrir le bail, puis de relire le
        // projet. Tant que le projet n'est pas depose, ou une fois l'acte
        // valide, il ne parle que du bail. Acte signe : le lien du garant a
        // pu s'eteindre avec le dossier, l'avis dit par ou revenir.
        nature:
          d.acte.etape === 'a_valider'
            ? 'bailAvantValidation'
            : d.acte.etape === 'archive'
              ? 'bailApresSignature'
              : 'bailRemis',
        bail: p.bail,
        ...(typeof dossier?.reference === 'string' ? { reference: dossier.reference } : {}),
      },
      signal,
    )
    revalidatePath(`/espace/actes/${p.acte}`)
    return { ok: true, message: prevenu ? t.bail.succes : t.bail.succesSansCourriel }
  } catch {
    return { ok: false, message: t.bail.erreur }
  } finally {
    cle?.fill(0)
  }
}

/**
 * L'agence annonce le bail avant la validation, ou y renonce.
 *
 * Quand elle renonce et que le projet attend deja le garant, celui-ci recoit
 * l'avis qu'il n'avait pas eu : l'acte est pret a relire.
 */
export async function annoncerBail(_etat: EtatActe, form: FormData): Promise<EtatActe> {
  const t = choisir(await langueEspace(), signatureFr, signatureEn)
  let cle: Buffer | undefined
  try {
    if (!configurationParcours()) return { message: t.indisponible }
    const id = z.uuid().parse(form.get('acte'))
    const attendu = z.enum(['oui', 'non']).parse(form.get('attendu')) === 'oui'
    const { c, d } = await acteDeLAgence(id)
    const r = await c.supabase.rpc('annoncer_bail_acte', { le_id: id, attendu })
    if (r.error) return { message: t.bail.indisponible }
    if (r.data !== true) throw new Error()
    if (!attendu && d.acte.etape === 'a_valider') {
      const baux = await bauxDeLActe(c.supabase, id)
      if (!baux?.length) {
        const ouvert = ouvrirContexteActe(d)
        cle = ouvert.cle
        const signal = AbortSignal.timeout(10000)
        await prevenirGarant(
          await clientServeur(signal),
          {
            acte: id,
            dossier: ouvert.contexte.dossier,
            email: ouvert.contexte.email,
            nature: 'pret',
          },
          signal,
        )
      }
    }
    revalidatePath(`/espace/actes/${id}`)
    return { message: attendu ? t.bail.annonce : t.bail.renonce }
  } catch {
    return { message: t.erreur }
  } finally {
    cle?.fill(0)
  }
}
