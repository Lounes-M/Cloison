'use server'
import { traducteur } from '@/lib/messages'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { ouvrirDossierAvecLien } from '@/lib/acces/session'
import { reprendreLivraisonLiens } from '@/lib/courriels/livraison-liens'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { cautionnements as cautionnementsFr } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { dossier as dossierFr } from '@/lib/content/espace'
import { lireLoyer, messageLoyer } from '@/lib/garant/validation'
import { contexteAgence } from './contexte'
import { dossier as dossierEn } from '@/lib/content/en/espace'
import { choisir, versLangue } from '@/lib/i18n'
import { reglerLangueDossier } from '@/lib/langue-preferee'
import { langueAction, langueEspace } from '@/lib/langue-espace'

/**
 * Ce que l'agence fait a un dossier.
 *
 * Ouvrir, prendre, refuser, et regler son seuil. Chaque action emprunte un
 * droit que la base accorde deja a `authenticated` sur ses propres dossiers ;
 * aucune ne verifie elle-meme que le dossier est le sien. Si elle se trompait
 * de dossier, ce n'est pas ce code qui refuserait, c'est Postgres.
 *
 * La barriere de l'ADR 0002 est dans `ouvrir_dossier` (migration 0012). On la
 * repete ici pour rendre un message propre avant l'appel, pas pour proteger :
 * la protection est en base.
 */

export type EtatNouveauDossier =
  | { statut: 'inactif' }
  // `renouvellement` : le dossier renouvelle un cautionnement (0111), et son
  // lien avec l'acte precedent a ete note, ou n'a pas pu l'etre.
  | {
      statut: 'ouvert'
      email: string
      incomplet?: true
      renouvellement?: 'note' | 'perdu'
    }
  | { statut: 'erreur'; message: string; valeur?: string; loyer?: string }

const schemaLocataire = z.object({
  courriel: z
    .string()
    .trim()
    .toLowerCase()
    .min(5, "L'adresse du locataire est requise.")
    .max(180, 'Cette adresse est trop longue.')
    .pipe(z.email('Cette adresse ne ressemble pas à une adresse e-mail.')),
})

const OUVERTURE_IMPOSSIBLE = "Le dossier n'a pas pu être ouvert. Réessayez dans un instant."

const NON_VERIFIEE =
  "Votre agence n'est pas encore vérifiée : l'ouverture d'un dossier pour un vrai locataire attend la vérification."

