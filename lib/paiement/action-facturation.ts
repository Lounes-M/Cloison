'use server'
import type { Route } from 'next'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { contexteAgence } from '@/lib/agences/contexte'
import { adresseDuSite } from '@/lib/courriels/envoi'
import { facturationMensuelle } from './activation-mensuelle'
import {
  creerSessionReleve,
  demandeMandat,
  ouvrirSessionMandat,
  presenterPrelevement,
  reservationReleve,
} from './stripe-releves'

/**
 * Les gestes de l'agence sur sa facturation mensuelle (migration 0116) :
 * enregistrer les mentions de ses factures, signer ou retirer un mandat,
 * regler une facture par carte ou par prelevement.
 *
 * Tous sont reserves a un administrateur ; la base le reverifie, et c'est
 * elle qui fait foi. Le serveur ne fait que porter au prestataire ce que la
 * base a reserve.
 */

const CHAMPS = ['raison', 'adresse', 'codePostal', 'ville', 'tva'] as const
type Champ = (typeof CHAMPS)[number]
export type EtatCoordonnees =
  | { statut: 'inactif' }
  | { statut: 'enregistre' }
  | {
      statut: 'erreur'
      code: 'refuse' | 'siren' | 'invalide' | 'tva' | 'indisponible'
      valeurs: Record<Champ, string>
    }

const code = z.enum(['enregistre', 'refuse', 'siren', 'invalide', 'tva'])

export async function enregistrerFacturation(
  _precedent: EtatCoordonnees,
  form: FormData,
): Promise<EtatCoordonnees> {
  // Bornees avant tout : la saisie revient a l'ecran en cas de refus.
  const valeurs = Object.fromEntries(
    CHAMPS.map((nom) => {
      const v = form.get(nom)
      return [nom, typeof v === 'string' ? v.slice(0, 400) : '']
    }),
  ) as Record<Champ, string>
  const refuser = (motif: Exclude<z.infer<typeof code>, 'enregistre'> | 'indisponible') =>
    ({ statut: 'erreur', code: motif, valeurs }) satisfies EtatCoordonnees
  if (!facturationMensuelle()) return refuser('indisponible')
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.role !== 'admin' || c.agence.statut !== 'verifiee')
    return refuser('refuse')
  try {
    const r = await c.supabase.rpc('enregistrer_facturation', {
      la_raison: valeurs.raison,
      l_adresse: valeurs.adresse,
      le_code: valeurs.codePostal,
      la_ville: valeurs.ville,
      la_tva: valeurs.tva,
    })
    if (r.error) throw new Error()
    const rendu = code.parse(r.data)
    if (rendu !== 'enregistre') return refuser(rendu)
  } catch {
    console.error('[facturation] coordonnees non enregistrees')
    return refuser('indisponible')
  }
  revalidatePath('/espace/facturation')
  return { statut: 'enregistre' }
}

/** Ouvre la page du prestataire ou l'administrateur signe le mandat de l'agence. */
export async function ouvrirMandat() {
  let url: string | null = null
  try {
    if (!facturationMensuelle()) throw new Error()
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.role !== 'admin' || c.agence.statut !== 'verifiee')
      throw new Error()
    const r = await c.supabase.rpc('preparer_mandat')
    if (r.error) throw new Error()
    url = await ouvrirSessionMandat(demandeMandat.parse(r.data), c.email, adresseDuSite())
  } catch {
    redirect('/espace/facturation?mandat=indisponible')
  }
  // Nul : la demande etait deja conclue, la page dit ou en est le mandat.
  redirect((url ?? '/espace/facturation?mandat=retour') as Route)
}

/**
 * Retire le mandat. Le drapeau n'est pas exige : un geste qui arrete les
 * prelevements reste possible meme si la facturation mensuelle vient d'etre
 * refermee.
 */
export async function retirerMandat() {
  let retire = false
  try {
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.role !== 'admin') throw new Error()
    const r = await c.supabase.rpc('retirer_mandat')
    if (r.error || typeof r.data !== 'boolean') throw new Error()
    retire = r.data
  } catch {
    redirect('/espace/facturation?mandat=indisponible')
  }
  redirect(retire ? '/espace/facturation?mandat=retire' : '/espace/facturation')
}

/**
 * Regle une facture. Par carte, l'administrateur part sur la page du
 * prestataire. Par prelevement, la banque est saisie tout de suite, au titre
 * du mandat : la confirmation prend quelques jours ouvres.
 */
export async function payerReleve(form: FormData) {
  let url: string | null = null
  let presente = false
  try {
    if (!facturationMensuelle()) throw new Error()
    const releve = z.uuid().parse(form.get('releve'))
    const moyen = z.enum(['carte', 'prelevement']).parse(form.get('moyen'))
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.role !== 'admin' || c.agence.statut !== 'verifiee')
      throw new Error()
    const r = await c.supabase.rpc('reserver_reglement_releve', {
      le_releve: releve,
      le_moyen: moyen,
    })
    if (r.error) throw new Error()
    const p = reservationReleve.parse(r.data)
    // Le montant reserve est celui que l'ecran montrait, ou rien ne part.
    if (p.releve !== releve || p.moyen !== moyen || String(p.montant) !== form.get('montant'))
      throw new Error()
    if (moyen === 'carte') url = await creerSessionReleve(p, adresseDuSite())
    else {
      await presenterPrelevement(p)
      presente = true
    }
  } catch {
    redirect('/espace/facturation?paiement=indisponible')
  }
  redirect((url ?? `/espace/facturation${presente ? '?paiement=presente' : ''}`) as Route)
}
