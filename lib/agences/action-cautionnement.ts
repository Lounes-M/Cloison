'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { chercherRegistre, FILTRES, type Cautionnement } from './cautionnements'
import { contexteAgence } from './contexte'

export type EtatEvenement =
  | { statut: 'inactif' }
  | { statut: 'succes'; message: string }
  | { statut: 'erreur'; message: string }

const saisie = z.discriminatedUnion('nature', [
  z.object({
    acte: z.uuid(),
    nature: z.literal('resiliation'),
    effet: z.iso.date(),
    recu: z.iso.date(),
  }),
  z.object({ acte: z.uuid(), nature: z.literal('fin_bail'), effet: z.iso.date() }),
])

function rafraichir(acte: string) {
  revalidatePath(`/espace/actes/${acte}`)
  revalidatePath('/espace/cautionnements')
  revalidatePath('/espace')
}

/**
 * L'agence note une resiliation recue du garant, ou la fin du bail (0111).
 *
 * La base decide : l'agence de l'acte, les dates possibles, un seul evenement
 * en vigueur par nature. L'action relaie, et dit pourquoi quand c'est refuse.
 */
export async function noterEvenement(_p: EtatEvenement, form: FormData): Promise<EtatEvenement> {
  const t = choisir(await langueEspace(), tFr, tEn).acte.noter
  const lu = saisie.safeParse(Object.fromEntries(form))
  if (!lu.success) return { statut: 'erreur', message: t.refus }
  // Hors du `try` : une session a renouveler redirige, et ne se rattrape pas.
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee')
    return { statut: 'erreur', message: t.erreur }
  try {
    const r = await c.supabase.rpc('noter_evenement_cautionnement', {
      le_id: lu.data.acte,
      la_nature: lu.data.nature,
      l_effet: lu.data.effet,
      la_reception: lu.data.nature === 'resiliation' ? lu.data.recu : null,
    })
    if (r.error) return { statut: 'erreur', message: t.erreur }
    if (typeof r.data !== 'string') {
      // Refuse : un evenement de meme nature deja note se dit a part, parce
      // qu'il se corrige autrement que des dates impossibles.
      const ligne = await c.supabase.rpc('cautionnement_de_l_acte', { le_id: lu.data.acte })
      const deja = z
        .object({ evenements: z.array(z.object({ nature: z.string() })) })
        .safeParse(ligne.data)
      const doublon =
        !ligne.error &&
        deja.success &&
        deja.data.evenements.some((e) => e.nature === lu.data.nature)
      return { statut: 'erreur', message: doublon ? t.doublon : t.refus }
    }
    rafraichir(lu.data.acte)
    return { statut: 'succes', message: t.succes }
  } catch {
    return { statut: 'erreur', message: t.erreur }
  }
}

/** L'agence annule ce qu'elle avait note. La saisie reste en base, marquee annulee. */
export async function annulerEvenement(_p: EtatEvenement, form: FormData): Promise<EtatEvenement> {
  const t = choisir(await langueEspace(), tFr, tEn).acte
  const lu = z.object({ acte: z.uuid(), evenement: z.uuid() }).safeParse(Object.fromEntries(form))
  if (!lu.success) return { statut: 'erreur', message: t.noter.erreur }
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee')
    return { statut: 'erreur', message: t.noter.erreur }
  try {
    const r = await c.supabase.rpc('annuler_evenement_cautionnement', {
      l_evenement: lu.data.evenement,
    })
    if (r.error || r.data !== true) return { statut: 'erreur', message: t.noter.erreur }
    rafraichir(lu.data.acte)
    return { statut: 'succes', message: t.annule }
  } catch {
    return { statut: 'erreur', message: t.noter.erreur }
  }
}

export type EtatRecherche =
  | { statut: 'inactif' }
  | { statut: 'erreur'; message: string }
  | {
      statut: 'trouve'
      recherche: string
      lignes: Cautionnement[]
      total: number
      complet: boolean
    }

const recherche = z.object({ filtre: z.enum(FILTRES), q: z.string().trim().min(2).max(80) })

/**
 * Cherche un nom ou une adresse dans le registre (0111).
 *
 * Une action, pas un parametre d'adresse : le nom d'un garant ou d'un
 * locataire, chiffre en base, n'a pas a s'ecrire dans l'adresse de la page ni
 * dans les journaux d'acces. Les droits restent ceux de la lecture du
 * registre : la base ne rend que les actes de l'agence.
 */
export async function chercherCautionnements(
  _p: EtatRecherche,
  form: FormData,
): Promise<EtatRecherche> {
  const t = choisir(await langueEspace(), tFr, tEn)
  const lu = recherche.safeParse(Object.fromEntries(form))
  if (!lu.success) return { statut: 'erreur', message: t.recherche.court }
  const c = await contexteAgence()
  if (c.etat !== 'rattache') return { statut: 'erreur', message: t.recherche.erreur }
  try {
    const r = await chercherRegistre(
      c.supabase,
      lu.data.filtre,
      lu.data.q,
      AbortSignal.timeout(25000),
    )
    if (r.etat === 'absent') return { statut: 'erreur', message: t.indisponible }
    return {
      statut: 'trouve',
      recherche: lu.data.q,
      lignes: r.lignes,
      total: r.total,
      complet: r.complet,
    }
  } catch {
    return { statut: 'erreur', message: t.recherche.erreur }
  }
}
