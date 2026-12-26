import { maColocation } from '@/lib/acces/ma-colocation'
import { colocation as texteColocationFr } from '@/lib/content/colocation'
import { colocation as texteColocationEn } from '@/lib/content/en/colocation'
import { SommaireDossier } from '@/components/layout/SommaireDossier'
import { PanneauCandidatures } from '@/components/dossiers/PanneauCandidatures'
import { PanneauInvitation } from '@/components/dossiers/PanneauInvitation'
import { ResteAFaireLocataire } from '@/components/dossiers/ResteAFaireLocataire'
import { suiviLocataire, type CleExplication } from '@/lib/locataire/reste-a-faire'
import { FriseAvancement } from '@/components/dossiers/FriseAvancement'
import { frise as friseFr } from '@/lib/content/frise'
import { friseDepuisEtape } from '@/lib/dossiers/frise'
import { interfaceEspace as interfaceEspaceFr } from '@/lib/content/interface'
import { FormulaireCandidature } from '@/components/forms/FormulaireCandidature'
import { FormulaireContinuite } from '@/components/forms/FormulaireContinuite'
import { FormulaireDossierFacile } from '@/components/forms/FormulaireDossierFacile'
import { FormulaireGarantieDeclaree } from '@/components/forms/FormulaireGarantieDeclaree'
import { SupportDossier } from '@/components/dossiers/SupportDossier'
import { redirect } from 'next/navigation'

import { FormulaireGarant } from '@/components/forms/FormulaireGarant'
import { FormulaireLoyer } from '@/components/forms/FormulaireLoyer'
import { FormulaireSecondGarant } from '@/components/forms/FormulaireSecondGarant'
import { agenceDuDossier } from '@/lib/acces/agence-du-dossier'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { agenceDuDossier as texteAgenceFr } from '@/lib/content/agence-du-dossier'
import { candidatureComplete as candidatureCompleteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as candidatureCompleteEn } from '@/lib/content/en/candidature-complete'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { aReglerSelon, lireMesCandidatures } from '@/lib/candidatures/lecture'
import { autreCandidature as autreCandidatureFr } from '@/lib/content/autre-candidature'
import { autreCandidature as autreCandidatureEn } from '@/lib/content/en/autre-candidature'
import { lireMonInvitation } from '@/lib/invitations/lecture'
import {
  demanderPresentationAuGarant,
  retirerDemandePresentation,
} from '@/lib/locataire/action-autre-candidature'
import { lireMaCandidature } from '@/lib/locataire/candidature'
import {
  bandeauOuvert as bandeauOuvertFr,
  espace as espaceFr,
  secondGarant as texteSecondFr,
  statutsSansAgence as statutsSansAgenceFr,
  statuts as statutsFr,
} from '@/lib/content/locataire'
import { mentionTva as mentionTvaFr, versionConditions } from '@/lib/content/juridique'
import { editeur } from '@/lib/juridique/editeur'
import {
  paiementLocataire as paiementLocataireFr,
  tarifs,
  euros as eurosFr,
} from '@/lib/content/tarifs'
import { payerMonDossier } from '@/lib/locataire/action-paiement'
import { cn } from '@/lib/utils'
import { frise as friseEn } from '@/lib/content/en/frise'
import { interfaceEspace as interfaceEspaceEn } from '@/lib/content/en/interface'
import { agenceDuDossier as texteAgenceEn } from '@/lib/content/en/agence-du-dossier'
import {
  bandeauOuvert as bandeauOuvertEn,
  espace as espaceEn,
  secondGarant as texteSecondEn,
  statutsSansAgence as statutsSansAgenceEn,
  statuts as statutsEn,
} from '@/lib/content/en/locataire'
import { mentionTva as mentionTvaEn } from '@/lib/content/en/juridique'
import { paiementLocataire as paiementLocataireEn, euros as eurosEn } from '@/lib/content/en/tarifs'
import { choisir, lien, locale } from '@/lib/i18n'
import { resteARegler } from '@/lib/locataire/paiement-requis'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'

export const generateMetadata = () => titreEspace(titresFr.locataire, titresEn.locataire)

