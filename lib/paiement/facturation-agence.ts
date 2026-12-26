import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { fonctionAbsente } from '@/lib/agences/cautionnements'

/**
 * Ce que la page de facturation lit de la facturation mensuelle (migration
 * 0116), et ce qu'elle en deduit : ou en est chaque facture, et quels gestes
 * elle propose.
 *
 * La base decide de tout ; ce module ne fait que lire. Un bouton montre ici
 * a tort serait refuse par `reserver_reglement_releve`.
 */

const jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const cents = z.number().int().min(0).max(2_000_000_000)

export const etatFacturation = z.strictObject({
  admin: z.boolean(),
  siren: z
    .string()
    .regex(/^\d{9}$/)
    .nullable(),
  coordonnees: z
    .strictObject({
      raison_sociale: z.string(),
      adresse: z.string(),
      code_postal: z.string(),
      ville: z.string(),
      tva: z.string().nullable(),
    })
    .nullable(),
  mandat: z
    .strictObject({
      reference: z.string(),
      iban_fin: z.string(),
      pays: z.string().nullable(),
      actif_le: z.string(),
    })
    .nullable(),
  mandat_en_cours: z.boolean(),
  mois: z.strictObject({
    mois: jour,
    actes: z.number().int().min(0),
    total_cents: cents,
    regle_cents: cents,
  }),
  attente: z.strictObject({ actes: z.number().int().min(0), total_cents: cents }),
})
export type EtatFacturation = z.infer<typeof etatFacturation>

export const MOTIFS_ECHEC = ['provision', 'mandat', 'compte', 'conteste', 'autre'] as const

export const releveAgence = z.strictObject({
  id: z.uuid(),
  numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
  mois: jour,
  rang: z.number().int().min(1).max(99),
  emis_le: z.string(),
  actes: z.number().int().min(1),
  total_ttc_cents: cents.min(1),
  deja_regle_cents: cents,
  net_cents: cents,
  echeance_le: jour,
  prelevement_prevu_le: jour.nullable(),
  paye_le: z.string().nullable(),
  document: z.boolean(),
  moyen: z.enum(['prelevement', 'carte']).nullable(),
  reglement: z.enum(['reserve', 'ouvert', 'en_cours', 'paye', 'rembourse', 'litige']).nullable(),
  anomalie: z.boolean(),
  dernier_echec: z.enum(MOTIFS_ECHEC).nullable(),
  prelevements: z.number().int().min(0),
})
export type ReleveAgence = z.infer<typeof releveAgence>

/** La taille d'une page de `releves_de_mon_agence`. */
export const RELEVES_PAR_PAGE = 12

export type FacturationMensuelle = { etat: EtatFacturation; releves: ReleveAgence[] }

/**
 * Lit l'etat de la facturation et une page de factures. Rend nul quand la
 * base ne connait pas encore la facturation mensuelle : la page garde alors
 * son visage d'avant.
 */
export async function lireFacturationMensuelle(
  db: Pick<SupabaseClient, 'rpc'>,
  depuis: string,
  avant: string | null,
): Promise<FacturationMensuelle | null> {
  const [etat, releves] = await Promise.all([
    db.rpc('ma_facturation', { depuis }),
    db.rpc('releves_de_mon_agence', { avant }),
  ])
  if (fonctionAbsente(etat.error) || fonctionAbsente(releves.error)) return null
  if (etat.error || releves.error) throw new Error('Facturation indisponible')
  if (etat.data === null) return null
  return {
    etat: etatFacturation.parse(etat.data),
    releves: z.array(releveAgence).max(RELEVES_PAR_PAGE).parse(releves.data),
  }
}

/** Le premier jour, a Paris, du mois ou tombe cet instant : la cle d'un releve. */
export function moisDeParis(instant: string): string {
  const d = new Date(instant)
  if (!Number.isFinite(d.getTime())) throw new Error('Date illisible')
  const parties = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d)
  const lire = (type: string) => parties.find((p) => p.type === type)!.value
  return `${lire('year')}-${lire('month')}-01`
}

export type SituationReleve =
  | { etat: 'regle' }
  | { etat: 'aExaminer' }
  | { etat: 'prelevementEnCours' }
  | { etat: 'carteEnCours' }
  | { etat: 'prelevementPrevu'; le: string }
  | { etat: 'aRegler' }

/** Trois prelevements au plus par releve, comme la base. */
const PRELEVEMENTS_AU_PLUS = 3

/**
 * Ou en est une facture, et ce que la page propose a un administrateur.
 *
 * - Un remboursement, un litige ou une lecture incoherente attendent
 *   l'exploitant : aucun geste n'est propose.
 * - La carte reprend sa propre reservation, et reste le repli de tout le reste.
 * - Le prelevement a la demande n'est pas propose tant que celui que la
 *   facture annonce n'est pas parti : il partira seul, a la date annoncee.
 */
export function situationDuReleve(
  r: ReleveAgence,
  mandatActif: boolean,
): { situation: SituationReleve; carte: boolean; prelevement: boolean; epuise: boolean } {
  const rien = { carte: false, prelevement: false, epuise: false }
  if (r.anomalie || r.reglement === 'rembourse' || r.reglement === 'litige')
    return { situation: { etat: 'aExaminer' }, ...rien }
  if (r.paye_le || r.reglement === 'paye') return { situation: { etat: 'regle' }, ...rien }
  if (r.reglement === 'en_cours' || (r.reglement && r.moyen === 'prelevement'))
    return { situation: { etat: 'prelevementEnCours' }, ...rien }
  if (r.reglement)
    return { situation: { etat: 'carteEnCours' }, carte: true, prelevement: false, epuise: false }
  const annonce = r.prelevement_prevu_le !== null && r.prelevements === 0 && mandatActif
  if (annonce)
    return {
      situation: { etat: 'prelevementPrevu', le: r.prelevement_prevu_le! },
      carte: true,
      prelevement: false,
      epuise: false,
    }
  const epuise = mandatActif && r.prelevements >= PRELEVEMENTS_AU_PLUS
  return {
    situation: { etat: 'aRegler' },
    carte: true,
    prelevement: mandatActif && !epuise,
    epuise,
  }
}
