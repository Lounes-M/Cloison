import type { Metadata } from 'next'
import Link from 'next/link'
import { connection } from 'next/server'

import {
  FormulaireBailleurParticulier,
  FormulaireOpposition,
} from '@/components/forms/FormulairesInvitationPublique'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { identiteEditeur as editeurEn } from '@/lib/content/en/juridique'
import { invitation as invitationFr } from '@/lib/content/invitation'
import { identiteEditeur as editeurFr } from '@/lib/content/juridique'
import { choisir, lien, type Langue } from '@/lib/i18n'
import { lireJetonOpposition } from '@/lib/invitations/empreintes'
import { lireInvitationParCode } from '@/lib/invitations/lecture'

const SANS_INDEXATION = { index: false, follow: false } as const

/** Le gabarit des deux pages : un en-tete vert, et une carte creme pour le geste. */
function Gabarit({
  etiquette,
  titre,
  children,
  carte,
}: {
  etiquette: string
  titre: string
  children: React.ReactNode
  carte: React.ReactNode
}) {
  return (
    <main>
      <section data-premiere-section="sombre" className="passe-sous-entete bg-cobalt text-white">
        <div className="gouttiere pt-[calc(var(--entete-total)+4.5rem)] pb-[6rem] max-[767px]:pt-[calc(var(--entete-total)+1.25rem)] max-[767px]:pb-[2.5rem]">
          <div className="conteneur flex flex-col gap-[1.5rem] md:grid md:grid-cols-[1fr_32rem] md:items-start md:gap-[4rem]">
            <div>
              <p className="texte-14 flex items-center gap-[0.6rem] font-semibold uppercase">
                <span aria-hidden className="bg-flame size-[0.6rem] rounded-full" />
                {etiquette}
              </p>
              <h1 className="titre-84 mt-[1rem]">{titre}</h1>
              {children}
            </div>
            <div className="espace-shell bg-cream text-ink rounded-[1.5rem] p-[2.5rem] max-[479px]:p-5">
              {carte}
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}

export function metadonneesInvitation(langue: Langue = 'fr'): Metadata {
  const t = choisir(langue, invitationFr, invitationEn).page
  return { title: t.metaTitre, description: t.metaTexte, robots: SANS_INDEXATION }
}

/**
 * La page du lien d'une invitation (migration 0114).
 *
 * Elle dit a qui l'invitation s'adresse et comment recevoir le dossier. Rien
 * du dossier n'y figure, pas meme son existence au-dela du lien lui-meme :
 * la base ne rend que la designation de l'agence, masquee quand c'est une
 * adresse. Le lien ne donne aucun droit. Ce qui rattachera le dossier, c'est
 * la verification de l'agence qui tient ce domaine ou cette adresse.
 *
 * Un code inconnu, retire, honore ou echu rend la meme page, sans dire
 * lequel : celui qui a recu le lien merite mieux qu'une page introuvable.
 */
export async function PageInvitation({
  params,
  langue = 'fr',
}: {
  params: Promise<{ code: string }>
  langue?: Langue
}) {
  // Rendue a chaque requete : le proxy pose un nonce, qu'une page gardee en
  // cache ne pourrait pas porter.
  await connection()
  const t = choisir(langue, invitationFr, invitationEn).page
  const { code } = await params
  const invitation = await lireInvitationParCode(code)
  const versAgences = (
    <Link
      href={lien(langue, '/agences')}
      className="inline-flex min-h-[44px] items-center text-[15px] font-semibold underline underline-offset-4"
    >
      {t.decouvrir}
    </Link>
  )

  if (!invitation)
    return (
      <Gabarit
        etiquette={t.etiquette}
        titre={t.terminee.titre}
        carte={
          <>
            <p className="text-[15px] leading-relaxed font-medium">{t.terminee.texte}</p>
            <p className="mt-4">{versAgences}</p>
          </>
        }
      >
        {null}
      </Gabarit>
    )

  const etapes = t.etapes(invitation.cle, invitation.independante)
  return (
    <Gabarit
      etiquette={t.etiquette}
      titre={t.titre}
      carte={
        <>
          <h2 className="text-xl font-bold">{t.etapesTitre}</h2>
          <ol className="mt-4 flex flex-col gap-4">
            {etapes.map((etape, index) => (
              <li key={etape.titre} className="flex gap-3">
                <span
                  aria-hidden
                  className="bg-cobalt flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
                >
                  {index + 1}
                </span>
                <div>
                  <p className="text-[15px] font-bold">{etape.titre}</p>
                  <p className="text-muted mt-1 text-[14px] leading-relaxed font-medium">
                    {etape.texte}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-col items-start gap-2">
            <Link href={lien(langue, '/connexion')} className="btn btn-principal">
              {t.bouton}
            </Link>
            {versAgences}
          </div>
          <section aria-labelledby="bailleur-particulier" className="aide-espace mt-8">
            <h2 id="bailleur-particulier" className="text-[16px] font-bold">
              {t.bailleur.titre}
            </h2>
            <p className="text-muted mt-2 mb-4 text-[14px] leading-relaxed font-medium">
              {t.bailleur.texte}
            </p>
            <FormulaireBailleurParticulier code={code} langue={langue} />
          </section>
        </>
      }
    >
      <p className="texte-24 mt-[1.5rem] max-[479px]:leading-[1.4]">
        {invitation.independante ? t.introIndependante(invitation.cle) : t.intro(invitation.cle)}
      </p>
      <p className="mt-[1.5rem] text-[16px] leading-relaxed">{t.rien}</p>
    </Gabarit>
  )
}

export function metadonneesOpposition(langue: Langue = 'fr'): Metadata {
  const t = choisir(langue, invitationFr, invitationEn).opposition
  return { title: t.metaTitre, robots: SANS_INDEXATION }
}

/**
 * La page par laquelle le destinataire d'un courriel d'invitation refuse d'en
 * recevoir d'autres. Elle ne connait pas son adresse : le lien porte une
 * empreinte, et le code qui prouve que Cloison l'a scellee. Un lien abime ou
 * trop ancien renvoie a l'adresse de contact, qui fera le necessaire a la main.
 */
export async function PageOppositionInvitation({
  params,
  langue = 'fr',
}: {
  params: Promise<{ jeton: string }>
  langue?: Langue
}) {
  await connection()
  const t = choisir(langue, invitationFr, invitationEn).opposition
  const contact = choisir(langue, editeurFr, editeurEn).courriel
  const { jeton } = await params
  const valide = lireJetonOpposition(jeton) !== null

  return (
    <Gabarit
      etiquette={t.etiquette}
      titre={valide ? t.titre : t.invalide.titre}
      carte={
        valide ? (
          <>
            <p className="text-[15px] leading-relaxed font-medium">{t.texte}</p>
            <p className="text-muted mt-3 mb-5 text-[14px] leading-relaxed font-medium">
              {t.garde}
            </p>
            <FormulaireOpposition jeton={jeton} langue={langue} />
          </>
        ) : (
          <p className="text-[15px] leading-relaxed font-medium">{t.invalide.texte(contact)}</p>
        )
      }
    >
      {null}
    </Gabarit>
  )
}
