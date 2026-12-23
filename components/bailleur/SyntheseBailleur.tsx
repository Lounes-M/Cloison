import type { synthese as Fr } from '@/lib/content/synthese'
import {
  etatActe,
  formatsSynthese,
  naturesExaminees,
  type DonneesSynthese,
} from '@/lib/dossiers/synthese-donnees'
import { cn } from '@/lib/utils'
import type { Langue, Textes } from '@/lib/i18n'

/**
 * La synthese d'un dossier, a l'ecran, pour le bailleur (migration 0117).
 *
 * Les memes donnees, les memes rubriques et les memes mots que le PDF que
 * l'agence telecharge (`lib/dossiers/synthese-bailleur`) : ce composant ne
 * fait que les poser en HTML. Il ne recoit donc ni revenu ni justificatif, le
 * schema de ces donnees n'ayant pas de champ pour eux.
 *
 * Rendu par le serveur, sans script : rien de ce qu'il affiche ne depend du
 * navigateur du bailleur.
 */
export function SyntheseBailleur({
  donnees: d,
  langue,
  textes: t,
  natures,
}: {
  donnees: DonneesSynthese
  langue: Langue
  textes: Textes<typeof Fr>['pdf']
  /** Les libelles des natures de pieces, ceux de l'ecran de l'agence. */
  natures: Record<string, string>
}) {
  const { jour, jourCivil, nombre, euros } = formatsSynthese(langue)
  const e = d.engagement
  const lignes = naturesExaminees(d.pieces)
  const atteint = e?.ratio != null && e.ratio >= d.seuil

  const champs = (paires: readonly (readonly [string, string])[]) => (
    <dl className="grid gap-x-8 text-[14px] md:grid-cols-2">
      {paires.map(([libelle, valeur]) => (
        <div
          key={libelle}
          className="border-ink/20 flex flex-wrap justify-between gap-x-4 gap-y-1 border-b py-2"
        >
          <dt className="text-muted font-medium">{libelle}</dt>
          <dd className="min-w-0 font-semibold break-words">{valeur}</dd>
        </div>
      ))}
    </dl>
  )

  return (
    <div className="flex flex-col gap-8">
      {d.demonstration ? (
        <p role="note" className="message-info">
          {t.demonstration}
        </p>
      ) : null}

      <section>
        <h2 className="mb-3 text-lg font-bold">{t.dossier}</h2>
        {champs([
          [t.reference, d.reference],
          [t.locataire, d.locataire ?? t.nonRenseigne],
          ...(d.logement ? [[t.logement, d.logement] as const] : []),
          [t.loyer, d.loyer_cents == null ? t.nonRenseigne : euros(d.loyer_cents)],
          [t.garant, e?.garant ?? t.nonRenseigne],
          [t.decision, t.statuts[d.statut] ?? d.statut],
        ])}
      </section>

      {/* La solvabilite : le ratio et le seuil, jamais le revenu. */}
      <section>
        <h2 className="mb-3 text-lg font-bold">{t.solvabilite}</h2>
        {e?.ratio == null ? (
          <p className="bg-sky rounded-xl px-4 py-3 text-[15px] font-bold">{t.ratioAttente}</p>
        ) : (
          <p
            className={cn(
              'flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 rounded-xl px-4 py-3',
              atteint ? 'bg-mint' : 'bg-sun',
            )}
          >
            <span className="text-2xl font-bold">{t.ratio(nombre(e.ratio))}</span>
            <span className="text-[15px] font-bold">{atteint ? t.atteint : t.nonAtteint}</span>
          </p>
        )}
        <p className="mt-3 text-[14px] leading-relaxed font-medium">
          {[t.seuil(nombre(d.seuil)), e?.calcule_le ? t.calcule(jour(e.calcule_le)) : '']
            .filter(Boolean)
            .join(' ')}
        </p>
        {d.groupe ? (
          <p className="mt-2 text-[14px] leading-relaxed font-medium">
            {d.groupe.ratio == null
              ? t.groupeAttente(d.groupe.reference)
              : t.groupe(nombre(d.groupe.ratio), d.groupe.reference)}
          </p>
        ) : null}
        <p className="text-muted mt-2 text-[13px] leading-relaxed font-medium italic">
          {t.ratioNote}
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">{t.engagement}</h2>
        {e ? (
          champs([
            [t.nature, e.solidaire ? t.solidaire : t.simple],
            [t.couvre, t.couvertures[e.couvre] ?? e.couvre],
            [t.plafond, e.plafond_cents == null ? t.sansPlafond : euros(e.plafond_cents)],
            [t.duree, e.jusqu_au ? t.jusquAu(jourCivil(e.jusqu_au)) : t.dureeDuBail],
            [t.mention, e.mention_le ? t.mentionEcrite(jour(e.mention_le)) : t.mentionAbsente],
          ])
        ) : (
          <p className="text-[14px] leading-relaxed font-medium">{t.engagementAucun}</p>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">{t.pieces}</h2>
        {lignes.length === 0 ? (
          <p className="text-[14px] leading-relaxed font-medium">{t.piecesAucune}</p>
        ) : (
          <>
            <ul className="text-[14px]">
              {lignes.map((n) => (
                <li
                  key={n.type}
                  className="border-ink/20 grid gap-x-4 gap-y-1 border-b py-2 sm:grid-cols-[1.4fr_0.8fr_1.2fr]"
                >
                  <span className="min-w-0 font-semibold break-words">
                    {natures[n.type] ?? n.type}
                  </span>
                  <span className="text-muted font-medium">{t.documents(n.documents)}</span>
                  <span className="font-medium">
                    {n.etat === 'examine' && n.examineLe
                      ? t.examineLe(jour(n.examineLe))
                      : t.examens[n.etat]}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[14px] leading-relaxed font-medium">
              {t.bilan(lignes.filter((n) => n.etat === 'examine').length, lignes.length)}
            </p>
          </>
        )}
        <p className="text-muted mt-2 text-[13px] leading-relaxed font-medium italic">
          {t.piecesNote}
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">{t.acte}</h2>
        <p className="text-[14px] leading-relaxed font-semibold">{t.actes[etatActe(d)]}</p>
      </section>
    </div>
  )
}
