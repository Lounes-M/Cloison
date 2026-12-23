import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  porteur: vi.fn(),
  serveur: vi.fn(),
  debit: vi.fn(),
  rpc: vi.fn(),
  rpcServeur: vi.fn(),
  dossier: vi.fn(),
  ecrire: vi.fn(),
  prevenir: vi.fn(),
  revalider: vi.fn(),
  jeton: vi.fn(),
  entetes: { valeur: new Headers() },
}))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  clientPorteurDeLien: h.porteur,
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: h.debit }))
vi.mock('@/lib/courriels/invitation-agence', () => ({ ecrireALAgenceInvitee: h.ecrire }))
vi.mock('@/lib/courriels/notifications', () => ({ prevenirSiLeStatutAChange: h.prevenir }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: vi.fn() }))
vi.mock('@/lib/invitations/empreintes', () => ({ lireJetonOpposition: h.jeton }))
vi.mock('@/lib/langue-espace', () => ({
  langueAction: async (form?: FormData) => (form?.get('langue') === 'en' ? 'en' : 'fr'),
}))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('next/headers', () => ({ headers: async () => h.entetes.valeur }))

import { GET, POST } from '@/app/api/invitations/opposition/[jeton]/route'
import { continuite } from '@/lib/content/continuite'
import { invitation as invitationEn } from '@/lib/content/en/invitation'
import { invitation } from '@/lib/content/invitation'
import { sessionPorteur } from '@/lib/content/session-porteur'
import { opposerInvitation, signalerBailleurParticulier } from '@/lib/invitations/action-publique'
import { rattacherMonDossier } from '@/lib/locataire/action-continuite'
import {
  demanderCourrielInvitation,
  inviterMonAgence,
  retirerMonInvitation,
  type EtatInvitation,
} from '@/lib/locataire/action-invitation'

/**
 * Inviter mon agence (migration 0114) : les gestes du locataire, ceux de la
 * page du lien, et la route du refus d'un clic. La base est une doublure : ce
 * qu'elle decide vraiment est eprouve dans `invitation-agence-sql.test.ts`.
 */

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const CODE = '0f0e0d0c-0b0a-4908-8706-050403020100'
const EMPREINTE = 'ab'.repeat(32)
const t = invitation.locataire.messages
const initial: EtatInvitation = { statut: 'inactif' }
const erreur = (message: string) => ({ statut: 'erreur', message })
const ok = (message: string) => ({ statut: 'ok', message })

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
const mienne = (v: Record<string, unknown> = {}) => ({
  cle: 'agence-exemple.test',
  code: CODE,
  creee_le: '2026-12-17T08:00:00.123456+00:00',
  courriel_le: null,
  ...v,
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.session.mockResolvedValue({
    jeton: 'jeton',
    capacite: { partie: 'locataire', dossierId: DOSSIER },
  })
  h.porteur.mockReturnValue({
    rpc: h.rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: h.dossier }) }) }),
  })
  h.serveur.mockResolvedValue({ rpc: h.rpcServeur })
  h.debit.mockResolvedValue(true)
  h.dossier.mockResolvedValue({ data: { email_locataire: ' Candidat@Exemple.test ' } })
  h.entetes.valeur = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
})
afterEach(() => {
  // Aucun journal ne porte autre chose qu'un libelle constant.
  for (const [message, ...reste] of vi.mocked(console.error).mock.calls) {
    expect(message).toMatch(/^\[[a-z]+\] [a-z ]+$/)
    expect(reste).toEqual([])
  }
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe('le rattachement propose l invitation', () => {
  const rattacher = (domaine: string) =>
    rattacherMonDossier({}, form({ dossier: DOSSIER, domaine, accord: 'on' }))

  test('aucune agence verifiee a cette designation : le formulaire propose de l inviter', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'Agence verifiee introuvable.' } })
    expect(await rattacher(' Agence-Exemple.TEST ')).toEqual({ inviter: 'agence-exemple.test' })
    expect(await rattacher('agence.dupont@gmail.com')).toEqual({
      inviter: 'agence.dupont@gmail.com',
    })
    expect(h.prevenir).not.toHaveBeenCalled()
  })

  test('tout autre refus reste une erreur, sans proposition', async () => {
    for (const message of ['Rattachement indisponible.', 'Acces refuse.', '', undefined]) {
      h.rpc.mockResolvedValue({ data: null, error: { message } })
      expect(await rattacher('agence-exemple.test')).toEqual({ message: continuite.erreur })
    }
  })

  test('un rattachement reussi ne change pas', async () => {
    h.rpc.mockResolvedValue({ data: 'Agence Exemple', error: null })
    expect(await rattacher('agence-exemple.test')).toEqual({ message: continuite.rattache })
    expect(h.prevenir).toHaveBeenCalledTimes(1)
  })
})

