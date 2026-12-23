import { headers } from 'next/headers'
import { SommaireDossier } from '@/components/layout/SommaireDossier'
import { interfaceEspace as interfaceEspaceFr } from '@/lib/content/interface'
import { SuiviSignature } from '@/components/dossiers/SuiviSignature'
import { acte as texteActeFr } from '@/lib/content/acte'
import { synthese as texteSyntheseFr } from '@/lib/content/synthese'
import { synthese as texteSyntheseEn } from '@/lib/content/en/synthese'
import { FormulaireComplement } from '@/components/forms/FormulaireComplement'
import { CalendrierEcheance } from '@/components/dossiers/CalendrierEcheance'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { SupportDossier } from '@/components/dossiers/SupportDossier'
import { IndicesBulletin } from '@/components/dossiers/IndicesBulletin'
import { LectureOcr } from '@/components/dossiers/LectureOcr'
import { VerificationAvis } from '@/components/dossiers/VerificationAvis'
import { ComparaisonRevenus } from '@/components/dossiers/ComparaisonRevenus'
import { ExamenPiece } from '@/components/dossiers/ExamenPiece'
import { ResponsableDossier } from '@/components/dossiers/ResponsableDossier'
import { HistoriqueResponsables } from '@/components/dossiers/HistoriqueResponsables'
import { NotesDossier } from '@/components/dossiers/NotesDossier'
import { notesDossier as texteNotesFr } from '@/lib/content/notes'
import { examen as texteExamenFr, type ExamenDocumentaire } from '@/lib/content/examen'
import { configurationOcr } from '@/lib/ocr/openrouter'
import { configurationComparaisonAgence } from '@/lib/ocr/extraction-revenus'
import { estNatureLisible } from '@/lib/ocr/revenus'
import { verification2dDocActive } from '@/lib/2ddoc/verification-agence'
import { controleEmployeurActif, lectureProprietesPdfActive } from '@/lib/indices/activation'
import { Complements } from '@/components/dossiers/Complements'
import { complements as complementsFr, type Complement } from '@/lib/content/complements'
import { complements as complementsEn } from '@/lib/content/en/complements'
import { JustificatifAgence } from '@/components/dossiers/JustificatifIdentite'
import { justificatifIdentite as justificatifFr } from '@/lib/content/justificatif-identite'
import { justificatifIdentite as justificatifEn } from '@/lib/content/en/justificatif-identite'
import Link from 'next/link'
import { colocation as texteColocationFr } from '@/lib/content/colocation'
import { colocation as texteColocationEn } from '@/lib/content/en/colocation'
import { notFound, redirect } from 'next/navigation'

import { BoutonsDecision } from '@/components/forms/BoutonsDecision'
import { FormulaireCloture } from '@/components/forms/FormulaireCloture'
import { FormulaireLoyerAgence } from '@/components/forms/FormulaireLoyerAgence'
import { FormulaireRelanceGarant } from '@/components/forms/FormulaireRelanceGarant'
import { FormulaireRattachementLogement } from '@/components/forms/FormulaireRattachementLogement'
import { logements as texteLogementsFr } from '@/lib/content/logements'
import { Icone } from '@/components/ui/Icone'
import { contexteAgence } from '@/lib/agences/contexte'
import { lireDeparts, sortantsParRemplacant } from '@/lib/agences/departs'
import { jourEnLettres } from '@/components/agences/CarteCautionnement'
import { LienApimoDuDossier } from '@/components/dossiers/RepereApimo'
import {
  acteurs as acteursFr,
  actions as actionsFr,
  cloture as texteClotureFr,
  dossier as texteFr,
  groupe as texteGroupeFr,
  loyerAgence as texteLoyerFr,
  natures as naturesFr,
  statuts as statutsFr,
  tableau as tableauFr,
} from '@/lib/content/espace'
import { tailleLisible } from '@/lib/garant/validation'
import { Repere } from '@/components/ui/Repere'
import { cn } from '@/lib/utils'
import { PastillesSuivi } from '@/components/dossiers/PastillesSuivi'
import { CandidatureLocataire } from '@/components/dossiers/CandidatureLocataire'
import { lireCandidatures } from '@/lib/agences/candidatures'
import { AccordBailleur } from '@/components/dossiers/AccordBailleur'
import { lireAccordsBailleur, rubriqueBailleurVisible } from '@/lib/agences/accords-bailleur'
import { accordBailleur as texteAccordBailleurFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteAccordBailleurEn } from '@/lib/content/en/accord-bailleur'
import { candidatureComplete as candidatureCompleteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as candidatureCompleteEn } from '@/lib/content/en/candidature-complete'
import {
  STATUTS_EN_ATTENTE,
  limiteSansNouvelles,
  pastillesDuDossier,
} from '@/lib/agences/inactivite'
import { lireCurseurJournal, pageJournal } from '@/lib/journal/pagination'
import { NavigationJournal } from '@/components/ui/NavigationJournal'
import { journal as texteJournalFr } from '@/lib/content/journal'
import {
  documentsDeclares as documentsDeclaresFr,
  profilsRessources as profilsRessourcesFr,
} from '@/lib/content/garant'
import { interfaceEspace as interfaceEspaceEn } from '@/lib/content/en/interface'
import { acte as texteActeEn } from '@/lib/content/en/acte'
import { notesDossier as texteNotesEn } from '@/lib/content/en/notes'
import { examen as texteExamenEn } from '@/lib/content/en/examen'
import { logements as texteLogementsEn } from '@/lib/content/en/logements'
import {
  acteurs as acteursEn,
  actions as actionsEn,
  cloture as texteClotureEn,
  dossier as texteEn,
  groupe as texteGroupeEn,
  loyerAgence as texteLoyerEn,
  natures as naturesEn,
  statuts as statutsEn,
  tableau as tableauEn,
} from '@/lib/content/en/espace'
import { journal as texteJournalEn } from '@/lib/content/en/journal'
import {
  documentsDeclares as documentsDeclaresEn,
  profilsRessources as profilsRessourcesEn,
} from '@/lib/content/en/garant'
import { signature as texteSignatureEn } from '@/lib/content/en/signature'
import { signature as texteSignatureFr } from '@/lib/content/signature'
import { choisir, locale, type Langue } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'

