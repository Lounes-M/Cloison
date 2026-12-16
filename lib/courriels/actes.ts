import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { actes as tFr } from '@/lib/content/courriels'
import { actes as tEn } from '@/lib/content/en/courriels'
import { gabaritCourriel as gabaritEn } from '@/lib/content/en/gabarit-courriel'
import { gabaritCourriel as gabaritFr } from '@/lib/content/gabarit-courriel'
import { choisir } from '@/lib/i18n'
import { languesCourriels } from '@/lib/langue-preferee'
import { adresseDuSite, envoyer } from './envoi'
import { composerCourriel } from './gabarit'

/**
 * Ce que le garant apprend de son acte par courriel (migration 0107).
 *
 * Quatre avis : le projet d'acte est pret a relire, le bail lui est remis
 * avant sa validation, apres elle, ou une fois l'acte signe. Aucun ne porte de
 * lien : le garant revient par celui qu'il tient deja, et le dernier avis dit
 * ou aller quand ce lien s'est eteint avec le dossier (migration 0108). La cle
 * de mise en file est stable par acte et par bail, donc une action rejouee ne
 * double rien, et la distribution revient a la maintenance, comme pour les
 * courriels de statut.
 */
export type AvisActe = keyof typeof tFr

export type AvisAuGarant = {
  acte: string
  dossier: string
  email: string
  nature: AvisActe
  /** Le bail remis, pour les trois avis qui en parlent. */
  bail?: string
  /** La reference du dossier, quand il existe encore. */
  reference?: string
}

/** Un avis par acte pour le projet, un par bail pour la remise. */
export function identifiantAvis(avis: Pick<AvisAuGarant, 'acte' | 'nature' | 'bail'>): string {
  const objet = avis.nature === 'pret' ? 'pret' : `bail:${avis.bail ?? ''}`
  const hex = createHash('sha256').update(`acte:${avis.acte}:${objet}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** Vrai quand l'avis est durablement en file. Ne leve jamais. */
export async function prevenirGarant(
  db: SupabaseClient,
  avis: AvisAuGarant,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    if (avis.nature !== 'pret' && !avis.bail) return false
    const langue = (await languesCourriels(db, avis.dossier, [avis.email]))(avis.email)
    const t = choisir(langue, tFr, tEn)[avis.nature]
    const corps = composerCourriel(
      {
        langue,
        espace: 'garant',
        sujet: t.sujet,
        paragraphes: [t.texte],
        ...(avis.reference
          ? {
              details: [
                {
                  libelle: choisir(langue, gabaritFr, gabaritEn).reference,
                  valeur: avis.reference,
                },
              ],
            }
          : {}),
      },
      adresseDuSite(),
    )
    return await envoyer(avis.email, t.sujet, corps, identifiantAvis(avis), undefined, true, {
      db,
      signal,
    })
  } catch {
    console.error('[courriel] avis d acte non programme')
    return false
  }
}
