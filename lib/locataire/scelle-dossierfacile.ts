import 'server-only'
import { z } from 'zod'

import { ouvrirMaitresse, scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { estUuidCanonique } from '@/lib/validation/uuid'

import {
  JETON_DOSSIERFACILE,
  SORTES_LIEN,
  adresseDossierFacile,
  type LienDossierFacile,
} from './dossierfacile'

/**
 * Le lien DossierFacile du locataire, scelle avant d'atteindre la base (0112).
 *
 * Qui tient ce lien lit le dossier de location d'une personne. Il suit donc le
 * meme partage que les pieces (ADR 0003) et que les identifiants Apimo : le
 * chiffre vit chez Supabase, la cle maitresse chez Vercel. Qui lit la table
 * sans la cle n'a rien.
 *
 * Le dossier est scelle avec le lien : un scelle recopie sur la ligne d'un
 * autre dossier ne s'ouvre pas. GCM refuse deja toute modification du chiffre.
 */

const contenu = z.strictObject({
  v: z.literal(1),
  dossier: z.string().refine(estUuidCanonique),
  sorte: z.enum(SORTES_LIEN),
  jeton: z.string().regex(JETON_DOSSIERFACILE),
})

/** Ce que la base accepte (0112) : du base64, de soixante a six cents caracteres. */
const FORME = /^[A-Za-z0-9+/]+={0,2}$/

const indisponible = () => new Error('Lien DossierFacile illisible')

export function scellerLienDossierFacile(dossier: string, lien: LienDossierFacile): string {
  const clair = Buffer.from(
    JSON.stringify(contenu.parse({ v: 1, dossier, sorte: lien.sorte, jeton: lien.jeton })),
    'utf8',
  )
  try {
    return scellerMaitresse(clair).toString('base64')
  } finally {
    clair.fill(0)
  }
}

/**
 * Ouvre un scelle pour le dossier attendu et rend l'adresse a ouvrir, ou
 * echoue. L'erreur est constante : elle ne dit ni pourquoi, ni rien du lien.
 */
export function ouvrirLienDossierFacile(scelle: unknown, dossier: string): string {
  let clair: Buffer | undefined
  try {
    if (
      typeof scelle !== 'string' ||
      scelle.length < 60 ||
      scelle.length > 600 ||
      !FORME.test(scelle)
    )
      throw indisponible()
    clair = ouvrirMaitresse(Buffer.from(scelle, 'base64'))
    const lu = contenu.parse(JSON.parse(clair.toString('utf8')))
    if (lu.dossier !== dossier) throw indisponible()
    return adresseDossierFacile({ sorte: lu.sorte, jeton: lu.jeton })
  } catch {
    throw indisponible()
  } finally {
    clair?.fill(0)
  }
}
