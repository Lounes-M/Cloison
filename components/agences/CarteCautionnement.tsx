import Link from 'next/link'

import { Icone } from '@/components/ui/Icone'
import { Repere, type TonRepere } from '@/components/ui/Repere'
import type { Cautionnement } from '@/lib/agences/cautionnements'
import { joursAvant } from '@/lib/agences/cautionnements-jours'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir, deuxPoints, locale, type Langue } from '@/lib/i18n'

const tons: Record<Cautionnement['etat'], TonRepere> = {
  en_cours: 'mint',
  fin_proche: 'sun',
  termine: 'paper',
}

/** Un jour du registre (AAAA-MM-JJ), ecrit en toutes lettres. */
export function jourEnLettres(jour: string, langue: Langue): string {
  return new Date(`${jour}T00:00:00Z`).toLocaleDateString(locale(langue), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** Ou en est l'engagement, en quelques mots. */
export function etatEnMots(
  c: Pick<Cautionnement, 'etat' | 'finLe'>,
  langue: Langue,
  maintenant = new Date(),
): string {
  const t = choisir(langue, tFr, tEn)
  if (c.etat === 'fin_proche')
    return t.etats.fin_proche(c.finLe ? joursAvant(c.finLe, maintenant) : 0)
  return t.etats[c.etat]
}

/**
 * La fin de l'engagement et sa cause, quand elle ne tient pas a la seule
 * echeance. Le conge d'un colocataire sans remplacant note au bail (0113) ne
 * donne qu'un maximum : la ligne le dit.
 */
export function finEnMots(
  c: Pick<Cautionnement, 'motif' | 'finLe' | 'evenements'>,
  langue: Langue,
): string | null {
  const t = choisir(langue, tFr, tEn)
  if (!c.motif || c.motif === 'echeance' || !c.finLe) return null
  const date = jourEnLettres(c.finLe, langue)
  return c.motif === 'fin_solidarite' && !c.evenements.some((e) => e.nature === 'remplacement')
    ? t.finAuPlusTard(t.motifs[c.motif], date)
    : t.fin(t.motifs[c.motif], date)
}

/** Ce que l'acte dit de l'engagement : sa nature, ce qu'il couvre, son plafond. */
export function engagementEnMots(c: Pick<Cautionnement, 'registre'>, langue: Langue): string {
  const t = choisir(langue, tFr, tEn).ligne
  const r = c.registre
  if (!r) return t.nonConserve
  return [
    r.solidaire ? t.solidaire : t.simple,
    t.couvre[r.couvre],
    r.plafond_cents
      ? t.plafond(
          (r.plafond_cents / 100).toLocaleString(locale(langue), {
            style: 'currency',
            currency: 'EUR',
          }),
        )
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** La duree de l'engagement, telle que la ligne la connait. */
export function dureeEnMots(c: Pick<Cautionnement, 'duree' | 'jusquAu'>, langue: Langue): string {
  const t = choisir(langue, tFr, tEn).ligne
  if (c.duree === 'determinee' && c.jusquAu) return t.jusquAu(jourEnLettres(c.jusquAu, langue))
  return c.duree === 'indeterminee' ? t.indeterminee : t.inconnue
}

/**
 * Une ligne du registre des cautionnements (migration 0111).
 *
 * Sans etat ni acces au serveur : la page la rend cote serveur, et la
 * recherche la rend dans le navigateur, avec les memes mots.
 */
export function CarteCautionnement({ c, langue }: { c: Cautionnement; langue: Langue }) {
  const t = choisir(langue, tFr, tEn)
  const r = c.registre
  const champs: [string, string][] = c.lisible
    ? [
        [t.ligne.locataire, r?.locataire ?? t.ligne.nonConserve],
        [t.ligne.logement, r?.logement ?? c.bien ?? t.ligne.nonConserve],
        ...(r && c.bien ? ([[t.ligne.bien, c.bien]] as [string, string][]) : []),
        [t.ligne.engagement, engagementEnMots(c, langue)],
        [t.ligne.duree, dureeEnMots(c, langue)],
      ]
    : [[t.ligne.duree, dureeEnMots(c, langue)]]
  return (
    <li className="panneau-espace">
      <div className="flex items-start gap-4">
        <span className="bg-sky/20 text-cobalt grid size-[44px] shrink-0 place-items-center rounded-xl">
          <Icone nom="acte" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold break-words">
            {c.garant ? (
              <>
                <span className="text-muted block text-xs font-semibold">{t.ligne.garant}</span>
                {c.garant}
              </>
            ) : (
              c.modele
            )}
          </h2>
          <Repere as="p" ton={tons[c.etat]} className="mt-2 text-sm">
            {etatEnMots(c, langue)}
          </Repere>
          {finEnMots(c, langue) ? (
            <p className="mt-1 text-sm leading-relaxed">{finEnMots(c, langue)}</p>
          ) : null}
        </div>
      </div>
      {c.lisible ? null : <p className="message-info mt-4">{t.ligne.illisible}</p>}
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
      <p className="text-muted mt-2 text-sm leading-relaxed">
        {t.ligne.signeLe(
          new Date(c.archiveLe).toLocaleDateString(locale(langue), {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            // Un instant, pas une date : il se lit a l'heure de Paris.
            timeZone: 'Europe/Paris',
          }),
        )}
      </p>
      <SuiteCautionnement c={c} langue={langue} />
      {c.environnement === 'sandbox' ? (
        <p className="bg-sun/20 mt-4 rounded-lg px-3 py-2 text-xs leading-relaxed font-semibold">
          {t.ligne.test}
        </p>
      ) : null}
      <p className="mt-4">
        <Link className="lien-espace" href={`/espace/actes/${c.id}`}>
          {t.ligne.suivi}
        </Link>
      </p>
    </li>
  )
}

/** Ce qui relie un cautionnement a celui qu'il renouvelle, ou a celui qui le renouvelle. */
export function SuiteCautionnement({
  c,
  langue,
}: {
  c: Pick<Cautionnement, 'renouvelle' | 'renouvelePar' | 'dossierRenouvellement'>
  langue: Langue
}) {
  const t = choisir(langue, tFr, tEn).ligne
  const lien =
    'text-cobalt inline-flex min-h-[44px] items-center font-bold underline underline-offset-2'
  if (!c.renouvelle && !c.renouvelePar && !c.dossierRenouvellement) return null
  return (
    <ul className="mt-3 grid gap-1 text-sm leading-relaxed">
      {c.renouvelle ? (
        <li>
          {t.renouvelle}.{' '}
          <Link className={lien} href={`/espace/actes/${c.renouvelle}`}>
            {t.voirPrecedent}
          </Link>
        </li>
      ) : null}
      {c.renouvelePar ? (
        <li>
          {t.renouvelePar}.{' '}
          <Link className={lien} href={`/espace/actes/${c.renouvelePar}`}>
            {t.voirSuivant}
          </Link>
        </li>
      ) : c.dossierRenouvellement ? (
        <li>
          {t.renouvellementEnCours}.{' '}
          <Link className={lien} href={`/espace/dossiers/${c.dossierRenouvellement}`}>
            {t.voirDossier}
          </Link>
        </li>
      ) : null}
    </ul>
  )
}
