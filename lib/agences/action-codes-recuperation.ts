'use server'
import { redirect } from 'next/navigation'
import { clientAgence, utilisateurCourant } from '@/lib/acces/agence'
import { contexteApplicationSecours } from './application-secours'
import {
  empreinteCode,
  lireCodesRecuperation,
  normaliserCode,
  presenterCode,
  tirerCodes,
} from './codes-recuperation'
import { codesRecuperation as tFr } from '@/lib/content/codes-recuperation'
import { codesRecuperation as tEn } from '@/lib/content/en/codes-recuperation'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

export type EtatCodesRecuperation = { codes?: string[]; erreur?: string }

/** Cree le premier jeu, ou remplace l'ancien apres accord explicite. */
export async function gererCodesRecuperation(
  _etat: EtatCodesRecuperation,
  donnees: FormData,
): Promise<EtatCodesRecuperation> {
  const t = choisir(await langueEspace(), tFr, tEn)
  try {
    // aal2 et une application verifiee, relus ici et de nouveau par la base.
    const c = await contexteApplicationSecours()
    if (!c) return { erreur: t.erreur }
    const actuel = await lireCodesRecuperation()
    if (actuel.etat === 'indisponible') return { erreur: t.erreur }
    if (actuel.etat === 'pret' && donnees.get('accord') !== 'on') return { erreur: t.accordRequis }
    const codes = tirerCodes()
    const { data, error } = await c.db.rpc('remplacer_codes_recuperation', {
      empreintes: codes.map(empreinteCode),
    })
    if (error || data !== true) return { erreur: t.erreur }
    return { codes: codes.map(presenterCode) }
  } catch {
    return { erreur: t.erreur }
  }
}

export type EtatRecuperation = { erreur?: string }

/**
 * Apres le lien de connexion, un code retire les applications perdues. La
 * session reste en aal1 : la page de securite propose aussitot d'enregistrer
 * une nouvelle application, seule a ouvrir l'espace.
 */
export async function utiliserCodeRecuperation(
  _etat: EtatRecuperation,
  donnees: FormData,
): Promise<EtatRecuperation> {
  const t = choisir(await langueEspace(), tFr, tEn)
  if (!(await utilisateurCourant())) redirect('/connexion')
  let accepte = false
  try {
    const code = normaliserCode(donnees.get('code'))
    if (!code) return { erreur: t.invalide }
    const db = await clientAgence()
    const niveau = await db.auth.mfa.getAuthenticatorAssuranceLevel()
    if (niveau.error || niveau.data?.currentLevel !== 'aal1') return { erreur: t.invalide }
    const { data, error } = await db.rpc('utiliser_code_recuperation', {
      empreinte: empreinteCode(code),
    })
    if (error) return { erreur: t.indisponible }
    if (data === 'verrouille') return { erreur: t.limite }
    if (data !== 'ok') return { erreur: t.invalide }
    accepte = true
  } catch {
    return { erreur: t.indisponible }
  }
  if (accepte) redirect('/connexion/securite?recuperation=ok')
  return { erreur: t.indisponible }
}
