import Link from 'next/link'

import {
  dureeEnMots,
  engagementEnMots,
  etatEnMots,
  jourEnLettres,
  SuiteCautionnement,
} from '@/components/agences/CarteCautionnement'
import { EvenementsCautionnement } from '@/components/forms/EvenementsCautionnement'
import { Icone } from '@/components/ui/Icone'
import { Repere } from '@/components/ui/Repere'
import type { Cautionnement } from '@/lib/agences/cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { jourDeParis } from '@/lib/exploitation/jours-feries.mjs'
import { choisir, deuxPoints, type Langue } from '@/lib/i18n'

/**
 * Le cautionnement, dans le suivi d'un acte archive, pour son agence
 * (migration 0111) : ce que l'acte dit des parties et de l'engagement, ou il
 * en est, ce que l'agence a note, et ce qu'elle peut en faire. Le garant ne
 * voit pas cette section.
 */
export function SectionCautionnement({
  c,
  langue,
  maintenant = new Date(),
}: {
  c: Cautionnement
  langue: Langue
  maintenant?: Date
}) {
  const t = choisir(langue, tFr, tEn)
  const r = c.registre
  const champs: [string, string][] = [
    [t.ligne.locataire, r?.locataire ?? t.ligne.nonConserve],
    [t.ligne.logement, r?.logement ?? c.bien ?? t.ligne.nonConserve],
    ...(r && c.bien ? ([[t.ligne.bien, c.bien]] as [string, string][]) : []),
    [t.ligne.engagement, engagementEnMots(c, langue)],
    [t.ligne.duree, dureeEnMots(c, langue)],
  ]
  // Un engagement sans terme ne se renouvelle pas ; un acte de test n'ouvre pas de dossier reel.
  const renouvelable =
    c.environnement === 'production' &&
    c.duree !== 'indeterminee' &&
    !c.renouvelePar &&
    !c.dossierRenouvellement
  return (
    <section className="panneau-espace mt-6">
      <h2 className="text-muted text-xs font-semibold">{t.acte.titre}</h2>
      <Repere
        as="p"
        ton={c.etat === 'termine' ? 'paper' : c.etat === 'fin_proche' ? 'sun' : 'mint'}
      >
        {etatEnMots(c, langue, maintenant)}
      </Repere>
      {c.motif && c.motif !== 'echeance' && c.finLe ? (
        <p className="mt-1 text-sm leading-relaxed">
          {t.fin(t.motifs[c.motif], jourEnLettres(c.finLe, langue))}
        </p>
      ) : null}
      {c.etat === 'termine' ? (
        <p className="text-muted mt-2 text-sm leading-relaxed">{t.termineAide}</p>
      ) : null}
      <dl className="mt-4 grid gap-2 text-sm leading-relaxed">
        {champs.map(([libelle, valeur]) => (
          <div key={libelle}>
            <dt className="inline font-semibold">
              {libelle}
              {deuxPoints(langue)}
            </dt>
            <dd className="inline break-words">{valeur}</dd>
          </div>
        ))}
      </dl>
      {c.selon ? (
        <p className="text-muted mt-2 text-sm leading-relaxed">
          {c.selon === 'acte' ? t.ligne.selonActe : t.ligne.selonDossier}
        </p>
      ) : null}
      <SuiteCautionnement c={c} langue={langue} />

      <EvenementsCautionnement
        acte={c.id}
        evenements={c.evenements}
        duree={c.duree}
        signeLe={jourDeParis(c.archiveLe)}
        aujourdHui={jourDeParis(maintenant)}
      />

      {renouvelable ? (
        <div className="border-ink/15 mt-6 border-t pt-5">
          <p className="text-sm leading-relaxed">{t.acte.renouveler.aide}</p>
          <p className="mt-3">
            <Link className="lien-espace" href={`/espace/actes/${c.id}/renouveler`}>
              {t.acte.renouveler.lien}
            </Link>
          </p>
        </div>
      ) : null}

      <div className="border-ink/15 mt-6 border-t pt-5">
        <h3 className="text-sm font-bold">{t.acte.miseEnJeu.titre}</h3>
        <p className="mt-2 text-sm leading-relaxed">{t.acte.miseEnJeu.rappel}</p>
        <p className="mt-3">
          <a className="lien-espace gap-3" href={`/espace/actes/${c.id}/mise-en-jeu`} download>
            <Icone nom="fichier" className="text-cobalt size-5" />
            {t.acte.miseEnJeu.lien}
          </a>
        </p>
        <p className="text-muted mt-2 text-sm leading-relaxed">{t.acte.miseEnJeu.aide}</p>
      </div>
      <p className="mt-6">
        <Link className="lien-espace" href="/espace/cautionnements">
          {t.acte.registre}
        </Link>
      </p>
    </section>
  )
}
