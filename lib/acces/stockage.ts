import 'server-only'
import { SignJWT } from 'jose'
import { createClient } from '@supabase/supabase-js'
import { instantEmission } from '@/lib/acces/emission-jwt'
import { env } from '@/lib/env'
import { fetchBorne } from '@/lib/http/fetch-borne'
import { estUuidCanonique } from '@/lib/validation/uuid'
import type { Capacite } from './jeton'

/**
 * Le consentement sous lequel une piece est copiee : la copie volontaire,
 * piece par piece (0056), ou la presentation du dossier a une autre agence
 * (0115), que la base n'inscrit que sous un accord en cours du garant.
 */
export type VersionCopie = 'copie-v1' | 'presentation-v1'

/** Cette capacite de depot n'est jamais envoyee au navigateur. */
export type ProvenanceCopie = {
  source: Capacite
  piece: string
  empreinte: string
  version?: VersionCopie
}
export async function clientStockage(capacite: Capacite, copie?: ProvenanceCopie) {
  if (capacite.partie !== 'garant') throw new Error('Garant requis')
  if (
    copie &&
    (copie.source.partie !== 'garant' ||
      copie.source.dossierId === capacite.dossierId ||
      !estUuidCanonique(copie.source.dossierId) ||
      !estUuidCanonique(copie.source.jti) ||
      !estUuidCanonique(copie.piece) ||
      !/^[a-f0-9]{64}$/.test(copie.empreinte) ||
      !['copie-v1', 'presentation-v1', undefined].includes(copie.version))
  )
    throw new Error('Copie non autorisee')
  const jeton = await new SignJWT({
    ...(copie
      ? {
          copie_version: copie.version ?? 'copie-v1',
          copie_dossier: copie.source.dossierId,
          copie_jti: copie.source.jti,
          copie_piece: copie.piece,
          copie_empreinte: copie.empreinte,
        }
      : {}),
    role: 'depot_piece',
    dossier_id: capacite.dossierId,
    role_partie: 'garant',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(capacite.jti)
    .setIssuedAt(instantEmission())
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(env.supabaseJwtSecret))
  return createClient(env.supabaseUrl, env.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jeton}` }, fetch: fetchBorne },
  })
}
