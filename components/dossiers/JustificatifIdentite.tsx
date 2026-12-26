import type { justificatifIdentite as Fr } from '@/lib/content/justificatif-identite'
import type { Textes } from '@/lib/i18n'

type Texte = Textes<typeof Fr>

/**
 * Le justificatif d'identite a usage unique de France Identite (ADR 0038).
 *
 * Deux aides repliees, sans etat ni script : ce que le garant indique dans
 * l'application, et ce que l'agence peut controler sur la copie qu'elle
 * ouvre. Aucune des deux ne dit qu'une piece EST un justificatif : Cloison ne
 * le lit pas et ne le verifie pas.
 */

function LienOfficiel({ texte }: { texte: Texte }) {
  return (
    <p className="mt-1 text-[14px] font-bold">
      <a
        href={texte.site.href}
        target="_blank"
        // Le site officiel n'apprend pas que la personne vient de Cloison.
        rel="noopener noreferrer"
        className="text-cobalt inline-flex min-h-[44px] items-center underline underline-offset-4"
      >
        {texte.site.libelle}
        <span className="sr-only"> ({texte.nouvelOnglet})</span>
      </a>
    </p>
  )
}

/**
 * Cote garant, sous la piece d'identite, tant que le depot est ouvert.
 *
 * `agence` : le nom a recopier comme destinataire, ou `null` quand Cloison ne
 * peut pas le nommer. `copieDemandee` : l'agence a deja dit qu'elle attend la
 * copie d'un titre ; proposer encore le justificatif couterait un aller-retour
 * de plus. `copiee` : la piece deposee vient d'un autre dossier du garant ; si
 * c'est un justificatif, il nomme une autre agence, et un avis le dit avant
 * que l'agence de ce dossier ne le lise.
 */
export function JustificatifGarant({
  texte,
  agence,
  copieDemandee,
  copiee,
}: {
  texte: Texte
  agence: string | null
  copieDemandee: boolean
  copiee: boolean
}) {
  if (copieDemandee) {
    return <p className="message-info mt-3">{texte.garant.copieDemandee}</p>
  }
  return (
    <>
      {copiee ? <p className="message-info mt-3">{texte.garant.copiee}</p> : null}
      <details className="aide-espace mt-3">
        <summary>{texte.garant.titre}</summary>
        <p className="text-[14px] leading-relaxed font-medium">{texte.garant.quoi}</p>
        <p className="mt-3 text-[14px] font-bold">{texte.garant.reglagesTitre}</p>
        <ul className="mt-1 list-disc pl-5 text-[14px] leading-relaxed font-medium">
          <li>{agence ? texte.garant.destinataire(agence) : texte.garant.destinataireInconnu}</li>
          <li>{texte.garant.duree}</li>
          <li>{texte.garant.motif}</li>
        </ul>
        <p className="mt-3 text-[14px] leading-relaxed font-medium">{texte.garant.depot}</p>
        <p className="mt-3 text-[14px] leading-relaxed font-medium">{texte.garant.limites}</p>
        <LienOfficiel texte={texte} />
      </details>
    </>
  )
}

/**
 * Cote agence, sous chaque piece d'identite. `motif` : le libelle du motif de
 * remplacement que la derniere phrase cite, tel que le formulaire l'affiche.
 */
export function JustificatifAgence({ texte, motif }: { texte: Texte; motif: string }) {
  return (
    <details className="aide-espace w-full">
      <summary>{texte.agence.titre}</summary>
      <p className="leading-relaxed font-medium">{texte.agence.quoi}</p>
      <p className="mt-3 font-bold">{texte.agence.controlesTitre}</p>
      <ul className="mt-1 list-disc pl-5 leading-relaxed font-medium">
        {texte.agence.controles.map((controle) => (
          <li key={controle}>{controle}</li>
        ))}
      </ul>
      <p className="mt-3 leading-relaxed font-medium">{texte.agence.authenticite}</p>
      <p className="mt-3 leading-relaxed font-medium">{texte.agence.copie}</p>
      <p className="mt-3 leading-relaxed font-medium">{texte.agence.decision(motif)}</p>
      <LienOfficiel texte={texte} />
    </details>
  )
}
