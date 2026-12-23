import { BoutonCopierLien } from '@/components/forms/BoutonCopierLien'
import {
  FormulaireCourrielInvitation,
  FormulaireRetraitInvitation,
} from '@/components/forms/FormulairesInvitation'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { choisir, locale } from '@/lib/i18n'
import type { MonInvitation } from '@/lib/invitations/lecture'
import { langueEspace } from '@/lib/langue-espace'
import { site } from '@/lib/site'

/**
 * L'invitation en cours, dans l'espace du locataire (migration 0114) : qui il
 * a invite, le lien a transmettre, le courriel que Cloison peut ecrire une
 * fois, et le retrait.
 *
 * Le lien ne porte aucun droit : il ouvre une page qui explique a l'agence
 * comment recevoir le dossier. C'est la designation de l'agence qui decide a
 * qui le dossier sera rattache, jamais celui qui tient le lien.
 */
export async function PanneauInvitation({
  dossierId,
  invitation,
}: {
  dossierId: string
  invitation: MonInvitation
}) {
  const langue = await langueEspace()
  const t = choisir(langue, invitationFr, invitationEn).locataire.enCours
  const jour = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })
  const lien = `${site.url}${langue === 'en' ? '/en' : ''}/invitation/${invitation.code}`

  return (
    <section id="invitation" tabIndex={-1} className="panneau-espace mt-6">
      <h2 className="text-xl font-bold">{t.titre}</h2>
      <p className="mt-2 text-[14px] leading-relaxed font-medium">
        {t.texte(invitation.cle, jour(invitation.creee_le))}
      </p>
      <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">{t.delai}</p>

      <h3 className="mt-6 text-[15px] font-bold">{t.lienTitre}</h3>
      <p className="text-muted mt-1 text-[14px] leading-relaxed font-medium">{t.lienAide}</p>
      <label htmlFor="lien-invitation" className="mt-3 mb-2 block text-[14px] font-bold">
        {t.lienChamp}
      </label>
      <input
        id="lien-invitation"
        readOnly
        value={lien}
        className="outlined bg-paper w-full rounded-lg p-3 text-[16px] font-medium"
      />
      <div className="mt-3">
        <BoutonCopierLien
          lien={lien}
          libelles={{ bouton: t.copier, copie: t.copie, echec: t.copieImpossible }}
        />
      </div>

      <h3 className="mt-6 text-[15px] font-bold">
        {invitation.courriel_le ? t.courrielTitreParti : t.courrielTitre}
      </h3>
      {/* Le meme composant avant et apres l'envoi : la confirmation du geste
          reste lue quand la page se recharge avec le courriel parti. */}
      <FormulaireCourrielInvitation
        dossierId={dossierId}
        cle={invitation.cle}
        parti={invitation.courriel_le ? t.courrielParti(jour(invitation.courriel_le)) : null}
      />

      <p className="text-muted mt-6 mb-3 text-[14px] leading-relaxed font-medium">
        {t.retirerAide}
      </p>
      <FormulaireRetraitInvitation dossierId={dossierId} />
    </section>
  )
}
