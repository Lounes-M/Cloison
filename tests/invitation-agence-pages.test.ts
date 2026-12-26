import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  jeton: vi.fn(),
  exploitant: vi.fn(),
  langue: { valeur: 'fr' as 'fr' | 'en' },
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({ rpc: h.rpc }) }))
vi.mock('@/lib/invitations/empreintes', () => ({ lireJetonOpposition: h.jeton }))
vi.mock('@/lib/exploitation/console/page', () => ({ exploitantOuRefus: h.exploitant }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: async () => h.langue.valeur }))
vi.mock('@/lib/locataire/action-invitation', () => ({
  inviterMonAgence: vi.fn(),
  demanderCourrielInvitation: vi.fn(),
  retirerMonInvitation: vi.fn(),
}))
vi.mock('@/lib/invitations/action-publique', () => ({
  opposerInvitation: vi.fn(),
  signalerBailleurParticulier: vi.fn(),
}))
vi.mock('next/server', () => ({ connection: async () => {} }))

import PageAgences from '@/app/(exploitation)/exploitation/agences/page'
import PageExploitation from '@/app/(exploitation)/exploitation/page'
import InvitationEn from '@/app/(marketing-en)/en/invitation/[code]/page'
import OppositionEn from '@/app/(marketing-en)/en/invitation/opposition/[jeton]/page'
import InvitationFr, { metadata as metaInvitation } from '@/app/(marketing)/invitation/[code]/page'
import OppositionFr, {
  metadata as metaOpposition,
} from '@/app/(marketing)/invitation/opposition/[jeton]/page'
import { PanneauInvitation } from '@/components/dossiers/PanneauInvitation'
import { PropositionInvitation } from '@/components/forms/FormulairesInvitation'
import { PageInvitation, PageOppositionInvitation } from '@/components/pages/PageInvitation'
import * as courrielsEn from '@/lib/content/en/courriels'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import * as courrielsFr from '@/lib/content/courriels'
import { invitation } from '@/lib/content/invitation'
import {
  etatDuCompte,
  lireAgencesInvitees,
  type AgenceInvitee,
} from '@/lib/exploitation/console/invitations'
import { cheminDansLangue, lien } from '@/lib/i18n'
import { suiviLocataire, type FaitsDossier } from '@/lib/locataire/reste-a-faire'
import { site } from '@/lib/site'
import { reponseConsoleExploitation } from '../scripts/fixture-console-exploitation.mjs'

/**
 * Inviter mon agence (migration 0114), cote ecran : la page du lien, la page
 * de refus, le panneau du locataire et la console d'exploitation.
 */

const CODE = '0f0e0d0c-0b0a-4908-8706-050403020100'
const DOSSIER = '11111111-1111-4111-8111-111111111111'
const AGENCE = '11111111-1111-4111-8111-000000000001'
const texte = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

beforeEach(() => {
  h.langue.valeur = 'fr'
})
afterEach(() => {
  vi.resetAllMocks()
})

