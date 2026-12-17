'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { ouvrirDossierAvecLien } from '@/lib/acces/session'
import { colocation as texteFr } from '@/lib/content/colocation'
import { colocation as texteEn } from '@/lib/content/en/colocation'
import { reprendreLivraisonLiens } from '@/lib/courriels/livraison-liens'
import { choisir, versLangue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { reglerLangueDossier } from '@/lib/langue-preferee'
import { lireAdresses } from './colocation'
import { contexteAgence } from './contexte'
import { lireDeparts, partDuRemplacant } from './departs'

/**
 * Le depart d'un colocataire d'une colocation signee, et l'arrivee de son
 * remplacant (migration 0113).
 *
 * La base decide de tout : le dossier signe d'un colocataire de l'agence, ses
 * actes lisibles, les dates possibles, un seul conge en vigueur, la place que
 * laisse le sortant. Ces actions relaient, et disent pourquoi quand c'est
 * refuse.
 */

export type EtatDepart =
  | { statut: 'inactif' }
  | { statut: 'succes'; message: string }
  | { statut: 'erreur'; message: string }

const saisie = z.object({
  colocation: z.uuid(),
  dossier: z.uuid(),
  nature: z.enum(['conge', 'remplacement']),
  jour: z.iso.date(),
})

function rafraichir(colocation: string, dossier: string) {
  revalidatePath(`/espace/colocations/${colocation}`)
  revalidatePath(`/espace/dossiers/${dossier}`)
  revalidatePath('/espace/cautionnements')
  revalidatePath('/espace')
}

/**
 * L'agence note la date d'effet du conge d'un colocataire, ou le jour ou son
 * remplacant figure au bail. L'evenement est porte par chacun des actes du
 * colocataire, ou par aucun.
 */
export async function noterDepart(_p: EtatDepart, form: FormData): Promise<EtatDepart> {
  const t = choisir(await langueEspace(), texteFr, texteEn).departs
  const lu = saisie.safeParse(Object.fromEntries(form))
  if (!lu.success) {
    // Une date vide ou mal ecrite se dit comme une date refusee.
    const nature = form.get('nature')
    return {
      statut: 'erreur',
      message:
        nature === 'conge' ? t.conge.refus : nature === 'remplacement' ? t.arrivee.refus : t.erreur,
    }
  }
  const { colocation, dossier, nature, jour } = lu.data
  const mots = nature === 'conge' ? t.conge : t.arrivee
  // Hors du `try` : une session a renouveler redirige, et ne se rattrape pas.
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee')
    return { statut: 'erreur', message: t.erreur }
  try {
    const r = await c.supabase.rpc('noter_evenement_colocataire', {
      le_dossier: dossier,
      la_nature: nature,
      le_jour: jour,
    })
    if (r.error) return { statut: 'erreur', message: t.erreur }
    if (typeof r.data !== 'number' || r.data < 1) {
      // Refuse : ce qui est deja note se dit a part, parce qu'il se corrige
      // autrement qu'une date impossible.
      const lecture = await lireDeparts(c.supabase, colocation)
      const membre =
        lecture.etat === 'lu'
          ? lecture.departs.membres.find((m) => m.dossier === dossier)
          : undefined
      const deja = membre
        ? (nature === 'conge' ? membre.conge_le : membre.remplace_le) !== null
        : false
      return { statut: 'erreur', message: deja ? t.doublon : mots.refus }
    }
    rafraichir(colocation, dossier)
    return { statut: 'succes', message: mots.succes }
  } catch {
    return { statut: 'erreur', message: t.erreur }
  }
}

/**
 * L'agence annule ce qu'elle avait note : l'arrivee du remplacant seule, ou
 * le conge avec elle. Les saisies restent en base, marquees annulees.
 */
export async function annulerDepart(_p: EtatDepart, form: FormData): Promise<EtatDepart> {
  const t = choisir(await langueEspace(), texteFr, texteEn).departs
  const lu = saisie.omit({ jour: true }).safeParse(Object.fromEntries(form))
  if (!lu.success) return { statut: 'erreur', message: t.erreur }
  const { colocation, dossier, nature } = lu.data
  const c = await contexteAgence()
  if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee')
    return { statut: 'erreur', message: t.erreur }
  try {
    const r = await c.supabase.rpc('annuler_evenement_colocataire', {
      le_dossier: dossier,
      la_nature: nature,
    })
    if (r.error) return { statut: 'erreur', message: t.erreur }
    if (typeof r.data !== 'number' || r.data < 1) {
      // Un conge ne s'annule plus tant qu'un dossier ouvert a sa suite vit.
      if (nature === 'conge') {
        const lecture = await lireDeparts(c.supabase, colocation)
        const membre =
          lecture.etat === 'lu'
            ? lecture.departs.membres.find((m) => m.dossier === dossier)
            : undefined
        if (membre && membre.conge_le !== null && membre.remplacants.length > 0)
          return { statut: 'erreur', message: t.conge.fige }
      }
      return { statut: 'erreur', message: t.erreur }
    }
    rafraichir(colocation, dossier)
    return { statut: 'succes', message: nature === 'conge' ? t.conge.annule : t.arrivee.annule }
  } catch {
    return { statut: 'erreur', message: t.erreur }
  }
}

export type EtatRemplacant =
  | { statut: 'inactif' }
  // `rattache` faux : le dossier est ouvert, mais il n'a pas pu entrer dans la
  // colocation. Il reste un dossier seul, que l'agence voit dans sa liste.
  | { statut: 'ouvert'; dossier: string; rattache: boolean }
  | { statut: 'erreur'; message: string; courriel?: string }

/**
 * L'agence ouvre le dossier du remplacant d'un colocataire sorti.
 *
 * Le dossier s'ouvre par le meme chemin qu'un dossier seul, puis entre dans la
 * colocation signee par `rattacher_remplacant`, seule porte que la base y
 * laisse. Tout ce qui peut se refuser sans rien ouvrir l'est d'abord : un
 * dossier ouvert puis refuse par la colocation resterait un dossier isole,
 * avec un lien que le locataire attend.
 */
export async function ouvrirRemplacant(
  _p: EtatRemplacant,
  form: FormData,
): Promise<EtatRemplacant> {
  const langue = await langueEspace()
  const t = choisir(langue, texteFr, texteEn)
  const r = t.departs.remplacant
  const courriel = String(form.get('courriel') ?? '')
  const refuser = (message: string): EtatRemplacant => ({ statut: 'erreur', message, courriel })

  const ids = z
    .object({ colocation: z.uuid(), sortant: z.uuid() })
    .safeParse({ colocation: form.get('colocation'), sortant: form.get('sortant') })
  if (!ids.success) return refuser(r.impossible)
  const { colocation, sortant } = ids.data
  const lues = lireAdresses(courriel, 1)
  if (!lues.ok || lues.adresses.length !== 1) return refuser(r.adresse)
  const adresse = lues.adresses[0]!

  const c = await contexteAgence()
  if (c.etat !== 'rattache') return refuser(t.erreurs.session)
  if (c.agence.statut !== 'verifiee') return refuser(t.erreurs.nonVerifiee)
  const { supabase } = c

  // Lus avec les droits de l'agence : la colocation d'une autre n'existe pas.
  const [lecture, { data: k }, { data: membres, error }] = await Promise.all([
    lireDeparts(supabase, colocation),
    supabase.from('colocations').select('id, etendue').eq('id', colocation).maybeSingle(),
    supabase
      .from('dossiers')
      .select(
        'id, email_locataire, email_garant, statut, expire_le, loyer_cents, colocataires_garantis',
      )
      .eq('colocation_id', colocation)
      .limit(200),
  ])
  const depart =
    lecture.etat === 'lu' ? lecture.departs.membres.find((m) => m.dossier === sortant) : undefined
  if (!k || error || !depart || depart.conge_le === null || depart.places < 1)
    return refuser(r.impossible)
  // La regle du declencheur (0092) : deux colocataires distincts, et aucun
  // n'est le garant d'un autre.
  const presents = (membres ?? []).filter(
    (m) =>
      !['refuse', 'expire'].includes(String(m.statut)) &&
      Date.parse(String(m.expire_le)) > Date.now(),
  )
  if (presents.some((m) => m.email_locataire === adresse || m.email_garant === adresse))
    return refuser(t.erreurs.dejaPresente)

  // En engagement sur la part, le remplacant reprend la part du sortant : une
  // proposition, que l'agence corrige sur la fiche du dossier.
  const duSortant = (membres ?? []).find((m) => m.id === sortant)
  const part =
    k.etendue === 'part' && duSortant
      ? partDuRemplacant(
          duSortant.loyer_cents == null ? null : Number(duSortant.loyer_cents),
          Number(duSortant.colocataires_garantis) || 1,
        )
      : null

  let ouvert: Awaited<ReturnType<typeof ouvrirDossierAvecLien>> = null
  try {
    ouvert = await ouvrirDossierAvecLien(adresse, supabase)
  } catch {
    console.error('[agence] ouverture du remplacant impossible')
  }
  if (!ouvert) return refuser(r.echec)

  let rattache = false
  try {
    const entree = await supabase.rpc('rattacher_remplacant', {
      le_dossier: ouvert.dossierId,
      le_sortant: sortant,
      le_loyer: part,
    })
    rattache = !entree.error && entree.data === true
  } catch {
    rattache = false
  }
  // Le dossier existe et son locataire recevra son lien : il reste un dossier
  // seul, que l'agence voit dans sa liste.
  if (!rattache) console.error('[agence] dossier ouvert hors colocation')

  // Ni l'une ni l'autre ne leve : une langue non rangee ou un lien a reprendre
  // ne defont pas le dossier.
  await reglerLangueDossier(
    ouvert.dossierId,
    'locataire',
    versLangue(form.get('langueLocataire') ?? langue),
  )
  await reprendreLivraisonLiens(ouvert.dossierId)

  revalidatePath('/espace')
  revalidatePath(`/espace/colocations/${colocation}`)
  revalidatePath(`/espace/dossiers/${sortant}`)
  return { statut: 'ouvert', dossier: ouvert.dossierId, rattache }
}
