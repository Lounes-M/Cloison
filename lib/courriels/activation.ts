import 'server-only'

import { envoyer } from './envoi'

import { type ControleSiren, lignesControleSiren } from '@/lib/agences/controle-siren'
import { env } from '@/lib/env'
import { site } from '@/lib/site'
import { surUneLigne } from '@/lib/validation/ligne'

/**
 * Le courriel qui t'annonce une demande d'activation.
 *
 * Il porte ce qu'il faut pour decider sans ouvrir le tableau de bord : qui,
 * quel domaine, quel SIREN, quelle carte, et ce que l'agence a essaye sur sa
 * demonstration. Il porte le lien de la fiche dans la console d'exploitation,
 * ou l'activation se decide et se journalise, et garde la ligne SQL a coller
 * pour le jour ou la console ne repond pas.
 *
 * Le controle du SIREN sur l'annuaire y figure quand il a ete fait : il aide a
 * decider, il ne decide pas, et son absence ne retient pas le courriel.
 *
 * Deux instructions dans le SQL, et pas une : le declencheur de la 0002 remet
 * en decouverte toute agence dont le SIREN change. Ici il ne change pas, mais
 * l'habitude vaut d'etre prise la ou on lit.
 */

export type DemandeActivation = {
  agenceId: string
  nom: string
  domaine: string
  siren: string
  cartePro: string
  demandeePar: string
  essais: { consultations: number; piecesOuvertes: number; dossiersPris: number }
  controleSiren?: ControleSiren
}

export async function notifierDemandeActivation(demande: DemandeActivation): Promise<boolean> {
  // Saisis par l'agence, au-dessus d'une ligne SQL a coller : une ligne chacun.
  const nom = surUneLigne(demande.nom)
  const sujet = `Activation demandee : ${nom} (${surUneLigne(demande.domaine)})`

  const corps = [
    `Agence     : ${nom}`,
    `Domaine    : ${surUneLigne(demande.domaine)}`,
    `SIREN      : ${surUneLigne(demande.siren)}`,
    `Carte pro  : ${surUneLigne(demande.cartePro)}`,
    `Demandeur  : ${surUneLigne(demande.demandeePar)}`,
    '',
    'Sur sa demonstration :',
    `  ${demande.essais.consultations} consultation(s) de dossier`,
    `  ${demande.essais.piecesOuvertes} piece(s) ouverte(s)`,
    `  ${demande.essais.dossiersPris} dossier(s) pris`,
    '',
    ...(demande.controleSiren ? [...lignesControleSiren(demande.controleSiren), ''] : []),
    'Verifier le SIREN : https://annuaire-entreprises.data.gouv.fr/entreprise/' +
      encodeURIComponent(surUneLigne(demande.siren)),
    '',
    'Pour verifier et activer, dans la console d’exploitation :',
    '',
    `  ${site.url}/exploitation/agences/${encodeURIComponent(demande.agenceId)}`,
    '',
    'A defaut, dans l’editeur SQL Supabase :',
    '',
    `  update public.agences set statut = 'verifiee', verifiee_le = now()`,
    `   where id = '${demande.agenceId}';`,
    '',
    'Cloison',
  ].join('\n')

  try {
    return await envoyer(env.emailDestinataire, sujet, corps, undefined, demande.demandeePar)
  } catch {
    console.error('[activation] notification impossible')
    return false
  }
}