export async function ouvrirUnDossier(
  _precedent: EtatNouveauDossier,
  donnees: FormData,
): Promise<EtatNouveauDossier> {
  const langue = await langueEspace()
  const dire = traducteur(langue)

  const saisie = String(donnees.get('courriel') ?? '')
  const analyse = schemaLocataire.safeParse({ courriel: saisie })
  if (!analyse.success) {
    return {
      statut: 'erreur',
      message: dire(analyse.error.issues[0]?.message ?? 'Adresse invalide.'),
      valeur: saisie,
    }
  }

  // Le loyer est facultatif a l'ouverture : vide, le locataire le saisira.
  const saisieLoyer = String(donnees.get('loyer') ?? '')
  const lu = lireLoyer(saisieLoyer)
  if (!lu.ok) {
    return {
      statut: 'erreur',
      message: messageLoyer(lu.motif, langue),
      valeur: saisie,
      loyer: saisieLoyer,
    }
  }
  const loyer = lu.cents

  const brutLogement = String(donnees.get('logement') ?? '')
  if (brutLogement !== '' && !estUuidCanonique(brutLogement)) {
    return { statut: 'erreur', message: dire(OUVERTURE_IMPOSSIBLE), valeur: saisie }
  }

  // Le dossier d'un renouvellement (0111) nomme l'acte qu'il renouvelle.
  const brutRenouvelle = String(donnees.get('renouvelle') ?? '')
  if (brutRenouvelle !== '' && !estUuidCanonique(brutRenouvelle)) {
    return { statut: 'erreur', message: dire(OUVERTURE_IMPOSSIBLE), valeur: saisie }
  }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }
  if (contexte.agence.statut !== 'verifiee') {
    return { statut: 'erreur', message: dire(NON_VERIFIEE), valeur: saisie }
  }

  // Avant d'ouvrir : l'acte doit etre un cautionnement de l'agence qui peut
  // encore se renouveler. Un dossier ouvert pour rien enverrait un lien au
  // locataire ; la base, elle, tranchera de nouveau en posant le lien.
  if (brutRenouvelle !== '') {
    const ligne = await contexte.supabase.rpc('cautionnement_de_l_acte', { le_id: brutRenouvelle })
    const lue = z
      .object({
        environnement: z.string(),
        duree: z.string(),
        renouvele_par: z.string().nullable(),
        dossier_renouvellement: z.string().nullable(),
      })
      .safeParse(ligne.data)
    if (
      ligne.error ||
      !lue.success ||
      lue.data.environnement !== 'production' ||
      lue.data.duree === 'indeterminee' ||
      lue.data.renouvele_par ||
      lue.data.dossier_renouvellement
    ) {
      return {
        statut: 'erreur',
        message: choisir(langue, cautionnementsFr, cautionnementsEn).renouvellement.impossible,
        valeur: saisie,
      }
    }
  }

  // Le logement se lit avec les droits de l'agence (0069) : celui d'une autre
  // n'existe pas, et rien ne s'ouvre.
  let logement: { id: string; loyer_cents: number | null } | null = null
  if (brutLogement !== '') {
    const { data } = await contexte.supabase
      .from('logements')
      .select('id, loyer_cents')
      .eq('id', brutLogement)
      .maybeSingle()
    if (!data) return { statut: 'erreur', message: dire(OUVERTURE_IMPOSSIBLE), valeur: saisie }
    logement = {
      id: String(data.id),
      loyer_cents: data.loyer_cents == null ? null : Number(data.loyer_cents),
    }
  }

  const { courriel } = analyse.data
  let complementPerdu = false
  let renouvellement: 'note' | 'perdu' | undefined

  try {
    // Avec le client de l'agence, et non le client anonyme : c'est ce qui
    // rattache le dossier a l'agence, dans `ouvrir_dossier`.
    const ouvert = await ouvrirDossierAvecLien(courriel, contexte.supabase)
    if (!ouvert) {
      return {
        statut: 'erreur',
        message: dire("Le dossier n'a pas pu être ouvert. Réessayez dans un instant."),
        valeur: saisie,
      }
    }

    // Le loyer saisi prime sur celui du logement.
    const complement: { loyer_cents?: number; logement_id?: string } = {}
    const loyerInitial = loyer ?? logement?.loyer_cents ?? null
    if (loyerInitial !== null) complement.loyer_cents = loyerInitial
    if (logement) complement.logement_id = logement.id
    if (Object.keys(complement).length > 0) {
      // Le dossier est ouvert : un complement refuse ne le defait pas, le
      // locataire pourra saisir son loyer lui-meme.
      const { error } = await contexte.supabase
        .from('dossiers')
        .update(complement)
        .eq('id', ouvert.dossierId)
      if (error) {
        console.error('[agence] complement d ouverture non enregistre')
        complementPerdu = true
      }
    }

    if (brutRenouvelle !== '') {
      // Le dossier est ouvert : un lien refuse ne le defait pas, l'agence
      // l'apprend et prepare le nouvel acte sans preremplissage.
      const lien = await contexte.supabase.rpc('designer_renouvellement', {
        le_dossier: ouvert.dossierId,
        l_acte: brutRenouvelle,
      })
      renouvellement = !lien.error && lien.data === true ? 'note' : 'perdu'
      if (renouvellement === 'perdu') console.error('[agence] renouvellement non note')
    }

    // La langue du locataire, choisie par l'agence : celle de son lien et de
    // son espace, qu'il pourra changer lui-meme.
    await reglerLangueDossier(
      ouvert.dossierId,
      'locataire',
      versLangue(donnees.get('langueLocataire') ?? langue),
    )
    await reprendreLivraisonLiens(ouvert.dossierId)
  } catch {
    console.error('[agence] ouverture impossible')
    return {
      statut: 'erreur',
      message: dire("Le dossier n'a pas pu être ouvert. Réessayez dans un instant."),
      valeur: saisie,
    }
  }

  revalidatePath('/espace')
  if (brutRenouvelle !== '') {
    revalidatePath(`/espace/actes/${brutRenouvelle}`)
    revalidatePath(`/espace/actes/${brutRenouvelle}/renouveler`)
    revalidatePath('/espace/cautionnements')
  }
  return {
    statut: 'ouvert',
    email: courriel,
    ...(complementPerdu ? { incomplet: true as const } : {}),
    ...(renouvellement ? { renouvellement } : {}),
  }
}

export type EtatDecision = { statut: 'inactif' } | { statut: 'erreur'; message: string }

type ClientAgence = Extract<
  Awaited<ReturnType<typeof contexteAgence>>,
  { etat: 'rattache' }
>['supabase']

/** Vrai quand un garant du groupe n'a pas ecrit sa mention ou declare son plafond. */
async function acteIncomplet(supabase: ClientAgence, id: string): Promise<boolean> {
  const { data: d } = await supabase
    .from('dossiers')
    .select('id, dossier_principal, demonstration')
    .eq('id', id)
    .maybeSingle()
  // Dossier illisible ou demonstration : la mise a jour qui suit tranche.
  if (!d || d.demonstration) return false
  const racine = String(d.dossier_principal ?? d.id)
  const { data: membres } = await supabase
    .from('dossiers')
    .select('id')
    .or(`id.eq.${racine},dossier_principal.eq.${racine}`)
  const ids = (membres ?? []).map((m) => String(m.id))
  if (ids.length === 0) return false
  const { data: engagements } = await supabase
    .from('engagements')
    .select('dossier_id, mention_saisie_le, montant_max_cents')
    .in('dossier_id', ids)
  return ids.some((membre) => {
    const e = (engagements ?? []).find((ligne) => String(ligne.dossier_id) === membre)
    return !e?.mention_saisie_le || !e.montant_max_cents
  })
}

