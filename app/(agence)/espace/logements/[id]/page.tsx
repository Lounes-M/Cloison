import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'

import { BoutonCopierLien } from '@/components/forms/BoutonCopierLien'
import { FormulaireAttributionLogement } from '@/components/forms/FormulaireAttributionLogement'
import { FormulaireDescriptionLogement } from '@/components/forms/FormulaireDescriptionLogement'
import { FormulaireColocation } from '@/components/forms/FormulaireColocation'
import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
import { colocation as tColocFr } from '@/lib/content/colocation'
import { colocation as tColocEn } from '@/lib/content/en/colocation'
import { CodeQr } from '@/components/ui/CodeQr'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { reglerLaCandidature } from '@/lib/agences/action-logements'
import { lireCandidatures } from '@/lib/agences/candidatures'
import { contexteAgence } from '@/lib/agences/contexte'
import { candidature as tcFr } from '@/lib/content/candidature'
import { candidatureComplete as tccFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as tccEn } from '@/lib/content/en/candidature-complete'
import { statuts as statutsFr } from '@/lib/content/espace'
import { logements as tFr } from '@/lib/content/logements'
import { euros as eurosFr } from '@/lib/content/tarifs'
import { site } from '@/lib/site'
import { adresseCandidature } from '@/lib/validation/candidature'
import { estUuidCanonique } from '@/lib/validation/uuid'
import { Repere } from '@/components/ui/Repere'
import { cn } from '@/lib/utils'
import { candidature as tcEn } from '@/lib/content/en/candidature'
import { statuts as statutsEn } from '@/lib/content/en/espace'
import { logements as tEn } from '@/lib/content/en/logements'
import { euros as eurosEn } from '@/lib/content/en/tarifs'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () => titreEspace(tFr.titre, tEn.titre)

type Candidat = {
  id: string
  reference: string
  statut: string
  email_garant: string | null
  engagements: { ratio: string | null } | { ratio: string | null }[] | null
}

function ratioDe(c: Candidat): number | null {
  const e = Array.isArray(c.engagements) ? c.engagements[0] : c.engagements
  return e?.ratio == null ? null : Number(e.ratio)
}

/**
 * Les candidats d'un logement, du plus solvable au moins solvable.
 *
 * Les dossiers sont lus avec les droits de l'agence : ce que la page montre
 * est exactement ce que l'espace montre deja, regroupe.
 */
