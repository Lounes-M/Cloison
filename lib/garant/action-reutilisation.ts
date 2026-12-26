'use server'
import { revalidatePath } from 'next/cache'
import { capaciteDepuisCookies, clientPorteurDeLien, resoudreCapacite } from '@/lib/acces/session'
import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { prevenirSiLeStatutAChange, statutActuel } from '@/lib/courriels/notifications'
import { reutilisation as texteFr } from '@/lib/content/reutilisation'
import { natureDepuis, TAILLE_MAX_DEPOT } from './validation'
import { autoriserAnalyse } from './debit-depot'
import { jetonDuLienSource } from './lien-source'
import { copierPieceDuGarant } from './copie-piece'
import { reutilisation as texteEn } from '@/lib/content/en/reutilisation'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

export type PieceReutilisable = { id: string; nature: string; date: string; taille: number }
export type EtatReutilisation =
  | { statut: 'erreur'; message: string }
  | { statut: 'liste'; pieces: PieceReutilisable[] }
  | { statut: 'copie' }
const erreur = (message: string): EtatReutilisation => ({
  statut: 'erreur',
  message,
})
async function contexte(donnees: FormData) {
  const cible = await capaciteDepuisCookies()
  if (
    !cible ||
    cible.capacite.partie !== 'garant' ||
    !formulaireDuDossier(donnees, cible.capacite.dossierId)
  )
    return null
  const jeton = jetonDuLienSource(donnees.get('lien_source'))
  if (!jeton) return null
  const source = await resoudreCapacite(jeton)
  if (
    !source ||
    source.partie !== 'garant' ||
    source.dossierId === cible.capacite.dossierId ||
    !estUuidCanonique(source.dossierId) ||
    !estUuidCanonique(source.jti)
  )
    return null
  return {
    cible,
    source,
    dbSource: clientPorteurDeLien(jeton),
    dbCible: clientPorteurDeLien(cible.jeton),
  }
}
export async function listerPiecesReutilisables(donnees: FormData): Promise<EtatReutilisation> {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn)

  try {
    const c = await contexte(donnees)
    if (!c) return erreur(texte.lienInvalide)
    const { data, error } = await c.dbSource
      .from('pieces')
      .select('id,type,depose_le,taille_octets')
      .eq('dossier_id', c.source.dossierId)
      .lte('taille_octets', TAILLE_MAX_DEPOT)
      .order('depose_le', { ascending: false })
      .limit(50)
    if (error || !Array.isArray(data)) return erreur(texte.lienInvalide)
    const pieces = data
      .filter(
        (p) =>
          estUuidCanonique(p.id) &&
          natureDepuis(p.type) &&
          Number.isSafeInteger(p.taille_octets) &&
          p.taille_octets > 0 &&
          p.taille_octets <= TAILLE_MAX_DEPOT &&
          Number.isFinite(Date.parse(p.depose_le)),
      )
      .map((p) => ({ id: p.id, nature: p.type, date: p.depose_le, taille: p.taille_octets }))
    return { statut: 'liste', pieces }
  } catch {
    return erreur(texte.lienInvalide)
  }
}
export async function copierPiece(donnees: FormData): Promise<EtatReutilisation> {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn)

  const piece = donnees.get('piece')
  if (!estUuidCanonique(piece) || donnees.get('consentement') !== 'copie-v1')
    return erreur(texte.choix)
  try {
    const c = await contexte(donnees)
    if (!c || !(await autoriserAnalyse(c.cible.capacite.dossierId))) return erreur(texte.erreur)
    const avant = await statutActuel(c.dbCible, c.cible.capacite.dossierId)
    if (!['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant'].includes(avant ?? ''))
      return erreur(texte.erreur)
    const copiee = await copierPieceDuGarant({
      source: c.source,
      dbSource: c.dbSource,
      cible: c.cible.capacite,
      dbCible: c.dbCible,
      piece,
      version: 'copie-v1',
    })
    if (!copiee) return erreur(texte.erreur)
    await prevenirSiLeStatutAChange(c.dbCible, c.cible.capacite.dossierId, avant)
    revalidatePath('/garant')
    return { statut: 'copie' }
  } catch {
    return erreur(texte.erreur)
  }
}
