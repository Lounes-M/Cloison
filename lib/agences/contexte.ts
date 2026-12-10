import 'server-only'
import { redirect } from 'next/navigation'

import { clientAgence, utilisateurCourant } from '@/lib/acces/agence'
import { rattacher, type Rattachement } from './rattachement'

/**
 * Ce que toute page de l'espace agence a besoin de savoir avant de rendre.
 *
 * Qui est connecte, a quelle agence, avec quel role, et si l'agence est
 * verifiee. Une seule fonction, pour que la question soit posee de la meme
 * facon partout : un deuxieme chemin serait un deuxieme endroit ou se tromper.
 */

export type Agence = {
  id: string
  nom: string
  domaine: string
  /** L'adresse grand public d'une agence independante ; `null` pour une agence a domaine. */
  adresseIndependante: string | null
  statut: 'decouverte' | 'verifiee' | 'suspendue'
  seuilRatio: number
  siren: string | null
  cartePro: string | null
  activationDemandeeLe: string | null
}

export type ContexteAgence =
  | { etat: 'anonyme' }
  | {
      etat: 'non-rattache'
      rattachement: Exclude<Rattachement, { etat: 'rattache' }>
      email: string
    }
  | {
      etat: 'rattache'
      email: string
      utilisateurId: string
      agence: Agence
      role: 'admin' | 'membre'
      supabase: Awaited<ReturnType<typeof clientAgence>>
    }

export async function contexteAgence(): Promise<ContexteAgence> {
  const utilisateur = await utilisateurCourant()
  if (!utilisateur) return { etat: 'anonyme' }

  const verification = await clientAgence()
  const { data: niveau, error: niveauErreur } =
    await verification.auth.mfa.getAuthenticatorAssuranceLevel()
  if (niveauErreur || niveau?.currentLevel !== 'aal2') redirect('/connexion/securite')

  const email = utilisateur.email ?? ''
  const rattachement = await rattacher()
  if (rattachement.etat !== 'rattache') return { etat: 'non-rattache', rattachement, email }

  const supabase = await clientAgence()
  const COLONNES = 'id, nom, domaine, statut, seuil_ratio, siren, carte_pro, activation_demandee_le'
  const lireAgence = (colonnes: string) =>
    supabase.from('agences').select(colonnes).eq('id', rattachement.agenceId).maybeSingle()
  const [lecture, { data: membre }] = await Promise.all([
    lireAgence(`${COLONNES}, adresse_independante`),
    supabase
      .from('membres_agence')
      .select('role')
      .eq('utilisateur_id', utilisateur.id)
      .maybeSingle(),
  ])
  // Entre le deploiement et l'application de la 0106, la colonne n'existe pas
  // encore : sans cette seconde lecture, toutes les agences seraient renvoyees
  // a la connexion pendant ce laps de temps.
  const { data } = lecture.error ? await lireAgence(COLONNES) : lecture
  const agence = data as Record<string, unknown> | null

  // Rattache mais sans agence lisible : incoherent, et on ne devine pas.
  if (!agence || agence.statut === 'suspendue') return { etat: 'anonyme' }

  return {
    etat: 'rattache',
    email,
    utilisateurId: utilisateur.id,
    agence: {
      id: String(agence.id),
      nom: String(agence.nom),
      domaine: String(agence.domaine),
      adresseIndependante:
        agence.adresse_independante == null ? null : String(agence.adresse_independante),
      statut: agence.statut as Agence['statut'],
      seuilRatio: Number(agence.seuil_ratio),
      siren: agence.siren == null ? null : String(agence.siren),
      cartePro: agence.carte_pro == null ? null : String(agence.carte_pro),
      activationDemandeeLe:
        agence.activation_demandee_le == null ? null : String(agence.activation_demandee_le),
    },
    role: membre?.role === 'admin' ? 'admin' : 'membre',
    supabase,
  }
}
