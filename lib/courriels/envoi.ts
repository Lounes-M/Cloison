import 'server-only'

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { clientServeur } from '@/lib/acces/serveur'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'

import { distribuerCourriels } from './file'
import type { Corps } from './gabarit'

import { env } from '@/lib/env'

/**
 * Retourne vrai des que le courriel est durablement accepte en file.
 * Un courriel adresse a une personne porte ses deux versions, texte et HTML ;
 * un courriel interne, destine a l'exploitant, reste en texte seul.
 * Les notifications differees seront distribuees par la maintenance ; les
 * liens tentent aussi une livraison immediate apres leur sauvegarde.
 */
export async function envoyer(
  a: string | string[],
  sujet: string,
  texte: string | Corps,
  identifiant?: string,
  repondreA?: string,
  differer = false,
  // `lien` et `acces` choisissent la file atomique de leur intention : le lien
  // d'un dossier (0037), ou celui d'un acces durable a l'acte (0108).
  contexte?: { db: SupabaseClient; signal?: AbortSignal; lien?: boolean; acces?: boolean },
): Promise<boolean> {
  const destinataires = Array.isArray(a) ? a.filter(Boolean) : [a]
  if (destinataires.length === 0) return false
  try {
    const id = identifiant ?? randomUUID()
    contexte?.signal?.throwIfAborted()
    const db = contexte?.db ?? (await clientServeur())
    const contenu = {
      from: env.emailExpediteur,
      ...((repondreA ?? env.emailSupport) ? { replyTo: repondreA ?? env.emailSupport } : {}),
      to: destinataires,
      subject: sujet,
      ...(typeof texte === 'string' ? { text: texte } : { text: texte.text, html: texte.html }),
    }
    const atomique = contexte?.acces
      ? 'mettre_acces_acte_en_file'
      : contexte?.lien
        ? 'mettre_lien_en_file'
        : null
    const { data, error } = await db.rpc(atomique ?? 'mettre_courriel_en_file', {
      identifiant: id,
      chiffre: scellerMaitresse(Buffer.from(JSON.stringify(contenu))).toString('base64'),
    })
    if (error || (atomique && data !== true)) return false
    try {
      if (!differer) await distribuerCourriels(db, id, contexte?.signal)
    } catch {
      console.error('[courriel] reprise necessaire')
    }
    return true
  } catch {
    console.error('[courriel] mise en file impossible')
    return false
  }
}

/** L'adresse publique du site, normalisee par `next.config.ts`. */
export function adresseDuSite(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
}
