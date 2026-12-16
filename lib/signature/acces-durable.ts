import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { signerAccesActe, urlAccesActe } from '@/lib/acces/acte'
import { clientServeur } from '@/lib/acces/serveur'
import { cleDIndexCourante } from '@/lib/acces/empreinte-garant'
import { accesActe as tFr } from '@/lib/content/acces-acte'
import { accesActe as tEn } from '@/lib/content/en/acces-acte'
import { adresseDuSite, envoyer } from '@/lib/courriels/envoi'
import { composerCourriel } from '@/lib/courriels/gabarit'
import { choisir, locale, type Langue } from '@/lib/i18n'
import { indexerGarantActe } from './index-garants'
import { chargerActe, ouvrirContexteActe } from './parcours'

/**
 * L'acces durable du garant a son acte, cote serveur (migration 0108).
 *
 * Deux travaux, tous deux reprenables :
 *
 *   - tenir a jour l'empreinte de l'adresse du garant sur chaque acte archive,
 *     y compris apres une rotation de la cle maitresse ;
 *   - envoyer le lien d'un acces que la base vient d'ouvrir, a l'adresse
 *     scellee dans le contexte de l'acte. L'adresse saisie sur la page ne sert
 *     qu'a calculer une empreinte : elle n'est jamais une destination.
 */

/** PostgREST ne connait pas la fonction : la migration 0108 n'est pas encore appliquee. */
function fonctionAbsente(erreur: unknown): boolean {
  return (
    typeof erreur === 'object' && erreur !== null && 'code' in erreur && erreur.code === 'PGRST202'
  )
}

/**
 * Inscrit les empreintes qui manquent, ou qui viennent d'une ancienne cle.
 *
 * Cinq actes par passage, tires au hasard par la base : un acte illisible
 * compte en echec sans retenir les autres. Avant la 0108, il n'y a rien a
 * faire et ce n'est pas une panne.
 */
export async function rattraperIndexGarants(
  db: Pick<SupabaseClient, 'rpc'>,
  signal?: AbortSignal,
): Promise<{ indexes: number; echecs: number }> {
  const file = await db.rpc('actes_a_indexer', { la_cle: cleDIndexCourante() })
  if (file.error) {
    if (fonctionAbsente(file.error)) return { indexes: 0, echecs: 0 }
    throw new Error('Index des garants indisponible')
  }
  let indexes = 0
  let echecs = 0
  for (const id of z
    .array(z.uuid())
    .max(5)
    .parse(file.data ?? [])) {
    signal?.throwIfAborted()
    try {
      const { cle, contexte } = ouvrirContexteActe(await chargerActe(db, id))
      cle.fill(0)
      if (await indexerGarantActe(db, id, contexte.email)) indexes++
      else echecs++
    } catch {
      echecs++
    }
  }
  return { indexes, echecs }
}

const aLivrer = z
  .array(
    z.strictObject({
      id: z.uuid(),
      langue: z.enum(['fr', 'en']),
      expire_le: z.string().min(1),
      acte_id: z.uuid(),
    }),
  )
  .max(5)

type Livraison = { db: SupabaseClient; id: string; signal?: AbortSignal; differer: boolean }

/** Le courriel qui porte le lien. Ne dit rien de l'acte : ni agence, ni locataire, ni montant. */
export function envoyerLienActe({
  a,
  url,
  expireLe,
  langue,
  livraison,
}: {
  a: string
  url: string
  expireLe: Date
  langue: Langue
  livraison: Livraison
}): Promise<boolean> {
  const t = choisir(langue, tFr, tEn).courriel
  const fin = expireLe.toLocaleString(locale(langue), {
    timeZone: 'Europe/Paris',
    dateStyle: 'long',
    timeStyle: 'short',
  })
  return envoyer(
    a,
    t.sujet,
    composerCourriel(
      {
        langue,
        espace: 'garant',
        sujet: t.sujet,
        titre: t.titre,
        paragraphes: [t.texte],
        bouton: { url, libelle: t.bouton },
        notes: [t.fin(fin), t.pasVous],
      },
      adresseDuSite(),
    ),
    livraison.id,
    undefined,
    livraison.differer,
    { db: livraison.db, signal: livraison.signal, acces: true },
  )
}

/**
 * Envoie les liens des acces ouverts qui attendent encore le leur.
 *
 * L'intention vit en base depuis l'ouverture de l'acces : ce passage peut
 * mourir a tout moment, la maintenance le reprendra. Le jeton n'est signe
 * qu'ici, et l'adresse est lue dans le contexte scelle d'un acte de l'acces.
 */
export async function livrerAccesActes(
  db: SupabaseClient,
  id?: string,
  signal?: AbortSignal,
  differer = true,
): Promise<{ echecs: number }> {
  const file = await db.rpc('acces_actes_a_livrer', { le_id: id ?? null })
  if (file.error) {
    if (fonctionAbsente(file.error)) return { echecs: 0 }
    throw new Error('Livraisons d acces indisponibles')
  }
  let echecs = 0
  for (const ligne of aLivrer.parse(file.data ?? [])) {
    signal?.throwIfAborted()
    try {
      const expireLe = new Date(ligne.expire_le)
      if (!Number.isFinite(expireLe.getTime()) || expireLe.getTime() <= Date.now()) continue
      const { cle, contexte } = ouvrirContexteActe(await chargerActe(db, ligne.acte_id))
      cle.fill(0)
      const accepte = await envoyerLienActe({
        a: contexte.email,
        url: urlAccesActe(await signerAccesActe(ligne.id, expireLe, ligne.langue)),
        expireLe,
        langue: ligne.langue,
        livraison: { db, id: ligne.id, signal, differer },
      })
      if (!accepte) echecs++
    } catch {
      echecs++
    }
  }
  return { echecs }
}

/**
 * Apres la reponse a la page « Retrouver mon acte » : le lien part tout de
 * suite, sans que le temps de reponse ne dise si l'adresse etait connue.
 */
export async function livrerAccesApresReponse(id: string): Promise<void> {
  try {
    const budget = AbortSignal.timeout(10_000)
    const resultat = await livrerAccesActes(await clientServeur(budget), id, budget, false)
    if (resultat.echecs) console.error('[acces-acte] lien en attente de reprise')
  } catch {
    console.error('[acces-acte] lien en attente de reprise')
  }
}
