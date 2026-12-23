import { FormulaireFacturation } from '@/components/agences/FormulaireFacturation'
import { facturation as tFr } from '@/lib/content/facturation'
import { facturation as tEn } from '@/lib/content/en/facturation'
import { choisir, deuxPoints, locale, type Langue } from '@/lib/i18n'
import { ouvrirMandat, payerReleve, retirerMandat } from '@/lib/paiement/action-facturation'
import {
  situationDuReleve,
  type FacturationMensuelle as Donnees,
  type ReleveAgence,
} from '@/lib/paiement/facturation-agence'

/**
 * La facturation mensuelle sur la page de facturation de l'agence (migration
 * 0116) : les coordonnees qui figurent sur les factures, le mandat de
 * prelevement, les actes du mois en cours, puis les factures emises.
 *
 * Tout membre lit. Les gestes (coordonnees, mandat, reglement) ne sont
 * proposes qu'a un administrateur d'une agence verifiee ; la base les lui
 * reserve de toute facon.
 */

const euros = (cents: number, langue: Langue) =>
  (cents / 100).toLocaleString(locale(langue), { style: 'currency', currency: 'EUR' })

/** Un jour civil (AAAA-MM-JJ), en toutes lettres. */
const jourCivil = (jour: string, langue: Langue) =>
  new Date(`${jour}T00:00:00Z`).toLocaleDateString(locale(langue), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

/** Un instant, au jour de Paris : celui que la facture porte. */
const jourDeParis = (instant: string, langue: Langue) =>
  new Date(instant).toLocaleDateString(locale(langue), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  })

