import { lireRelancesEpuisees } from '@/lib/agences/relances-epuisees'
import { horsGarantiesDeclarees, lireGarantiesDeclarees } from '@/lib/agences/candidatures'
import { candidatureComplete as candidatureCompleteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as candidatureCompleteEn } from '@/lib/content/en/candidature-complete'
import { interfaceEspace as interfaceEspaceFr } from '@/lib/content/interface'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { FormulaireActivation } from '@/components/forms/FormulaireActivation'
import { PrioritesAgence } from '@/components/dossiers/PrioritesAgence'
import { AttributionsGroupees } from '@/components/dossiers/AttributionsGroupees'
import { FormulaireNomAgence } from '@/components/forms/FormulaireNomAgence'
import { FormulaireColocation } from '@/components/forms/FormulaireColocation'
import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
import { RaccourciApimo } from '@/components/dossiers/RepereApimo'
import { colocation as texteColocationFr } from '@/lib/content/colocation'
import { colocation as texteColocationEn } from '@/lib/content/en/colocation'
import { FormulaireSeuil } from '@/components/forms/FormulaireSeuil'
import { ExportRegistre } from '@/components/agences/ExportRegistre'
import { ouvrirMaDemonstration } from '@/lib/agences/action-demonstration'
import { bornesEcheance } from '@/lib/agences/echeances'
import {
  STATUTS_EN_ATTENTE,
  limiteSansNouvelles,
  pastillesDuDossier,
} from '@/lib/agences/inactivite'
import { PastillesSuivi } from '@/components/dossiers/PastillesSuivi'
import { contexteAgence } from '@/lib/agences/contexte'
import { cautionnements as cautionnementsFr } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { collaborateurs as collaborateursFr } from '@/lib/content/collaborateurs'
import { rattachement as textesRattachementFr } from '@/lib/content/rattachement'
import {
  activation as activationFr,
  statuts as statutsFr,
  tableau as tableauFr,
} from '@/lib/content/espace'
import { Repere } from '@/components/ui/Repere'
import {
  responsables as texteResponsablesFr,
  type ResponsableDossier,
} from '@/lib/content/responsables'
import { interfaceEspace as interfaceEspaceEn } from '@/lib/content/en/interface'
import { collaborateurs as collaborateursEn } from '@/lib/content/en/collaborateurs'
import { rattachement as textesRattachementEn } from '@/lib/content/en/rattachement'
import {
  activation as activationEn,
  statuts as statutsEn,
  tableau as tableauEn,
} from '@/lib/content/en/espace'
import { responsables as texteResponsablesEn } from '@/lib/content/en/responsables'
import { choisir, locale, type Langue } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'

export const generateMetadata = () => titreEspace(titresFr.espace, titresEn.espace)

type Ligne = {
  id: string
  reference: string
  email_locataire: string
  locataire_nom?: string | null
  statut: string
  cree_le: string
  expire_le: string
  demonstration: boolean
  engagements: { ratio: string | null } | { ratio: string | null }[] | null
  activite_rappel_le?: string | null
  suivi?: { etat: string }[] | null
}

// Un identifiant qu'aucun dossier ne porte : un filtre vide ne doit rien rendre.
const AUCUN_DOSSIER = '00000000-0000-0000-0000-000000000000'

// Colonne de tri par choix : l'echeance et l'inactivite se lisent de la plus
// ancienne a la plus recente, les ouvertures de la plus recente a la plus ancienne.
const colonnesTri = {
  recent: 'cree_le',
  echeance: 'expire_le',
  activite: 'activite_rappel_le',
} as const

function dateEcheanceDe(valeur: string, langue: Langue): string {
  const date = new Date(valeur)
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString(locale(langue), {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Europe/Paris',
      })
    : choisir(langue, tableauFr, tableauEn).dateIndisponible
}

function ratioDansLangue(ligne: Ligne, langue: Langue): string | null {
  const e = Array.isArray(ligne.engagements) ? ligne.engagements[0] : ligne.engagements
  return e?.ratio == null
    ? null
    : Number(e.ratio).toLocaleString(locale(langue), { minimumFractionDigits: 2 })
}