export const generateMetadata = () => titreEspace(titresFr.dossier, titresEn.dossier)

function eurosDe(cents: unknown, langue: Langue): string {
  const montant = (Number(cents) / 100).toLocaleString(locale(langue))
  return langue === 'en' ? `€${montant}` : `${montant} €`
}

function dateDe(valeur: unknown, heure: boolean, langue: Langue): string {
  return new Date(String(valeur)).toLocaleString(locale(langue), {
    timeZone: 'Europe/Paris',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(heure ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

async function renduApresAction(): Promise<boolean> {
  try {
    return (await headers()).has('next-action')
  } catch {
    return false
  }
}

/**
 * Un dossier, tel que l'agence le voit.
 *
 * C'est l'ecran de demonstration de la feuille de route, et le seul endroit du
 * produit ou les chiffres apparaissent tous : le ratio face au seuil, le
 * montant, le revenu declare. L'agence decide, et elle decide sur des nombres.
 *
 * Chaque affichage est inscrit au journal. Ce n'est pas une ouverture de piece,
 * donc l'echec de l'inscription n'empeche pas la page : la regle stricte est
 * reservee a ce qui dechiffre.
 */
export default async function PageDossier({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const langue = await langueEspace()
  const euros = (cents: unknown) => eurosDe(cents, langue)
  const date = (valeur: unknown, heure = false) => dateDe(valeur, heure, langue)
  const statuts = choisir(langue, statutsFr, statutsEn)
  const texteSignature = choisir(langue, texteSignatureFr, texteSignatureEn)
  const texte = choisir(langue, texteFr, texteEn)
  const tableau = choisir(langue, tableauFr, tableauEn)
  const interfaceEspace = choisir(langue, interfaceEspaceFr, interfaceEspaceEn)
  const texteNotes = choisir(langue, texteNotesFr, texteNotesEn)
  const texteLoyer = choisir(langue, texteLoyerFr, texteLoyerEn)
  const texteLogements = choisir(langue, texteLogementsFr, texteLogementsEn)
  const texteGroupe = choisir(langue, texteGroupeFr, texteGroupeEn)
  const texteColocation = choisir(langue, texteColocationFr, texteColocationEn)
  const documentsDeclares = choisir(langue, documentsDeclaresFr, documentsDeclaresEn)
  const texteExamen = choisir(langue, texteExamenFr, texteExamenEn)
  const justificatif = choisir(langue, justificatifFr, justificatifEn)
  const motifs = choisir(langue, complementsFr, complementsEn).motifs
  const profilsRessources = choisir(langue, profilsRessourcesFr, profilsRessourcesEn)
  const natures = choisir(langue, naturesFr, naturesEn)
  const texteCloture = choisir(langue, texteClotureFr, texteClotureEn)
  const acteurs = choisir(langue, acteursFr, acteursEn)
  const texteJournal = choisir(langue, texteJournalFr, texteJournalEn)
  const actions = choisir(langue, actionsFr, actionsEn)
  const texteActe = choisir(langue, texteActeFr, texteActeEn)
  const texteSynthese = choisir(langue, texteSyntheseFr, texteSyntheseEn).ecran
  const texteCandidature = choisir(langue, candidatureCompleteFr, candidatureCompleteEn).agence

  const { id } = await params
  if (!estUuidCanonique(id)) notFound()

  const contexte = await contexteAgence()
  if (contexte.etat !== 'rattache') redirect('/connexion')
  const { supabase, agence } = contexte
  const recherche = await searchParams
  const curseur = lireCurseurJournal(recherche?.avant, id)

  const [
    { data: d, error: erreurDossier },
    { data: e, error: erreurEngagement },
    { data: pieces, error: erreurPieces },
    { data: journal, error: erreurJournal },
    { data: demandes, error: erreurComplements },
    { data: examens, error: erreurExamens },
    { data: groupes, error: erreurGroupe },
    { data: biens, error: erreurBiens },
    { data: relances, error: erreurRelances },
    { data: planification, error: erreurPlanification },
    candidatures,
    accordsBailleur,
  ] = await Promise.all([
    supabase
      .from('dossiers')
      .select(
        'id, reference, statut, email_locataire, locataire_nom, email_garant, loyer_cents, cree_le, expire_le, demonstration, loyer_verrouille, dossier_principal, logement_id, colocation_id, colocataires_garantis, activite_rappel_le',
      )
      .eq('id', id)
      .maybeSingle(),
    supabase
      .from('engagements')
      .select(
        'couvre, montant_max_cents, jusqu_au, solidaire, revenu_net_mensuel_cents, ratio, calcule_le, profil_ressources, mention_saisie_le',
      )
      .eq('dossier_id', id)
      .maybeSingle(),
    supabase
      .from('pieces')
      .select('id, type, type_reel, taille_octets, depose_le, nombre_documents')
      .eq('dossier_id', id)
      .order('depose_le', { ascending: true }),
    supabase.rpc('journal_du_dossier', {
      le_dossier: id,
      avant_quand: curseur?.quand ?? null,
      avant_id: curseur?.id ?? null,
    }),
    supabase
      .from('complements_documentaires')
      .select('id,nature,motif,etat,piece_initiale,piece_fournie,cree_le,attendu_depuis')
      .eq('dossier_id', id)
      .order('cree_le', { ascending: true }),
    supabase.rpc('examens_du_dossier', { le_dossier: id }),
    supabase.rpc('groupe_du_dossier', { le_dossier: id }),
    supabase
      .from('logements')
      .select('id, libelle, archive')
      .order('cree_le', { ascending: false })
      .limit(200),
    supabase.rpc('relances_du_dossier', { le_dossier: id }),
    // Information d'appoint : une panne ne bloque pas la fiche.
    Promise.resolve(supabase.rpc('prochaine_relance_garant', { le_dossier: id })).catch(() => ({
      data: null,
      error: true,
    })),
    // La candidature du locataire (0112), d'appoint elle aussi : sans elle,
    // la fiche s'affiche comme avant.
    lireCandidatures(supabase, [id]),
    // Les liens envoyes au bailleur (0117), d'appoint aussi.
    lireAccordsBailleur(supabase, id),
  ])

  if (
    erreurExamens ||
    erreurRelances ||
    erreurGroupe ||
    erreurBiens ||
    erreurComplements ||
    erreurDossier ||
    erreurEngagement ||
    erreurPieces ||
    erreurJournal
  ) {
    throw new Error('Chargement du dossier indisponible.')
  }

  // La RLS a decide : un dossier d'une autre agence n'existe pas pour celle-ci.
  if (!d) notFound()
  const historique = pageJournal(journal, id)
  const relance = (relances as { nombre: number; derniere: string | null }[] | null)?.[0]
  const prevue = erreurPlanification
    ? undefined
    : (planification as { actives: boolean; prochaine: string | null }[] | null)?.[0]

  // Le rendu qui suit une action de la fiche n'est pas une nouvelle
  // consultation : il ne s'inscrit pas une seconde fois au journal.
  if (!(await renduApresAction())) {
    const { error: inscription } = await supabase.rpc('journaliser', {
      le_dossier: id,
      l_action: 'dossier_consulte',
      la_piece: null,
    })
    if (inscription) console.error('[agence] consultation non journalisee')
  }

  const candidature = d.demonstration ? null : (candidatures.get(id) ?? null)
  const garantieDeclaree = candidature?.garantie ?? null
  // La route d'ouverture renvoie ici quand le lien n'a pas pu s'ouvrir.
  const lienIndisponible = recherche?.dossierfacile === 'indisponible'

  const statut = statuts[String(d.statut)] ?? statuts.ouvert!
  const ratio = e?.ratio == null ? null : Number(e.ratio)
  const seuil = agence.seuilRatio
  const fmt = (n: number) => n.toLocaleString(locale(langue), { minimumFractionDigits: 2 })

  const lie = Array.isArray(groupes) ? groupes[0] : null

  // La colocation du dossier (0092) : son etendue et le nombre de dossiers
  // ouverts, lus avec les droits de l'agence. Une panne ne bloque pas la fiche.
  let coloc: {
    id: string
    etendue: string
    colocataires: number
    commune: boolean
    /** La date d'effet du conge note pour ce colocataire (0113). */
    congeLe: string | null
    /** Vrai quand ce dossier a ete ouvert a la suite du depart d'un colocataire. */
    remplacant: boolean
  } | null = null
  if (d.colocation_id) {
    const [{ data: laColoc }, { data: membres }, departs] = await Promise.all([
      supabase
        .from('colocations')
        .select('id, etendue, solvabilite')
        .eq('id', d.colocation_id)
        .maybeSingle(),
      supabase
        .from('dossiers')
        .select('colocataires_garantis')
        .eq('colocation_id', d.colocation_id)
        .in('statut', [
          'ouvert',
          'depot_en_cours',
          'complet',
          'garant_insuffisant',
          'transmis',
          'signe',
        ])
        .gt('expire_le', new Date().toISOString())
        .limit(200),
      lireDeparts(supabase, String(d.colocation_id)),
    ])
    if (laColoc) {
      // Une fois la 0113 en base, le compte est le sien : les colocataires
      // signes y restent apres la purge de leur coffre, et celui dont le
      // depart est note n'y est plus. Sinon, le compte d'avant.
      const lus = departs.etat === 'lu' ? departs.departs : null
      coloc = {
        id: String(laColoc.id),
        etendue: String(laColoc.etendue),
        // Le dossier d'un garant commun compte pour autant de colocataires (0094).
        colocataires:
          lus?.colocataires ??
          (membres ?? []).reduce((n, m) => n + (Number(m.colocataires_garantis) || 1), 0),
        commune: laColoc.solvabilite === 'commune',
        congeLe: lus?.membres.find((m) => m.dossier === id)?.conge_le ?? null,
        remplacant: lus ? sortantsParRemplacant(lus).has(id) : false,
      }
    }
  }
  const ratioGroupe = lie?.ratio_groupe == null ? null : Number(lie.ratio_groupe)

  // La base tranche (0011, 0067, 0084) ; l'ecran ne propose que ce qui peut aboutir.
  const loyerModifiable =
    !d.demonstration &&
    !d.dossier_principal &&
    // Bail solidaire : le loyer est celui de la colocation, la base le repose.
    coloc?.etendue !== 'loyer_entier' &&
    ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant'].includes(String(d.statut))

  const peutPrendre = d.statut === 'complet'
  const acteIncomplet = !d.demonstration && (!e?.mention_saisie_le || !e.montant_max_cents)
  const peutRefuser = ['complet', 'garant_insuffisant', 'transmis'].includes(String(d.statut))
  // La base tranche (0066) ; l'ecran ne propose le geste que la ou il peut aboutir.
  const peutClore =
    !d.demonstration &&
    ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'refuse'].includes(
      String(d.statut),
    )

  // Meme regle que 0077 : trois relances et rien depuis la derniere. La base
  // tranche (0079) ; l'ecran ne propose la relance que la ou elle peut aboutir.
  const relancesEpuisees = Boolean(
    relance &&
    relance.nombre >= 3 &&
    relance.derniere &&
    d.activite_rappel_le &&
    Date.parse(String(d.activite_rappel_le)) <= Date.parse(relance.derniere) &&
    (STATUTS_EN_ATTENTE as readonly string[]).includes(String(d.statut)),
  )

  return (
    <div className="page-espace w-full max-w-[880px] self-start">
      <Link href="/espace" className="lien-retour">
        {texte.retour}
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-full min-w-0">
          <h1 className="font-display text-2xl break-words md:text-3xl">
            {texte.reference} {String(d.reference)}
          </h1>
          {d.locataire_nom ? (
            <p className="mt-2 font-bold break-words">{String(d.locataire_nom)}</p>
          ) : null}
          <p className={cn('text-muted text-sm break-all', d.locataire_nom ? 'mt-1' : 'mt-2')}>
            {String(d.email_locataire)}
          </p>
          <p className="text-muted mt-1 text-sm">
            {texte.ouvertLe} {date(d.cree_le)}
            {texte.expireLe} {date(d.expire_le)}.
          </p>
          {d.activite_rappel_le ? (
            <p className="text-muted mt-1 text-sm">
              {texte.derniereActivite(date(d.activite_rappel_le, true))}
            </p>
          ) : null}
          {relance && relance.nombre > 0 && relance.derniere ? (
            <p className="text-muted mt-1 text-sm">
              {texte.relancesGarant(relance.nombre, date(relance.derniere, true))}
            </p>
          ) : null}
          {prevue?.prochaine ? (
            <p className="text-muted mt-1 text-sm">
              {texte.prochaineRelance(date(prevue.prochaine, true))}
            </p>
          ) : prevue &&
            !prevue.actives &&
            !d.demonstration &&
            d.email_garant &&
            (STATUTS_EN_ATTENTE as readonly string[]).includes(String(d.statut)) ? (
            <p className="text-muted mt-1 text-sm">{texte.relancesDesactivees}</p>
          ) : null}
          <PastillesSuivi
            pastilles={pastillesDuDossier(
              {
                statut: String(d.statut),
                activite_rappel_le: d.activite_rappel_le ? String(d.activite_rappel_le) : null,
                suivi: (demandes ?? []) as { etat: string }[],
                relances_epuisees: relancesEpuisees,
                garantie_declaree: Boolean(garantieDeclaree),
              },
              limiteSansNouvelles(),
            )}
          />
          {relancesEpuisees && !d.demonstration ? (
            <div className="mt-4 max-w-[560px]">
              <FormulaireRelanceGarant dossierId={id} />
            </div>
          ) : null}
        </div>
        <Repere ton={statut.ton} className="text-[15px]">
          {statut.libelle}
        </Repere>
      </div>

      {d.demonstration ? (
        <p className="bg-sky outlined mt-6 rounded-xl px-4 py-3 text-[14px] font-semibold">
          {tableau.demoBanniere}
        </p>
      ) : null}

      <SommaireDossier
        liens={[
          ...(candidature || lienIndisponible
            ? [{ id: 'candidature', titre: texteCandidature.sommaire }]
            : []),
          { id: 'engagement', titre: interfaceEspace.engagement },
          { id: 'pieces', titre: interfaceEspace.pieces },
          { id: 'decision', titre: interfaceEspace.decision },
          ...(rubriqueBailleurVisible(
            String(d.statut),
            agence.statut === 'verifiee',
            accordsBailleur.accords,
          )
            ? [
                {
                  id: 'bailleur',
                  titre: choisir(langue, texteAccordBailleurFr, texteAccordBailleurEn).agence.titre,
                },
              ]
            : []),
          ...(process.env.SIGNATURE_PARCOURS_ENABLED === 'true'
            ? [{ id: 'signature', titre: texteSignature.titre }]
            : []),
          { id: 'organisation', titre: interfaceEspace.organisation },
          { id: 'notes', titre: texteNotes.titre },
          { id: 'journal', titre: interfaceEspace.historique },
        ]}
      />
      <Complements
        dossierId={id}
        demandes={(demandes ?? []) as Complement[]}
        pieces={pieces ?? []}
        agence={true}
        modifiable={['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant'].includes(
          String(d.statut),
        )}
      />
      <dl className="mt-8 grid gap-4 text-[14px] md:grid-cols-3">
        <div className="outlined bg-paper rounded-xl p-4">
          <dt className="text-muted text-[11px] font-bold tracking-wide uppercase">
            {texte.garant}
          </dt>
          <dd className="mt-1 font-semibold">
            {d.email_garant
              ? String(d.email_garant)
              : garantieDeclaree
                ? garantieDeclaree.organisme === 'visale' || !garantieDeclaree.nom
                  ? texteCandidature.garantie.carte.visale
                  : texteCandidature.garantie.carte.autre(garantieDeclaree.nom)
                : texte.garantAucun}
          </dd>
        </div>
        <div className="outlined bg-paper rounded-xl p-4">
          <dt className="text-muted text-[11px] font-bold tracking-wide uppercase">
            {texte.loyer}
          </dt>
          <dd className="mt-1 font-semibold">
            {d.loyer_cents == null ? texte.loyerAucun : euros(d.loyer_cents)}
          </dd>
        </div>
        <div
          className={cn(
            'outlined rounded-xl p-4',
            ratio == null ? 'bg-paper' : ratio >= seuil ? 'bg-mint' : 'bg-sun',
          )}
        >
          <dt className="text-[11px] font-bold tracking-wide uppercase">{texte.ratioTitre}</dt>
          <dd className="mt-1 font-semibold">
            {ratio == null ? (
              // Une garantie declaree n'a ni revenu ni ratio : rien n'est attendu.
              garantieDeclaree && !d.email_garant ? (
                texteCandidature.garantie.carte.solvabilite
              ) : (
                texte.ratioAttente
              )
            ) : (
              <>
                <span className="font-display text-2xl">{fmt(ratio)}×</span>
                <span className="block text-[12px] font-medium">
                  {texte.ratio(fmt(ratio), fmt(seuil))}
                </span>
              </>
            )}
          </dd>
        </div>
      </dl>

      <CandidatureLocataire
        dossierId={id}
        candidature={candidature}
        indisponible={lienIndisponible}
      />

      {loyerModifiable ? (
        <section className="panneau-espace mt-4">
          <h2 className="text-lg font-bold">{texteLoyer.titre}</h2>
          <div className="mt-3">
            <FormulaireLoyerAgence
              dossierId={id}
              loyerActuel={
                d.loyer_cents == null
                  ? ''
                  : (Number(d.loyer_cents) / 100).toLocaleString(locale(langue), {
                      useGrouping: false,
                    })
              }
            />
            {d.loyer_verrouille ? (
              <p className="text-muted mt-3 text-[13px] font-medium">{texteLoyer.correction}</p>
            ) : null}
          </div>
        </section>
      ) : d.dossier_principal && !d.demonstration ? (
        <p className="text-muted mt-3 text-[13px] font-medium">{texteLoyer.second}</p>
      ) : d.loyer_verrouille ? (
        <p className="text-muted mt-3 text-[13px] font-medium">{texteLoyer.fige}</p>
      ) : null}

      {!d.demonstration && !d.dossier_principal ? (
        <section className="panneau-espace mt-4">
          <h2 className="text-lg font-bold">{texteLogements.rattachement.titre}</h2>
          <div className="mt-3">
            <FormulaireRattachementLogement
              dossierId={id}
              actuel={d.logement_id ? String(d.logement_id) : null}
              options={(biens ?? [])
                .filter((b) => !b.archive || b.id === d.logement_id)
                .map((b) => ({ id: String(b.id), libelle: String(b.libelle) }))}
            />
          </div>
          {d.logement_id ? (
            <Link
              href={`/espace/logements/${String(d.logement_id)}`}
              className="text-cobalt mt-3 inline-block text-[14px] font-bold underline underline-offset-2"
            >
              {texteLogements.rattachement.lien}
            </Link>
          ) : null}
        </section>
      ) : null}
      {!d.demonstration && !d.dossier_principal ? (
        <LienApimoDuDossier contexte={contexte} dossier={id} />
      ) : null}

      {coloc ? (
        <div className="outlined bg-paper mt-4 rounded-xl p-4 text-[14px]">
          <p className="font-semibold">{texteColocation.fiche.lien(coloc.colocataires)}</p>
          <p className="mt-1 font-medium">
            {texteColocation.etendues[coloc.etendue === 'loyer_entier' ? 'loyer_entier' : 'part']}
          </p>
          {Number(d.colocataires_garantis) > 1 ? (
            <p className="mt-1 font-medium">
              {texteColocation.fiche.garantCommun(Number(d.colocataires_garantis))}
            </p>
          ) : null}
          {coloc.commune ? (
            <p className="mt-1 font-medium">{texteColocation.fiche.commune}</p>
          ) : null}
          {coloc.congeLe ? (
            <p className="mt-1 font-medium">
              {texteColocation.fiche.depart(jourEnLettres(coloc.congeLe, langue))}
            </p>
          ) : null}
          {coloc.remplacant ? (
            <p className="mt-1 font-medium">{texteColocation.fiche.remplacant}</p>
          ) : null}
          <Link
            href={`/espace/colocations/${coloc.id}`}
            className="text-cobalt mt-2 inline-block text-[14px] font-bold underline underline-offset-2"
          >
            {texteColocation.fiche.ouvrir}
          </Link>
        </div>
      ) : null}

      {lie ? (
        <div
          className={cn(
            'outlined mt-4 rounded-xl p-4 text-[14px]',
            ratioGroupe == null ? 'bg-paper' : ratioGroupe >= seuil ? 'bg-mint' : 'bg-sun',
          )}
        >
          <p className="font-semibold">
            {lie.autre_principal
              ? texteGroupe.principal(String(lie.autre_reference))
              : texteGroupe.second(String(lie.autre_reference))}
          </p>
          <p className="mt-1 font-medium">
            {ratioGroupe == null ? texteGroupe.ratioAttente : texteGroupe.ratio(fmt(ratioGroupe))}
          </p>
          <p className="text-muted mt-1 text-[13px] font-medium">{texteGroupe.decision}</p>
          <Link
            href={`/espace/dossiers/${String(lie.autre)}`}
            className="text-cobalt mt-2 inline-block text-[14px] font-bold underline underline-offset-2"
          >
            {texteGroupe.lien}
          </Link>
        </div>
      ) : null}

      <section id="engagement" className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{texte.engagementTitre}</h2>
        {e ? (
          <dl className="mt-4 grid gap-x-8 gap-y-2 text-[14px] md:grid-cols-2">
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.couvreLibelle}</dt>
              <dd className="font-semibold">
                {texte.couvre[e.couvre as 'loyer' | 'loyer_charges']}
              </dd>
            </div>
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.montant}</dt>
              <dd className="font-semibold">
                {e.montant_max_cents == null ? texte.sansPlafond : euros(e.montant_max_cents)}
              </dd>
            </div>
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.jusquAu}</dt>
              <dd className="font-semibold">{e.jusqu_au ? date(e.jusqu_au) : texte.dureeDuBail}</dd>
            </div>
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.nature}</dt>
              <dd className="font-semibold">{e.solidaire ? texte.solidaire : texte.simple}</dd>
            </div>
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.mentionLibelle}</dt>
              <dd className="font-semibold">
                {e.mention_saisie_le
                  ? texte.mentionEcrite(date(e.mention_saisie_le))
                  : texte.mentionAbsente}
              </dd>
            </div>
            <div className="border-ink/20 flex justify-between gap-4 border-b py-2">
              <dt className="text-muted font-medium">{texte.revenu}</dt>
              <dd className="font-semibold">
                {e.revenu_net_mensuel_cents == null
                  ? texte.revenuAucun
                  : euros(e.revenu_net_mensuel_cents)}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-muted mt-4 text-[15px] font-medium">{texte.engagementAucun}</p>
        )}
        {/* La base tranche (0095) ; le panneau n'apparait que la ou il y a de quoi comparer. */}
        {e?.revenu_net_mensuel_cents != null &&
        pieces?.some((p) => estNatureLisible(p.type)) &&
        configurationComparaisonAgence() ? (
          <ComparaisonRevenus dossierId={id} />
        ) : null}
      </section>

      <section id="pieces" className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{texte.piecesTitre}</h2>
        <p className="mt-2 text-[15px] font-semibold">
          <span className="text-muted font-medium">{texte.profilDeclare}</span>{' '}
          {profilsRessources.find((p) => p.valeur === (e?.profil_ressources ?? 'salarie'))?.libelle}
        </p>
        <div className="border-ink/15 text-muted mt-3 mb-6 flex flex-col gap-1.5 border-l-2 pl-4 text-[13px] leading-relaxed font-medium">
          <p>{documentsDeclares.presence}</p>
          <p>{texteExamen.aide}</p>
          <p>{texte.ouvrirAide}</p>
        </div>
        {!pieces || pieces.length === 0 ? (
          <p className="text-muted text-[15px] font-medium">
            {/* Avant un premier dossier complet, la base ne montre aucune piece a l'agence (0087). */}
            {['ouvert', 'depot_en_cours'].includes(String(d.statut))
              ? texte.piecesEnAttente
              : texte.piecesAucune}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pieces.map((p) => (
              <li
                key={String(p.id)}
                className="bg-paper outlined flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-[14px]"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-2 font-semibold">
                  <Icone nom="fichier" className="size-4" />
                  {natures[String(p.type)] ?? String(p.type)}
                  <span className="text-muted font-medium">
                    {documentsDeclares.bilan(Number(p.nombre_documents ?? 1))},{' '}
                    {tailleLisible(Number(p.taille_octets), langue)}, {date(p.depose_le)}
                  </span>
                </span>
                <a
                  href={`/espace/pieces/${String(p.id)}`}
                  target="_blank"
                  rel="noopener"
                  className="btn btn-secondaire"
                >
                  {texte.ouvrir}
                  <span className="sr-only">
                    {' '}
                    {natures[String(p.type)] ?? String(p.type)}, {texte.nouvelOnglet}
                  </span>
                </a>
                {/* La piece d'identite n'est jamais lue par une machine (0087). */}
                {configurationOcr() && p.type !== 'piece_identite' ? (
                  <LectureOcr pieceId={String(p.id)} />
                ) : null}
                {/* Seul l'avis d'imposition porte un 2D-Doc que nous verifions (0091). */}
                {verification2dDocActive() && p.type === 'avis_imposition' ? (
                  <VerificationAvis pieceId={String(p.id)} />
                ) : null}
                {/* Le 2D-Doc ne couvre pas le bulletin de paie : deux indices, a la demande (ADR 0039). */}
                {p.type === 'bulletin_paie' &&
                (controleEmployeurActif() || lectureProprietesPdfActive()) ? (
                  <IndicesBulletin
                    pieceId={String(p.id)}
                    pdf={p.type_reel === 'application/pdf'}
                    employeur={controleEmployeurActif()}
                    proprietes={lectureProprietesPdfActive()}
                  />
                ) : null}
                {/* Le garant a pu deposer un justificatif France Identite : ce que l'agence y controle (ADR 0038). */}
                {p.type === 'piece_identite' ? (
                  <JustificatifAgence texte={justificatif} motif={motifs.copie_titre} />
                ) : null}
                <ExamenPiece
                  dossierId={id}
                  pieceId={String(p.id)}
                  precedent={(examens as ExamenDocumentaire[] | null)?.find(
                    (e) => e.piece_id === p.id,
                  )}
                  obsolete={demandes?.some((c) => c.piece_initiale === p.id) ?? false}
                  modifiable={[
                    'ouvert',
                    'depot_en_cours',
                    'complet',
                    'garant_insuffisant',
                    'transmis',
                  ].includes(String(d.statut))}
                />
                {['depot_en_cours', 'complet', 'garant_insuffisant', 'transmis'].includes(
                  String(d.statut),
                ) && !demandes?.some((c) => c.piece_initiale === p.id) ? (
                  <FormulaireComplement
                    dossierId={id}
                    cible={String(p.id)}
                    operation="demander"
                    nature={String(p.type)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="decision" className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{texte.actionsTitre}</h2>
        <div className="mt-6">
          {d.statut === 'transmis' || d.statut === 'signe' ? (
            <p className="message-succes">{texte.prisTexte}</p>
          ) : d.statut === 'refuse' ? (
            <p className="bg-paper outlined rounded-xl px-4 py-3 text-[14px] font-semibold">
              {texte.refuseTexte}
            </p>
          ) : null}
          {peutPrendre || peutRefuser ? (
            <div className="mt-4">
              <BoutonsDecision
                dossierId={id}
                peutPrendre={peutPrendre}
                peutRefuser={peutRefuser}
                acteIncomplet={acteIncomplet}
              />
            </div>
          ) : null}
        </div>
        {peutClore ? (
          <div className="border-ink/15 mt-8 border-t pt-6">
            <h3 className="text-lg font-bold">{texteCloture.titre}</h3>
            <p className="text-muted mt-2 mb-4 text-[14px] leading-relaxed font-medium">
              {texteCloture.aide}
            </p>
            <FormulaireCloture dossierId={id} reference={String(d.reference)} />
          </div>
        ) : null}
      </section>

      {/* La base tranche (0090) ; l'ecran ne propose la synthese que la ou elle peut aboutir. */}
      {['complet', 'garant_insuffisant', 'transmis', 'signe'].includes(String(d.statut)) ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{texteSynthese.titre}</h2>
          <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">
            {texteSynthese.aide}
          </p>
          <a href={`/espace/dossiers/${id}/synthese`} className="btn btn-secondaire mt-4">
            {texteSynthese.telecharger}
          </a>
        </section>
      ) : null}

      {/* Le meme contenu, envoye au bailleur par un lien auquel il repond (0117). */}
      <AccordBailleur
        dossierId={id}
        statut={String(d.statut)}
        demonstration={Boolean(d.demonstration)}
        agenceVerifiee={agence.statut === 'verifiee'}
        accords={accordsBailleur.accords}
        panne={accordsBailleur.panne}
      />

      {d.statut === 'transmis' && !d.demonstration ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{texteActe.etiquette}</h2>
          <p className="mt-2">{texteActe.mention}</p>
          <Link className="lien-espace mt-4 inline-block" href={`/espace/dossiers/${id}/acte`}>
            {texteActe.titre}
          </Link>
        </section>
      ) : null}
      <SuiviSignature db={supabase} dossier={id} partie="agence" />

      <section id="organisation" className="border-ink/15 mt-8 border-t pt-6">
        <h2 className="text-xl font-bold">{interfaceEspace.organisation}</h2>
        <ResponsableDossier
          dossierId={id}
          contexte={contexte}
          pageEquipe={(await searchParams)?.equipe}
          modifiable={[
            'ouvert',
            'depot_en_cours',
            'complet',
            'garant_insuffisant',
            'transmis',
          ].includes(String(d.statut))}
        />
        <HistoriqueResponsables
          dossierId={id}
          supabase={supabase}
          position={(await searchParams)?.affectations}
        />
      </section>
      <NotesDossier dossierId={id} supabase={supabase} modifiable={!d.demonstration} />
      <section id="journal" className="panneau-espace mt-8">
        <h2 className="text-xl font-bold">{texte.journalTitre}</h2>
        {historique.lignes.length === 0 ? (
          <p className="text-muted mt-4 text-[15px] font-medium">{texte.journalAucun}</p>
        ) : (
          <ol className="mt-4 flex flex-col gap-1 text-[14px]">
            {historique.lignes.map((j) => (
              <li
                key={j.id}
                className="border-ink/20 flex flex-wrap justify-between gap-3 border-b py-2"
              >
                <span className="max-w-full min-w-0 font-medium break-words">
                  <strong>{j.identite ?? acteurs[j.acteur] ?? texteJournal.inconnu}</strong>{' '}
                  {actions[j.action] ?? texteJournal.acces}
                </span>
                <span className="text-muted font-medium">{date(j.quand, true)}</span>
              </li>
            ))}
          </ol>
        )}
        <NavigationJournal
          chemin={`/espace/dossiers/${id}`}
          suivant={historique.suivant}
          ancien={curseur !== null}
        />
      </section>

      <CalendrierEcheance dossierId={id} />
      <SupportDossier reference={String(d.reference)} espace="agence" />
    </div>
  )
}
