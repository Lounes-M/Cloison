/**
 * Les donnees de la synthese du bailleur, et ce qui se lit d'elles.
 *
 * Deux mises en page s'en servent : le PDF que l'agence telecharge
 * (`synthese-bailleur`, 0090) et la page que le bailleur ouvre par son lien
 * (0117). Le schema, le regroupement des pieces, l'etat de l'acte et l'ecriture
 * des dates et des montants vivent ici pour que les deux disent la meme chose,
 * sans que la page charge de quoi dessiner un PDF.
 *
 * Le schema est strict a dessein : il n'a pas de champ pour un revenu, et une
 * cle en trop fait echouer la lecture plutot que de voyager jusqu'au lecteur.
 */
import { z } from 'zod'

import type { synthese as Fr } from '@/lib/content/synthese'
import { locale, type Langue, type Textes } from '@/lib/i18n'

const date = z.iso.datetime({ offset: true })
const ratio = z.coerce.number().min(0).max(999.99)

export const donneesSynthese = z.strictObject({
  reference: z.string().min(1).max(40),
  statut: z.enum(['complet', 'garant_insuffisant', 'transmis', 'signe']),
  demonstration: z.boolean(),
  locataire: z.string().max(240).nullable(),
  loyer_cents: z.number().int().positive().nullable(),
  logement: z.string().max(120).nullable(),
  agence: z.string().min(1).max(240),
  seuil: z.coerce.number().min(1).max(10),
  engagement: z
    .strictObject({
      garant: z.string().max(241).nullable(),
      couvre: z.enum(['loyer', 'loyer_charges']),
      plafond_cents: z.number().int().positive().nullable(),
      jusqu_au: z.iso.date().nullable(),
      solidaire: z.boolean(),
      mention_le: date.nullable(),
      ratio: ratio.nullable(),
      calcule_le: date.nullable(),
    })
    .nullable(),
  groupe: z
    .strictObject({ reference: z.string().min(1).max(40), ratio: ratio.nullable() })
    .nullable(),
  pieces: z
    .array(
      z.strictObject({
        type: z.string().min(1).max(60),
        documents: z.number().int().min(1).max(200),
        depose_le: date,
        examen: z.enum(['examine', 'a_revoir', 'a_examiner']).nullable(),
        examine_le: date.nullable(),
      }),
    )
    .max(400),
  acte: z
    .enum([
      'preparation',
      'a_valider',
      'valide',
      'document',
      'signataire',
      'activation',
      'en_cours',
      'archive',
      'incertain',
    ])
    .nullable(),
})

export type DonneesSynthese = z.infer<typeof donneesSynthese>

type EtatExamen = 'examine' | 'a_revoir' | 'a_examiner'

export type NatureExaminee = {
  type: string
  documents: number
  etat: EtatExamen
  examineLe: string | null
}

/**
 * Les pieces, regroupees par nature dans l'ordre de leur premier depot.
 *
 * Une nature n'est « examinee » que si chacune de ses pieces l'est : deux
 * bulletins lus sur trois ne font pas des bulletins examines. Une seule piece
 * a revoir l'emporte sur le reste, parce que c'est elle que le bailleur doit
 * connaitre.
 */
export function naturesExaminees(pieces: DonneesSynthese['pieces']): NatureExaminee[] {
  const groupes = new Map<string, NatureExaminee & { toutes: boolean }>()
  for (const p of pieces) {
    const g = groupes.get(p.type) ?? {
      type: p.type,
      documents: 0,
      etat: 'examine' as EtatExamen,
      examineLe: null,
      toutes: true,
    }
    g.documents += p.documents
    if (p.examen === 'a_revoir') g.etat = 'a_revoir'
    if (p.examen !== 'examine') g.toutes = false
    if (p.examen === 'examine' && p.examine_le && (!g.examineLe || p.examine_le > g.examineLe))
      g.examineLe = p.examine_le
    groupes.set(p.type, g)
  }
  return [...groupes.values()].map(({ toutes, ...g }) => {
    const etat: EtatExamen = g.etat === 'a_revoir' ? 'a_revoir' : toutes ? 'examine' : 'a_examiner'
    return { ...g, etat, examineLe: etat === 'examine' ? g.examineLe : null }
  })
}

/** L'etat de l'acte, ramene a ce qu'un bailleur a besoin d'en savoir. */
export function etatActe(
  d: Pick<DonneesSynthese, 'acte' | 'statut'>,
): keyof Textes<typeof Fr>['pdf']['actes'] {
  if (d.acte === 'archive') return 'archive'
  if (d.statut === 'signe') return 'signe'
  if (d.acte === null) return 'aucun'
  if (d.acte === 'en_cours' || d.acte === 'incertain') return d.acte
  return 'preparation'
}

/**
 * L'ecriture des dates, des nombres et des montants, la meme sur le papier et
 * a l'ecran.
 */
export function formatsSynthese(langue: Langue) {
  const jour = (iso: string | Date) =>
    new Date(iso).toLocaleDateString(locale(langue), {
      timeZone: 'Europe/Paris',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  // Une date sans heure ne change pas de jour avec le fuseau.
  const jourCivil = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale(langue), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  const nombre = (n: number) =>
    n.toLocaleString(locale(langue), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const euros = (cents: number) => {
    const montant = (cents / 100).toLocaleString(locale(langue), {
      minimumFractionDigits: cents % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
    return langue === 'en' ? `€${montant}` : `${montant} €`
  }
  return { jour, jourCivil, nombre, euros }
}