const moisEnLettres = (mois: string, langue: Langue) =>
  new Date(`${mois}T00:00:00Z`).toLocaleDateString(locale(langue), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

const note = 'border-sky bg-sky/15 rounded-r-xl border-l-4 px-4 py-3 text-sm leading-relaxed'
const alerte = 'border-sun bg-sun/15 rounded-r-xl border-l-4 px-4 py-3 text-sm leading-relaxed'

export function FacturationMensuelle({
  langue,
  donnees,
  verifiee,
  suite,
}: {
  langue: Langue
  donnees: Donnees
  verifiee: boolean
  /** L'adresse de la page suivante de factures, quand il y en a une. */
  suite: string | null
}) {
  const t = choisir(langue, tFr, tEn).mensuel
  const { etat, releves } = donnees
  const peutAgir = etat.admin && verifiee
  return (
    <div className="mb-8 grid gap-5">
      <p className="text-muted max-w-2xl text-sm leading-relaxed sm:text-base">{t.explication}</p>
      {!etat.admin ? <p className={note}>{t.reserveAdmin}</p> : null}

      <section className="panneau-espace" aria-labelledby="facturation-coordonnees">
        <h2 id="facturation-coordonnees" className="text-lg font-bold">
          {t.coordonnees.titre}
        </h2>
        {!etat.coordonnees ? <p className={`${alerte} mb-4`}>{t.coordonnees.manquantes}</p> : null}
        {peutAgir ? (
          <>
            <p className="text-muted mb-4 text-sm leading-relaxed">{t.coordonnees.aide}</p>
            <FormulaireFacturation courantes={etat.coordonnees} siren={etat.siren} />
          </>
        ) : etat.coordonnees ? (
          <address className="text-sm leading-relaxed not-italic">
            <span className="font-semibold">{etat.coordonnees.raison_sociale}</span>
            <br />
            {etat.coordonnees.adresse}
            <br />
            {etat.coordonnees.code_postal} {etat.coordonnees.ville}
            {etat.siren ? (
              <>
                <br />
                {t.coordonnees.siren} {etat.siren}
              </>
            ) : null}
            {etat.coordonnees.tva ? (
              <>
                <br />
                {t.coordonnees.tva} {etat.coordonnees.tva}
              </>
            ) : null}
          </address>
        ) : null}
      </section>

      <section className="panneau-espace" aria-labelledby="facturation-mandat">
        <h2 id="facturation-mandat" className="text-lg font-bold">
          {t.mandat.titre}
        </h2>
        <p className="text-muted mb-4 text-sm leading-relaxed">{t.mandat.explication}</p>
        {etat.mandat ? (
          <p className="text-sm leading-relaxed font-semibold">
            {t.mandat.actif(
              etat.mandat.iban_fin,
              etat.mandat.reference,
              jourDeParis(etat.mandat.actif_le, langue),
            )}
          </p>
        ) : etat.mandat_en_cours ? (
          <p role="status" className={note}>
            {t.mandat.enCours}
          </p>
        ) : (
          <p className="text-sm leading-relaxed">{t.mandat.aucun}</p>
        )}
        {peutAgir ? (
          etat.coordonnees ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <form action={ouvrirMandat}>
                  <button className={`btn ${etat.mandat ? 'btn-secondaire' : 'btn-principal'}`}>
                    {etat.mandat ? t.mandat.remplacer : t.mandat.signer}
                  </button>
                </form>
                {etat.mandat || etat.mandat_en_cours ? (
                  <form action={retirerMandat}>
                    <button className="btn-texte-danger">{t.mandat.retirer}</button>
                  </form>
                ) : null}
              </div>
              <p className="text-muted mt-3 text-sm leading-relaxed">
                {etat.mandat ? t.mandat.retirerAide : t.mandat.signerAide}
              </p>
            </>
          ) : (
            <p className="text-muted mt-4 text-sm leading-relaxed">{t.mandat.coordonneesDAbord}</p>
          )
        ) : null}
      </section>

      <section className="panneau-espace" aria-labelledby="facturation-mois">
        <h2 id="facturation-mois" className="text-lg font-bold">
          {t.mois.titre}
        </h2>
        {etat.mois.actes ? (
          <p className="text-sm leading-relaxed">
            <span className="font-semibold">
              {t.mois.resume(etat.mois.actes, euros(etat.mois.total_cents, langue))}
            </span>{' '}
            {etat.mois.regle_cents
              ? `${t.mois.dejaRegle(euros(etat.mois.regle_cents, langue))} `
              : null}
            {t.mois.prochaine}
          </p>
        ) : (
          <p className="text-sm leading-relaxed">{t.mois.aucun}</p>
        )}
        {etat.attente.actes ? (
          <p className={`${note} mt-4`}>
            <span className="font-semibold">{t.mois.attente(etat.attente.actes)}</span>{' '}
            {t.mois.attenteAide}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="facturation-releves">
        <h2 id="facturation-releves" className="mb-3 text-lg font-bold">
          {t.releves.titre}
        </h2>
        {releves.length ? (
          <ul className="grid gap-4">
            {releves.map((r) => (
              <li className="panneau-espace" key={r.id}>
                <Releve
                  r={r}
                  langue={langue}
                  peutAgir={peutAgir}
                  mandatActif={etat.mandat !== null}
                />
              </li>
            ))}
          </ul>
        ) : (
          <div className="panneau-espace">
            <p className="font-semibold">{t.releves.aucune}</p>
            <p className="text-muted mt-1 text-sm leading-relaxed">{t.releves.aucuneAide}</p>
          </div>
        )}
        {suite ? (
          <a className="lien-espace mt-4" href={suite}>
            {t.releves.suite}
          </a>
        ) : null}
      </section>
    </div>
  )
}

/** Une facture : ce qu'elle porte, ou en est son reglement, et les gestes possibles. */
export function Releve({
  r,
  langue,
  peutAgir,
  mandatActif,
}: {
  r: ReleveAgence
  langue: Langue
  peutAgir: boolean
  mandatActif: boolean
}) {
  const t = choisir(langue, tFr, tEn).mensuel.releves
  const { situation, carte, prelevement, epuise } = situationDuReleve(r, mandatActif)
  const libelle =
    situation.etat === 'prelevementPrevu'
      ? t.etats.prelevementPrevu(jourCivil(situation.le, langue))
      : t.etats[situation.etat]
  const regle = situation.etat === 'regle'
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold tabular-nums">{t.numero(r.numero)}</h3>
          <p className="text-muted mt-1 text-sm leading-relaxed">
            {t.periode(moisEnLettres(r.mois, langue))}
            {r.rang > 1 ? ` · ${t.complementaire}` : ''} · {t.actes(r.actes)} ·{' '}
            {t.emise(jourDeParis(r.emis_le, langue))}
          </p>
        </div>
        <p
          className={`rounded-lg px-3 py-2 text-sm font-semibold ${situation.etat === 'aExaminer' ? 'bg-sun/30' : regle ? 'bg-mint/40' : 'bg-sky/20'}`}
        >
          <span className="sr-only">
            {t.etat}
            {deuxPoints(langue)}
          </span>
          {libelle}
        </p>
      </div>
      <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3">
        <div>
          <dt className="text-muted text-xs font-semibold">{t.total}</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">
            {euros(r.total_ttc_cents, langue)}
          </dd>
        </div>
        {r.deja_regle_cents ? (
          <>
            <div>
              <dt className="text-muted text-xs font-semibold">{t.dejaRegle}</dt>
              <dd className="mt-2 text-sm font-semibold tabular-nums">
                {euros(r.deja_regle_cents, langue)}
              </dd>
            </div>
            <div>
              <dt className="text-muted text-xs font-semibold">{t.net}</dt>
              <dd className="mt-2 text-sm font-semibold tabular-nums">
                {euros(r.net_cents, langue)}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {!regle && situation.etat !== 'aExaminer' ? (
        <p className="text-muted mt-3 text-sm">{t.echeance(jourCivil(r.echeance_le, langue))}</p>
      ) : null}
      {situation.etat === 'prelevementEnCours' ? (
        <p className="text-muted mt-1 text-sm leading-relaxed">{t.prelevementDelai}</p>
      ) : null}
      {situation.etat === 'aExaminer' ? (
        <p className="mt-3 text-sm leading-relaxed">{t.examiner}</p>
      ) : null}
      {situation.etat === 'aRegler' && r.dernier_echec ? (
        <p className={`${alerte} mt-3`}>{t.echecs[r.dernier_echec] ?? t.echecs.autre}</p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {r.document ? (
          <a className="lien-espace" href={`/espace/facturation/releves/${r.id}/facture`}>
            {t.telecharger}
          </a>
        ) : (
          <p className="text-muted text-sm">{t.preparation}</p>
        )}
        {peutAgir && (carte || prelevement) ? (
          <form action={payerReleve} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="releve" value={r.id} />
            <input type="hidden" name="montant" value={r.net_cents} />
            {prelevement ? (
              <button name="moyen" value="prelevement" className="btn btn-principal">
                {t.payerPrelevement}
              </button>
            ) : null}
            {carte ? (
              <button
                name="moyen"
                value="carte"
                className={`btn ${prelevement || situation.etat === 'prelevementPrevu' ? 'btn-secondaire' : 'btn-principal'}`}
              >
                {t.payerCarte}
              </button>
            ) : null}
          </form>
        ) : null}
      </div>
      {peutAgir && epuise ? (
        <p className="text-muted mt-3 text-sm leading-relaxed">{t.plusDePrelevement}</p>
      ) : null}
    </>
  )
}
