import 'server-only'

import { createHash } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { empreinteAdresse, masquerAdresse } from '@/lib/bailleur/adresse'
import { CHEMIN_BAILLEUR, empreinteJeton, tirerJetonBailleur } from '@/lib/bailleur/jeton'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { accordBailleur as textesFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as textesEn } from '@/lib/content/en/accord-bailleur'
import { gabaritCourriel as gabaritEn } from '@/lib/content/en/gabarit-courriel'
import { gabaritCourriel as gabaritFr } from '@/lib/content/gabarit-courriel'
import { env } from '@/lib/env'
import { choisir, locale, type Langue } from '@/lib/i18n'

import { adresseDuSite } from './envoi'
import { distribuerCourriels } from './file'
import { composerCourriel, type Corps } from './gabarit'

/**
 * Le courriel qui porte au bailleur le lien vers la synthese (migration 0117).
 *
 * C'est le serveur qui tire le jeton et l'ecrit dans ce courriel : l'agence ne
 * le voit jamais, ni a l'ecran ni dans une reponse. Le lien et le courriel
 * naissent dans la meme transaction (`emettre_accord_bailleur`) : pas de lien
 * que personne n'aurait recu, pas de courriel dont le lien ne menerait a rien.
 *
 * Le courriel ne dit rien du candidat : ni son nom, ni celui de son garant. Il
 * nomme l'agence, le logement tel qu'elle le designe, et la reference du
 * dossier. Tout le reste attend le geste du bailleur sur sa page.
 *
 * Le bailleur repond a l'agence, pas a Cloison : l'adresse de reponse est
 * celle du collaborateur qui a demande l'envoi.
 */

export type LienAEcrire = {
  /** La reservation que l'agence vient de faire. */
  accord: string
  /** L'adresse du bailleur, deja normalisee. */
  adresse: string
  langue: Langue
  agence: string
  logement: string | null
  reference: string
  expireLe: string
  /** L'adresse du collaborateur : le courriel promet que les reponses lui reviennent. */
  repondreA: string
}

export type IssueLien = 'envoye' | 'absente' | 'adresse' | 'echec'

const ISSUES = new Set<IssueLien>(['envoye', 'absente', 'adresse'])

/** Le courriel, pur : ce que le bailleur lira, et le lien qu'il porte. */
export function composerCourrielBailleur(
  v: Pick<LienAEcrire, 'langue' | 'agence' | 'logement' | 'reference' | 'expireLe'>,
  site: string,
  jeton: string,
): { sujet: string; corps: Corps } {
  const t = choisir(v.langue, textesFr, textesEn).courriel
  const gabarit = choisir(v.langue, gabaritFr, gabaritEn)
  const echeance = `${new Date(v.expireLe).toLocaleString(locale(v.langue), {
    timeZone: 'Europe/Paris',
    dateStyle: 'long',
    timeStyle: 'short',
  })} (${gabarit.heure})`
  const sujet = t.sujet(v.agence)
  const corps = composerCourriel(
    {
      langue: v.langue,
      espace: 'agence',
      sujet,
      titre: t.titre,
      paragraphes: [...t.paragraphes(v.agence, v.logement)],
      bouton: { url: `${site}${CHEMIN_BAILLEUR}/lien/${jeton}`, libelle: t.bouton },
      notes: [...t.notes(echeance)],
      details: [{ libelle: gabarit.reference, valeur: v.reference }],
      pourquoi: t.pourquoi(v.agence),
    },
    site,
  )
  return { sujet, corps }
}

/** Un identifiant stable par lien : la reprise d'un envoi ne le double pas. */
export function identifiantDuCourrielBailleur(accord: string): string {
  const hex = createHash('sha256').update(`accord-bailleur:${accord}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Tire le jeton, met le courriel en file et le fait partir. La base decide :
 * elle refuse l'adresse du locataire, du garant ou de l'agence, et une
 * reservation qui ne vaut plus. Ne leve jamais : une panne rend `echec`.
 */
export async function ecrireAuBailleur(db: SupabaseClient, v: LienAEcrire): Promise<IssueLien> {
  try {
    const jeton = tirerJetonBailleur()
    const { sujet, corps } = composerCourrielBailleur(v, adresseDuSite(), jeton)
    const contenu = {
      from: env.emailExpediteur,
      replyTo: v.repondreA,
      to: [v.adresse],
      subject: sujet,
      text: corps.text,
      html: corps.html,
    }
    const id = identifiantDuCourrielBailleur(v.accord)
    const { data, error } = await db.rpc('emettre_accord_bailleur', {
      l_accord: v.accord,
      l_empreinte: empreinteJeton(jeton),
      le_destinataire: masquerAdresse(v.adresse),
      l_adresse: empreinteAdresse(v.adresse),
      identifiant: id,
      chiffre: scellerMaitresse(Buffer.from(JSON.stringify(contenu))).toString('base64'),
    })
    if (error || !ISSUES.has(data as IssueLien)) {
      console.error('[bailleur] emission impossible')
      return 'echec'
    }
    if (data === 'envoye') {
      try {
        await distribuerCourriels(db, id)
      } catch {
        // Le courriel est en file : la maintenance le fera partir.
        console.error('[bailleur] reprise necessaire')
      }
    }
    return data as IssueLien
  } catch {
    console.error('[bailleur] envoi impossible')
    return 'echec'
  }
}
