import 'server-only'
import type { ContexteAgence } from './contexte'
import { pilotage as pilotageFr } from '@/lib/content/pilotage'
import { horsGarantiesDeclarees, lireGarantiesDeclarees } from './candidatures'
import { lireRelancesEpuisees } from './relances-epuisees'
import { STATUTS_EN_ATTENTE, limiteSansNouvelles } from './inactivite'
import { pilotage as pilotageEn } from '@/lib/content/en/pilotage'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

export async function lirePriorites(contexte: Extract<ContexteAgence, { etat: 'rattache' }>) {
  const langue = await langueEspace()
  const pilotage = choisir(langue, pilotageFr, pilotageEn)

  const maintenant = Date.now()
  // Un dossier dont le locataire a declare une garantie d'organisme (0112)
  // n'attend ni garant ni nouvelles : il sort de ces deux comptes, comme des
  // filtres de la liste. Sans cette lecture, les comptes restent ceux d'avant.
  const horsDeclares = horsGarantiesDeclarees((await lireGarantiesDeclarees(contexte.supabase)).ids)
  return Promise.all(
    pilotage.indicateurs.map(async ({ cle }) => {
      try {
        // Les relances epuisees se lisent par une fonction (0077) : la table
        // des rappels reste fermee aux agences.
        if (cle === 'relances_epuisees') {
          const { panne, ids } = await lireRelancesEpuisees(contexte.supabase)
          return { cle, nombre: panne ? null : ids.length }
        }
        // Un dossier compte une fois, quel que soit le nombre de pieces
        // proposees : l'embarquement `!inner` filtre les dossiers, pas les lignes.
        let requete = contexte.supabase
          .from('dossiers')
          .select(cle === 'remplacement' ? 'id, complements_documentaires!inner()' : 'id', {
            count: 'exact',
            head: true,
          })
          .eq('agence_id', contexte.agence.id)
          .gt('expire_le', new Date(maintenant).toISOString())
        requete =
          cle === 'echeance'
            ? requete.lte('expire_le', new Date(maintenant + 7 * 86400000).toISOString())
            : cle === 'remplacement'
              ? requete.eq('complements_documentaires.etat', 'fourni')
              : cle === 'sans_nouvelles'
                ? requete
                    .in('statut', [...STATUTS_EN_ATTENTE])
                    .lt('activite_rappel_le', limiteSansNouvelles(maintenant))
                : cle === 'sans_garant'
                  ? requete.in('statut', [...STATUTS_EN_ATTENTE]).is('email_garant', null)
                  : requete.eq('statut', cle)
        if (horsDeclares && (cle === 'sans_nouvelles' || cle === 'sans_garant'))
          requete = requete.not('id', 'in', horsDeclares)
        const { count, error } = await requete
        return { cle, nombre: !error && Number.isSafeInteger(count) && count! >= 0 ? count : null }
      } catch {
        return { cle, nombre: null }
      }
    }),
  )
}
