import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ langue: { valeur: 'fr' as 'fr' | 'en' } }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: async () => h.langue.valeur }))
vi.mock('@/lib/locataire/action-autre-candidature', () => ({
  ouvrirAutreCandidature: vi.fn(),
  entrerDansCandidature: vi.fn(),
}))
vi.mock('@/lib/garant/action-presentation', () => ({ repondreALaPresentation: vi.fn() }))

import { PanneauCandidatures } from '@/components/dossiers/PanneauCandidatures'
import {
  PanneauPresentations,
  lireIssuePresentation,
} from '@/components/dossiers/PanneauPresentations'
import type { MesCandidatures, MesPresentations } from '@/lib/candidatures/lecture'
import { autreCandidature } from '@/lib/content/autre-candidature'
import * as courrielsFr from '@/lib/content/courriels'
import * as courrielsEn from '@/lib/content/en/courriels'
import { autreCandidature as autreCandidatureEn } from '@/lib/content/en/autre-candidature'
import { liens as liensEn } from '@/lib/content/en/liens'
import { courrielsRappels as rappelsEn } from '@/lib/content/en/rappels'
import { liens } from '@/lib/content/liens'
import { courrielsRappels } from '@/lib/content/rappels'

/**
 * Candidater ailleurs (migration 0115) : ce que les deux panneaux ecrivent
 * dans la page, dans les deux langues, et ce que disent les courriels. Les
 * pages qui les portent sont dans `parcours-pages.test.ts`.
 */

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'
const INSTANT = '2026-12-22T23:30:00+00:00'
const texte = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

beforeEach(() => {
  h.langue.valeur = 'fr'
})

describe('le panneau des candidatures', () => {
  const recherche = (v: Partial<MesCandidatures> = {}): MesCandidatures => ({
    a_regler: false,
    reglee: true,
    ouvrable: true,
    candidatures: [
      {
        dossier: DOSSIER,
        reference: 'CLO-AAAA-1111',
        agence: 'Agence Exemple',
        logement: null,
        statut: 'refuse',
        ouverte_le: '2026-12-01T10:00:00+00:00',
        courante: false,
      },
      {
        dossier: AUTRE,
        reference: 'CLO-BBBB-2222',
        agence: null,
        logement: 'T2 rue des Lilas',
        statut: 'ouvert',
        ouverte_le: INSTANT,
        courante: true,
      },
    ],
    presentation: null,
    proposable: false,
    garant_origine: null,
    ...v,
  })
  const panneau = async (v: Partial<MesCandidatures> = {}, refuse = false) =>
    renderToStaticMarkup(
      await PanneauCandidatures({
        dossierId: AUTRE,
        recherche: recherche(v),
        refuse,
        couverte: false,
        garant: null,
      }),
    )

  test('la section se nomme, pour que le sommaire et le lien d apres refus y menent', async () => {
    const html = await panneau()
    expect(html).toContain('<section id="candidatures" tabindex="-1"')
    expect(texte(html)).toContain(autreCandidature.locataire.titre)
  })

  test('chaque candidature dit son agence, son logement, son statut et sa reference', async () => {
    const lu = texte(await panneau())
    expect(lu).toContain('Agence Exemple')
    expect(lu).toContain('Dossier refusé')
    expect(lu).toContain('Dossier ouvert')
    expect(lu).toContain('Ouverte le 1 décembre 2026')
    expect(lu).toContain('CLO-AAAA-1111')
    // Une candidature dont l'agence a disparu reste lisible.
    expect(lu).toContain('Sans agence · T2 rue des Lilas')
  })

  test('le passage porte le dossier affiche et la candidature visee, rien d autre', async () => {
    const html = await panneau()
    expect(html).toContain(`<input type="hidden" name="dossier" value="${AUTRE}"/>`)
    expect(html).toContain(`<input type="hidden" name="candidature" value="${DOSSIER}"/>`)
    // Pas de bouton pour entrer la ou l'on est deja.
    expect(html.match(/name="candidature"/g)).toHaveLength(1)
    // Le bouton dit ou il mene, meme lu hors de sa ligne.
    expect(html).toContain('<span class="sr-only"> (Agence Exemple)</span>')
  })

  test('un statut que l ecran ne connait pas ne casse pas la liste', async () => {
    const liste = recherche().candidatures
    const lu = texte(
      await panneau({ candidatures: [{ ...liste[0]!, statut: 'futur' }, liste[1]!] }),
    )
    expect(lu).toContain('Agence Exemple')
    expect(lu).toContain('CLO-AAAA-1111')
  })

  test('une recherche fermee ne propose plus de formulaire, sans parler de plafond a tort', async () => {
    const html = await panneau({ ouvrable: false })
    expect(html).not.toContain('name="cible"')
    expect(texte(html)).not.toContain(autreCandidature.locataire.plafond)
  })

  test('en anglais, le panneau parle anglais et date a l anglaise', async () => {
    h.langue.valeur = 'en'
    const lu = texte(await panneau())
    expect(lu).toContain(autreCandidatureEn.locataire.titre)
    expect(lu).toContain(autreCandidatureEn.locataire.ouverteLe('1 December 2026'))
    expect(lu).toContain(autreCandidatureEn.locataire.sansAgence)
    expect(lu).not.toContain(autreCandidature.locataire.titre)
  })
})

