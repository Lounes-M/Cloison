'use client'

import { useActionState, useEffect, useRef } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { repondreALaPresentation, type EtatReponse } from '@/lib/garant/action-presentation'
import { choisir } from '@/lib/i18n'

const ETAT_INITIAL: EtatReponse = { statut: 'inactif' }

export type DemandeAffichee = {
  dossier: string
  agence: string
  logement: string | null
  locataire: string
  acceptee: boolean
  aCopier: number
}

/**
 * La reponse du garant a une demande de presentation (migration 0115).
 *
 * Deux formulaires pour deux gestes : accepter, ou refuser. L'accord tient au
 * bouton lui-meme, sous la phrase qui dit ce qu'il autorise ; le formulaire en
 * porte la version, que la base note.
 *
 * Une fois l'accord donne, la copie avance par appels courts. Le navigateur
 * les enchaine de lui-meme ; sans JavaScript, le bouton « Continuer » fait le
 * meme chemin, un clic par appel. Une copie interrompue se reprend d'ici.
 */
export function ReponsePresentation({
  dossierId,
  demande,
}: {
  dossierId: string
  demande: DemandeAffichee
}) {
  const langue = useLangue()
  const texte = choisir(langue, texteFr, texteEn).garant
  const [etat, envoyer, enCours] = useActionState(repondreALaPresentation, ETAT_INITIAL)
  const suite = useRef<HTMLFormElement>(null)
  const avancee = useRef(-1)

  // Chaque reponse « copie » relance l'appel suivant, tant qu'elle avance :
  // une reponse qui n'apporte rien laisse la main au bouton.
  useEffect(() => {
    if (etat.statut !== 'copie' || enCours) return
    const point = etat.faites + etat.echecs.length
    if (point <= avancee.current) return
    avancee.current = point
    suite.current?.requestSubmit()
  }, [etat, enCours])

  const champs = (
    <>
      <input type="hidden" name="dossier" value={dossierId} />
      <input type="hidden" name="presentation" value={demande.dossier} />
    </>
  )
  const alerte =
    etat.statut === 'erreur' ? (
      <p role="alert" className="message-erreur mt-4">
        {etat.message}
      </p>
    ) : null

  if (etat.statut === 'copie' || demande.acceptee) {
    const enCopie = etat.statut === 'copie'
    return (
      <div>
        <h3 className="text-[16px] font-bold">{texte.copie.titre}</h3>
        <p role="status" className="mt-2 text-[15px] leading-relaxed font-medium">
          {enCopie
            ? texte.copie.avancement(etat.faites, etat.total)
            : demande.aCopier > 0
              ? texte.copie.reprise(demande.agence, demande.aCopier)
              : texte.copie.terminer(demande.agence)}
        </p>
        {enCopie ? (
          <p className="text-muted mt-1 text-[14px] leading-relaxed font-medium">
            {texte.copie.patience}
          </p>
        ) : null}
        <form ref={suite} action={envoyer} className="mt-4">
          {champs}
          <input type="hidden" name="intention" value="continuer" />
          <input type="hidden" name="echecs" value={enCopie ? etat.echecs.join(',') : ''} />
          <button type="submit" disabled={enCours} className="btn btn-secondaire">
            {enCours
              ? texte.envoi
              : enCopie
                ? texte.copie.continuer
                : demande.aCopier > 0
                  ? texte.copie.reprendre
                  : texte.copie.ouvrir}
          </button>
        </form>
        {alerte}
      </div>
    )
  }

  return (
    <div>
      <p className="text-[15px] leading-relaxed font-semibold">
        {texte.demande(demande.locataire, demande.agence)}
      </p>
      {demande.logement ? (
        <p className="mt-1 text-[14px] leading-relaxed font-medium">
          {texte.logement(demande.logement)}
        </p>
      ) : null}
      <p className="mt-3 text-[14px] leading-relaxed font-medium">{texte.effet(demande.aCopier)}</p>
      <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">{texte.limites}</p>

      <form action={envoyer} className="mt-5">
        {champs}
        <input type="hidden" name="intention" value="accepter" />
        <input type="hidden" name="consentement" value="presentation-v1" />
        <p className="border-ink/15 border-l-2 pl-4 text-[14px] leading-relaxed font-medium">
          {texte.consentement(demande.agence)}
        </p>
        <button type="submit" disabled={enCours} className="btn btn-principal mt-4">
          {enCours ? texte.envoi : texte.accepter(demande.agence)}
        </button>
      </form>
      <form action={envoyer} className="mt-3">
        {champs}
        <input type="hidden" name="intention" value="refuser" />
        <button type="submit" disabled={enCours} className="btn btn-secondaire">
          {texte.refuser}
        </button>
      </form>
      <p className="text-muted mt-3 text-[13px] leading-relaxed font-medium">{texte.refuserAide}</p>
      {alerte}
    </div>
  )
}