describe('la page du lien', () => {
  const rendre = async (langue: 'fr' | 'en' = 'fr', code = CODE) =>
    renderToStaticMarkup(await PageInvitation({ params: Promise.resolve({ code }), langue }))

  test('elle dit a qui l invitation s adresse et comment recevoir le dossier, rien d autre', async () => {
    h.rpc.mockResolvedValue({
      data: { cle: 'agence-exemple.test', independante: false },
      error: null,
    })
    const html = await rendre()
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('invitation_par_code', { le_code: CODE })
    const lu = texte(html)
    expect(lu).toContain(invitation.page.titre)
    expect(lu).toContain('Il souhaite le transmettre à l’agence agence-exemple.test.')
    expect(lu).toContain('Avec une adresse e-mail en @agence-exemple.test')
    expect(lu).toContain('Comptez jusqu’à 48 heures.')
    expect(lu).toContain('29 €')
    expect(html).toContain('href="/connexion"')
    expect(html).toContain('href="/agences"')
    // Le geste du bailleur particulier porte le code, et rien de plus.
    expect(html).toContain(`<input type="hidden" name="code" value="${CODE}"/>`)
    expect(lu).toContain(invitation.page.bailleur.bouton)
    expect(html.match(/<input/g)).toHaveLength(2)
  })

  test('une agence independante lit son adresse masquee, telle que la base la rend', async () => {
    h.rpc.mockResolvedValue({ data: { cle: 'a***@gmail.com', independante: true }, error: null })
    const lu = texte(await rendre())
    expect(lu).toContain('l’agence qui utilise l’adresse a***@gmail.com.')
    expect(lu).toContain('Avec l’adresse a***@gmail.com')
    expect(lu).not.toContain('@a***')
  })

  test('en anglais, les liens menent aux pages anglaises', async () => {
    h.rpc.mockResolvedValue({
      data: { cle: 'agence-exemple.test', independante: false },
      error: null,
    })
    const html = await rendre('en')
    expect(texte(html)).toContain(invitationEn.page.titre)
    expect(html).toContain('href="/en/connexion"')
    expect(html).toContain('href="/en/agences"')
    expect(html).toContain('<input type="hidden" name="langue" value="en"/>')
  })

  test.each([
    ['un code inconnu, retire, honore ou echu', { data: null, error: null }],
    ['une panne', { data: null, error: { message: 'indisponible' } }],
    ['une base sans la 0114', { data: null, error: { code: 'PGRST202' } }],
    [
      'une reponse inattendue',
      { data: { cle: 'Agence Exemple', independante: false }, error: null },
    ],
    [
      'une adresse non masquee',
      { data: { cle: 'agence@gmail.com', independante: true }, error: null },
    ],
    [
      'une sorte qui contredit la cle',
      { data: { cle: 'agence-exemple.test', independante: true }, error: null },
    ],
  ])('%s : la meme page, sans dire lequel, et sans formulaire', async (_nom, reponse) => {
    const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.rpc.mockResolvedValue(reponse)
    const html = await rendre()
    const lu = texte(html)
    expect(lu).toContain(invitation.page.terminee.titre)
    expect(lu).toContain(invitation.page.terminee.texte)
    expect(html).not.toContain('<form')
    expect(html).not.toContain('href="/connexion"')
    expect(html).toContain('href="/agences"')
    erreurs.mockRestore()
  })

  test('un code mal forme n interroge pas la base', async () => {
    for (const code of ['pas-un-code', CODE.toUpperCase(), `${CODE}0`, '', 'a'.repeat(32)])
      expect(texte(await rendre('fr', code)), code).toContain(invitation.page.terminee.titre)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('jamais indexee, dans les deux langues, et chaque page passe sa langue', () => {
    expect(metaInvitation).toMatchObject({
      title: invitation.page.metaTitre,
      robots: { index: false, follow: false },
    })
    const params = Promise.resolve({ code: CODE })
    for (const [Page, langue] of [
      [InvitationFr, 'fr'],
      [InvitationEn, 'en'],
    ] as const) {
      const element = Page({ params })
      expect(element.type).toBe(PageInvitation)
      expect(element.props).toEqual({ langue, params })
    }
    expect(lien('en', `/invitation/${CODE}`)).toBe(`/en/invitation/${CODE}`)
    expect(cheminDansLangue(`/en/invitation/${CODE}`, 'fr')).toBe(`/invitation/${CODE}`)
    expect(cheminDansLangue('/invitation/opposition/abc', 'en')).toBe(
      '/en/invitation/opposition/abc',
    )
  })
})

describe('la page de refus', () => {
  const rendre = async (langue: 'fr' | 'en' = 'fr') =>
    renderToStaticMarkup(
      await PageOppositionInvitation({
        params: Promise.resolve({ jeton: 'jeton-du-lien' }),
        langue,
      }),
    )

  test('un jeton valide : le refus se confirme par un bouton, donc par un POST', async () => {
    h.jeton.mockReturnValue('ab'.repeat(32))
    const html = await rendre()
    expect(h.jeton).toHaveBeenCalledExactlyOnceWith('jeton-du-lien')
    expect(texte(html)).toContain(invitation.opposition.texte)
    expect(html).toContain('<input type="hidden" name="jeton" value="jeton-du-lien"/>')
    expect(html).toContain(`>${invitation.opposition.bouton}</button>`)
    // Ouvrir la page ne refuse rien : aucune ecriture au rendu.
    expect(h.rpc).not.toHaveBeenCalled()
    // L'empreinte que porte le jeton ne s'affiche pas.
    expect(html).not.toContain('ab'.repeat(8))
  })

  test('un jeton abime ou trop ancien renvoie a l adresse de contact, sans formulaire', async () => {
    h.jeton.mockReturnValue(null)
    const html = await rendre()
    expect(texte(html)).toContain(invitation.opposition.invalide.titre)
    expect(texte(html)).toContain('contact@cloison.immo')
    expect(html).not.toContain('<form')
    expect(texte(await rendre('en'))).toContain(invitationEn.opposition.invalide.titre)
  })

  test('jamais indexee, et chaque page passe sa langue', () => {
    expect(metaOpposition).toEqual({
      title: invitation.opposition.metaTitre,
      robots: { index: false, follow: false },
    })
    const params = Promise.resolve({ jeton: 'j' })
    for (const [Page, langue] of [
      [OppositionFr, 'fr'],
      [OppositionEn, 'en'],
    ] as const) {
      const element = Page({ params })
      expect(element.type).toBe(PageOppositionInvitation)
      expect(element.props).toEqual({ langue, params })
    }
  })
})

describe('l espace du locataire', () => {
  const mienne = {
    cle: 'agence-exemple.test',
    code: CODE,
    creee_le: '2026-12-16T23:30:00+00:00',
    courriel_le: null as string | null,
  }
  const panneau = async (v: Partial<typeof mienne> = {}) =>
    renderToStaticMarkup(
      await PanneauInvitation({ dossierId: DOSSIER, invitation: { ...mienne, ...v } }),
    )

  test('le panneau montre qui est invite, le lien a transmettre et le courriel possible', async () => {
    const html = await panneau()
    const lu = texte(html)
    // Le jour est celui de Paris : 23 h 30 UTC le 16 est deja le 17.
    expect(lu).toContain('Tu as invité agence-exemple.test le 17 décembre 2026.')
    expect(html).toContain(`value="${site.url}/invitation/${CODE}"`)
    expect(lu).toContain(invitation.locataire.enCours.copier)
    expect(lu).toContain(invitation.locataire.enCours.courrielTitre)
    expect(lu).toContain('Adresse e-mail de l’agence, en @agence-exemple.test')
    expect(html).toContain('name="adresse"')
    expect(html).toContain('placeholder="contact@agence-exemple.test"')
    expect(lu).toContain('Il donne ton adresse e-mail')
    expect(lu).toContain(invitation.locataire.enCours.retirer)
    expect(html.match(new RegExp(`name="dossier" value="${DOSSIER}"`, 'g'))).toHaveLength(2)
  })

  test('une fois le courriel parti, le locataire le lit et ne peut plus le redemander', async () => {
    const html = await panneau({ courriel_le: '2026-12-17T10:00:00+00:00' })
    expect(texte(html)).toContain('Cloison lui a écrit le 17 décembre 2026.')
    // Le titre ne propose plus ce qui est deja fait.
    expect(texte(html)).toContain(invitation.locataire.enCours.courrielTitreParti)
    expect(texte(html)).not.toContain(invitation.locataire.enCours.courrielTitre)
    expect(html).not.toContain('name="adresse"')
    expect(texte(html)).not.toContain(invitation.locataire.enCours.courrielBouton)
    // Le retrait reste possible.
    expect(texte(html)).toContain(invitation.locataire.enCours.retirer)
  })

  test('une agence independante est deja designee par son adresse : rien a saisir', async () => {
    const html = await panneau({ cle: 'agence.dupont@gmail.com' })
    expect(texte(html)).toContain('L’e-mail partira à agence.dupont@gmail.com.')
    expect(html).not.toContain('name="adresse"')
  })

  test('en anglais, le lien mene a la page anglaise', async () => {
    h.langue.valeur = 'en'
    const html = await panneau()
    expect(html).toContain(`value="${site.url}/en/invitation/${CODE}"`)
    expect(texte(html)).toContain('You invited agence-exemple.test on 17 December 2026.')
  })

  test('la proposition demande un accord a part, et porte la designation', () => {
    const html = renderToStaticMarkup(
      createElement(PropositionInvitation, {
        dossierId: DOSSIER,
        designation: 'agence-exemple.test',
        remplace: true,
      }),
    )
    const lu = texte(html)
    expect(lu).toContain('Aucune agence vérifiée ne correspond à agence-exemple.test.')
    expect(lu).toContain(invitation.locataire.proposer.consentement)
    expect(lu).toContain(invitation.locataire.proposer.remplace)
    expect(html).toContain('<input type="hidden" name="designation" value="agence-exemple.test"/>')
    const accord = html.match(/<input[^>]*name="accord"[^>]*>/)?.[0] ?? ''
    expect(accord).toContain('type="checkbox"')
    expect(accord).toContain('required=""')
    const sans = renderToStaticMarkup(
      createElement(PropositionInvitation, { dossierId: DOSSIER, designation: 'a.test' }),
    )
    expect(texte(sans)).not.toContain(invitation.locataire.proposer.remplace)
  })

  const complet: FaitsDossier = {
    statut: 'complet',
    loyerDeclare: true,
    aRegler: false,
    garantDesigne: true,
    agence: false,
    demonstration: false,
  }

  test('un dossier complet sans agence attend un geste, sauf si l agence est deja invitee', () => {
    expect(suiviLocataire(complet)).toEqual({
      etape: 'rattachement',
      cle: 'rattachement',
      gestes: ['rattachement'],
      attente: null,
    })
    expect(suiviLocataire({ ...complet, agenceInvitee: true })).toEqual({
      etape: 'rattachement',
      cle: 'invitation',
      gestes: [],
      attente: 'invitation',
    })
  })

  test('l invitation ne change rien aux autres etapes', () => {
    for (const faits of [
      { ...complet, statut: 'ouvert' },
      { ...complet, statut: 'depot_en_cours' },
      { ...complet, statut: 'garant_insuffisant' },
      { ...complet, agence: true },
      { ...complet, statut: 'ouvert', garantDesigne: false },
    ])
      expect(suiviLocataire({ ...faits, agenceInvitee: true }), faits.statut).toEqual(
        suiviLocataire(faits),
      )
  })

  test('le courriel qui annonce le rattachement tutoie, sans lien ni chiffre', () => {
    for (const textes of [courrielsFr, courrielsEn]) {
      const message = textes.locataire.agence_rejointe!
      expect(message.sujet.length).toBeGreaterThan(10)
      expect(`${message.sujet} ${message.texte}`).not.toMatch(/https?:|www\.|\d/)
      // Seul le locataire est prevenu par cet evenement : l'agence l'est par `rattache`.
      expect(textes.garant).not.toHaveProperty('agence_rejointe')
      expect(textes.agence).not.toHaveProperty('agence_rejointe')
      expect(textes.agence).toHaveProperty('rattache')
    }
    expect(courrielsFr.locataire.agence_rejointe!.texte).toContain('tu l’avais autorisé')
  })
})

describe('la console d exploitation', () => {
  const ligne = (v: Partial<AgenceInvitee> = {}): AgenceInvitee => ({
    cle: 'agence-exemple.test',
    independante: false,
    dossiers: 2,
    premiere_le: '2026-12-10T08:00:00+00:00',
    courriels: 1,
    agence_id: null,
    agence: null,
    statut: null,
    activation_demandee_le: null,
    ...v,
  })
  const compte = {
    agence_id: AGENCE,
    agence: 'Agence Exemple',
    statut: 'decouverte' as const,
  }

  test('la reponse de la base se lit, vide ou pleine', () => {
    expect(lireAgencesInvitees([])).toEqual([])
    expect(lireAgencesInvitees(null)).toEqual([])
    const lignes = [
      ligne(),
      ligne({ cle: 'a***@gmail.com', independante: true, dossiers: 1, courriels: 0 }),
      ligne({ cle: 'agence.dupont@gmail.com', independante: true, ...compte }),
    ]
    expect(lireAgencesInvitees(lignes)).toEqual(lignes)
  })

  test.each([
    ['plus de courriels que de dossiers', [ligne({ courriels: 3 })]],
    ['aucun dossier', [ligne({ dossiers: 0, courriels: 0 })]],
    ['un compte sans nom', [ligne({ ...compte, agence: null })]],
    ['un compte sans statut', [ligne({ ...compte, statut: null })]],
    ['un nom sans compte', [ligne({ agence: 'Agence Exemple' })]],
    ['une activation demandee sans compte', [ligne({ activation_demandee_le: '2026-12-11' })]],
    ['un statut inconnu', [ligne({ ...compte, statut: 'autre' as never })]],
    ['une cle qui n en est pas une', [ligne({ cle: 'Agence Exemple' })]],
    ['une sorte qui contredit la cle', [ligne({ independante: true })]],
    ['deux fois la meme designation', [ligne(), ligne()]],
    ['un nombre en texte', [ligne({ dossiers: '2' as never })]],
    ['autre chose qu une liste', { cle: 'agence-exemple.test' }],
    [
      'plus de deux cents lignes',
      Array.from({ length: 201 }, (_, i) => ligne({ cle: `a${i}.test` })),
    ],
  ])('refuse %s', (_nom, donnees) => {
    expect(lireAgencesInvitees(donnees)).toBeNull()
  })

  test('l etat du compte se dit en clair', () => {
    expect(etatDuCompte(ligne())).toBe('Aucun compte pour l’instant.')
    expect(etatDuCompte(ligne(compte))).toContain('l’activation n’est pas encore demandée')
    expect(
      etatDuCompte(ligne({ ...compte, activation_demandee_le: '2026-12-11T08:00:00+00:00' })),
    ).toContain('à vérifier')
    expect(etatDuCompte(ligne({ ...compte, statut: 'suspendue' }))).toContain('suspendu')
  })

  const agence = (v: Record<string, unknown>) => ({
    id: AGENCE,
    nom: 'Agence Exemple',
    domaine: 'agence-exemple.test',
    statut: 'decouverte',
    activation_demandee_le: '2026-12-15T08:00:00+00:00',
    verifiee_le: null,
    cree_le: '2026-12-01T08:00:00+00:00',
    membres: 1,
    en_attente: true,
    ...v,
  })
  const AUTRE = '11111111-1111-4111-8111-000000000002'
  const reponses = (v: Record<string, unknown>) =>
    h.rpc.mockImplementation(async (fonction: string) =>
      fonction in v ? v[fonction] : { data: null, error: { message: 'inattendue' } },
    )
  const page = async () => renderToStaticMarkup(await PageAgences())

  beforeEach(() => {
    h.exploitant.mockResolvedValue({ supabase: { rpc: h.rpc }, email: 'exploitant@cloison.test' })
  })

  test('une agence que des candidats attendent passe devant les autres demandes', async () => {
    reponses({
      exploitation_agences: {
        data: [
          agence({ id: AUTRE, nom: 'Agence Ancienne', domaine: 'ancienne.test' }),
          agence({}),
          agence({ id: AGENCE.replace(/1$/, '3'), nom: 'Agence Verifiee', en_attente: false }),
        ],
        error: null,
      },
      exploitation_invitations: {
        data: [
          ligne({ ...compte, activation_demandee_le: '2026-12-15T08:00:00+00:00' }),
          ligne({ cle: 'sans-compte.test', dossiers: 1, courriels: 0 }),
          ligne({ cle: 'm***@gmail.com', independante: true, dossiers: 1, courriels: 1 }),
        ],
        error: null,
      },
    })
    const html = await page()
    const lu = texte(html)
    expect(lu).toContain('En attente d’activation (2)')
    // L'agence invitee etait la seconde de la liste : elle passe en tete.
    expect(lu.indexOf('Agence Exemple')).toBeLessThan(lu.indexOf('Agence Ancienne'))
    expect(lu).toContain(
      'Invitée par des candidats : 2 dossiers lui seront rattachés à son activation.',
    )
    expect(lu).toContain('Invitées par des candidats (3)')
    expect(lu).toContain('sans-compte.test')
    expect(lu).toContain('Aucun compte pour l’instant.')
    expect(lu).toContain('Cloison ne lui a pas écrit.')
    expect(lu).toContain('m***@gmail.com')
    expect(lu).toContain('Agence indépendante')
    expect(lu).toContain('Cloison lui a écrit pour 1 dossier.')
    // Une designation sans compte n'a pas de fiche a ouvrir.
    expect(html).not.toContain('>sans-compte.test</a>')
    expect(html.match(new RegExp(`href="/exploitation/agences/${AGENCE}"`, 'g'))).toHaveLength(2)
    expect(lu).toContain('Toutes les autres (1)')
  })

  test('sans invitation, ou sur une base qui ne connait pas la 0114, l ecran reste celui d avant', async () => {
    for (const invitations of [
      { data: [], error: null },
      { data: null, error: { code: 'PGRST202', message: 'introuvable' } },
    ]) {
      reponses({
        exploitation_agences: { data: [agence({})], error: null },
        exploitation_invitations: invitations,
      })
      const lu = texte(await page())
      expect(lu).toContain('En attente d’activation (1)')
      expect(lu).toContain('Invitées par des candidats (0)')
      expect(lu).toContain('Aucune agence n’est attendue par un candidat.')
      expect(lu).not.toContain('Invitée par des candidats :')
    }
  })

  test('une panne ou une reponse inattendue est une panne, jamais un faux zero', async () => {
    for (const invitations of [
      { data: null, error: { code: '42501', message: 'refuse' } },
      { data: [ligne({ courriels: 9 })], error: null },
      { data: 'autre', error: null },
    ]) {
      reponses({
        exploitation_agences: { data: [agence({})], error: null },
        exploitation_invitations: invitations,
      })
      await expect(page()).rejects.toThrow('Console indisponible.')
    }
  })

  test('l accueil compte les agences invitees, et tient sans la 0114', async () => {
    const synthese = {
      activations_en_attente: 1,
      plus_ancienne_activation: '2026-12-15T08:00:00+00:00',
      demandes_nouvelles: 0,
      agences_verifiees: 2,
      agences_suspendues: 0,
      droits_ouverts: 0,
      droits_en_retard: 0,
      paiements_a_examiner: 0,
    }
    const accueil = async (v: Record<string, unknown>) => {
      reponses({ exploitation_synthese: { data: { ...synthese, ...v }, error: null } })
      return renderToStaticMarkup(await PageExploitation())
    }
    const avec = await accueil({ invitations_en_attente: 3 })
    expect(texte(avec)).toContain('Agences invitées par des candidats 3 ')
    expect(texte(avec)).toContain('chacune est un prospect qualifié')
    expect(avec).toContain('href="/exploitation/agences#invitees"')
    for (const absent of [{}, { invitations_en_attente: null }, { invitations_en_attente: '3' }]) {
      const sans = texte(await accueil(absent))
      expect(sans).toContain('Agences invitées par des candidats 0 ')
      expect(sans).toContain('Aucun candidat n’attend une agence absente de Cloison.')
    }
  })

  test('la fixture de la revue des ecrans se lit comme une reponse de la base', () => {
    const lues = lireAgencesInvitees(
      reponseConsoleExploitation('/rest/v1/rpc/exploitation_invitations', AGENCE),
    )
    expect(lues).toHaveLength(3)
    expect(lues![0]).toMatchObject({ agence_id: AGENCE, statut: 'decouverte', dossiers: 2 })
    expect(reponseConsoleExploitation('/rest/v1/rpc/exploitation_synthese', AGENCE)).toMatchObject({
      invitations_en_attente: 3,
    })
  })
})
