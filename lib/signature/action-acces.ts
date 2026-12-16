'use server'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'
import {
  CHEMIN_ESPACE_ACTE,
  NOM_COOKIE_ACTE,
  clientPorteurActe,
  cookieAccesActe,
  verifierAccesActe,
} from '@/lib/acces/acte'
import { consommerDebit } from '@/lib/acces/debit'
import { empreintesGarant } from '@/lib/acces/empreinte-garant'
import { clientServeur } from '@/lib/acces/serveur'
import { accesActe as tFr } from '@/lib/content/acces-acte'
import { accesActe as tEn } from '@/lib/content/en/acces-acte'
import { choisir } from '@/lib/i18n'
import { langueAction } from '@/lib/langue-espace'
import { livrerAccesApresReponse } from './acces-durable'

export type EtatAccesActe = { message?: string }

/**
 * Le garant demande un lien vers son acte, par son adresse (migration 0108).
 *
 * La reponse est la meme dans tous les cas, et elle arrive dans le meme
 * temps : rien de ce qui depend de l'adresse ne s'execute avant elle. La base
 * ouvre un acces ou non, d'un seul appel ; l'envoi du lien, qui parle au
 * fournisseur de courriels, attend que la reponse soit partie. S'il n'aboutit
 * pas, l'intention reste en base et la maintenance la reprend.
 *
 * Trois plafonds : par adresse IP, pour borner les essais ; par adresse
 * saisie, pour borner l'insistance sur une meme personne ; et, dans la base,
 * trois liens par jour pour les actes d'une meme adresse, ce qui borne ce
 * qu'un tiers peut faire recevoir a un garant.
 */
export async function demanderAccesActe(
  _etat: EtatAccesActe,
  form: FormData,
): Promise<EtatAccesActe> {
  const langue = await langueAction(form)
  const resultat = { message: choisir(langue, tFr, tEn).porte.resultat }
  const adresse = z
    .email()
    .max(254)
    .safeParse(
      String(form.get('email') ?? '')
        .trim()
        .toLowerCase(),
    )
  if (!adresse.success) return resultat
  try {
    const db = await clientServeur()
    const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'inconnu'
    if (
      !(await consommerDebit(db, 'acces_acte_ip', ip)) ||
      !(await consommerDebit(db, 'acces_acte', adresse.data))
    )
      return resultat
    const { data, error } = await db.rpc('ouvrir_acces_acte', {
      les_empreintes: empreintesGarant(adresse.data),
      la_langue: langue,
    })
    const acces = z.uuid().safeParse(data)
    if (!error && acces.success) after(() => livrerAccesApresReponse(acces.data))
  } catch {
    console.error('[acces-acte] demande indisponible')
  }
  return resultat
}

/**
 * Le garant ferme son acces : le lien ne s'ouvre plus, sur aucun appareil, et
 * ce navigateur oublie le jeton.
 *
 * Le cookie ne part que si la base a bien ferme l'acces, ou s'il n'y avait
 * rien a fermer : dire « ferme » alors que le lien vaut encore serait faux.
 */
export async function fermerAccesActe(): Promise<void> {
  const magasin = await cookies()
  const jeton = magasin.get(NOM_COOKIE_ACTE)?.value
  let ferme = !jeton || !(await verifierAccesActe(jeton))
  if (!ferme) {
    try {
      // Vrai, l'acces est efface ; faux, il ne valait deja plus. Seule une
      // base qui ne repond pas laisse le doute.
      ferme = !(await clientPorteurActe(jeton!).rpc('fermer_mon_acces_acte')).error
    } catch {
      ferme = false
    }
  }
  if (!ferme) {
    console.error('[acces-acte] fermeture non confirmee')
    redirect(`${CHEMIN_ESPACE_ACTE}?etat=fermeture`)
  }
  magasin.set(cookieAccesActe('', process.env.NODE_ENV === 'production', 0))
  redirect(`${CHEMIN_ESPACE_ACTE}?etat=ferme`)
}
