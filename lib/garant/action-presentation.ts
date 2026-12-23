'use server'

import { redirect } from 'next/navigation'

import { lireEmission, preparerActivation } from '@/lib/acces/activation'
import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { signerJeton, type Capacite } from '@/lib/acces/jeton'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { sessionPorteur as sessionFr } from '@/lib/content/session-porteur'
import { sessionPorteur as sessionEn } from '@/lib/content/en/session-porteur'
import { prevenirSiLeStatutAChange } from '@/lib/courriels/notifications'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { copierPieceDuGarant } from './copie-piece'
import { autoriserAnalyse } from './debit-depot'

/**
 * Le garant repond a une demande de presentation (migration 0115).
 *
 * Il agit depuis sa candidature d'origine, avec le lien qui ouvre deja ses
 * pieces : aucune piece ne quitte un dossier sans un geste du porteur du lien
 * de garant de ce dossier. Son accord est note par la base, qui fige alors le
 * garant de la nouvelle candidature. La copie suit, piece par piece, par le
 * chemin de la 0056 : la base n'inscrit une provenance de presentation que
 * sous cet accord, tant que la copie n'est pas declaree finie.
 *
 * La copie tient en plusieurs appels courts plutot qu'un long : chaque appel
 * copie ce qu'il peut dans son budget et rend ou il en est. Interrompue, elle
 * reprend ou elle s'etait arretee, la provenance disant ce qui est deja fait.
 */

export type EtatReponse =
  | { statut: 'inactif' }
  | { statut: 'erreur'; message: string }
  | { statut: 'copie'; faites: number; total: number; echecs: string[] }

/** Le consentement affiche au-dessus du bouton, tel que la base le note. */
const CONSENTEMENT = 'presentation-v1'
/** On n'entame plus de piece au-dela : chaque appel reste court. */
const BUDGET_MS = 3500
const STATUTS_OUVERTS = ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant']

function lireEchecs(valeur: unknown): Set<string> {
  if (typeof valeur !== 'string' || valeur.length > 4000) return new Set()
  return new Set(valeur.split(',').filter((id) => estUuidCanonique(id)))
}

export async function repondreALaPresentation(
  _precedent: EtatReponse,
  donnees: FormData,
): Promise<EtatReponse> {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn).garant
  const session = choisir(langue, sessionFr, sessionEn)
  const erreur = (message: string): EtatReponse => ({ statut: 'erreur', message })
  const refus = (message?: string) =>
    erreur(
      /Presentation indisponible/.test(message ?? '')
        ? texte.messages.indisponible
        : texte.messages.erreur,
    )

  const porteur = await capaciteDepuisCookies()
  if (porteur && !formulaireDuDossier(donnees, porteur.capacite.dossierId))
    return erreur(session.autreDossier)
  const cible = donnees.get('presentation')
  const intention = donnees.get('intention')
  if (
    !porteur ||
    porteur.capacite.partie !== 'garant' ||
    !estUuidCanonique(cible) ||
    cible === porteur.capacite.dossierId
  )
    return erreur(texte.messages.indisponible)
  const source = porteur.capacite
  const db = clientPorteurDeLien(porteur.jeton)

  if (intention === 'refuser') {
    try {
      const { error } = await db.rpc('refuser_presentation', { le_dossier: cible })
      if (error) return refus(error.message)
    } catch {
      return erreur(texte.messages.erreur)
    }
    // Le refus est note : le locataire en est prevenu, sans lien ni detail.
    await prevenirSiLeStatutAChange(db, cible, null)
    redirect('/garant?presentation=refusee')
  }

  let basculer: (() => void) | null = null
  let partielle = false
  try {
    if (intention === 'accepter') {
      if (donnees.get('consentement') !== CONSENTEMENT) return erreur(texte.messages.erreur)
      const { error } = await db.rpc('accepter_presentation', { le_dossier: cible })
      if (error) return refus(error.message)
    } else if (intention !== 'continuer') {
      return erreur(texte.messages.erreur)
    }

    // Le lien du garant vers la nouvelle candidature, le temps de la copie.
    const debut = Date.now()
    const ouverture = await db.rpc('ouvrir_presentation', { le_dossier: cible })
    const emission = ouverture.error ? null : lireEmission(ouverture.data)
    if (!emission) return refus(ouverture.error?.message)
    const capaciteCible: Capacite = { dossierId: cible, partie: 'garant', jti: emission.jti }
    const dbCible = clientPorteurDeLien(
      await signerJeton(cible, 'garant', emission.jti, emission.expireLe),
    )

    const [pieces, provenances, etat] = await Promise.all([
      db
        .from('pieces')
        .select('id')
        .eq('dossier_id', source.dossierId)
        .order('depose_le', { ascending: true })
        .limit(200),
      dbCible.from('provenances_pieces').select('source_piece_id').eq('dossier_id', cible),
      dbCible.from('dossiers').select('statut').eq('id', cible).maybeSingle(),
    ])
    if (
      pieces.error ||
      provenances.error ||
      etat.error ||
      !Array.isArray(pieces.data) ||
      !Array.isArray(provenances.data) ||
      !STATUTS_OUVERTS.includes(String(etat.data?.statut))
    )
      return erreur(texte.messages.erreur)

    const toutes = pieces.data.map((p) => String(p.id)).filter((id) => estUuidCanonique(id))
    const copiees = new Set(provenances.data.map((p) => String(p.source_piece_id)))
    // Les echecs des appels precedents reviennent par le formulaire : ils ne
    // servent qu'a ne pas retenter indefiniment la meme piece.
    const echecs = new Set(
      [...lireEchecs(donnees.get('echecs'))].filter((id) => toutes.includes(id)),
    )
    const restantes = toutes.filter((id) => !copiees.has(id) && !echecs.has(id))
    let faites = toutes.filter((id) => copiees.has(id)).length

    // Au moins une piece par appel, meme quand la base a tarde : la copie
    // avance toujours, et le navigateur ne rappelle jamais pour rien.
    let premiere = true
    while (restantes.length > 0 && (premiere || Date.now() - debut < BUDGET_MS)) {
      premiere = false
      const piece = restantes.shift()!
      const copiee =
        (await autoriserAnalyse(cible)) &&
        (await copierPieceDuGarant({
          source,
          dbSource: db,
          cible: capaciteCible,
          dbCible,
          piece,
          version: CONSENTEMENT,
        }))
      if (copiee) faites++
      else echecs.add(piece)
    }
    if (restantes.length > 0)
      return { statut: 'copie', faites, total: toutes.length, echecs: [...echecs] }

    // Tout est copie, ou tente : la base compte, ferme la porte, et rend le
    // lien de la nouvelle candidature, ou le garant continue.
    const fin = await db.rpc('terminer_presentation', {
      le_dossier: cible,
      les_echecs: Math.min(echecs.size, 20),
    })
    const derniere = fin.error ? null : lireEmission(fin.data)
    if (!derniere) return refus(fin.error?.message)
    await prevenirSiLeStatutAChange(dbCible, cible, null)
    partielle = echecs.size > 0
    basculer = await preparerActivation(cible, 'garant', derniere, true)
  } catch {
    console.error('[candidatures] presentation interrompue')
    return erreur(texte.messages.erreur)
  }

  basculer()
  redirect(partielle ? '/garant?presentation=partielle' : '/garant?presentation=faite')
}