describe('le locataire invite son agence', () => {
  const inviter = (v: Record<string, string> = {}) =>
    inviterMonAgence(
      initial,
      form({ dossier: DOSSIER, designation: 'agence-exemple.test', accord: 'on', ...v }),
    )

  test('avec son accord, par la fonction de la base et avec son propre jeton', async () => {
    h.rpc.mockResolvedValue({ data: { etat: 'invitee', cle: 'agence-exemple.test' }, error: null })
    expect(await inviter({ designation: '  Agence-Exemple.TEST ' })).toEqual(ok(t.invitee))
    expect(h.porteur).toHaveBeenCalledExactlyOnceWith('jeton')
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('inviter_mon_agence', {
      la_designation: 'agence-exemple.test',
    })
    expect(h.revalider).toHaveBeenCalledExactlyOnceWith('/locataire')
    // Une invitation ne previent personne : l'agence n'a encore aucun droit.
    expect(h.prevenir).not.toHaveBeenCalled()
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test('une agence verifiee entre-temps recoit le dossier tout de suite, et elle est prevenue', async () => {
    h.rpc.mockResolvedValue({ data: { etat: 'rattache', agence: 'Agence Exemple' }, error: null })
    expect(await inviter()).toEqual(ok(t.rattache('Agence Exemple')))
    expect(h.prevenir).toHaveBeenCalledExactlyOnceWith(expect.anything(), DOSSIER, null)
    expect(h.revalider).toHaveBeenCalledExactlyOnceWith('/locataire')
  })

  test('sans accord, ou avec une designation qui n en est pas une, la base n est pas appelee', async () => {
    expect(await inviter({ accord: '' })).toEqual(erreur(t.accord))
    for (const designation of [
      '',
      'a.b',
      'pas un domaine',
      'agence',
      '@agence.test',
      'x'.repeat(181),
    ])
      expect(await inviter({ designation }), designation).toEqual(erreur(t.designation))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('les refus de la base se disent avec les mots de l ecran', async () => {
    const refus = async (message: string) => {
      h.rpc.mockResolvedValue({ data: null, error: { message } })
      return inviter()
    }
    expect(await refus('Agence a designer par son domaine ou son adresse.')).toEqual(
      erreur(t.designation),
    )
    expect(await refus('Invitation indisponible.')).toEqual(erreur(t.indisponible))
    expect(await refus('Acces refuse.')).toEqual(erreur(t.erreur))
    h.rpc.mockResolvedValue({ data: { etat: 'autre' }, error: null })
    expect(await inviter()).toEqual(erreur(t.erreur))
    h.rpc.mockResolvedValue({ data: null, error: null })
    expect(await inviter()).toEqual(erreur(t.erreur))
    h.rpc.mockRejectedValue(new Error('reseau'))
    expect(await inviter()).toEqual(erreur(t.erreur))
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('un garant, un inconnu ou le formulaire d un autre dossier ne passent pas', async () => {
    h.session.mockResolvedValue({ jeton: 'j', capacite: { partie: 'garant', dossierId: DOSSIER } })
    expect(await inviter()).toEqual(erreur(t.erreur))
    h.session.mockResolvedValue(null)
    expect(await inviter()).toEqual(erreur(t.erreur))
    h.session.mockResolvedValue({
      jeton: 'j',
      capacite: { partie: 'locataire', dossierId: '22222222-2222-4222-8222-222222222222' },
    })
    expect(await inviter()).toEqual(erreur(sessionPorteur.autreDossier))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('les messages suivent la langue du formulaire', async () => {
    expect(await inviter({ langue: 'en', accord: '' })).toEqual(
      erreur(invitationEn.locataire.messages.accord),
    )
  })
})

describe('le locataire demande le courriel', () => {
  const demander = (v: Record<string, string> = {}) =>
    demanderCourrielInvitation(
      initial,
      form({ dossier: DOSSIER, adresse: 'Contact@Agence-Exemple.test', ...v }),
    )

  /** Un refus rend la saisie, pour que le locataire la corrige sans la retaper. */
  const rendue = (message: string, valeur = 'Contact@Agence-Exemple.test') => ({
    statut: 'erreur',
    message,
    valeur,
  })

  beforeEach(() => {
    h.rpc.mockResolvedValue({ data: mienne(), error: null })
    h.ecrire.mockResolvedValue('envoye')
  })

  test('Cloison ecrit a l adresse saisie, au nom du locataire, par le role du serveur', async () => {
    expect(await demander()).toEqual(ok(t.envoye))
    expect(h.debit).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'invitation_ip',
      '203.0.113.7',
    )
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('mon_invitation')
    expect(h.ecrire).toHaveBeenCalledExactlyOnceWith(
      { rpc: h.rpcServeur },
      {
        dossierId: DOSSIER,
        cle: 'agence-exemple.test',
        code: CODE,
        adresse: 'contact@agence-exemple.test',
        locataire: 'candidat@exemple.test',
      },
    )
    expect(h.revalider).toHaveBeenCalledExactlyOnceWith('/locataire')
  })

  test('une agence independante recoit le courriel a l adresse qui la designe, quoi que porte le formulaire', async () => {
    h.rpc.mockResolvedValue({ data: mienne({ cle: 'agence.dupont@gmail.com' }), error: null })
    expect(await demander({ adresse: 'ailleurs@exemple.test' })).toEqual(ok(t.envoye))
    expect(h.ecrire.mock.calls[0]![1]).toMatchObject({
      cle: 'agence.dupont@gmail.com',
      adresse: 'agence.dupont@gmail.com',
    })
  })

  test('une adresse d un autre domaine, ou la sienne, ne part pas', async () => {
    for (const adresse of [
      'contact@autre-agence.test',
      'contact@paris.agence-exemple.test',
      'pas une adresse',
      '',
    ])
      expect(await demander({ adresse }), adresse).toEqual(
        rendue(t.adresse('agence-exemple.test'), adresse),
      )
    // Le locataire ne s'invite pas lui-meme.
    h.dossier.mockResolvedValue({ data: { email_locataire: 'contact@agence-exemple.test' } })
    expect(await demander()).toEqual(rendue(t.adresse('agence-exemple.test')))
    // La saisie rendue est nettoyee et bornee : elle revient dans une page.
    const longue = `  ${'a'.repeat(300)}@autre.test  `
    expect(await demander({ adresse: longue })).toEqual(
      rendue(t.adresse('agence-exemple.test'), longue.trim().slice(0, 180)),
    )
    expect(h.ecrire).not.toHaveBeenCalled()
  })

  test('sans invitation en cours, ou deja ecrite, rien ne part', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    expect(await demander()).toEqual(rendue(t.absente))
    h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
    expect(await demander()).toEqual(rendue(t.absente))
    h.rpc.mockResolvedValue({ data: { cle: 'Pas Une Cle' }, error: null })
    expect(await demander()).toEqual(rendue(t.absente))
    h.rpc.mockResolvedValue({
      data: mienne({ courriel_le: '2026-12-17T09:00:00+00:00' }),
      error: null,
    })
    expect(await demander()).toEqual(rendue(t.deja))
    h.rpc.mockResolvedValue({ data: mienne(), error: null })
    h.dossier.mockResolvedValue({ data: null })
    expect(await demander()).toEqual(rendue(t.absente))
    expect(h.ecrire).not.toHaveBeenCalled()
  })

  test.each([
    ['deja', t.deja],
    ['opposition', t.opposition],
    ['plafond', t.plafond],
    ['absente', t.absente],
    ['echec', t.erreur],
  ] as const)('la base refuse (%s) : le locataire lit pourquoi', async (issue, message) => {
    h.ecrire.mockResolvedValue(issue)
    expect(await demander()).toEqual(rendue(message))
  })

  test('au-dela du debit, rien n est lu ni ecrit', async () => {
    h.debit.mockResolvedValue(false)
    expect(await demander()).toEqual(rendue(t.debit))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.ecrire).not.toHaveBeenCalled()
  })

  test('sans adresse d appelant connue, le debit compte quand meme', async () => {
    h.entetes.valeur = new Headers()
    await demander()
    expect(h.debit).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'invitation_ip', 'inconnu')
  })

  test('un garant ou un inconnu ne font rien partir', async () => {
    h.session.mockResolvedValue({ jeton: 'j', capacite: { partie: 'garant', dossierId: DOSSIER } })
    expect(await demander()).toEqual(erreur(t.erreur))
    h.session.mockResolvedValue(null)
    expect(await demander()).toEqual(erreur(t.erreur))
    expect(h.debit).not.toHaveBeenCalled()
    expect(h.ecrire).not.toHaveBeenCalled()
  })

  test('une panne se dit sans lever', async () => {
    h.serveur.mockRejectedValue(new Error('reseau'))
    expect(await demander()).toEqual(rendue(t.erreur))
  })
})

describe('le locataire retire son invitation', () => {
  const retirer = () => retirerMonInvitation(initial, form({ dossier: DOSSIER }))

  test('par la fonction de la base, avec son propre jeton', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    expect(await retirer()).toEqual(ok(t.retiree))
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('retirer_mon_invitation')
    expect(h.revalider).toHaveBeenCalledExactlyOnceWith('/locataire')
  })

  test('une invitation deja partie se dit, une panne aussi', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null })
    expect(await retirer()).toEqual(erreur(t.absente))
    h.rpc.mockResolvedValue({ data: null, error: { message: 'Acces refuse.' } })
    expect(await retirer()).toEqual(erreur(t.erreur))
    h.rpc.mockRejectedValue(new Error('reseau'))
    expect(await retirer()).toEqual(erreur(t.erreur))
    h.session.mockResolvedValue(null)
    expect(await retirer()).toEqual(erreur(t.erreur))
  })
})