function phraseEtape(
  cle: CleExplication,
  textes: {
    bandeau: { loyer: string; paiement: string; garant: string; attente: string; garantie: string }
    sansAgence: Record<string, string>
    statuts: Record<string, { explication: string }>
  },
): string {
  switch (cle) {
    case 'garantie':
      return textes.bandeau.garantie
    case 'loyer':
      return textes.bandeau.loyer
    case 'paiement':
      return textes.bandeau.paiement
    case 'garant':
      return textes.bandeau.garant
    case 'attente':
      return textes.bandeau.attente
    case 'depot':
      return textes.statuts.depot_en_cours!.explication
    case 'rattachement':
      return textes.sansAgence.complet!
    case 'invitation':
      return textes.sansAgence.invitation!
    case 'decision':
      return textes.statuts.complet!.explication
    case 'insuffisant':
      return textes.statuts.garant_insuffisant!.explication
    case 'insuffisantSansAgence':
      return textes.sansAgence.garant_insuffisant!
    case 'signature':
      return textes.statuts.transmis!.explication
    case 'signe':
      return textes.statuts.signe!.explication
    case 'refuse':
      return textes.statuts.refuse!.explication
    case 'expire':
      return textes.statuts.expire!.explication
    default:
      return textes.statuts.ouvert!.explication
  }
}

const tons = {
  sky: 'bg-sky',
  sun: 'bg-sun',
  mint: 'bg-mint',
  flame: 'bg-flame text-ink',
  paper: 'bg-paper',
} as const

/**
 * L'espace du locataire.
 *
 * Il voit ou en est son dossier, et rien d'autre. Ce n'est pas cette page qui
 * le garantit : c'est la base, qui ne lui rend ni ligne d'`engagements` ni
 * ligne de `pieces`, quelle que soit la requete. Cette page se contente de ne
 * pas les demander, et d'afficher un statut dont aucune valeur ne laisse
 * deduire un montant.
 */
