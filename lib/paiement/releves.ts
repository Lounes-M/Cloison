import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { fonctionAbsente } from '@/lib/agences/cautionnements'
import { facturationMensuelle } from './activation-mensuelle'
import { releveEmis } from './modele-facture'
import { dessinerFacture } from './pdf-facture'
import {
  detacherMoyen,
  presenterPrelevement,
  rapprocherMandat,
  rapprocherPrelevement,
  rapprocherSessionReleve,
  reservationReleve,
} from './stripe-releves'
import { vendeurDeFacture } from './vendeur-facture'

/**
 * Le passage de la facturation mensuelle (migration 0116), appele toutes les
 * cinq minutes par la route des reglements.
 *
 * Dans l'ordre : emettre les releves des mois finis, rendre le document de
 * ceux qui n'en ont pas, relire les demandes de mandat, presenter les
 * prelevements dus, relire les reglements en cours, detacher les moyens de
 * paiement des mandats eteints, puis compter ce que l'exploitant doit
 * regarder. Chaque etape est bornee par la base et isolee des autres : un
 * prestataire qui ne repond pas pour un releve n'arrete pas les suivants.
 *
 * Les journaux ne portent que des libelles constants, ecrits en toutes
 * lettres a chaque appel : la revue des journaux refuse un libelle compose.
 */

type Base = Pick<SupabaseClient, 'rpc'>

const bilanCloture = z.strictObject({
  emis: z.number().int().min(0).max(10),
  reportes: z.number().int().min(0),
  incomplets: z.number().int().min(0),
  ecartes: z.number().int().min(0),
})
const ref = (prefixe: string) => z.string().regex(new RegExp(`^${prefixe}_[A-Za-z0-9_]{1,190}$`))

export type BilanReleves = { actif: boolean; traites: number; echecs: number }

export async function traiterReleves(db: Base, signal: AbortSignal): Promise<BilanReleves> {
  const ouverte = facturationMensuelle()
  if (!ouverte) return { actif: false, traites: 0, echecs: 0 }
  let traites = 0
  let echecs = 0

  // 1. La cloture. Une base d'avant la 0116 ne connait pas la fonction : rien a faire.
  try {
    signal.throwIfAborted()
    const { vendeur, taux } = vendeurDeFacture()
    const r = await db.rpc('cloturer_releves', {
      le_vendeur: vendeur,
      le_taux: taux,
      le_depuis: ouverte.depuis,
      le_maximum: 3,
    })
    if (fonctionAbsente(r.error)) return { actif: false, traites: 0, echecs: 0 }
    if (r.error) throw new Error()
    traites += bilanCloture.parse(r.data).emis
  } catch {
    console.error('[releves] cloture en echec')
    echecs++
  }

  // 2. Le document de chaque releve, rendu une fois.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('releves_sans_document')
    if (r.error) throw new Error()
    for (const brut of z.array(z.unknown()).max(3).parse(r.data)) {
      try {
        signal.throwIfAborted()
        const releve = releveEmis.parse(brut)
        const pdf = Buffer.from(await dessinerFacture(releve))
        const garde = await db.rpc('consigner_document_releve', {
          le_releve: releve.id,
          le_document: pdf.toString('base64'),
          l_empreinte: createHash('sha256').update(pdf).digest('hex'),
        })
        if (garde.error || garde.data !== true) throw new Error()
        traites++
      } catch {
        console.error('[releves] document en echec')
        echecs++
      }
    }
  } catch {
    console.error('[releves] documents indisponibles')
    echecs++
  }

  // 3. Les demandes de mandat que l'evenement du prestataire n'a pas suffi a conclure.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('mandats_a_rapprocher')
    if (r.error) throw new Error()
    const liste = z
      .array(z.strictObject({ id: z.uuid(), session_ref: ref('cs') }))
      .max(2)
      .parse(r.data)
    for (const m of liste) {
      try {
        await rapprocherMandat(m.session_ref, m.id, signal)
        traites++
      } catch {
        console.error('[releves] mandat non rapproche')
        echecs++
      }
    }
  } catch {
    console.error('[releves] mandats indisponibles')
    echecs++
  }

  // 4. Les prelevements annonces dont la date est venue.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('prelevements_a_presenter')
    if (r.error) throw new Error()
    for (const reservation of z.array(reservationReleve).max(2).parse(r.data)) {
      try {
        await presenterPrelevement(reservation, signal)
        traites++
      } catch {
        console.error('[releves] prelevement non presente')
        echecs++
      }
    }
  } catch {
    console.error('[releves] prelevements indisponibles')
    echecs++
  }

  // 5. Les reglements en cours : une carte ouverte, un prelevement chez la banque.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('reglements_releves_a_rapprocher')
    if (r.error) throw new Error()
    const liste = z
      .array(
        z.strictObject({
          id: z.uuid(),
          moyen: z.enum(['carte', 'prelevement']),
          session_ref: ref('cs').nullable(),
          paiement_ref: ref('pi').nullable(),
        }),
      )
      .max(3)
      .parse(r.data)
    for (const q of liste) {
      try {
        if (q.moyen === 'carte' && q.session_ref)
          await rapprocherSessionReleve(q.session_ref, q.id, signal)
        else if (q.moyen === 'prelevement' && q.paiement_ref)
          await rapprocherPrelevement(q.paiement_ref, q.id, signal)
        else throw new Error()
        traites++
      } catch {
        console.error('[releves] reglement non rapproche')
        echecs++
      }
    }
  } catch {
    console.error('[releves] reglements indisponibles')
    echecs++
  }

  // 6. Les moyens de paiement des mandats eteints ne restent pas chez le prestataire.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('mandats_a_detacher')
    if (r.error) throw new Error()
    const liste = z
      .array(z.strictObject({ id: z.uuid(), moyen_ref: ref('pm') }))
      .max(2)
      .parse(r.data)
    for (const m of liste) {
      try {
        await detacherMoyen(m.id, m.moyen_ref, signal)
        traites++
      } catch {
        console.error('[releves] moyen non detache')
        echecs++
      }
    }
  } catch {
    console.error('[releves] detachements indisponibles')
    echecs++
  }

  // 7. Ce qui attend l'exploitant tient la route en echec tant qu'il n'a pas tranche.
  try {
    signal.throwIfAborted()
    const r = await db.rpc('releves_a_examiner')
    if (r.error || r.data !== 0) throw new Error()
  } catch {
    console.error('[releves] releves a examiner')
    echecs++
  }

  return { actif: true, traites, echecs }
}