describe('la page du lien', () => {
  const p = invitation.page.bailleur
  const signaler = (v: Record<string, string> = {}) =>
    signalerBailleurParticulier(initial, form({ code: CODE, ...v }))

  test('« je suis bailleur particulier » n ecrit qu un fait, par le code du lien', async () => {
    h.rpcServeur.mockResolvedValue({ data: true, error: null })
    expect(await signaler()).toEqual(ok(p.merci))
    expect(h.debit).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'invitation_ip',
      '203.0.113.7',
    )
    expect(h.rpcServeur).toHaveBeenCalledExactlyOnceWith('signaler_bailleur_particulier', {
      le_code: CODE,
    })
    expect(await signaler({ langue: 'en' })).toEqual(ok(invitationEn.page.bailleur.merci))
  })

  test('un code mal forme, une invitation terminee, le debit ou une panne : rien n est note', async () => {
    for (const code of ['', 'pas-un-code', CODE.toUpperCase(), `${CODE}0`])
      expect(await signaler({ code }), code).toEqual(erreur(p.erreur))
    expect(h.serveur).not.toHaveBeenCalled()
    h.rpcServeur.mockResolvedValue({ data: false, error: null })
    expect(await signaler()).toEqual(erreur(p.erreur))
    h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await signaler()).toEqual(erreur(p.erreur))
    h.debit.mockResolvedValue(false)
    h.rpcServeur.mockClear()
    expect(await signaler()).toEqual(erreur(p.erreur))
    expect(h.rpcServeur).not.toHaveBeenCalled()
    h.serveur.mockRejectedValue(new Error('reseau'))
    expect(await signaler()).toEqual(erreur(p.erreur))
  })
})

