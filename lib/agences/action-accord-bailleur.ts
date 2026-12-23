'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { clientServeur } from '@/lib/acces/serveur'
import { normaliserAdresseBailleur } from '@/lib/bailleur/adresse'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { ecrireAuBailleur } from '@/lib/courriels/accord-bailleur'
import { choisir, estLangue, type Langue } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { traducteur } from '@/lib/messages'
import { estUuidCanonique } from '@/lib/validation/uuid'

import { contexteAgence } from './contexte'

export type EtatEnvoiBailleur =
  | { statut: 'inactif' }
  | { statut: 'envoye'; adresse: string }
  | { statut: 'erreur'; message: string; champ?: 'adresse'; valeur?: string; langue?: Langue }

export type EtatRetraitBailleur =
  { statut: 'inactif' } | { statut: 'retire' } | { statut: 'erreur'; message: string }

/** Ce que `demander_accord_bailleur` rend : une reservation, un refus ou un plafond. */
const reservation = z.discriminatedUnion('issue', [
  z.strictObject({
    issue: z.literal('reserve'),
    id: z.string().refine(estUuidCanonique),
    expire_le: z.string().min(10).max(40),
    reference: z.string().min(1).max(40),
    agence: z.string().min(1).max(240),
    logement: z.string().max(120).nullable(),
  }),
  z.strictObject({ issue: z.literal('refus') }),
  z.strictObject({ issue: z.literal('plafond'), motif: z.enum(['ouverts', 'dossier', 'agence']) }),
])

/**
 * Envoyer au bailleur le lien vers la synthese (migration 0117).
 *
 * Deux temps, et deux identites. Le collaborateur reserve l'envoi sous la
 * sienne : la base verifie son agence, le dossier et les plafonds. Le serveur
 * emet ensuite le lien sous la sienne : c'est lui qui tire le jeton et ecrit
 * le courriel. Le collaborateur ne tient donc jamais le lien, et rien de ce
 * que cette action rend ne le contient.
 *
 * Les refus d'adresse sont ceux de la base : le domaine de l'agence est dit
 * ici d'abord, pour ne rien reserver inutilement, mais c'est elle qui refuse
 * l'adresse du locataire et celle du garant.
 */
export async function envoyerLienBailleur(
  _p: EtatEnvoiBailleur,
  donnees: FormData,
): Promise<EtatEnvoiBailleur> {
  const langue = await langueEspace()
  const dire = traducteur(langue)
  const texte = choisir(langue, texteFr, texteEn).agence
  const saisie = String(donnees.get('adresse') ?? '').slice(0, 300)
  const langueDuLien = donnees.get('langue')
  // Un refus rend au formulaire ce qui avait ete saisi et choisi.
  const echec = (message: string, champ?: 'adresse'): EtatEnvoiBailleur => ({
    statut: 'erreur',
    message,
    ...(champ ? { champ } : {}),
    valeur: saisie,
    ...(estLangue(langueDuLien) ? { langue: langueDuLien } : {}),
  })

  const id = String(donnees.get('dossier') ?? '')
  if (!estUuidCanonique(id) || !estLangue(langueDuLien)) return echec(texte.erreurs.echec)
  const adresse = normaliserAdresseBailleur(saisie)
  if (!adresse) return echec(texte.erreurs.adresse, 'adresse')

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return echec(dire('Session expirée.'))
  const { agence, email } = contexte
  if (
    agence.adresseIndependante
      ? adresse === agence.adresseIndependante
      : adresse.slice(adresse.lastIndexOf('@') + 1) === agence.domaine
  )
    return echec(texte.erreurs.interdite, 'adresse')
  // Le courriel promet au bailleur que sa reponse arrive au collaborateur.
  if (!email) return echec(texte.erreurs.echec)

  const { data, error } = await contexte.supabase.rpc('demander_accord_bailleur', {
    le_dossier: id,
    la_langue: langueDuLien,
  })
  const lue = error ? null : reservation.safeParse(data)
  if (!lue?.success) {
    console.error('[agence] reservation du lien bailleur impossible')
    return echec(texte.erreurs.echec)
  }
  if (lue.data.issue === 'refus') return echec(texte.erreurs.refus)
  if (lue.data.issue === 'plafond') return echec(texte.erreurs.plafonds[lue.data.motif]!)

  const issue = await ecrireAuBailleur(await clientServeur(), {
    accord: lue.data.id,
    adresse,
    langue: langueDuLien,
    agence: lue.data.agence,
    logement: lue.data.logement,
    reference: lue.data.reference,
    expireLe: lue.data.expire_le,
    repondreA: email,
  })
  if (issue === 'adresse') return echec(texte.erreurs.interdite, 'adresse')
  if (issue !== 'envoye') return echec(texte.erreurs.echec)

  revalidatePath(`/espace/dossiers/${id}`)
  return { statut: 'envoye', adresse }
}

/**
 * Retirer un lien : il ne s'ouvre plus, et son courriel ne part plus s'il
 * attendait encore. La base decide ; une reponse deja donnee reste au dossier.
 */
export async function retirerLienBailleur(
  _p: EtatRetraitBailleur,
  donnees: FormData,
): Promise<EtatRetraitBailleur> {
  const langue = await langueEspace()
  const dire = traducteur(langue)
  const texte = choisir(langue, texteFr, texteEn).agence

  const id = String(donnees.get('dossier') ?? '')
  const accord = String(donnees.get('accord') ?? '')
  if (!estUuidCanonique(id) || !estUuidCanonique(accord))
    return { statut: 'erreur', message: texte.erreurs.retrait }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }

  const { data, error } = await contexte.supabase.rpc('retirer_accord_bailleur', {
    l_accord: accord,
  })
  if (error || data !== true) {
    if (error) console.error('[agence] retrait du lien bailleur refuse')
    return { statut: 'erreur', message: texte.erreurs.retrait }
  }

  revalidatePath(`/espace/dossiers/${id}`)
  return { statut: 'retire' }
}