/**
 * L'espace agence : ses dossiers, et de quoi en ouvrir un.
 *
 * Le rattachement est rejoue a chaque visite, ce que la fonction supporte :
 * elle est idempotente et rend l'agence deja rattachee. Cela evite un etat
 * « compte cree mais pas rattache » qu'il faudrait rattraper autrement.
 */
export default async function PageEspace({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
} = {}) {
  const langue = await langueEspace()
  const dateEcheance = (valeur: string) => dateEcheanceDe(valeur, langue)
  const ratioDe = (ligne: Ligne) => ratioDansLangue(ligne, langue)
  const textesRattachement = choisir(langue, textesRattachementFr, textesRattachementEn)
  const collaborateurs = choisir(langue, collaborateursFr, collaborateursEn)
  const cautionnements = choisir(langue, cautionnementsFr, cautionnementsEn)
  const statuts = choisir(langue, statutsFr, statutsEn)
  const interfaceEspace = choisir(langue, interfaceEspaceFr, interfaceEspaceEn)
  const tableau = choisir(langue, tableauFr, tableauEn)
  const texteCandidature = choisir(langue, candidatureCompleteFr, candidatureCompleteEn).agence
  const texteColocation = choisir(langue, texteColocationFr, texteColocationEn)
  const activation = choisir(langue, activationFr, activationEn)
  const texteResponsables = choisir(langue, texteResponsablesFr, texteResponsablesEn)

  const contexte = await contexteAgence()
  if (contexte.etat === 'anonyme') redirect('/connexion')

  if (contexte.etat === 'non-rattache') {
    const { rattachement, email } = contexte

    if (rattachement.etat === 'nom-requis') {
      return (
        <div className="page-espace w-full max-w-[440px]">
          <h1 className="font-display text-3xl md:text-4xl">
            {textesRattachement.nomRequis.titre}
          </h1>
          <p className="text-muted mt-3 mb-8 text-[15px] leading-relaxed font-medium">
            {textesRattachement.nomRequis.texte}
          </p>
          <FormulaireNomAgence
            domaine={email.split('@')[1] ?? textesRattachement.nomRequis.domaineParDefaut}
            adresse={rattachement.independante ? email : undefined}
          />
        </div>
      )
    }

    if (rattachement.etat === 'en-attente') {
      return (
        <div className="page-espace w-full max-w-[440px] text-center">
          <h1 className="font-display text-3xl">{collaborateurs.demande.titre}</h1>
          <p className="mt-4 text-[15px] leading-relaxed font-medium">
            {collaborateurs.demande.texte(email.split('@')[1] ?? '')}
          </p>
          <p className="text-muted mt-4 text-[14px] font-medium">{collaborateurs.demande.aide}</p>
        </div>
      )
    }

    if (rattachement.etat === 'refus') {
      return (
        <div className="page-espace w-full max-w-[440px] text-center">
          <h1 className="font-display text-3xl">{textesRattachement.refus.titre}</h1>
          <p className="mt-4 text-[15px] leading-relaxed font-medium">{rattachement.message}</p>
          <p className="text-muted mt-4 text-[14px] font-medium">{textesRattachement.refus.aide}</p>
        </div>
      )
    }

    return (
      <div className="page-espace w-full max-w-[440px] text-center">
        <h1 className="font-display text-3xl">{textesRattachement.panne.titre}</h1>
        <p className="text-muted mt-4 text-[15px] font-medium">{textesRattachement.panne.texte}</p>
      </div>
    )
  }

  const { agence, role, supabase, email } = contexte
  const verifiee = agence.statut === 'verifiee'

  const recherche = (await searchParams) ?? {}
  const numero =
    typeof recherche.page === 'string' && /^[1-9]\d{0,3}$/.test(recherche.page)
      ? Number(recherche.page)
      : 1
  const champ = (valeur: unknown) => (typeof valeur === 'string' ? valeur.trim().slice(0, 120) : '')
  const reference = champ(recherche.reference)
  const emailRecherche = champ(recherche.email)
  const nomRecherche = champ(recherche.nom)
  const etatRecherche = Object.hasOwn(statuts, champ(recherche.statut))
    ? champ(recherche.statut)
    : ''
  const attribution =
    recherche.responsable === 'mes' ? 'mes' : recherche.responsable === 'sans' ? 'sans' : 'tous'
  const tri =
    recherche.tri === 'echeance' || recherche.tri === 'activite' ? recherche.tri : 'recent'
  const remplacement = recherche.remplacement === '1'
  const sansNouvelles = recherche.sans_nouvelles === '1'
  const sansGarant = recherche.sans_garant === '1'
  const relancesEpuisees = recherche.relances_epuisees === '1'
  const garantieDeclaree = recherche.garantie_declaree === '1'
  const horizon = recherche.horizon === '7' || recherche.horizon === '30' ? recherche.horizon : ''
  // Une seule horloge pour les deux bornes ; les droits restent imposes par SQL.
  const bornes = bornesEcheance(horizon)
  const motif = (valeur: string) => `%${valeur.replace(/[\\%_]/g, '\\$&')}%`
  const lienPage = (page: number) => {
    const params = new URLSearchParams({ page: String(page) })
    if (reference) params.set('reference', reference)
    if (emailRecherche) params.set('email', emailRecherche)
    if (nomRecherche) params.set('nom', nomRecherche)
    if (etatRecherche) params.set('statut', etatRecherche)
    if (attribution !== 'tous') params.set('responsable', attribution)
    if (tri !== 'recent') params.set('tri', tri)
    if (horizon) params.set('horizon', horizon)
    if (remplacement) params.set('remplacement', '1')
    if (sansNouvelles) params.set('sans_nouvelles', '1')
    if (sansGarant) params.set('sans_garant', '1')
    if (relancesEpuisees) params.set('relances_epuisees', '1')
    if (garantieDeclaree) params.set('garantie_declaree', '1')
    return `/espace?${params.toString()}` as const
  }
  let requete = supabase
    .from('dossiers')
    .select(
      remplacement
        ? 'id, reference, email_locataire, locataire_nom, statut, cree_le, expire_le, demonstration, engagements(ratio), activite_rappel_le, suivi:complements_documentaires(etat), remplacements:complements_documentaires!inner(id), affecte:affectations_dossiers()'
        : 'id, reference, email_locataire, locataire_nom, statut, cree_le, expire_le, demonstration, engagements(ratio), activite_rappel_le, suivi:complements_documentaires(etat), affecte:affectations_dossiers()',
    )
    .order(colonnesTri[tri], { ascending: tri !== 'recent' })
    .order('id', { ascending: false })
  if (bornes) requete = requete.gt('expire_le', bornes.apres).lte('expire_le', bornes.jusqua)
  if (reference) requete = requete.ilike('reference', motif(reference))
  if (emailRecherche) requete = requete.ilike('email_locataire', motif(emailRecherche))
  if (nomRecherche) requete = requete.ilike('locataire_nom', motif(nomRecherche))
  if (etatRecherche) requete = requete.eq('statut', etatRecherche)
  if (remplacement) requete = requete.eq('remplacements.etat', 'fourni')
  // Les dossiers dont le locataire a declare une garantie d'organisme (0112) :
  // cinq cents identifiants au plus, tous de l'agence. Ils n'attendent ni
  // garant ni nouvelles, et sortent donc de ces deux filtres. Une panne, ou une
  // base qui ne connait pas encore la fonction, et rien ne change ; seul le
  // filtre qui les demande arrete alors la page.
  const declares = await lireGarantiesDeclarees(supabase)
  if (declares.panne && garantieDeclaree) throw new Error('Chargement du dossier indisponible.')
  const declaresVus = new Set(declares.ids)
  const horsDeclares = horsGarantiesDeclarees(declares.ids)
  if (garantieDeclaree)
    requete = requete.in('id', declares.ids.length ? declares.ids : [AUCUN_DOSSIER])
  if (sansGarant) {
    requete = requete.in('statut', [...STATUTS_EN_ATTENTE]).is('email_garant', null)
    if (horsDeclares) requete = requete.not('id', 'in', horsDeclares)
  }
  if (sansNouvelles) {
    requete = requete
      .in('statut', [...STATUTS_EN_ATTENTE])
      .lt('activite_rappel_le', limiteSansNouvelles())
    if (horsDeclares) requete = requete.not('id', 'in', horsDeclares)
  }
  // La fonction rend au plus 500 identifiants, tous de l'agence (0077). Pour
  // le filtre, une panne arrete la page ; pour les pastilles, elle les tait.
  const epuises = await lireRelancesEpuisees(supabase)
  if (epuises.panne && relancesEpuisees) throw new Error('Chargement du dossier indisponible.')
  const idsEpuises = epuises.ids
  if (relancesEpuisees) requete = requete.in('id', idsEpuises.length ? idsEpuises : [AUCUN_DOSSIER])
  const epuisesVus = new Set(idsEpuises)
  if (attribution === 'mes')
    requete = requete.eq('affecte.membre_id', contexte.utilisateurId).not('affecte', 'is', null)
  if (attribution === 'sans')
    requete = requete.not('affecte.membre_id', 'is', null).is('affecte', null)
  const { data, error } = await requete.range((numero - 1) * 50, (numero - 1) * 50 + 50)
  if (error) throw new Error('Chargement du dossier indisponible.')
  // Deux formes de colonnes selon le filtre : l'analyseur de types de
  // supabase-js ne sait pas lire leur union, la forme commune reste `Ligne`.
  const resultats = (data ?? []) as unknown as Ligne[]
  const suivante = resultats.length > 50 && numero < 9999
  const lignes = resultats.slice(0, 50)
  const limiteInactivite = limiteSansNouvelles()
  const affectations = lignes.length
    ? await supabase.rpc('responsables_des_dossiers', { les_dossiers: lignes.map((l) => l.id) })
    : { data: [], error: null }
  if (affectations.error) throw new Error('Chargement des responsables indisponible')
  const responsables = new Map(
    ((affectations.data ?? []) as ResponsableDossier[]).map((r) => [r.dossier_id, r]),
  )

  // Un signal, pas une donnee critique : en cas d'erreur, rien ne s'affiche
  // et la page de l'equipe reste la reference.
  const demandes =
    role === 'admin' ? await supabase.rpc('rattachements_en_attente') : { data: 0, error: null }
  const demandesEnAttente =
    !demandes.error && Number.isSafeInteger(demandes.data) ? Number(demandes.data) : 0

  // Les cautionnements qui prennent fin dans les quatre-vingt-dix jours (0111).
  // Un signal lui aussi : une base qui ne connait pas encore la fonction, ou
  // une lecture en panne, et rien ne s'affiche.
  const aSurveiller = verifiee
    ? await supabase.rpc('cautionnements_a_surveiller')
    : { data: 0, error: null }
  const cautionnementsProches =
    !aSurveiller.error && Number.isSafeInteger(aSurveiller.data) ? Number(aSurveiller.data) : 0

  const seuil = agence.seuilRatio.toLocaleString(locale(langue), { minimumFractionDigits: 2 })

  return (
    <div className="page-espace w-full max-w-[1040px] self-start">
      <h1 className="font-display text-3xl md:text-4xl">{agence.nom}</h1>
      <p className="text-muted mt-2 text-[14px] font-medium">
        {tableau.connecte} <strong className="text-ink">{email}</strong>
        {role === 'admin' ? tableau.administrateur : ''}.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <a href="#nouveau-dossier" className="btn btn-principal">
          {interfaceEspace.nouveauDossier}
        </a>
      </div>

      {demandesEnAttente > 0 ? (
        <p
          role="status"
          className="bg-sky outlined mt-6 rounded-xl px-4 py-3 text-[14px] font-semibold"
        >
          {collaborateurs.demande.signal(demandesEnAttente)}{' '}
          <Link href="/espace/collaborateurs" className="underline underline-offset-4">
            {collaborateurs.demande.lien}
          </Link>
        </p>
      ) : null}

      {cautionnementsProches > 0 ? (
        <p
          role="status"
          className="bg-sky outlined mt-6 rounded-xl px-4 py-3 text-[14px] font-semibold"
        >
          {cautionnements.rappelTableau(cautionnementsProches)}{' '}
          <Link
            href="/espace/cautionnements?filtre=fin_proche"
            className="underline underline-offset-4"
          >
            {cautionnements.rappelLien}
          </Link>
        </p>
      ) : null}

      {declares.ids.length > 0 ? (
        <p
          role="status"
          className="bg-sky outlined mt-6 rounded-xl px-4 py-3 text-[14px] font-semibold"
        >
          {texteCandidature.tableau.signal(declares.ids.length)}{' '}
          <Link href="/espace?garantie_declaree=1" className="underline underline-offset-4">
            {texteCandidature.tableau.lien(declares.ids.length)}
          </Link>
        </p>
      ) : null}

      {!verifiee ? (
        <div className="bg-sun outlined shadow-brut mt-8 rounded-[18px] p-6">
          <p className="font-display text-xl">{tableau.nonVerifieeTitre}</p>
          <p className="mt-3 text-[15px] leading-relaxed font-medium">{tableau.nonVerifieeTexte}</p>

          <div className="border-ink mt-6 border-t-2 pt-6">
            <p className="font-display text-lg">{activation.titre}</p>
            <p className="mt-2 mb-5 text-[14px] leading-relaxed font-medium">{activation.texte}</p>
            {agence.activationDemandeeLe ? (
              <p className="bg-paper outlined rounded-xl px-4 py-3 text-[14px] font-semibold">
                {activation.enAttente(
                  new Date(agence.activationDemandeeLe).toLocaleDateString(locale(langue), {
                    day: 'numeric',
                    month: 'long',
                  }),
                )}
              </p>
            ) : role === 'admin' ? (
              <FormulaireActivation siren={agence.siren ?? ''} cartePro={agence.cartePro ?? ''} />
            ) : (
              <p className="text-[14px] font-medium">{activation.membre}</p>
            )}
          </div>
        </div>
      ) : null}

      <PrioritesAgence contexte={contexte} />
      <section className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{tableau.dossiers}</h2>

        <form
          key={JSON.stringify([
            reference,
            emailRecherche,
            nomRecherche,
            etatRecherche,
            attribution,
            tri,
            horizon,
            remplacement,
            sansNouvelles,
            sansGarant,
            relancesEpuisees,
            garantieDeclaree,
          ])}
          action="/espace"
          method="get"
          className="border-ink/10 bg-cream/60 mt-5 grid items-end gap-4 rounded-xl border p-4 sm:grid-cols-2"
        >
          <label className="min-w-0 flex-1 text-sm font-semibold">
            {tableau.rechercheReference}
            <input
              name="reference"
              defaultValue={reference}
              maxLength={120}
              className="outlined mt-2 w-full rounded-lg px-3 py-2"
            />
          </label>
          <label className="min-w-0 flex-1 text-sm font-semibold">
            {tableau.rechercheEmail}
            <input
              name="email"
              // Une recherche sur l'adresse d'un tiers : le navigateur n'a
              // pas a proposer celle de la personne connectee.
              autoComplete="off"
              defaultValue={emailRecherche}
              maxLength={120}
              className="outlined mt-2 w-full rounded-lg px-3 py-2"
            />
          </label>
          <details
            open={Boolean(
              nomRecherche ||
              etatRecherche ||
              attribution !== 'tous' ||
              horizon ||
              tri !== 'recent' ||
              remplacement ||
              sansNouvelles ||
              sansGarant ||
              relancesEpuisees ||
              garantieDeclaree,
            )}
            className="border-ink/15 border-t pt-2 sm:col-span-2"
          >
            <summary className="cursor-pointer text-sm font-bold">{tableau.filtresAvances}</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <label className="min-w-0 text-sm font-semibold">
                {tableau.rechercheNom}
                <input
                  name="nom"
                  defaultValue={nomRecherche}
                  maxLength={120}
                  className="outlined mt-2 w-full rounded-lg px-3 py-2"
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {texteResponsables.statut}
                <select
                  name="statut"
                  defaultValue={etatRecherche}
                  className="outlined bg-paper mt-2 w-full rounded-lg px-3 py-2"
                >
                  <option value="">{texteResponsables.tousStatuts}</option>
                  {Object.entries(statuts).map(([v, s]) => (
                    <option key={v} value={v}>
                      {s.libelle}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {texteResponsables.filtre}
                <select
                  name="responsable"
                  defaultValue={attribution}
                  className="outlined bg-paper mt-2 w-full rounded-lg px-3 py-2"
                >
                  {Object.entries(texteResponsables.filtres).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <div className="min-w-0 text-sm font-semibold">
                <label htmlFor="tri-dossiers">{tableau.tri}</label>
                <select
                  id="tri-dossiers"
                  name="tri"
                  defaultValue={tri}
                  className="outlined bg-paper mt-2 w-full rounded-lg px-3 py-2"
                >
                  <option value="recent">{tableau.tris.recent}</option>
                  <option value="echeance">{tableau.tris.echeance}</option>
                  <option value="activite">{tableau.tris.activite}</option>
                </select>
              </div>
              <div className="min-w-0 text-sm font-semibold">
                <label htmlFor="horizon-dossiers">{tableau.horizon}</label>
                <select
                  id="horizon-dossiers"
                  name="horizon"
                  defaultValue={horizon}
                  aria-describedby="aide-echeance"
                  className="outlined bg-paper mt-2 w-full rounded-lg px-3 py-2"
                >
                  <option value="">{tableau.horizons.tous}</option>
                  <option value="7">{tableau.horizons.sept}</option>
                  <option value="30">{tableau.horizons.trente}</option>
                </select>
              </div>
              <p id="aide-echeance" className="text-muted text-sm sm:col-span-2">
                {tableau.aideEcheance}
              </p>
              <label className="flex items-start gap-3 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  name="remplacement"
                  value="1"
                  defaultChecked={remplacement}
                  className="mt-0.5 size-5 shrink-0"
                />
                {tableau.remplacement}
              </label>
              <label className="flex items-start gap-3 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  name="sans_nouvelles"
                  value="1"
                  defaultChecked={sansNouvelles}
                  className="mt-0.5 size-5 shrink-0"
                />
                {tableau.sansNouvelles}
              </label>
              <label className="flex items-start gap-3 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  name="sans_garant"
                  value="1"
                  defaultChecked={sansGarant}
                  className="mt-0.5 size-5 shrink-0"
                />
                {tableau.sansGarant}
              </label>
              <label className="flex items-start gap-3 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  name="relances_epuisees"
                  value="1"
                  defaultChecked={relancesEpuisees}
                  className="mt-0.5 size-5 shrink-0"
                />
                {tableau.relancesEpuisees}
              </label>
              <label className="flex items-start gap-3 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  name="garantie_declaree"
                  value="1"
                  defaultChecked={garantieDeclaree}
                  className="mt-0.5 size-5 shrink-0"
                />
                {texteCandidature.tableau.filtre}
              </label>
            </div>
          </details>
          <button type="submit" className="btn btn-principal">
            {tableau.rechercher}
          </button>
          {reference ||
          emailRecherche ||
          nomRecherche ||
          etatRecherche ||
          attribution !== 'tous' ||
          horizon ||
          remplacement ||
          sansNouvelles ||
          sansGarant ||
          relancesEpuisees ||
          garantieDeclaree ||
          tri !== 'recent' ? (
            <Link href="/espace" className="lien-espace">
              {tableau.effacer}
            </Link>
          ) : null}
        </form>

        {lignes.length === 0 ? (
          <p className="text-muted mt-4 text-[15px] font-medium">
            {numero > 1 ||
            reference ||
            emailRecherche ||
            nomRecherche ||
            etatRecherche ||
            attribution !== 'tous' ||
            horizon ||
            remplacement ||
            sansNouvelles ||
            sansGarant ||
            relancesEpuisees ||
            garantieDeclaree ||
            tri !== 'recent'
              ? tableau.aucunResultat
              : tableau.aucun}
          </p>
        ) : (
          <div className="mt-6">
            <ul className="grid gap-4 lg:hidden" aria-label={tableau.dossiers}>
              {lignes.map((ligne) => {
                const statut = statuts[ligne.statut] ?? statuts.ouvert!
                const ratio = ratioDe(ligne)
                return (
                  <li key={ligne.id} className="border-ink/15 bg-paper rounded-xl border p-4">
                    <Link
                      href={`/espace/dossiers/${ligne.id}`}
                      className="text-cobalt border-ink/10 mb-4 flex min-h-[44px] items-center border-b pb-3 font-bold break-all underline-offset-4 hover:underline"
                    >
                      {ligne.reference}
                    </Link>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
                      <div className="col-span-2">
                        <dt className="text-muted text-xs font-bold">
                          {tableau.colonnes.locataire}
                        </dt>
                        <dd className="font-medium break-all">
                          {ligne.locataire_nom ? (
                            <span className="block font-bold">{ligne.locataire_nom}</span>
                          ) : null}
                          {ligne.email_locataire}
                          {ligne.demonstration ? (
                            <span className="block text-xs font-bold">{tableau.demonstration}</span>
                          ) : null}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-muted mb-1 text-xs font-bold">
                          {tableau.colonnes.statut}
                        </dt>
                        <dd>
                          <Repere ton={statut.ton} className="text-[13px]">
                            {statut.libelle}
                          </Repere>
                          <PastillesSuivi
                            pastilles={pastillesDuDossier(
                              {
                                ...ligne,
                                relances_epuisees: epuisesVus.has(ligne.id),
                                garantie_declaree: declaresVus.has(ligne.id),
                              },
                              limiteInactivite,
                            )}
                          />
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-muted text-xs font-bold">{texteResponsables.titre}</dt>
                        <dd>
                          {responsables.get(ligne.id)?.responsable_id
                            ? (responsables.get(ligne.id)?.responsable_email ??
                              texteResponsables.indisponible)
                            : texteResponsables.aucun}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted text-xs font-bold">{tableau.colonnes.ratio}</dt>
                        <dd>
                          {ratio ? (
                            `${ratio}×`
                          ) : (
                            <span className="text-muted font-medium">
                              {declaresVus.has(ligne.id)
                                ? texteCandidature.tableau.sansRatio
                                : tableau.ratioAVenir}
                            </span>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted text-xs font-bold">{tableau.colonnes.ouvert}</dt>
                        <dd>
                          {new Date(ligne.cree_le).toLocaleDateString(locale(langue), {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                          <span className="mt-1 block text-xs">
                            {tableau.finCoffre(dateEcheance(ligne.expire_le))}
                          </span>
                        </dd>
                      </div>
                    </dl>
                  </li>
                )
              })}
            </ul>
            <div
              className="border-ink/15 hidden overflow-x-auto rounded-[14px] border lg:block"
              tabIndex={0}
              role="region"
              aria-label={tableau.dossiers}
            >
              <table className="w-full text-left text-[14px]">
                <caption className="sr-only">{tableau.dossiers}</caption>
                <thead className="bg-sky/20 border-ink/15 border-b text-xs font-bold">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      {tableau.colonnes.reference}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tableau.colonnes.locataire}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tableau.colonnes.statut}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {texteResponsables.titre}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tableau.colonnes.ratio}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tableau.colonnes.ouvert}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((ligne) => {
                    const statut = statuts[ligne.statut] ?? statuts.ouvert!
                    const ratio = ratioDe(ligne)
                    return (
                      <tr
                        key={ligne.id}
                        className="border-ink/10 hover:bg-cream/60 border-b last:border-0"
                      >
                        <th scope="row" className="px-4 py-3 font-bold">
                          <Link
                            href={`/espace/dossiers/${ligne.id}`}
                            className="text-cobalt inline-flex min-h-[44px] items-center underline-offset-4 hover:underline"
                          >
                            {ligne.reference}
                          </Link>
                        </th>
                        <td className="px-4 py-3 font-medium">
                          {ligne.locataire_nom ? (
                            <span className="block font-bold">{ligne.locataire_nom}</span>
                          ) : null}
                          {ligne.email_locataire}
                          {ligne.demonstration ? (
                            <span className="text-muted ml-2 text-[11px] font-bold tracking-wide uppercase">
                              {tableau.demonstration}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <Repere ton={statut.ton} className="text-[13px]">
                            {statut.libelle}
                          </Repere>
                          <PastillesSuivi
                            pastilles={pastillesDuDossier(
                              {
                                ...ligne,
                                relances_epuisees: epuisesVus.has(ligne.id),
                                garantie_declaree: declaresVus.has(ligne.id),
                              },
                              limiteInactivite,
                            )}
                          />
                        </td>
                        <td className="px-4 py-3 text-sm break-all">
                          {responsables.get(ligne.id)?.responsable_id
                            ? (responsables.get(ligne.id)?.responsable_email ??
                              texteResponsables.indisponible)
                            : texteResponsables.aucun}
                        </td>
                        <td className="px-4 py-3 font-medium">
                          {ratio ? (
                            `${ratio}×`
                          ) : (
                            <span className="text-muted font-medium">
                              {declaresVus.has(ligne.id)
                                ? texteCandidature.tableau.sansRatio
                                : tableau.ratioAVenir}
                            </span>
                          )}
                        </td>
                        <td className="text-muted px-4 py-3 font-medium">
                          {new Date(ligne.cree_le).toLocaleDateString(locale(langue), {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                          <span className="mt-1 block text-xs">
                            {tableau.finCoffre(dateEcheance(ligne.expire_le))}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <nav
          aria-label={tableau.pagination}
          className="mt-5 flex flex-wrap items-center gap-4 text-sm font-semibold"
        >
          {numero > 1 ? (
            <Link href={lienPage(numero - 1)} className="underline">
              {tableau.precedente}
            </Link>
          ) : null}
          <span>{tableau.page(numero)}</span>
          {suivante ? (
            <Link href={lienPage(numero + 1)} className="underline">
              {tableau.suivante}
            </Link>
          ) : null}
        </nav>
      </section>

      <section id="nouveau-dossier" className="panneau-espace mt-8 grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="text-xl font-bold">{tableau.nouveau}</h2>
          <div className="mt-6">
            <FormulaireNouveauDossier verifiee={verifiee} />
          </div>
          <RaccourciApimo contexte={contexte} />
        </div>
        <div className="bg-sky outlined self-start rounded-[18px] p-6">
          <p className="font-display text-lg">{tableau.demoTitre}</p>
          <p className="mt-2 text-[14px] leading-relaxed font-medium">{tableau.demoAide}</p>
          {/* Une action serveur sans etat : elle se termine toujours par une
                redirection, vers le dossier de demonstration ou vers l'espace. */}
          <form action={ouvrirMaDemonstration} className="mt-4">
            <button type="submit" className="btn btn-secondaire">
              {tableau.demoBouton}
            </button>
          </form>
        </div>
      </section>

      <section id="nouvelle-colocation" className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{texteColocation.formulaire.titre}</h2>
        <p className="text-muted mt-2 mb-5 max-w-[640px] text-[14px] font-medium">
          {texteColocation.formulaire.aide}
        </p>
        <div className="max-w-[560px]">
          <FormulaireColocation verifiee={verifiee} />
        </div>
      </section>

      <AttributionsGroupees
        contexte={contexte}
        lignes={lignes}
        responsables={responsables}
        pageEquipe={recherche.equipe}
        baseUrl={lienPage(numero)}
      />
      {verifiee ? (
        <div className="mt-8">
          <ExportRegistre registre="dossiers" />
        </div>
      ) : null}
      <section className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{tableau.seuilTitre}</h2>
        <p className="text-muted mt-2 mb-6 text-[13px] leading-relaxed font-medium">
          {tableau.seuilAide}
        </p>
        {role === 'admin' ? (
          <FormulaireSeuil seuilActuel={seuil} />
        ) : (
          <p className="text-[14px] font-medium">{tableau.seuilLecture(seuil)}</p>
        )}
      </section>
    </div>
  )
}
