import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { clientServeur } from '@/lib/acces/serveur'
import { signerJeton, type Partie } from '@/lib/acces/jeton'
import { urlDuLien } from '@/lib/acces/session'
import { languesCourriels } from '@/lib/langue-preferee'
import { envoyerLienGarant, envoyerLienLocataire } from './liens'

/** Reprend les intentions enregistrees avec le jeton, meme apres un arret serveur. */
export async function livrerLiens(
  db: SupabaseClient,
  dossierId?: string,
  signal?: AbortSignal,
  differer = true,
) {
  const { data, error } = await db.rpc('liens_a_livrer', { le_dossier: dossierId ?? null })
  if (error) throw new Error('Livraisons indisponibles')
  let echecs = 0
  for (const lien of data ?? []) {
    signal?.throwIfAborted()
    try {
      if (!['locataire', 'garant'].includes(lien.partie)) throw new Error('Partie invalide')
      const expireLe = new Date(lien.expire_le)
      if (!Number.isFinite(expireLe.getTime()) || expireLe.getTime() <= Date.now()) continue
      const jeton = await signerJeton(lien.dossier_id, lien.partie as Partie, lien.id, expireLe)
      const langueDe = await languesCourriels(db, lien.dossier_id, [lien.destinataire])
      const envoi = {
        a: lien.destinataire,
        langue: langueDe(lien.destinataire),
        reference: lien.reference,
        url: urlDuLien(jeton),
        expireLe,
        livraison: { db, id: lien.id, signal, differer },
      }
      const accepte =
        lien.partie === 'garant'
          ? await envoyerLienGarant({
              ...envoi,
              demandePar: lien.demande_par,
              ...(await motsDuLienGarant(db, lien.dossier_id)),
            })
          : await envoyerLienLocataire(envoi)
      if (!accepte) echecs++
    } catch {
      echecs++
    }
  }
  return { echecs }
}

/**
 * Ce que le lien d'un garant porte de plus que l'invitation a deposer
 * (migration 0115) : la demande qui l'attend dans cette candidature, ou
 * l'accord qu'il a deja donne pour elle. Une demande en attente passe avant :
 * c'est elle qui a fait repartir le lien.
 */
async function motsDuLienGarant(
  db: Pick<SupabaseClient, 'rpc'>,
  dossierId: string,
): Promise<{ presentation: string | null; presentee: string | null }> {
  const presentation = await demandeDePresentation(db, dossierId, true)
  return {
    presentation,
    presentee: presentation ? null : await presentationRecue(db, dossierId),
  }
}

/**
 * L'agence de la demande de presentation qui attend le garant de ce dossier
 * (migration 0115), ou `null`. `aLaSource` dit de quel cote on la lit : le
 * lien de la candidature d'origine porte la demande, la relance de depot de
 * la nouvelle candidature la rappelle.
 *
 * Une lecture d'appoint : une panne, ou une base qui ne connait pas encore la
 * fonction, et le courriel part avec ses mots habituels.
 */
export async function demandeDePresentation(
  db: Pick<SupabaseClient, 'rpc'>,
  dossierId: string,
  aLaSource: boolean,
): Promise<string | null> {
  try {
    const { data, error } = await db.rpc('demande_de_presentation', {
      le_dossier: dossierId,
      a_la_source: aLaSource,
    })
    if (error) {
      if (error.code !== 'PGRST202') console.error('[courriel] demande de presentation illisible')
      return null
    }
    return typeof data === 'string' && data.length > 0 && data.length <= 120 ? data : null
  } catch {
    console.error('[courriel] demande de presentation illisible')
    return null
  }
}

/**
 * L'agence a qui le garant de ce dossier a accepte de presenter le sien
 * (migration 0115), ou `null`. Le lien de la nouvelle candidature part alors
 * sans l'inviter a deposer des pieces qui viennent d'y etre copiees.
 *
 * Meme lecture d'appoint que la precedente : sans elle, les mots habituels.
 */
export async function presentationRecue(
  db: Pick<SupabaseClient, 'rpc'>,
  dossierId: string,
): Promise<string | null> {
  try {
    const { data, error } = await db.rpc('presentation_recue', { le_dossier: dossierId })
    if (error) {
      if (error.code !== 'PGRST202') console.error('[courriel] presentation recue illisible')
      return null
    }
    return typeof data === 'string' && data.length > 0 && data.length <= 120 ? data : null
  } catch {
    console.error('[courriel] presentation recue illisible')
    return null
  }
}

/** L'intention est deja durable. Une panne ici ne reclame pas un nouveau dossier. */
export async function reprendreLivraisonLiens(dossierId: string): Promise<void> {
  try {
    const budget = AbortSignal.timeout(10_000)
    const resultat = await livrerLiens(await clientServeur(budget), dossierId, budget, false)
    if (resultat.echecs) console.error('[courriel] liens en attente de reprise')
  } catch {
    console.error('[courriel] liens en attente de reprise')
  }
}
