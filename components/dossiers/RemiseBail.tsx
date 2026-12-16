import { LienBail } from '@/components/dossiers/LienBail'
import { AnnonceBail, DepotBail } from '@/components/forms/DepotBail'
import { Icone } from '@/components/ui/Icone'
import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir, deuxPoints, locale, type Langue } from '@/lib/i18n'
import type { BailSuivi } from '@/lib/signature/bail-format'
import { BAUX_MAX } from '@/lib/signature/bail-limites'
import type { DossierActe } from '@/lib/signature/parcours-types'

/**
 * La remise du bail au garant, dans le suivi de l'acte (migration 0107).
 *
 * L'agence y depose le bail, voit quand le garant l'a ouvert et telecharge
 * l'attestation de remise. Le garant y ouvre le bail : chaque ouverture est
 * journalisee, et un bail remis avant la validation doit avoir ete ouvert pour
 * valider l'acte. Les deux lisent les memes faits, rendus par la base.
 */
export function RemiseBail({
  id,
  partie,
  langue,
  baux,
  etape,
  attendu,
  racine: racineChoisie,
}: {
  id: string
  partie: 'agence' | 'garant'
  langue: Langue
  baux: BailSuivi[]
  etape: DossierActe['acte']['etape']
  attendu: boolean
  /** L'adresse de l'acte, quand le garant le lit sous un acces durable (0108). */
  racine?: string
}) {
  const t = choisir(langue, tFr, tEn).bail
  const agence = partie === 'agence'
  const racine = racineChoisie ?? `/${agence ? 'espace' : 'garant'}/actes/${id}`
  const avantValidation = etape === 'preparation' || etape === 'a_valider'
  const instant = (iso: string) =>
    new Date(iso).toLocaleString(locale(langue), {
      // Un instant du journal : il se lit a l'heure de Paris, pas a celle du serveur.
      timeZone: 'Europe/Paris',
      dateStyle: 'long',
      timeStyle: 'short',
    })
  const mio = (taille: number) =>
    Math.max(0.01, taille / 1048576).toLocaleString(locale(langue), { maximumFractionDigits: 2 })
  return (
    <section className="panneau-espace mt-6">
      <h2 className="text-muted text-xs font-semibold">{agence ? t.titre : t.titreGarant}</h2>
      <p className="text-sm leading-relaxed">
        {agence ? `${t.rappelLoi} ${t.aide}` : t.aideGarant}
      </p>
      {baux.length === 0 ? (
        <p className="message-info mt-4">
          {attendu && avantValidation
            ? agence
              ? t.attendu
              : t.attenduGarant
            : agence
              ? t.aucun
              : t.aucunGarant}
        </p>
      ) : (
        <ul aria-label={t.liste} className="mt-4 grid gap-5">
          {baux.map((b, i) => (
            <li key={b.id}>
              <LienBail href={`${racine}/bail/${b.id}`} relire={!agence}>
                <Icone nom="fichier" className="text-cobalt size-5" />
                {t.consulter(i + 1, baux.length)}
              </LienBail>
              <p className="mt-3 text-sm leading-relaxed">
                {t.depose} {instant(b.confirme_le)}
              </p>
              {/* Chez le garant, la page se relit apres son telechargement : le
                  changement s'annonce aussi a qui ne le voit pas. */}
              <p
                className="text-sm leading-relaxed font-semibold"
                aria-live={agence ? undefined : 'polite'}
              >
                {b.ouvert_le
                  ? `${agence ? t.ouvert : t.ouvertGarant} ${instant(b.ouvert_le)}`
                  : agence
                    ? t.nonOuvert
                    : t.nonOuvertGarant}
                {agence && b.ouvertures > 1 ? ` (${t.ouvertures(b.ouvertures)})` : ''}
              </p>
              <dl className="text-muted mt-2 grid gap-1 text-sm leading-relaxed">
                <div>
                  <dt className="inline font-semibold">
                    {t.poids}
                    {deuxPoints(langue)}
                  </dt>
                  <dd className="inline">{t.taille(mio(b.taille))}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">
                    {t.empreinte}
                    {deuxPoints(langue)}
                  </dt>
                  <dd className="inline font-mono text-[13px] break-all">{b.empreinte}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      {!agence && etape === 'a_valider' && baux.some((b) => !b.ouvert_le) ? (
        <p className="message-info mt-4">{t.aOuvrir}</p>
      ) : null}
      {agence && baux.length > 0 ? (
        <p className="mt-5">
          <a className="lien-espace gap-3" href={`${racine}/attestation-bail`}>
            <Icone nom="fichier" className="text-cobalt size-5" />
            {t.attestation}
          </a>
        </p>
      ) : null}
      {agence && etape !== 'refuse' && baux.length < BAUX_MAX ? <DepotBail acte={id} /> : null}
      {agence && avantValidation && baux.length === 0 ? (
        <AnnonceBail acte={id} attendu={attendu} />
      ) : null}
    </section>
  )
}