/**
 * Prendre un dossier : le figer pour decider dessus.
 *
 * Seulement depuis `complet`. La condition est repetee dans le `where`, si
 * bien qu'une course avec un recalcul qui viendrait de le faire tomber ne
 * prend rien : zero ligne, pas de transmission.
 */
export async function prendreLeDossier(_p: EtatDecision, donnees: FormData): Promise<EtatDecision> {
  const langue = await langueAction(donnees)
  const dire = traducteur(langue)
  const id = String(donnees.get('dossier') ?? '')
  if (!estUuidCanonique(id)) return { statut: 'erreur', message: dire('Dossier inconnu.') }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }

  // Une fois le dossier pris, le garant n'ecrit plus rien : prendre sans
  // mention ni plafond est un choix que l'agence confirme, jamais un oubli.
  if (donnees.get('sansActe') !== 'on' && (await acteIncomplet(contexte.supabase, id))) {
    return {
      statut: 'erreur',
      message: choisir(langue, dossierFr, dossierEn).prendreSansActeRequis,
    }
  }

  const { data, error } = await contexte.supabase
    .from('dossiers')
    .update({ statut: 'transmis' })
    .eq('id', id)
    .eq('statut', 'complet')
    .select('id')

  if (error || !Array.isArray(data) || data.length === 0) {
    if (error) console.error('[agence] prise refusee')
    return {
      statut: 'erreur',
      message: dire("Ce dossier n'est pas complet, ou n'est plus le vôtre."),
    }
  }

  // La prise est un acces qui compte : elle fige ce que le garant a depose.
  const { error: journal } = await contexte.supabase.rpc('journaliser', {
    le_dossier: id,
    l_action: 'dossier_transmis',
    la_piece: null,
  })
  if (journal) console.error('[agence] prise non journalisee')

  // Le locataire apprend que l'agence decide ; le garant, que sa mention
  // l'attend. Ni l'un ni l'autre ne recoit de lien : ils ont le leur.
  await prevenirSiLeStatutAChange(contexte.supabase, id, 'complet')

  revalidatePath(`/espace/dossiers/${id}`)
  revalidatePath('/espace')
  return { statut: 'inactif' }
}

export async function refuserLeDossier(_p: EtatDecision, donnees: FormData): Promise<EtatDecision> {
  const langue = await langueAction(donnees)
  const dire = traducteur(langue)
  const id = String(donnees.get('dossier') ?? '')
  if (!estUuidCanonique(id)) return { statut: 'erreur', message: dire('Dossier inconnu.') }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }

  // Le refus est definitif et notifie : il ne part jamais d'un seul clic.
  if (donnees.get('confirme') !== 'on') {
    return {
      statut: 'erreur',
      message: choisir(langue, dossierFr, dossierEn).refuserConfirmationRequise,
    }
  }

  const { data, error } = await contexte.supabase
    .from('dossiers')
    .update({ statut: 'refuse' })
    .eq('id', id)
    .in('statut', ['complet', 'garant_insuffisant', 'transmis'])
    .select('id')

  if (error || !Array.isArray(data) || data.length === 0) {
    if (error) console.error('[agence] refus refuse')
    return {
      statut: 'erreur',
      message: dire('Ce dossier ne peut pas être refusé dans son état actuel.'),
    }
  }

  // Le refus se dit, sans son motif : c'est ce que l'ecran promet.
  await prevenirSiLeStatutAChange(contexte.supabase, id, null)

  revalidatePath(`/espace/dossiers/${id}`)
  revalidatePath('/espace')
  return { statut: 'inactif' }
}

export type EtatSeuil =
  | { statut: 'inactif' }
  | { statut: 'enregistre' }
  | { statut: 'erreur'; message: string; valeur?: string }

/**
 * Le seuil de l'agence.
 *
 * La decision de la tache 30 devient ici un curseur. Un administrateur
 * seulement : c'est la politique « Un admin decrit son agence » qui le dit,
 * et un membre qui essaierait obtiendrait zero ligne.
 */
export async function reglerLeSeuil(_p: EtatSeuil, donnees: FormData): Promise<EtatSeuil> {
  const langue = await langueAction(donnees)
  const dire = traducteur(langue)
  const saisie = String(donnees.get('seuil') ?? '')
    .trim()
    .replace(',', '.')
  const seuil = Number(saisie)

  if (!/^\d+(\.\d{1,2})?$/.test(saisie) || !(seuil >= 1 && seuil <= 10)) {
    return {
      statut: 'erreur',
      message: dire('Le seuil se lit entre 1 et 10, avec au plus deux décimales.'),
      valeur: saisie,
    }
  }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }

  const { data, error } = await contexte.supabase
    .from('agences')
    .update({ seuil_ratio: seuil })
    .eq('id', contexte.agence.id)
    .select('id')

  if (error || !Array.isArray(data) || data.length === 0) {
    if (error) console.error('[agence] seuil refuse')
    return {
      statut: 'erreur',
      message: dire('Seul un administrateur de l’agence peut modifier le seuil.'),
      valeur: saisie,
    }
  }

  revalidatePath('/espace')
  return { statut: 'enregistre' }
}