export default async function PageLocataire({
  searchParams,
}: {
  searchParams: Promise<{ paiement?: string; candidature?: string; presentation?: string }>
}) {
  const langue = await langueEspace()
  const statuts = choisir(langue, statutsFr, statutsEn)
  const espace = choisir(langue, espaceFr, espaceEn)
  const texteAgence = choisir(langue, texteAgenceFr, texteAgenceEn)
  const texteColocation = choisir(langue, texteColocationFr, texteColocationEn)
  const frise = choisir(langue, friseFr, friseEn)
  const interfaceEspace = choisir(langue, interfaceEspaceFr, interfaceEspaceEn)
  const texteSecond = choisir(langue, texteSecondFr, texteSecondEn)
  const paiementLocataire = choisir(langue, paiementLocataireFr, paiementLocataireEn)
  const euros = choisir(langue, eurosFr, eurosEn)
  const mentionTva = choisir(langue, mentionTvaFr, mentionTvaEn)
  const candidatureComplete = choisir(langue, candidatureCompleteFr, candidatureCompleteEn)
  const texteCandidature = candidatureComplete.locataire
  const texteInvitation = choisir(langue, invitationFr, invitationEn).locataire
  const candidatureNouvelOnglet = candidatureComplete.nouvelOnglet
  const texteRecherche = choisir(langue, autreCandidatureFr, autreCandidatureEn).locataire

  const { paiement, candidature: issueCandidature, presentation: issue } = await searchParams
  const porteur = await capaciteDepuisCookies()
  if (!porteur) redirect('/lien-invalide')
  if (porteur.capacite.partie !== 'locataire') redirect('/garant')

  const supabase = clientPorteurDeLien(porteur.jeton)
  const { data: dossier, error: erreurDossier } = await supabase
    .from('dossiers')
    .select(
      'reference, statut, email_garant, expire_le, loyer_cents, paye_le, agence_id, demonstration, rattache_par_locataire, loyer_verrouille, garant_verrouille',
    )
    .eq('id', porteur.capacite.dossierId)
    .maybeSingle()

  if (erreurDossier) throw new Error('Chargement du dossier indisponible.')

  // Un jeton valide sans dossier lisible : le dossier a ete efface. Le lien est
  // donc perime, meme si sa signature tient encore.
  if (!dossier) redirect('/lien-invalide')

  // Le lien DossierFacile et la garantie declaree (0112) n'existent que dans
  // un dossier d'agence. Une lecture d'appoint : sans elle, la page s'affiche
  // comme avant.
  const candidature =
    dossier.agence_id && !dossier.demonstration ? await lireMaCandidature(supabase) : null
  const jour = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })
  const garantie = candidature?.garantie
    ? {
        organisme: candidature.garantie.organisme,
        nom: candidature.garantie.nom,
        declareeLe: jour(candidature.garantie.declaree_le),
      }
    : null
  const partage = candidature?.dossierfacile
    ? {
        sorte: candidature.dossierfacile.sorte,
        partageLe: jour(candidature.dossierfacile.partage_le),
        ouvertures: candidature.dossierfacile.ouvertures,
        ouvertLe: candidature.dossierfacile.ouvert_le
          ? jour(candidature.dossierfacile.ouvert_le)
          : null,
      }
    : null
  const dossierLocataire = Boolean(candidature && (candidature.partageable || partage))

  const ouvert = ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant'].includes(
    String(dossier.statut),
  )
  // L'invitation d'une agence absente de Cloison (0114) n'existe que sur un
  // dossier ouvert et sans agence. Une lecture d'appoint, comme la candidature.
  const invitation =
    ouvert && !dossier.agence_id && !dossier.demonstration
      ? await lireMonInvitation(supabase)
      : null

  // La recherche du locataire (0115) : ses autres candidatures, la demande
  // faite a son garant, et ce que la base dit du paiement de celle-ci. Une
  // lecture d'appoint : sans elle, la regle de l'ecran decide, comme avant.
  const recherche = dossier.demonstration ? null : await lireMesCandidatures(supabase)
  const presentation = recherche?.presentation ?? null

  const statut = statuts[String(dossier.statut)] ?? statuts.ouvert!
  const faits = {
    statut: String(dossier.statut),
    loyerDeclare: dossier.loyer_cents != null,
    aRegler: aReglerSelon(recherche, resteARegler(dossier)),
    garantDesigne: Boolean(dossier.email_garant),
    agence: Boolean(dossier.agence_id),
    demonstration: Boolean(dossier.demonstration),
    garantieDeclaree: Boolean(garantie),
    agenceInvitee: Boolean(invitation),
  }
  const lecture = suiviLocataire(faits)
  const explication = phraseEtape(lecture.cle, {
    bandeau: choisir(langue, bandeauOuvertFr, bandeauOuvertEn),
    sansAgence: choisir(langue, statutsSansAgenceFr, statutsSansAgenceEn),
    statuts,
  })
  const garant = dossier.email_garant ? String(dossier.email_garant) : null
  // Le second garant n'existe que dans un dossier d'agence (0067).
  const secondPossible = Boolean(dossier.agence_id) && !dossier.demonstration && Boolean(garant)
  let second: string | null = null
  let secondLibre = false
  if (secondPossible) {
    const { data, error } = await supabase.rpc('mon_second_garant')
    if (error) throw new Error('Chargement du dossier indisponible.')
    second = typeof data === 'string' && data.length > 0 ? data : null
    if (second) {
      const { data: libre, error: erreurLibre } = await supabase.rpc('second_garant_libre')
      if (erreurLibre) throw new Error('Chargement du dossier indisponible.')
      secondLibre = libre === true
    }
  }

  // Ce que le locataire achete, c'est le lien de son garant. Un dossier ouvert
  // a l'invitation d'une agence, ou une demonstration, n'attend rien de lui.
  const aRegler = faits.aRegler
  let prixDossier: number = tarifs.locataireCents
  let versionTarif: string = tarifs.versionLocataire
  if (aRegler) {
    const { data, error } = await supabase.rpc('mon_tarif_paiement')
    if (error || !Array.isArray(data) || data.length > 1) throw new Error('Tarif indisponible')
    if (data.length === 1) {
      const prix = data[0]
      if (
        !prix ||
        !Number.isSafeInteger(prix.montant_cents) ||
        prix.montant_cents < 1 ||
        prix.montant_cents > 100000000 ||
        prix.devise !== 'eur' ||
        typeof prix.tarif_version !== 'string' ||
        !/^[a-z0-9-]{1,64}$/.test(prix.tarif_version)
      )
        throw new Error('Tarif indisponible')
      prixDossier = prix.montant_cents
      versionTarif = prix.tarif_version
    }
  }
  const suivi = dossier.agence_id ? await agenceDuDossier(supabase) : null
  const coloc = dossier.agence_id ? await maColocation(supabase) : null
  const loyer =
    dossier.loyer_cents == null ? '' : (Number(dossier.loyer_cents) / 100).toLocaleString('fr-FR')
  const expire = new Date(String(dossier.expire_le)).toLocaleDateString(locale(langue), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  })

  // Une demande faite au garant attend sa reponse : le formulaire habituel
  // laisse la place a son suivi. Apres un refus, il revient.
  const demandeEnCours = ouvert && presentation?.etat === 'demandee'
  const proposerPresentation =
    ouvert && recherche?.proposable === true && recherche.garant_origine !== null
  const candidatureCourante = recherche?.candidatures.find((c) => c.courante) ?? null
  const afficherCandidatures = Boolean(
    recherche && (recherche.ouvrable || recherche.candidatures.length > 1),
  )
  const instantDeParis = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })

  const restant = ouvert ? lecture.gestes : null
  const saisieLoyer = ouvert && !dossier.loyer_verrouille && !coloc
  const proposerCandidature = ouvert && !dossier.agence_id && !dossier.demonstration
  const proposerContinuite = ouvert && !dossier.agence_id
  // Une fois le dossier regle, candidater ou transmettre n'est plus le geste
  // du moment, y compris pendant la decision : le repli ne depend plus du
  // seul statut `depot_en_cours`.
  const rattachementSecondaire =
    Boolean(dossier.paye_le) && (proposerCandidature || proposerContinuite)
  const rattachement = (
    <>
      {proposerCandidature ? (
        <FormulaireCandidature dossierId={porteur.capacite.dossierId} />
      ) : null}
      {proposerContinuite ? (
        <FormulaireContinuite
          mode="agence"
          dossierId={porteur.capacite.dossierId}
          regle={Boolean(dossier.paye_le)}
          invitationEnCours={Boolean(invitation)}
        />
      ) : null}
    </>
  )

  function blocPaiement() {
    if (!dossier || !porteur) return null
    if (!aRegler && !dossier.paye_le) return null
    return (
      <section id="paiement" tabIndex={-1} className="panneau-espace mt-6">
        <h2 className="text-xl font-bold">{paiementLocataire.titre}</h2>
        {paiement === 'ok' && !dossier.paye_le ? (
          <p className="bg-sun outlined mt-4 rounded-xl px-4 py-3 text-[14px] font-semibold">
            {paiementLocataire.enAttente}
          </p>
        ) : null}
        {paiement === 'ok' && dossier.paye_le ? (
          <p className="message-succes mt-4">{paiementLocataire.confirme}</p>
        ) : null}
        {paiement === 'annule' ? (
          <p className="bg-paper outlined mt-4 rounded-xl px-4 py-3 text-[14px] font-semibold">
            {paiementLocataire.annule}
          </p>
        ) : null}
        {paiement === 'accords' ? (
          <p role="alert" className="message-erreur mt-4">
            {paiementLocataire.accordsManquants}
          </p>
        ) : null}
        {paiement === 'indisponible' ? (
          <p className="message-erreur mt-4">{paiementLocataire.indisponible}</p>
        ) : null}

        {dossier.paye_le ? (
          <p className="text-muted mt-3 text-[14px] font-medium">
            {paiementLocataire.regle_le(
              new Date(String(dossier.paye_le)).toLocaleDateString(locale(langue), {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'Europe/Paris',
              }),
            )}
          </p>
        ) : (
          <div className="bg-sky outlined shadow-brut mt-4 rounded-[18px] p-6">
            <p className="font-display text-3xl">{euros(prixDossier)}</p>
            <p className="mt-1 text-[13px] font-semibold">
              {editeur().tva ? mentionTva.ttc : mentionTva.franchise}
            </p>
            <p className="mt-2 text-[15px] leading-relaxed font-medium">
              {paiementLocataire.texte}
            </p>
            {/* La retractation au prorata s'affiche AVANT de payer, avec la
                demande d'execution immediate qu'elle suppose (L221-25). */}
            <p className="text-muted mt-3 text-[13px] leading-relaxed font-medium">
              {paiementLocataire.regle}
            </p>
            <form action={payerMonDossier} className="mt-5">
              <input type="hidden" name="tarif_version" value={versionTarif} />
              <input type="hidden" name="montant_cents" value={prixDossier} />
              <input type="hidden" name="dossier" value={porteur.capacite.dossierId} />
              <input type="hidden" name="conditions_version" value={versionConditions} />
              <label className="mb-3 flex items-start gap-3 text-[14px] leading-relaxed font-medium">
                <input type="checkbox" name="accord_conditions" required className="mt-1 size-4" />
                <span>
                  {paiementLocataire.accordConditions}{' '}
                  <a href={lien(langue, '/conditions')} className="underline underline-offset-4">
                    {paiementLocataire.lienConditions}
                  </a>
                </span>
              </label>
              <label className="mb-5 flex items-start gap-3 text-[14px] leading-relaxed font-medium">
                <input
                  type="checkbox"
                  name="execution_immediate"
                  required
                  className="mt-1 size-4"
                />
                <span>{paiementLocataire.executionImmediate}</span>
              </label>
              <button type="submit" className="btn btn-principal btn-grand">
                {paiementLocataire.boutonPour(prixDossier)}
              </button>
            </form>
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="page-espace w-full max-w-[640px]">
      <p className="text-muted text-[13px] font-bold tracking-wide uppercase">
        {espace.reference} {String(dossier.reference)}
      </p>
      <h1 className="font-display mt-2 text-3xl md:text-4xl">{espace.titre}</h1>

      {issueCandidature === 'ouverte' && recherche ? (
        <p role="status" className="message-succes mt-6">
          {candidatureCourante?.agence
            ? texteRecherche.messages.ouverte(candidatureCourante.agence)
            : texteRecherche.messages.ouverteSansNom}{' '}
          {demandeEnCours && presentation?.garant
            ? texteRecherche.messages.demandePartie(presentation.garant)
            : aRegler
              ? texteRecherche.messages.reglerDabord
              : garant
                ? ''
                : texteRecherche.messages.garantADesigner}
        </p>
      ) : null}
      {issueCandidature === 'indisponible' ? (
        <p role="alert" className="message-erreur mt-6">
          {texteRecherche.erreurs.bascule}
        </p>
      ) : null}

      <div className={cn('outlined shadow-brut mt-8 rounded-[18px] p-6', tons[statut.ton])}>
        <p className="text-xl font-bold">{statut.libelle}</p>
        <p className="mt-2 text-[15px] leading-relaxed font-medium">{explication}</p>
        {dossier.statut === 'refuse' && recherche?.ouvrable ? (
          <p className="mt-3 text-[15px] font-bold">
            <a href="#candidatures" className="underline underline-offset-4">
              {texteRecherche.apresRefus}
            </a>
          </p>
        ) : null}
      </div>
      {suivi ? (
        <p className="mt-4 text-[14px] leading-relaxed font-semibold">
          {texteAgence.locataire(suivi)}
        </p>
      ) : null}

      {dossier.paye_le ? blocPaiement() : null}

      <FriseAvancement
        titre={frise.locataire.titre}
        etapes={friseDepuisEtape(lecture.etape, langue, faits.garantDesigne)}
      />

      {restant ? <ResteAFaireLocataire etapes={restant} attente={lecture.attente} /> : null}

      <SommaireDossier
        liens={[
          { id: 'logement', titre: interfaceEspace.loyer },
          ...(invitation ? [{ id: 'invitation', titre: texteInvitation.enCours.titre }] : []),
          ...(aRegler || dossier.paye_le
            ? [{ id: 'paiement', titre: interfaceEspace.paiement }]
            : []),
          { id: 'garant', titre: interfaceEspace.garant },
          ...(secondPossible && (ouvert || second)
            ? [{ id: 'second-garant', titre: texteSecond.titre }]
            : []),
          ...(dossierLocataire
            ? [{ id: 'dossierfacile', titre: texteCandidature.dossierfacile.sommaire }]
            : []),
          ...(afficherCandidatures ? [{ id: 'candidatures', titre: texteRecherche.titre }] : []),
        ]}
      />
      <section id="logement" tabIndex={-1} className="panneau-espace mt-6">
        <h2 className="text-xl font-bold">{espace.loyerTitre}</h2>
        {saisieLoyer ? (
          <p className="text-muted mt-2 mb-6 text-[14px] leading-relaxed font-medium">
            {espace.loyerAide}
          </p>
        ) : null}
        {coloc ? (
          <div className="mt-4 text-sm leading-relaxed font-medium">
            <p>
              {texteColocation.locataire.texte(coloc.colocataires, euros(coloc.loyerTotalCents))}
            </p>
            <p className="mt-2">
              {coloc.etendue === 'loyer_entier'
                ? texteColocation.locataire.loyerEntier
                : texteColocation.locataire.loyerPart}
              {dossier.loyer_cents != null
                ? ` ${texteColocation.locataire.montant(euros(Number(dossier.loyer_cents)))}`
                : ''}
            </p>
            {coloc.garantis > 1 ? (
              <p className="mt-2">{texteColocation.locataire.garantCommun(coloc.garantis)}</p>
            ) : null}
            {coloc.commune ? <p className="mt-2">{texteColocation.locataire.commune}</p> : null}
          </div>
        ) : saisieLoyer ? (
          <FormulaireLoyer dossierId={porteur.capacite.dossierId} loyerActuel={loyer} />
        ) : (
          <div className="mt-4">
            {dossier.loyer_cents != null ? (
              <p className="text-sm font-semibold">
                {euros(Number(dossier.loyer_cents))} {espace.loyerParMois}
              </p>
            ) : null}
            <p className="text-muted mt-2 text-sm font-medium">
              {dossier.loyer_verrouille ? espace.loyerFigeEngagement : espace.loyerFigeClos}
            </p>
          </div>
        )}
      </section>
      {invitation ? (
        <PanneauInvitation dossierId={porteur.capacite.dossierId} invitation={invitation} />
      ) : null}
      {!rattachementSecondaire && (proposerCandidature || proposerContinuite) ? (
        <div id="rattachement" tabIndex={-1}>
          {rattachement}
        </div>
      ) : null}

      {dossier.paye_le ? null : blocPaiement()}

      <section id="garant" tabIndex={-1} className="panneau-espace mt-6">
        <h2 className="text-xl font-bold">{espace.garantTitre}</h2>
        {garantie ? null : (
          <p className="text-muted mt-2 mb-6 text-[14px] leading-relaxed font-medium">
            {garant ? espace.garantDesigne(garant) : espace.garantAucun}
          </p>
        )}
        {issue === 'demandee' ? (
          <p role="status" className="message-succes mb-4">
            {texteRecherche.presentation.messages.demandee}
          </p>
        ) : issue === 'retiree' ? (
          <p role="status" className="message-info mb-4">
            {texteRecherche.presentation.messages.retiree}
          </p>
        ) : issue === 'limite' || issue === 'indisponible' ? (
          <p role="alert" className="message-erreur mb-4">
            {texteRecherche.presentation.messages[issue]}
          </p>
        ) : null}
        {garantie ? null : aRegler ? (
          <p className="border-sun bg-sun/15 rounded-r-xl border-l-4 px-4 py-3 text-[14px] leading-relaxed font-medium">
            {paiementLocataire.attente}
          </p>
        ) : demandeEnCours && presentation ? (
          <div>
            <p className="message-info">
              {presentation.garant
                ? texteRecherche.presentation.demandee.texte(
                    presentation.garant,
                    presentation.agence ?? texteRecherche.sansAgence,
                    instantDeParis(presentation.demandee_le),
                  )
                : texteRecherche.presentation.demandee.sansGarant(
                    presentation.agence ?? texteRecherche.sansAgence,
                    instantDeParis(presentation.demandee_le),
                  )}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <form action={demanderPresentationAuGarant}>
                <input type="hidden" name="dossier" value={porteur.capacite.dossierId} />
                <button type="submit" className="btn btn-secondaire">
                  {texteRecherche.presentation.demandee.renvoyer}
                </button>
              </form>
              <form action={retirerDemandePresentation}>
                <input type="hidden" name="dossier" value={porteur.capacite.dossierId} />
                <button type="submit" className="btn btn-secondaire">
                  {texteRecherche.presentation.demandee.autre}
                </button>
              </form>
            </div>
            <p className="text-muted mt-3 text-[13px] leading-relaxed font-medium">
              {texteRecherche.presentation.demandee.autreAide}
            </p>
          </div>
        ) : ouvert ||
          (garant && ['transmis', 'signe', 'refuse'].includes(String(dossier.statut))) ? (
          <>
            {proposerPresentation && recherche?.garant_origine ? (
              <>
                <div className="bg-sky outlined rounded-xl p-4">
                  <p className="text-[14px] leading-relaxed font-medium">
                    {texteRecherche.presentation.proposer.texte(recherche.garant_origine)}
                  </p>
                  <form action={demanderPresentationAuGarant} className="mt-3">
                    <input type="hidden" name="dossier" value={porteur.capacite.dossierId} />
                    <button type="submit" className="btn btn-principal">
                      {texteRecherche.presentation.proposer.bouton}
                    </button>
                  </form>
                </div>
                <p className="mt-6 mb-4 text-[14px] font-bold">
                  {texteRecherche.presentation.proposer.ou}
                </p>
              </>
            ) : null}
            {ouvert && presentation?.etat === 'refusee' && !garant ? (
              <p className="message-info mb-6">{texteRecherche.presentation.refusee}</p>
            ) : null}
            <FormulaireGarant
              dossierId={porteur.capacite.dossierId}
              garantActuel={garant}
              verrouille={!ouvert || Boolean(dossier.garant_verrouille)}
            />
            {!ouvert ? <p className="mt-3 text-sm">{espace.garantRenouvellement}</p> : null}
            {dossier.garant_verrouille ? (
              <p className="mt-3 text-sm">{espace.garantAssocie}</p>
            ) : ouvert && garant ? (
              <p className="mt-3 text-sm">{espace.garantCorrigeable}</p>
            ) : null}
            {presentation?.etat === 'acceptee' && presentation.repondue_le ? (
              <p className="mt-3 text-sm">
                {texteRecherche.presentation.acceptee(
                  presentation.agence ?? texteRecherche.sansAgence,
                  instantDeParis(presentation.repondue_le),
                )}
              </p>
            ) : null}
          </>
        ) : (
          <p>{espace.plusModifiable}</p>
        )}
        {/* Une garantie d'organisme plutot qu'un garant (0112) : replie sous
            le formulaire tant qu'elle n'est pas declaree, a sa place ensuite. */}
        {candidature && (garantie || candidature.declarable) ? (
          <div className={garantie ? 'mt-4' : undefined}>
            <FormulaireGarantieDeclaree
              dossierId={porteur.capacite.dossierId}
              garantie={garantie}
              declarable={candidature.declarable}
            />
          </div>
        ) : null}
      </section>

      {secondPossible && (ouvert || second) ? (
        <section id="second-garant" tabIndex={-1} className="panneau-espace mt-6">
          <h2 className="text-xl font-bold">{texteSecond.titre}</h2>
          <p className="text-muted mt-2 mb-6 text-[14px] leading-relaxed font-medium">
            {second ? texteSecond.designe(second) : texteSecond.aide}
          </p>
          {ouvert ? (
            <FormulaireSecondGarant
              dossierId={porteur.capacite.dossierId}
              secondActuel={second}
              libre={secondLibre}
            />
          ) : null}
        </section>
      ) : null}

      {candidature && dossierLocataire ? (
        <section id="dossierfacile" tabIndex={-1} className="panneau-espace mt-6">
          <h2 className="text-xl font-bold">{texteCandidature.dossierfacile.titre}</h2>
          <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">
            {texteCandidature.dossierfacile.aide}
          </p>
          <p className="text-muted mt-2 mb-6 text-[14px] leading-relaxed font-medium">
            {texteCandidature.dossierfacile.garde}
          </p>
          <FormulaireDossierFacile
            dossierId={porteur.capacite.dossierId}
            partage={partage}
            partageable={candidature.partageable}
          />
          {candidature.partageable && !partage ? (
            <p className="mt-4 text-[14px] font-bold">
              <a
                href={texteCandidature.dossierfacile.creer.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cobalt inline-flex min-h-[44px] items-center underline underline-offset-4"
              >
                {texteCandidature.dossierfacile.creer.libelle}
                <span className="sr-only"> ({candidatureNouvelOnglet})</span>
              </a>
            </p>
          ) : null}
        </section>
      ) : null}

      {recherche && afficherCandidatures ? (
        <PanneauCandidatures
          dossierId={porteur.capacite.dossierId}
          recherche={recherche}
          refuse={dossier.statut === 'refuse'}
          couverte={!aRegler && !dossier.paye_le && resteARegler(dossier)}
          garant={dossier.garant_verrouille && garant && !aRegler ? garant : null}
        />
      ) : null}

      {rattachementSecondaire && (proposerCandidature || proposerContinuite) ? (
        <details id="rattachement" tabIndex={-1} className="aide-espace mt-10">
          <summary>{espace.rattachementPlusTard}</summary>
          {rattachement}
        </details>
      ) : null}

      <p className="text-muted mt-10 text-[13px] font-medium">{espace.expire(expire)}</p>
      <SupportDossier reference={String(dossier.reference)} espace="locataire" />
    </div>
  )
}
