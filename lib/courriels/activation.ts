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
 * Une agence independante n'a pas de domaine a elle : son adresse est celle
 * d'un fournisseur grand public, que n'importe qui peut ouvrir. Le courriel le
 * dit en tete, liste le controle renforce attendu, et la ligne SQL date ce
 * controle, sans quoi la base refuse la verification (0106).
 *
 * Deux instructions dans le SQL, et pas une : le declencheur de la 0002 remet
 * en decouverte toute agence dont le SIREN change. Ici il ne change pas, mais
 * l'habitude vaut d'etre prise la ou on lit.
 */

export type DemandeActivation = {
  agenceId: string
  nom: string
  domaine: string
  /** L'adresse grand public d'une agence independante (0106) ; absente pour une agence a domaine. */
  adresseIndependante?: string | null
  /** Combien d'autres agences declarent deja ce SIREN ; `null` si le compte n'a pas pu etre lu. */
  autresAgencesDuSiren?: number | null
  siren: string
  cartePro: string
  demandeePar: string
  essais: { consultations: number; piecesOuvertes: number; dossiersPris: number }
  controleSiren?: ControleSiren
}

/**
 * Ce que l'operateur doit avoir fait avant d'activer une agence independante.
 *
 * En tete du courriel, pas en bas : c'est la seule demande ou la ligne SQL ne
 * doit pas etre collee par habitude.
 */
function lignesIndependante(independante: boolean): string[] {
  if (!independante) return []
  return [
    '[!] AGENCE INDEPENDANTE : adresse grand public, le domaine ne prouve rien.',
    '    Controle renforce a faire AVANT d’activer :',
    '      1. le SIREN est en activite, immobilier, et son nom est celui de l’agence ;',
    '      2. la carte professionnelle existe au fichier des CCI, au nom de ce SIREN,',
    '         avec la mention « Gestion immobiliere » ;',
    '      3. rappeler l’agence a un numero trouve par soi-meme (fichier des CCI, site,',
    '         annuaire), jamais a un numero fourni dans la demande, et faire confirmer',
    '         que cette adresse est bien la sienne.',
    '    En cas de doute, ne pas activer.',
    '',
  ]
}

/** Un SIREN deja porte par une autre agence : usurpation possible, ou second etablissement. */
function lignesSirenPartage(autres: number | null | undefined): string[] {
  if (autres == null) {
    return autres === null
      ? ['[?] SIREN deja declare ailleurs : compte illisible, a verifier a la main.', '']
      : []
  }
  if (autres === 0) return []
  return [
    `[!] Ce SIREN est deja declare par ${autres} autre(s) agence(s) sur Cloison.`,
    '    Second etablissement legitime, ou usurpation : a eclaircir avant d’activer.',
    '',
  ]
}

export async function notifierDemandeActivation(demande: DemandeActivation): Promise<boolean> {
  // Saisis par l'agence, au-dessus d'une ligne SQL a coller : une ligne chacun.
  const nom = surUneLigne(demande.nom)
  const independante = Boolean(demande.adresseIndependante)
  const repere = independante
    ? `independante, ${surUneLigne(demande.adresseIndependante ?? '')}`
    : surUneLigne(demande.domaine)
  const sujet = `Activation demandee : ${nom} (${repere})`

  const corps = [
    ...lignesIndependante(independante),
    `Agence     : ${nom}`,
    independante
      ? `Adresse    : ${surUneLigne(demande.adresseIndependante ?? '')} (pas de domaine propre)`
      : `Domaine    : ${surUneLigne(demande.domaine)}`,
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
    ...lignesSirenPartage(demande.autresAgencesDuSiren),
    'Verifier le SIREN : https://annuaire-entreprises.data.gouv.fr/entreprise/' +
      encodeURIComponent(surUneLigne(demande.siren)),
    '',
    'Pour verifier et activer, dans la console d’exploitation :',
    '',
    `  ${site.url}/exploitation/agences/${encodeURIComponent(demande.agenceId)}`,
    '',
    'A defaut, dans l’editeur SQL Supabase :',
    '',
    independante
      ? `  update public.agences set statut = 'verifiee', verifiee_le = now(), controle_renforce_le = now()`
      : `  update public.agences set statut = 'verifiee', verifiee_le = now()`,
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