describe('le panneau des demandes de presentation', () => {
  const demande = (v: Partial<MesPresentations['demandes'][number]> = {}) => ({
    dossier: AUTRE,
    agence: 'Autre Agence',
    logement: null,
    locataire: 'locataire@exemple.test',
    etat: 'demandee' as const,
    demandee_le: INSTANT,
    repondue_le: null,
    terminee_le: null,
    copiees: 0,
    echecs: null,
    a_copier: 3,
    ...v,
  })
  const panneau = async (
    presentations: Partial<MesPresentations>,
    issue: Parameters<typeof PanneauPresentations>[0]['issue'] = null,
  ) => {
    const rendu = await PanneauPresentations({
      dossierId: DOSSIER,
      presentations: { demandes: [], recue: null, attendue: null, ...presentations },
      issue,
    })
    return rendu ? renderToStaticMarkup(rendu) : null
  }

  test('sans demande ni reponse, il n ecrit rien', async () => {
    expect(await panneau({})).toBeNull()
    expect(await panneau({}, 'faite')).toBeNull()
  })

  test('la demande porte ses deux formulaires, lies a la candidature d origine', async () => {
    const html = (await panneau({ demandes: [demande()] }))!
    expect(html).toContain('<section id="presentation" tabindex="-1"')
    expect(html.match(new RegExp(`name="dossier" value="${DOSSIER}"`, 'g'))).toHaveLength(2)
    expect(html.match(new RegExp(`name="presentation" value="${AUTRE}"`, 'g'))).toHaveLength(2)
    expect(html).toContain('<input type="hidden" name="intention" value="accepter"/>')
    expect(html).toContain('<input type="hidden" name="consentement" value="presentation-v1"/>')
    expect(html).toContain('<input type="hidden" name="intention" value="refuser"/>')
    // Le refus ne porte aucun consentement.
    expect(html.match(/name="consentement"/g)).toHaveLength(1)
    const lu = texte(html)
    expect(lu).toContain(autreCandidature.garant.titre(1))
    expect(lu).toContain(
      'locataire@exemple.test candidate aussi auprès de Autre Agence et vous demande d’y présenter votre dossier de garant.',
    )
    expect(lu).toContain('vos 3 pièces sont copiées dans cette nouvelle candidature')
    expect(lu).toContain('Présenter mon dossier à Autre Agence')
  })

  test('plusieurs demandes : chacune sa reponse, et le titre le dit', async () => {
    const html = (await panneau({
      demandes: [
        demande(),
        demande({ dossier: '33333333-3333-4333-8333-333333333333', agence: 'Troisieme Agence' }),
      ],
    }))!
    expect(texte(html)).toContain(autreCandidature.garant.titre(2))
    expect(html.match(/name="intention" value="accepter"/g)).toHaveLength(2)
  })

  test('une piece seule s accorde au singulier', async () => {
    const lu = texte((await panneau({ demandes: [demande({ a_copier: 1 })] }))!)
    expect(lu).toContain('vos 1 pièce est copiée dans cette nouvelle candidature et chiffrée')
  })

  test('ses reponses passees se lisent agence par agence, a la date de Paris', async () => {
    const html = (await panneau({
      demandes: [
        demande({ etat: 'refusee', repondue_le: INSTANT, a_copier: 0 }),
        demande({
          dossier: '33333333-3333-4333-8333-333333333333',
          agence: 'Troisieme Agence',
          etat: 'acceptee',
          repondue_le: INSTANT,
          terminee_le: INSTANT,
          copiees: 1,
          echecs: 0,
          a_copier: 0,
        }),
      ],
    }))!
    expect(html).toContain('<details')
    expect(html).not.toContain('id="presentation"')
    const lu = texte(html)
    expect(lu).toContain('Demande pour Autre Agence refusée le 23 décembre 2026.')
    expect(lu).toContain(
      'Dossier présenté à Troisieme Agence le 23 décembre 2026 : 1 pièce copiée.',
    )
  })

  test('en anglais, la demande et les reponses parlent anglais', async () => {
    h.langue.valeur = 'en'
    const lu = texte(
      (await panneau({
        demandes: [demande(), demande({ etat: 'refusee', repondue_le: INSTANT, a_copier: 0 })],
      }))!,
    )
    expect(lu).toContain(autreCandidatureEn.garant.titre(1))
    expect(lu).toContain(
      autreCandidatureEn.garant.reponses.refusee('Autre Agence', '23 December 2026'),
    )
    expect(lu).not.toContain(autreCandidature.garant.titre(1))
  })

  test('arrive dans la nouvelle candidature avant d avoir repondu, il lit ou repondre', async () => {
    const html = (await panneau({ attendue: 'Autre Agence' }))!
    const lu = texte(html)
    expect(lu).toContain(autreCandidature.garant.recue.attendue('Autre Agence'))
    // Rien a accepter d'ici : la reponse se donne depuis la candidature d'origine.
    expect(html).not.toContain('<form')
    h.langue.valeur = 'en'
    expect(texte((await panneau({ attendue: 'Autre Agence' }))!)).toContain(
      autreCandidatureEn.garant.recue.attendue('Autre Agence'),
    )
  })

  test('arrive pendant une copie interrompue, il lit ou la reprendre', async () => {
    const recue = {
      agence: 'Autre Agence',
      acceptee_le: INSTANT,
      terminee_le: null,
      copiees: null,
      echecs: null,
      origine: 'CLO-AAAA-1111',
    }
    const lu = texte((await panneau({ recue }, 'faite'))!)
    expect(lu).toContain(autreCandidature.garant.recue.enCours('Autre Agence'))
    // Ni bilan ni provenance tant que la copie n'est pas declaree finie.
    expect(lu).not.toContain(autreCandidature.garant.recue.origine('CLO-AAAA-1111'))
    expect(lu).not.toContain(autreCandidature.garant.recue.retour)
  })

  test('le retour d une action ne se lit que parmi les valeurs connues', () => {
    expect(lireIssuePresentation('faite')).toBe('faite')
    expect(lireIssuePresentation('partielle')).toBe('partielle')
    expect(lireIssuePresentation('refusee')).toBe('refusee')
    for (const valeur of ['', 'acceptee', ['faite'], undefined, null])
      expect(lireIssuePresentation(valeur)).toBeNull()
  })
})

