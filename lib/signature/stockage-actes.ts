import 'server-only'
import { SignJWT } from 'jose'
import { createClient } from '@supabase/supabase-js'
import { instantEmission } from '@/lib/acces/emission-jwt'
import { env } from '@/lib/env'
import { fetchBorne } from '@/lib/http/fetch-borne'
import { z } from 'zod'
import { referenceFichierActe, type FichierActe } from './archive-format'
import { referenceMorceauBail, type MorceauBail } from './bail-format'

export async function stockageActe(reference: FichierActe, signal: AbortSignal) {
  const f = referenceFichierActe.parse(reference)
  return stockageChiffre({ fichier_signature: f.id }, `${f.acte_id}/${f.id}`, f.taille, signal)
}

/** Un morceau de bail (0107) : meme bucket, meme prefixe d'acte, son propre claim. */
export async function stockageMorceauBail(acte: string, morceau: MorceauBail, signal: AbortSignal) {
  const m = referenceMorceauBail.parse(morceau)
  return stockageChiffre(
    { morceau_bail: m.id },
    `${z.uuid().parse(acte)}/${m.id}`,
    m.taille,
    signal,
  )
}

/**
 * L'acces a un seul objet chiffre du bucket `actes`.
 *
 * Le jeton ne vit que cinq minutes et ne designe qu'un objet : la politique de
 * stockage compare son claim au chemin demande. Il ne donne aucune cle.
 */
async function stockageChiffre(
  designation: { fichier_signature: string } | { morceau_bail: string },
  chemin: string,
  taille: number,
  signal: AbortSignal,
) {
  const jeton = await new SignJWT({ role: 'archive_signature', ...designation })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(instantEmission())
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(env.supabaseJwtSecret))
  const client = createClient(env.supabaseUrl, env.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { Authorization: `Bearer ${jeton}` },
      fetch: (input: RequestInfo | URL, options?: RequestInit) =>
        fetchBorne(input, options, signal),
    },
  })
  return {
    async deposer(chiffre: Buffer) {
      if (chiffre.length !== taille + 16) throw new Error('Archive invalide')
      const { error } = await client.storage
        .from('actes')
        .upload(chemin, chiffre, { upsert: false, contentType: 'application/octet-stream' })
      // Une reponse perdue ou une collision ne devient jamais un ecrasement.
      return !error
    },
    async lire() {
      signal.throwIfAborted()
      const reponse = await fetchBorne(
        `${env.supabaseUrl}/storage/v1/object/authenticated/actes/${chemin}`,
        {
          headers: { apikey: env.supabasePublishableKey, Authorization: `Bearer ${jeton}` },
          redirect: 'error',
          cache: 'no-store',
        },
        signal,
      )
      const attendu = taille + 16
      if (!reponse.ok || !reponse.body) {
        await reponse.body?.cancel()
        throw new Error('Archive indisponible')
      }
      const lecteur = reponse.body.getReader()
      const resultat = Buffer.alloc(attendu)
      let lus = 0
      try {
        while (true) {
          signal.throwIfAborted()
          const { done, value } = await lecteur.read()
          if (done) break
          if (lus + value.length > attendu) throw new Error('Archive invalide')
          resultat.set(value, lus)
          lus += value.length
        }
        if (lus !== attendu) throw new Error('Archive invalide')
        return resultat
      } catch (erreur) {
        resultat.fill(0)
        throw erreur
      } finally {
        await lecteur.cancel().catch(() => undefined)
        lecteur.releaseLock()
      }
    },
  }
}