describe('le refus de toute nouvelle invitation', () => {
  const o = invitation.opposition
  const opposer = (jeton = 'jeton-valide') => opposerInvitation(initial, form({ jeton }))

  test('un jeton scelle par Cloison inscrit son empreinte, et elle seule', async () => {
    h.jeton.mockReturnValue(EMPREINTE)
    h.rpcServeur.mockResolvedValue({ data: true, error: null })
    expect(await opposer()).toEqual(ok(o.fait))
    expect(h.jeton).toHaveBeenCalledExactlyOnceWith('jeton-valide')
    expect(h.rpcServeur).toHaveBeenCalledExactlyOnceWith('opposer_invitation', {
      l_empreinte: EMPREINTE,
    })
    // Le code du jeton authentifie : cette porte n'a pas de limite de debit.
    expect(h.debit).not.toHaveBeenCalled()
  })

  test('un jeton qui n est pas le notre ne touche pas la base', async () => {
    h.jeton.mockReturnValue(null)
    expect(await opposer('jeton-forge')).toEqual(erreur(o.erreur))
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test('une panne se dit, pour que le destinataire recommence', async () => {
    h.jeton.mockReturnValue(EMPREINTE)
    h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await opposer()).toEqual(erreur(o.erreur))
    h.rpcServeur.mockResolvedValue({ data: false, error: null })
    expect(await opposer()).toEqual(erreur(o.erreur))
    h.serveur.mockRejectedValue(new Error('reseau'))
    expect(await opposer()).toEqual(erreur(o.erreur))
  })

  describe('la route d un clic (RFC 8058)', () => {
    const adresse = 'https://cloison.test/api/invitations/opposition/jeton-valide'
    const contexte = (jeton = 'jeton-valide') => ({ params: Promise.resolve({ jeton }) })
    const poster = (jeton?: string) =>
      POST(
        new Request(adresse, { method: 'POST', body: 'List-Unsubscribe=One-Click' }),
        contexte(jeton),
      )

    test('un POST inscrit le refus, sans cookie ni session', async () => {
      h.jeton.mockReturnValue(EMPREINTE)
      h.rpcServeur.mockResolvedValue({ data: true, error: null })
      const reponse = await poster()
      expect(reponse.status).toBe(200)
      expect(reponse.headers.get('cache-control')).toBe('no-store')
      expect(reponse.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(await reponse.text()).toBe('')
      expect(h.rpcServeur).toHaveBeenCalledExactlyOnceWith('opposer_invitation', {
        l_empreinte: EMPREINTE,
      })
      expect(h.session).not.toHaveBeenCalled()
    })

    test('un jeton inconnu rend 404 sans toucher la base, une panne rend 503', async () => {
      h.jeton.mockReturnValue(null)
      expect((await poster('forge')).status).toBe(404)
      expect(h.serveur).not.toHaveBeenCalled()
      h.jeton.mockReturnValue(EMPREINTE)
      h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'x' } })
      expect((await poster()).status).toBe(503)
    })

    test('un GET ne refuse rien : il renvoie a la page, ou le destinataire confirme', async () => {
      h.jeton.mockReturnValue(EMPREINTE)
      const reponse = await GET(new Request(adresse), contexte())
      expect(reponse.status).toBe(303)
      // Un chemin, pas une origine : derriere un relais, celle que la requete
      // annonce n'est pas toujours celle que le navigateur a jointe.
      expect(reponse.headers.get('location')).toBe('/invitation/opposition/jeton-valide')
      expect(reponse.headers.get('cache-control')).toBe('no-store')
      expect(h.serveur).not.toHaveBeenCalled()
      h.jeton.mockReturnValue(null)
      expect((await GET(new Request(adresse), contexte('forge'))).status).toBe(404)
    })
  })
})