export default async function PageLogement({ params }: { params: Promise<{ id: string }> }) {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)
  const euros = choisir(langue, eurosFr, eurosEn)
  const statuts = choisir(langue, statutsFr, statutsEn)
  const tc = choisir(langue, tcFr, tcEn)
  const tColoc = choisir(langue, tColocFr, tColocEn)
  const tcc = choisir(langue, tccFr, tccEn).agence.logement

  const { id } = await params
  if (!estUuidCanonique(id)) notFound()
  const c = await contexteAgence()
  if (c.etat !== 'rattache') redirect('/connexion')

  const [{ data: logement, error: e1 }, { data: dossiers, error: e2 }] = await Promise.all([
    c.supabase
      .from('logements')
      .select(
        'id, libelle, loyer_cents, archive, code_candidature, ville, surface_m2, pieces, meuble, disponible_le',
      )
      .eq('id', id)
      .maybeSingle(),
    c.supabase
      .from('dossiers')
      .select('id, reference, statut, email_garant, engagements(ratio)')
      .eq('logement_id', id)
      .eq('demonstration', false)
      .order('cree_le', { ascending: false })
      .limit(200),
  ])
  if (e1 || e2) throw new Error('Logement indisponible')
  if (!logement) notFound()

  // Ce que les locataires ont ajoute a leur candidature (0112) : une lecture
  // d'appoint, sans laquelle le tableau garde ses colonnes et les laisse vides.
  const candidatures = await lireCandidatures(
    c.supabase,
    ((dossiers ?? []) as Candidat[]).map((d) => d.id),
  )
  // Du plus solvable au moins solvable ; faute de ratio, une garantie declaree
  // passe devant un dossier qui attend encore son garant.
  const rang = (d: { ratio: number | null; declaree: boolean }) =>
    d.ratio ?? (d.declaree ? -0.5 : -1)
  const candidats = ((dossiers ?? []) as Candidat[])
    .map((d) => {
      const candidature = candidatures.get(d.id) ?? null
      return {
        ...d,
        ratio: ratioDe(d),
        garantie: candidature?.garantie ?? null,
        partage: candidature?.dossierfacile ?? null,
        declaree: Boolean(candidature?.garantie),
      }
    })
    .sort((a, b) => rang(b) - rang(a))
  const retenus = candidats
    .filter((d) => d.statut === 'transmis' || d.statut === 'signe')
    .map((d) => ({ id: d.id, reference: d.reference }))
  const seuil = c.agence.seuilRatio
  const fmt = (n: number) => n.toLocaleString(locale(langue), { minimumFractionDigits: 2 })
  const code = typeof logement.code_candidature === 'string' ? logement.code_candidature : null
  const lienCandidature = code ? adresseCandidature(site.url, code) : null
  // Le QR code porte le meme lien, marque : la mesure du parcours compte a
  // part les dossiers arrives par lui (0109, 0110). Une agence non verifiee
  // n'en a pas : son lien ne repond a personne.
  const lienDuCode =
    code && c.agence.statut === 'verifiee'
      ? adresseCandidature(site.url, code, { origine: 'fiche' })
      : null
  const loyer =
    logement.loyer_cents == null
      ? ''
      : (Number(logement.loyer_cents) / 100).toLocaleString('fr-FR', { useGrouping: false })

  return (
    <div className="page-espace w-full max-w-[880px]">
      <Link href="/espace/logements" className="lien-retour">
        {t.retourListe}
      </Link>
      <EnteteEspace
        titre={String(logement.libelle)}
        etiquette={logement.loyer_cents == null ? t.sansLoyer : euros(Number(logement.loyer_cents))}
      >
        {logement.archive ? <p>{t.archive}</p> : null}
      </EnteteEspace>

      <section
        className="panneau-espace ombres-defilement relative overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label={t.candidats.titre}
      >
        <h2 className="text-xl font-bold">{t.candidats.titre}</h2>
        {candidats.length === 0 ? (
          <p className="text-muted mt-3 text-[14px] font-medium">{t.candidats.aucun}</p>
        ) : (
          <table className="mt-4 w-full min-w-[680px] text-left text-[14px]">
            <thead>
              <tr className="border-ink/15 border-b">
                <th scope="col" className="py-2 pr-4 font-bold">
                  {t.candidats.reference}
                </th>
                <th scope="col" className="py-2 pr-4 font-bold">
                  {t.candidats.statut}
                </th>
                <th scope="col" className="py-2 pr-4 font-bold">
                  {tcc.garantie}
                </th>
                <th scope="col" className="py-2 pr-4 font-bold">
                  {tcc.dossierLocataire}
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-bold">
                  {t.candidats.ratio}
                </th>
              </tr>
            </thead>
            <tbody>
              {candidats.map((d) => {
                const statut = statuts[d.statut] ?? statuts.ouvert!
                return (
                  <tr key={d.id} className="border-ink/10 border-b last:border-0">
                    <th scope="row" className="py-2 pr-4 font-semibold">
                      <Link
                        href={`/espace/dossiers/${d.id}`}
                        className="text-cobalt inline-flex min-h-[44px] items-center underline underline-offset-2"
                      >
                        {d.reference}
                      </Link>
                    </th>
                    <td className="py-2 pr-4">
                      <Repere ton={statut.ton} className="text-[13px]">
                        {statut.libelle}
                      </Repere>
                    </td>
                    <td className="py-2 pr-4">
                      {d.garantie ? (
                        <span className="font-semibold">
                          {d.garantie.organisme === 'visale' || !d.garantie.nom
                            ? tcc.declaree.visale
                            : tcc.declaree.autre(d.garantie.nom)}
                        </span>
                      ) : d.email_garant ? (
                        tcc.garant
                      ) : (
                        <span className="text-muted">{tcc.garantADesigner}</span>
                      )}
                    </td>
                    <td className="py-2 pr-4">
                      {d.partage ? (
                        <Link
                          href={`/espace/dossiers/${d.id}#candidature`}
                          className="text-cobalt inline-flex min-h-[44px] items-center underline underline-offset-2"
                        >
                          {tcc.partage[d.partage.sorte]}
                        </Link>
                      ) : (
                        <span className="text-muted">{tcc.aucun}</span>
                      )}
                    </td>
                    <td
                      className={cn(
                        'py-2 pr-4 text-right tabular-nums',
                        d.ratio != null && d.ratio >= seuil && 'font-bold',
                      )}
                    >
                      {d.ratio != null
                        ? `${fmt(d.ratio)}×`
                        : // Une garantie declaree n'a pas de ratio a attendre.
                          d.garantie && !d.email_garant
                          ? tcc.sansRatio
                          : t.candidats.attente}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {candidats.some((d) => d.declaree) ? (
          <p className="text-muted mt-3 text-[13px] leading-relaxed font-medium">{tcc.note}</p>
        ) : null}
      </section>

      {!logement.archive ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{tc.agence.titre}</h2>
          <p className="text-muted mt-2 mb-5 text-[14px] font-medium">
            {c.agence.statut === 'verifiee' ? tc.agence.aide : tc.agence.nonVerifiee}
          </p>
          {lienCandidature ? (
            <>
              <label htmlFor="lien-candidature" className="mb-2 block text-[14px] font-bold">
                {tc.agence.champ}
              </label>
              <input
                id="lien-candidature"
                readOnly
                value={lienCandidature}
                className="border-ink bg-paper w-full rounded-xl border-2 px-4 py-3 text-[16px] font-medium"
              />
              <div className="mt-3">
                <BoutonCopierLien lien={lienCandidature} />
              </div>
              <h3 className="mt-6 text-[15px] font-bold">{tc.agence.messageTitre}</h3>
              <p className="text-muted mt-1 text-[13px] font-medium">{tc.agence.messageAide}</p>
              <label htmlFor="message-candidature" className="sr-only">
                {tc.agence.messageTitre}
              </label>
              <textarea
                id="message-candidature"
                readOnly
                rows={7}
                value={tc.agence.message(String(logement.libelle), lienCandidature)}
                className="border-ink bg-paper mt-3 w-full rounded-xl border-2 px-4 py-3 text-[16px] font-medium"
              />
              <div className="mt-3">
                <BoutonCopierLien
                  lien={tc.agence.message(String(logement.libelle), lienCandidature)}
                  sorte="message"
                />
              </div>
              {lienDuCode ? (
                <>
                  <h3 className="mt-6 text-[15px] font-bold">{tc.agence.qr.titre}</h3>
                  <p className="text-muted mt-1 text-[13px] font-medium">{tc.agence.qr.aide}</p>
                  <div className="mt-3 flex flex-wrap items-start gap-5">
                    <CodeQr
                      texte={lienDuCode}
                      alt={tc.agence.qr.alt(String(logement.libelle))}
                      className="border-ink/15 w-full max-w-[240px] rounded-xl border"
                    />
                    {/* Des liens simples : ces routes rendent un fichier, pas une page. */}
                    <ul className="flex flex-col items-start gap-3">
                      <li>
                        <a
                          href={`/espace/logements/${id}/fiche?langue=${langue}`}
                          download
                          className="lien-espace"
                        >
                          {tc.agence.qr.fiche}
                        </a>
                      </li>
                      <li>
                        <a
                          href={`/espace/logements/${id}/fiche?langue=${langue === 'fr' ? 'en' : 'fr'}`}
                          download
                          className="lien-espace"
                        >
                          {tc.agence.qr.ficheAutre}
                        </a>
                      </li>
                      <li>
                        <a href={`/espace/logements/${id}/qr`} download className="lien-espace">
                          {tc.agence.qr.image}
                        </a>
                      </li>
                    </ul>
                  </div>
                  <p className="text-muted mt-3 text-[13px] font-medium">{tc.agence.qr.note}</p>
                </>
              ) : null}
              <p className="text-muted mt-2 text-[13px] font-medium">
                {tc.agence.renouvelerAide} {tc.agence.archive}
              </p>
            </>
          ) : c.agence.statut === 'verifiee' ? (
            <p className="text-[14px] font-medium">{tc.agence.ferme}</p>
          ) : null}
          {c.agence.statut === 'verifiee' || lienCandidature ? (
            <div className="mt-4 flex flex-wrap gap-3">
              {c.agence.statut === 'verifiee' ? (
                <form action={reglerLaCandidature}>
                  <input type="hidden" name="logement" value={id} />
                  <input type="hidden" name="candidature" value="ouvrir" />
                  <button type="submit" className="btn btn-secondaire">
                    {lienCandidature ? tc.agence.renouveler : tc.agence.ouvrir}
                  </button>
                </form>
              ) : null}
              {lienCandidature ? (
                <form action={reglerLaCandidature}>
                  <input type="hidden" name="logement" value={id} />
                  <input type="hidden" name="candidature" value="fermer" />
                  <button type="submit" className="btn btn-secondaire">
                    {tc.agence.fermer}
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {!logement.archive ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{tc.description.titre}</h2>
          <p className="text-muted mt-2 mb-5 text-[14px] font-medium">{tc.description.aide}</p>
          <FormulaireDescriptionLogement
            logementId={id}
            description={{
              ville: logement.ville ?? null,
              surface_m2: logement.surface_m2 ?? null,
              pieces: logement.pieces ?? null,
              meuble: logement.meuble ?? null,
              disponible_le: logement.disponible_le ?? null,
            }}
          />
        </section>
      ) : null}

      {!logement.archive && candidats.length > 0 ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{t.attribution.titre}</h2>
          <p className="text-muted mt-2 mb-5 text-[14px] font-medium">
            {retenus.length > 0 ? t.attribution.aide : t.attribution.attente}
          </p>
          {retenus.length > 0 ? (
            <FormulaireAttributionLogement logementId={id} retenus={retenus} />
          ) : null}
        </section>
      ) : null}

      {!logement.archive ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{t.candidats.ouvrir}</h2>
          <p className="text-muted mt-2 mb-5 text-[14px] font-medium">{t.candidats.ouvrirAide}</p>
          <FormulaireNouveauDossier
            verifiee={c.agence.statut === 'verifiee'}
            logementId={id}
            loyerParDefaut={loyer}
          />
        </section>
      ) : null}

      {!logement.archive ? (
        <section className="panneau-espace mt-8">
          <h2 className="text-xl font-bold">{tColoc.formulaire.titre}</h2>
          <p className="text-muted mt-2 mb-5 text-[14px] font-medium">{tColoc.formulaire.aide}</p>
          <FormulaireColocation
            verifiee={c.agence.statut === 'verifiee'}
            logementId={id}
            loyerParDefaut={loyer}
          />
        </section>
      ) : null}
    </div>
  )
}
