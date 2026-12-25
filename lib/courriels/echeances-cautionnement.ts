import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { fonctionAbsente } from '@/lib/agences/cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir, LANGUES, locale } from '@/lib/i18n'
import { languesCourriels } from '@/lib/langue-preferee'
import { adresseDuSite, envoyer } from './envoi'
import { composerCourriel } from './gabarit'

/**
 * L'alerte avant l'echeance d'un cautionnement a duree determinee
 * (migration 0111).
 *
 * Quatre-vingt-dix jours avant la fin d'un engagement, l'agence apprend
 * qu'il se termine : si le bail se poursuit, le garant doit signer un nouvel
 * acte. Un courriel par agence, par langue et par passage, pour tous ses
 * engagements qui arrivent a terme ; il ne nomme personne et renvoie au
 * registre.
 *
 * La cle de mise en file est stable par agence, liste d'actes et langue : un
 * passage interrompu se rejoue sans doublon. Les actes ne sont acquittes
 * qu'une fois tous les courriels en file, et chacun n'alerte qu'une fois. Une
 * agence dont aucun membre ne veut de courriel est acquittee de meme : son
 * tableau de bord lui montre l'echeance, et elle ne doit pas retenir la place
 * des autres dans la file.
 */
const alerte = z.object({
  agence: z.uuid(),
  actes: z.array(z.uuid()).min(1).max(50),
  premiere: z.iso.date(),
  nombre: z.number().int().min(1).max(50),
  // Les adresses viennent des comptes : une adresse inattendue est ecartee
  // plus bas, elle ne fait pas echouer l'alerte de toutes les agences.
  contacts: z.array(z.string().max(320)).max(50),
})
const adresseValide = z.email().max(254)

export async function alerterEcheancesCautionnement(db: SupabaseClient, signal?: AbortSignal) {
  const { data, error } = await db.rpc('echeances_cautionnement_a_alerter')
  // La base d'avant la 0111 ne connait pas la fonction : rien a alerter, et ce n'est pas une panne.
  if (fonctionAbsente(error)) return { echecs: 0 }
  const resultat = z.array(alerte).max(20).safeParse(data)
  if (error || !resultat.success) throw new Error('Alertes d’échéance indisponibles')
  const site = adresseDuSite()
  let echecs = 0
  for (const a of resultat.data) {
    signal?.throwIfAborted()
    const contacts = a.contacts.filter((adresse) => adresseValide.safeParse(adresse).success)
    const langueDe = await languesCourriels(db, null, contacts)
    let accepte = true
    // Comme les notifications d'un dossier : un envoi par langue, a tous ses lecteurs.
    for (const langue of LANGUES) {
      const destinataires = contacts.filter((adresse) => langueDe(adresse) === langue)
      if (destinataires.length === 0) continue
      signal?.throwIfAborted()
      const t = choisir(langue, tFr, tEn).courriel
      const premiere = new Date(`${a.premiere}T00:00:00Z`).toLocaleDateString(locale(langue), {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
      const sujet = t.sujet(a.nombre)
      const corps = composerCourriel(
        {
          langue,
          espace: 'agence',
          sujet,
          paragraphes: [t.texte(a.nombre, premiere)],
          bouton: { url: `${site}/espace/cautionnements?filtre=fin_proche`, libelle: t.bouton },
          notes: [t.note],
        },
        site,
      )
      const hex = createHash('sha256')
        .update(`echeance:${a.agence}:${[...a.actes].sort().join(',')}:${langue}`)
        .digest('hex')
        .slice(0, 32)
      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
      if (!(await envoyer(destinataires, sujet, corps, id, undefined, true, { db, signal })))
        accepte = false
    }
    if (!accepte) {
      echecs++
      continue
    }
    const { data: acquittes, error: refus } = await db.rpc('acquitter_alertes_cautionnement', {
      les_actes: a.actes,
    })
    if (refus || typeof acquittes !== 'number') echecs++
  }
  return { echecs }
}
