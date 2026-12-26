import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { fonctionAbsente } from '@/lib/agences/cautionnements'
import { facturation as tFr } from '@/lib/content/facturation'
import { facturation as tEn } from '@/lib/content/en/facturation'
import { choisir, LANGUES, locale, type Langue } from '@/lib/i18n'
import { languesCourriels } from '@/lib/langue-preferee'
import { facturationMensuelle } from '@/lib/paiement/activation-mensuelle'
import { MOTIFS_ECHEC } from '@/lib/paiement/facturation-agence'
import { adresseDuSite, envoyer } from './envoi'
import { composerCourriel } from './gabarit'

/**
 * Les courriels de la facturation mensuelle (migration 0116).
 *
 * L'annonce d'une facture part une fois son document pret. Quand un
 * prelevement est prevu, c'est elle qui l'annonce : son montant, sa date, le
 * compte et la reference du mandat. La base ne presente rien a la banque
 * avant que cette annonce ait deux jours.
 *
 * Le refus d'un prelevement est annonce de meme, une fois, tant que la
 * facture reste a regler.
 *
 * Ces courriels vont aux administrateurs de l'agence, quels que soient leurs
 * reglages de notification : une facture n'est pas une notification. Ils ne
 * portent aucune piece jointe et ne nomment personne ; la facture se
 * telecharge depuis l'espace.
 *
 * La cle de mise en file est stable par facture (ou par essai) et par
 * langue : un passage interrompu se rejoue sans doublon. Une agence sans
 * administrateur joignable est acquittee de meme : sa facture reste visible
 * dans son espace, et elle ne doit pas retenir la place des autres.
 */

const jour = z.iso.date()
const adresseValide = z.email().max(254)
const contacts = z.array(z.string().max(320)).max(20)

const annonce = z.strictObject({
  id: z.uuid(),
  numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
  mois: jour,
  actes: z.number().int().min(1),
  total_cents: z.number().int().min(1),
  net_cents: z.number().int().min(0),
  echeance_le: jour,
  prelevement_prevu_le: jour.nullable(),
  reference: z.string().nullable(),
  iban_fin: z.string().nullable(),
  contacts,
})
const refus = z.strictObject({
  id: z.uuid(),
  releve: z.uuid(),
  numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
  mois: jour,
  net_cents: z.number().int().min(1),
  echeance_le: jour,
  motif: z.enum(MOTIFS_ECHEC),
  contacts,
})

const euros = (cents: number, langue: Langue) =>
  (cents / 100).toLocaleString(locale(langue), { style: 'currency', currency: 'EUR' })
const enLettres = (
  date: string,
  langue: Langue,
  forme: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' },
) => new Date(`${date}T00:00:00Z`).toLocaleDateString(locale(langue), { ...forme, timeZone: 'UTC' })
const enMois = (date: string, langue: Langue) =>
  enLettres(date, langue, { month: 'long', year: 'numeric' })

/** Une cle en forme d'identifiant, stable pour un meme courriel. */
function cle(nature: string, id: string, langue: Langue): string {
  const hex = createHash('sha256').update(`${nature}:${id}:${langue}`).digest('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Met en file un meme courriel dans chaque langue lue par ses destinataires. */
async function ecrire(
  db: SupabaseClient,
  signal: AbortSignal | undefined,
  adresses: string[],
  nature: string,
  id: string,
  composer: (langue: Langue) => {
    sujet: string
    paragraphes: string[]
    bouton: string
    note: string
  },
): Promise<boolean> {
  const lecteurs = adresses.filter((adresse) => adresseValide.safeParse(adresse).success)
  if (lecteurs.length === 0) return true
  const site = adresseDuSite()
  const langueDe = await languesCourriels(db, null, lecteurs)
  let accepte = true
  for (const langue of LANGUES) {
    const destinataires = lecteurs.filter((adresse) => langueDe(adresse) === langue)
    if (destinataires.length === 0) continue
    signal?.throwIfAborted()
    const c = composer(langue)
    const corps = composerCourriel(
      {
        langue,
        espace: 'agence',
        sujet: c.sujet,
        paragraphes: c.paragraphes,
        bouton: { url: `${site}/espace/facturation`, libelle: c.bouton },
        notes: [c.note],
      },
      site,
    )
    if (
      !(await envoyer(destinataires, c.sujet, corps, cle(nature, id, langue), undefined, true, {
        db,
        signal,
      }))
    )
      accepte = false
  }
  return accepte
}

export async function annoncerReleves(db: SupabaseClient, signal?: AbortSignal) {
  // Drapeau ferme : rien ne part, et les annonces attendent sa reouverture.
  if (!facturationMensuelle()) return { echecs: 0 }
  let echecs = 0

  const factures = await db.rpc('releves_a_annoncer')
  // La base d'avant la 0116 ne connait pas la fonction : rien a annoncer, et ce n'est pas une panne.
  if (fonctionAbsente(factures.error)) return { echecs: 0 }
  const lues = z.array(annonce).max(3).safeParse(factures.data)
  if (factures.error || !lues.success) throw new Error('Annonces de factures indisponibles')
  for (const a of lues.data) {
    signal?.throwIfAborted()
    const accepte = await ecrire(db, signal, a.contacts, 'releve', a.id, (langue) => {
      const t = choisir(langue, tFr, tEn).mensuel.courriels.releve
      const mois = enMois(a.mois, langue)
      const suite =
        a.net_cents === 0
          ? t.acquittee
          : a.prelevement_prevu_le && a.reference && a.iban_fin
            ? t.prelevement(
                euros(a.net_cents, langue),
                enLettres(a.prelevement_prevu_le, langue),
                a.iban_fin,
                a.reference,
              )
            : t.aRegler(euros(a.net_cents, langue), enLettres(a.echeance_le, langue))
      return {
        sujet: t.sujet(mois),
        paragraphes: [t.texte(a.actes, mois, a.numero, euros(a.total_cents, langue)), suite],
        bouton: t.bouton,
        note: t.note,
      }
    })
    if (!accepte) {
      echecs++
      continue
    }
    const acquitte = await db.rpc('annoncer_releve', { le_releve: a.id })
    if (acquitte.error || typeof acquitte.data !== 'boolean') echecs++
  }

  const refuses = await db.rpc('echecs_prelevement_a_annoncer')
  const lus = z.array(refus).max(3).safeParse(refuses.data)
  if (refuses.error || !lus.success) throw new Error('Annonces de refus indisponibles')
  for (const e of lus.data) {
    signal?.throwIfAborted()
    const accepte = await ecrire(db, signal, e.contacts, 'echec-prelevement', e.id, (langue) => {
      const textes = choisir(langue, tFr, tEn).mensuel
      const t = textes.courriels.echec
      return {
        sujet: t.sujet(e.numero),
        paragraphes: [
          t.texte(e.numero, euros(e.net_cents, langue)),
          textes.releves.echecs[e.motif] ?? textes.releves.echecs.autre!,
          t.suite(enLettres(e.echeance_le, langue)),
        ],
        bouton: t.bouton,
        note: t.note,
      }
    })
    if (!accepte) {
      echecs++
      continue
    }
    const acquitte = await db.rpc('annoncer_echec_prelevement', { le_id: e.id })
    if (acquitte.error || typeof acquitte.data !== 'boolean') echecs++
  }
  return { echecs }
}
