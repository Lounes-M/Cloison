'use server'

import { langueAction } from '@/lib/langue-espace'
import { traducteur } from '@/lib/messages'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { clientServeur } from '@/lib/acces/serveur'
import { notifierDemandeActivation } from '@/lib/courriels/activation'
import { surUneLigne } from '@/lib/validation/ligne'
import { contexteAgence } from './contexte'
import { controlerSiren } from './controle-siren'

/**
 * Demander l'activation de son agence.
 *
 * L'administrateur declare SIREN et carte professionnelle, et date sa demande.
 * Les trois colonnes lui sont accordees par la 0002 et la 0014, sous la
 * politique « Un admin decrit son agence » : un membre qui essaierait
 * obtiendrait zero ligne, et ce n'est pas ce code qui le lui dirait.
 *
 * L'ordre est celui de `enregistrement.ts` : on ecrit d'abord, on notifie
 * ensuite. Un courriel perdu ne doit pas transformer une demande bien
 * enregistree en erreur affichee.
 */

export type EtatActivation =
  | { statut: 'inactif' }
  | { statut: 'demandee' }
  | { statut: 'erreur'; message: string; valeurs?: { siren?: string; cartePro?: string } }

const schema = z.object({
  siren: z
    .string()
    .transform((valeur) => valeur.replace(/\s/g, ''))
    .pipe(z.string().regex(/^\d{9}$/, 'Le SIREN fait neuf chiffres.')),
  // Sur une ligne : le numero est recopie dans le courriel d'activation.
  cartePro: z
    .string()
    .transform(surUneLigne)
    .pipe(
      z
        .string()
        .min(4, 'Le numéro de carte professionnelle est trop court.')
        .max(60, 'Le numéro de carte professionnelle est trop long.'),
    ),
})

export async function demanderLActivation(
  _precedent: EtatActivation,
  donnees: FormData,
): Promise<EtatActivation> {
  const langue = await langueAction(donnees)
  const dire = traducteur(langue)
  const valeurs = {
    siren: String(donnees.get('siren') ?? ''),
    cartePro: String(donnees.get('cartePro') ?? ''),
  }
  const analyse = schema.safeParse(valeurs)
  if (!analyse.success) {
    return {
      statut: 'erreur',
      message: dire(analyse.error.issues[0]?.message ?? 'Saisie invalide.'),
      valeurs,
    }
  }

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') return { statut: 'erreur', message: dire('Session expirée.') }
  const { supabase, agence, email } = contexte

  const { data, error } = await supabase
    .from('agences')
    .update({
      siren: analyse.data.siren,
      carte_pro: analyse.data.cartePro,
      activation_demandee_le: new Date().toISOString(),
    })
    .eq('id', agence.id)
    .select('id')

  if (error || !Array.isArray(data) || data.length === 0) {
    if (error) console.error('[activation] demande refusee')
    return {
      statut: 'erreur',
      message: dire('Seul un administrateur de l’agence peut demander l’activation.'),
      valeurs,
    }
  }

  // Ce que l'agence a essaye sur sa demonstration : c'est ce qui fait d'une
  // demande un prospect qualifie. Lu avec ses droits, donc sur ses dossiers.
  const { data: journal } = await supabase
    .from('journal_acces')
    .select('action')
    .eq('acteur', 'agence')

  const compte = (action: string) =>
    (journal ?? []).filter((ligne) => ligne.action === action).length

  // Aide a la decision de l'exploitant : jamais une erreur, jamais un refus,
  // et rien n'en revient a l'agence.
  const controleSiren = await controlerSiren(analyse.data.siren, agence.nom)

  await notifierDemandeActivation({
    agenceId: agence.id,
    nom: agence.nom,
    domaine: agence.domaine,
    adresseIndependante: agence.adresseIndependante,
    autresAgencesDuSiren: await autresAgencesDuSiren(agence.id),
    siren: analyse.data.siren,
    cartePro: analyse.data.cartePro,
    demandeePar: email,
    controleSiren,
    essais: {
      consultations: compte('dossier_consulte'),
      piecesOuvertes: compte('piece_ouverte'),
      dossiersPris: compte('dossier_transmis'),
    },
  })

  revalidatePath('/espace')
  return { statut: 'demandee' }
}

/**
 * Combien d'autres agences declarent deja ce SIREN.
 *
 * Lu par le serveur et jamais par l'agence : la reponse dirait a n'importe quel
 * compte si une entreprise donnee est cliente. `null` quand la lecture echoue :
 * le courriel le signale au lieu de laisser croire que le numero est libre.
 */
async function autresAgencesDuSiren(agenceId: string): Promise<number | null> {
  try {
    const { data, error } = await (
      await clientServeur()
    ).rpc('autres_agences_du_siren', { l_agence: agenceId })
    return !error && typeof data === 'number' && Number.isInteger(data) && data >= 0 ? data : null
  } catch {
    return null
  }
}
