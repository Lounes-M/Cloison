import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { candidature as candidatureFr } from '@/lib/content/candidature'
import { candidature as candidatureEn } from '@/lib/content/en/candidature'
import { euros as eurosEn } from '@/lib/content/en/tarifs'
import { euros as eurosFr } from '@/lib/content/tarifs'
import { choisir, type Langue } from '@/lib/i18n'
import { faitsDuLogement } from '@/lib/locataire/faits-logement'
import { adresseCandidature } from '@/lib/validation/candidature'
import type { Agence } from './contexte'
import type { DonneesFiche } from './fiche-visite'

/**
 * Le logement dont l'agence telecharge la fiche de visite ou le QR code.
 *
 * Lu avec les droits de l'agence : la politique de la table ne rend que ses
 * logements. Un logement archive ou sans lien ouvert n'a pas de fiche, et une
 * agence non verifiee non plus : son lien de candidature ne repond a personne.
 */
const logement = z.object({
  libelle: z.string().min(1).max(200),
  loyer_cents: z.coerce.number().int().positive().nullable(),
  archive: z.boolean(),
  code_candidature: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .nullable(),
  ville: z.string().max(200).nullish(),
  surface_m2: z.coerce.number().int().positive().nullish(),
  pieces: z.coerce.number().int().positive().nullish(),
  meuble: z.boolean().nullish(),
  disponible_le: z.iso.date().nullish(),
})

export type LogementFiche = Omit<z.infer<typeof logement>, 'archive' | 'code_candidature'> & {
  code: string
}

export type LectureFiche =
  { ok: true; logement: LogementFiche } | { ok: false; motif: 'absent' | 'panne' }

export async function lireLogementFiche(
  supabase: SupabaseClient,
  agence: Pick<Agence, 'statut'>,
  id: string,
): Promise<LectureFiche> {
  if (agence.statut !== 'verifiee') return { ok: false, motif: 'absent' }
  const { data, error } = await supabase
    .from('logements')
    .select(
      'libelle, loyer_cents, archive, code_candidature, ville, surface_m2, pieces, meuble, disponible_le',
    )
    .eq('id', id)
    .maybeSingle()
  if (error) return { ok: false, motif: 'panne' }
  if (!data) return { ok: false, motif: 'absent' }
  const lu = logement.safeParse(data)
  if (!lu.success) return { ok: false, motif: 'panne' }
  const { archive, code_candidature: code, ...reste } = lu.data
  if (archive || !code) return { ok: false, motif: 'absent' }
  return { ok: true, logement: { ...reste, code } }
}

/** Ce que la fiche montre : les faits de la page publique, plus le loyer quand il est renseigne. */
export function donneesDeLaFiche(
  l: LogementFiche,
  agence: string,
  langue: Langue,
  site: string,
  maintenant: Date,
): DonneesFiche {
  const t = choisir(langue, candidatureFr, candidatureEn)
  const euros = choisir(langue, eurosFr, eurosEn)
  return {
    agence,
    libelle: l.libelle,
    faits: [
      ...faitsDuLogement(l, langue, maintenant.getTime()),
      ...(l.loyer_cents == null ? [] : [{ terme: t.page.loyer, valeur: euros(l.loyer_cents) }]),
    ],
    adresseQr: adresseCandidature(site, l.code, { langue, origine: 'fiche' }),
    adresseLisible: adresseCandidature(site, l.code, { langue }).replace(/^https?:\/\//, ''),
  }
}

/** Un nom de fichier sans accent ni espace, a partir du libelle du logement. */
export function nomDeFichier(prefixe: string, libelle: string, extension: 'pdf' | 'png') {
  const suffixe = libelle
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
    .toLowerCase()
  return `${prefixe}${suffixe ? `-${suffixe}` : ''}.${extension}`
}
