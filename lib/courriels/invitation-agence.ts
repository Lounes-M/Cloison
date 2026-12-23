import 'server-only'

import { createHash } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { courrielInvitation } from '@/lib/content/invitation'
import { env } from '@/lib/env'
import {
  empreinteAdresseInvitee,
  empreinteDomaineInvite,
  empreinteOpposition,
  jetonOpposition,
} from '@/lib/invitations/empreintes'

import { adresseDuSite } from './envoi'
import { distribuerCourriels } from './file'
import { composerCourriel, type Corps } from './gabarit'

/**
 * Le seul courriel que Cloison ecrit a une agence invitee par un locataire
 * (migration 0114).
 *
 * Ce courriel part a quelqu'un qui n'a rien demande. Quatre choses en
 * decoulent, et aucune n'est une option :
 *
 *   - il dit qui l'invite : l'adresse du candidat, que le locataire a accepte
 *     de montrer en demandant l'envoi. Un message anonyme envoye au nom d'un
 *     tiers serait de la prospection deguisee ;
 *   - il est unique. La base refuse le second, et rien ici ne relance ;
 *   - il porte le moyen de n'en plus recevoir, dans le corps et dans les
 *     en-tetes que les messageries lisent pour afficher leur propre bouton
 *     (RFC 8058) ;
 *   - il ne contient rien du dossier, et son lien ne donne aucun droit.
 *
 * L'adresse du destinataire ne va en base que scellee, dans la file des
 * courriels, le temps de partir. Le reste n'est qu'empreintes.
 */

export type IssueInvitation = 'envoye' | 'absente' | 'deja' | 'opposition' | 'plafond' | 'echec'

const ISSUES = new Set<IssueInvitation>(['envoye', 'absente', 'deja', 'opposition', 'plafond'])

export type InvitationAEcrire = {
  dossierId: string
  /** Ce qui designe l'agence : son domaine, ou son adresse entiere. */
  cle: string
  /** Le code du lien de l'invitation. */
  code: string
  /** L'adresse a laquelle ecrire : deja comparee a la cle par l'appelant. */
  adresse: string
  /** L'adresse du locataire, que le courriel montre a l'agence. */
  locataire: string
}

/** Le courriel, pur : ce que l'agence lira, et les deux liens qu'il porte. */
export function composerInvitation(
  v: Pick<InvitationAEcrire, 'cle' | 'code' | 'locataire'>,
  site: string,
  jeton: string,
): { sujet: string; corps: Corps; opposition: string; unClic: string } {
  const independante = v.cle.includes('@')
  const opposition = `${site}/invitation/opposition/${jeton}`
  const corps = composerCourriel(
    {
      langue: 'fr',
      espace: 'agence',
      sujet: courrielInvitation.sujet,
      titre: courrielInvitation.titre,
      paragraphes: courrielInvitation.paragraphes(v.locataire, v.cle, independante),
      bouton: { url: `${site}/invitation/${v.code}`, libelle: courrielInvitation.bouton },
      pourquoi: courrielInvitation.pourquoi,
      opposition: { url: opposition, libelle: courrielInvitation.opposition },
    },
    site,
  )
  return {
    sujet: courrielInvitation.sujet,
    corps,
    opposition,
    unClic: `${site}/api/invitations/opposition/${jeton}`,
  }
}

/** Un identifiant stable par invitation : la reprise d'un envoi ne le double pas. */
function identifiantDuCourriel(code: string): string {
  const hex = createHash('sha256').update(`invitation-agence:${code}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Met le courriel en file et le fait partir. La base decide : elle compte
 * l'envoi dans la transaction qui l'accepte, et dit pourquoi elle le refuse.
 * Ne leve jamais : une panne rend `echec`.
 */
export async function ecrireALAgenceInvitee(
  db: SupabaseClient,
  v: InvitationAEcrire,
): Promise<IssueInvitation> {
  try {
    const independante = v.cle.includes('@')
    const refus = await empreinteOpposition(v.adresse)
    const { sujet, corps, unClic } = composerInvitation(v, adresseDuSite(), jetonOpposition(refus))
    const contenu = {
      from: env.emailExpediteur,
      ...(env.emailSupport ? { replyTo: env.emailSupport } : {}),
      to: [v.adresse],
      subject: sujet,
      text: corps.text,
      html: corps.html,
      headers: {
        'List-Unsubscribe': `<${unClic}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }
    const id = identifiantDuCourriel(v.code)
    const { data, error } = await db.rpc('mettre_invitation_en_file', {
      identifiant: id,
      chiffre: scellerMaitresse(Buffer.from(JSON.stringify(contenu))).toString('base64'),
      le_dossier: v.dossierId,
      la_cle: v.cle,
      l_adresse: empreinteAdresseInvitee(v.adresse),
      le_domaine: independante ? null : empreinteDomaineInvite(v.cle),
      l_opposition: refus,
    })
    if (error || !ISSUES.has(data as IssueInvitation)) {
      console.error('[invitation] mise en file impossible')
      return 'echec'
    }
    if (data === 'envoye') {
      try {
        await distribuerCourriels(db, id)
      } catch {
        // Le courriel est en file : la maintenance le fera partir.
        console.error('[invitation] reprise necessaire')
      }
    }
    return data as IssueInvitation
  } catch {
    console.error('[invitation] envoi impossible')
    return 'echec'
  }
}