describe('les courriels de la demande', () => {
  const tous = [
    liens.presentation.sujet('locataire@exemple.test', 'Autre Agence', 'CLO-AAAA-1111'),
    liens.presentation.titre,
    liens.presentation.demande('locataire@exemple.test', 'Autre Agence'),
    liens.presentation.lien,
    liens.presentee.sujet('Autre Agence', 'CLO-AAAA-1111'),
    liens.presentee.titre,
    liens.presentee.accord('locataire@exemple.test', 'Autre Agence'),
    liens.presentee.lien,
    courrielsRappels.presentation.sujet,
    courrielsRappels.presentation.texte('Autre Agence'),
    courrielsFr.locataire.presentation_refusee!.sujet,
    courrielsFr.locataire.presentation_refusee!.texte,
    liensEn.presentation.sujet('locataire@exemple.test', 'Autre Agence', 'CLO-AAAA-1111'),
    liensEn.presentation.titre,
    liensEn.presentation.demande('locataire@exemple.test', 'Autre Agence'),
    liensEn.presentation.lien,
    liensEn.presentee.sujet('Autre Agence', 'CLO-AAAA-1111'),
    liensEn.presentee.titre,
    liensEn.presentee.accord('locataire@exemple.test', 'Autre Agence'),
    liensEn.presentee.lien,
    rappelsEn.presentation.sujet,
    rappelsEn.presentation.texte('Autre Agence'),
    courrielsEn.locataire.presentation_refusee!.sujet,
    courrielsEn.locataire.presentation_refusee!.texte,
  ]

  test('la demande nomme le locataire et l agence, dans son sujet comme dans son texte', () => {
    expect(liens.presentation.sujet('l@exemple.test', 'Autre Agence', 'REF')).toContain(
      'Autre Agence',
    )
    expect(liens.presentation.demande('l@exemple.test', 'Autre Agence')).toContain('l@exemple.test')
    expect(liens.presentation.demande('l@exemple.test', 'Autre Agence')).toContain('Autre Agence')
    expect(liensEn.presentation.demande('l@exemple.test', 'Autre Agence')).toContain('Autre Agence')
  })

  test('le garant est vouvoye, le locataire tutoye', () => {
    expect(liens.presentation.demande('l@exemple.test', 'Autre Agence')).toMatch(
      /\bvous\b|\bvotre\b/,
    )
    expect(courrielsRappels.presentation.texte('Autre Agence')).toMatch(/\bvous\b|\bvotre\b/)
    expect(liens.presentee.accord('l@exemple.test', 'Autre Agence')).toMatch(/^Vous avez accepté/)
    expect(liens.presentee.lien).not.toMatch(/\b(tu|ton|tes)\b/i)
    expect(courrielsFr.locataire.presentation_refusee!.texte).toMatch(/\bTon\b|\bton\b/)
    expect(courrielsFr.locataire.presentation_refusee!.texte).not.toMatch(/\bvous\b|\bvotre\b/i)
  })

  test('le refus annonce au locataire ne dit rien du garant ni de ses pieces', () => {
    for (const refus of [
      courrielsFr.locataire.presentation_refusee!,
      courrielsEn.locataire.presentation_refusee!,
    ]) {
      expect(`${refus.sujet} ${refus.texte}`).not.toMatch(/@|https?:|revenu|income|salaire|salary/i)
    }
  })

  test('le lien de la nouvelle candidature nomme l agence et le locataire, sans rien demander', () => {
    for (const t of [liens, liensEn]) {
      expect(t.presentee.sujet('Autre Agence', 'REF')).toContain('Autre Agence')
      expect(t.presentee.sujet('Autre Agence', 'REF')).toContain('REF')
      expect(t.presentee.accord('l@exemple.test', 'Autre Agence')).toContain('l@exemple.test')
      expect(t.presentee.accord('l@exemple.test', 'Autre Agence')).toContain('Autre Agence')
    }
    // Rien a deposer de nouveau : les mots de l'invitation n'y sont pas.
    expect(liens.presentee.lien).not.toContain('pour déposer vos pièces')
    expect(liensEn.presentee.lien).not.toContain('to upload your documents')
  })

  test('apres un refus de l agence, le courriel du locataire ouvre la suite', () => {
    expect(courrielsFr.locataire.refuse!.texte).toContain('sans tout refaire')
    expect(courrielsEn.locataire.refuse!.texte).toContain('without starting over')
  })

  test('aucun de ces textes ne porte de tiret long ni d espace insecable', () => {
    for (const t of tous) expect(t).not.toMatch(/[\u2013\u2014\u00a0\u202f]/)
  })
})
