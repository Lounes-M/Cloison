import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const d = vi.hoisted(() => ({ contexte: vi.fn(), rpc: vi.fn(), revalider: vi.fn() }))
vi.mock('@/lib/exploitation/console/contexte', () => ({ contexteExploitation: d.contexte }))
vi.mock('next/cache', () => ({ revalidatePath: d.revalider }))

import {
  consignerEtapeDroits,
  examinerInventaireDroits,
} from '@/lib/exploitation/console/action-droits'
import { deciderPaiement } from '@/lib/exploitation/console/action-paiements'
import { preparerEtape } from '@/lib/exploitation/console/droits'
import { refusConsole } from '@/lib/exploitation/console/etat'
import {
  TAILLE_MAXIMALE_RAPPORT,
  envelopperRapport,
  lireRapport,
} from '@/lib/exploitation/console/paiements'
import { configurationDecision } from '../scripts/consigner-decision-paiement.mjs'

const operation = '11111111-1111-4111-8111-111111111111'
const demande = '22222222-2222-4222-8222-222222222222'
const precedente = '33333333-3333-4333-8333-333333333333'
const MAINTENANT = Date.parse('2026-12-09T15:00:00Z')

const reception = {
  operation,
  demande,
  precedente: '',
  nature: 'acces',
  etat: 'recue',
  recuLe: '2026-12-01',
  repondreAvant: '2027-01-01',
  effacerLe: '2028-01-01',
  preuve: 'Compte rendu privé',
}
const suite = {
  ...reception,
  precedente,
  nature: '',
  etat: 'en_cours',
  recuLe: '',
  repondreAvant: '',
  effacerLe: '',
}

beforeEach(() => {
  d.contexte.mockResolvedValue({ etat: 'exploitant', email: 'e@x', supabase: { rpc: d.rpc } })
  d.rpc.mockResolvedValue({ data: true, error: null })
})
afterEach(() => vi.resetAllMocks())

describe('la preparation d une etape de droits', () => {
  test('une reception part avec ses dates a minuit UTC et la seule empreinte du compte rendu', () => {
    const r = preparerEtape(reception, MAINTENANT)
    expect(r).toEqual({
      ok: true,
      etape: {
        l_operation: operation,
        la_demande: demande,
        la_precedente: null,
        la_nature: 'acces',
        l_etat: 'recue',
        recu: '2026-12-01T00:00:00.000Z',
        repondre: '2027-01-01T00:00:00.000Z',
        effacer: '2028-01-01T00:00:00.000Z',
        la_preuve_sha256: createHash('sha256').update('Compte rendu privé').digest('hex'),
      },
    })
    expect(JSON.stringify(r)).not.toContain('Compte rendu')
  })

  test('une suite laisse la nature, la reception et les echeances a la base', () => {
    const r = preparerEtape(suite, MAINTENANT)
    expect(r.ok && r.etape).toMatchObject({
      la_precedente: precedente,
      la_nature: null,
      l_etat: 'en_cours',
      recu: null,
      repondre: null,
      effacer: null,
    })
  })

  test.each([
    ['une premiere etape qui n est pas une reception', { ...reception, etat: 'en_cours' }],
    ['une reception sans nature', { ...reception, nature: '' }],
    ['une reception sans echeance', { ...reception, repondreAvant: '' }],
    ['une reception dans le futur', { ...reception, recuLe: '2026-12-11' }],
    ['une echeance avant la reception', { ...reception, repondreAvant: '2026-11-01' }],
    ['un effacement avant l echeance', { ...reception, effacerLe: '2026-12-15' }],
    ['un effacement deja passe', { ...suite, effacerLe: '2026-12-01' }],
    ['un 31 fevrier', { ...reception, repondreAvant: '2027-02-31' }],
    ['une seconde reception', { ...suite, etat: 'recue' }],
    ['une nature corrigee', { ...suite, nature: 'effacement' }],
    ['une reception corrigee', { ...suite, recuLe: '2026-12-02' }],
    ['un compte rendu vide', { ...reception, preuve: '' }],
    ['un identifiant invalide', { ...reception, demande: 'x' }],
    ['un etat inconnu', { ...suite, etat: 'archive' }],
  ])('refuse %s', (_nom, valeur) => {
    expect(preparerEtape(valeur, MAINTENANT).ok).toBe(false)
  })
})

function formulaire(champs: Record<string, string>) {
  const f = new FormData()
  for (const [cle, valeur] of Object.entries(champs)) f.set(cle, valeur)
  return f
}

describe('l inscription d une etape de droits', () => {
  const envoyer = (champs: Record<string, string>) =>
    consignerEtapeDroits({ statut: 'inactif' }, formulaire(champs))
  const valide = { ...suite, confirmation: 'on' }

  test('sans confirmation ou avec une saisie invalide, la base n est pas appelee', async () => {
    expect((await envoyer(suite)).statut).toBe('erreur')
    expect((await envoyer({ ...valide, etat: 'recue' })).statut).toBe('erreur')
    expect(d.rpc).not.toHaveBeenCalled()
  })

  test('le compte rendu ne part pas : la base recoit son empreinte', async () => {
    const etat = await envoyer(valide)
    const empreinte = createHash('sha256').update(valide.preuve).digest('hex')
    expect(etat).toMatchObject({ statut: 'fait', detail: empreinte })
    expect(d.rpc).toHaveBeenCalledTimes(1)
    const [fonction, parametres] = d.rpc.mock.calls[0]!
    expect(fonction).toBe('exploitation_droits_consigner')
    expect(parametres).toMatchObject({ la_precedente: precedente, la_preuve_sha256: empreinte })
    expect(JSON.stringify(parametres)).not.toContain('Compte rendu')
    expect(Object.keys(parametres)).not.toContain('operateur')
  })

  test('un rejeu identique est dit tel quel', async () => {
    d.rpc.mockResolvedValue({ data: false, error: null })
    expect(await envoyer(valide)).toMatchObject({
      statut: 'fait',
      message: expect.stringContaining('déjà inscrite'),
    })
  })

  test.each([{ etat: 'anonyme' }, { etat: 'refuse' }])(
    'le contexte %j n inscrit rien',
    async (c) => {
      d.contexte.mockResolvedValue(c)
      expect((await envoyer(valide)).statut).toBe('erreur')
      expect(d.rpc).not.toHaveBeenCalled()
    },
  )

  test.each(['P0001', '23505', '42501', '40001', 'XX000'])(
    'un refus %s du registre devient une phrase, jamais son message',
    async (code) => {
      d.rpc.mockResolvedValue({ data: null, error: { code, message: 'detail interne secret' } })
      const etat = await envoyer(valide)
      expect(etat.statut).toBe('erreur')
      expect(JSON.stringify(etat)).not.toContain('secret')
    },
  )

  test('une reponse inattendue de la base n est pas un succes', async () => {
    d.rpc.mockResolvedValue({ data: 'ok', error: null })
    expect((await envoyer(valide)).statut).toBe('erreur')
  })
})

describe('l apercu d un inventaire', () => {
  const examiner = (inventaire: string) =>
    examinerInventaireDroits({ statut: 'inactif' }, formulaire({ inventaire }))
  const inventaire = JSON.stringify({
    version: 1,
    demande,
    revision: operation,
    operateur: precedente,
    nature: 'acces',
    identite: { etat: 'a_verifier', preuveSha256: null, mandat: 'non_requis' },
    perimetreConfirme: true,
    inventaireComplet: true,
    ressources: [],
  })

  test('rend l avis des regles, sans jamais toucher la base', async () => {
    const etat = await examiner(inventaire)
    expect(etat).toMatchObject({
      statut: 'examine',
      avis: { executionAutorisee: false, blocages: ['identite'], revueNecessaire: true },
    })
    expect(d.rpc).not.toHaveBeenCalled()
  })

  test('est reserve a l exploitant', async () => {
    d.contexte.mockResolvedValue({ etat: 'refuse' })
    expect((await examiner(inventaire)).statut).toBe('erreur')
  })

  test.each(['', 'pas du json', '{"version":2}'])('refuse %j', async (texte) => {
    expect((await examiner(texte)).statut).toBe('erreur')
  })
})

describe('le rapport de diagnostic et la decision', () => {
  const diagnostic = {
    version: 1,
    observe_le: new Date(Date.now() - 60_000).toISOString(),
    reference_session: 'cs_console',
    registre: [],
  }
  const rapport = envelopperRapport(diagnostic)
  const valide = {
    operation,
    reference: 'cs_console',
    decision: 'justifie',
    confirmation: 'on',
    sha256: rapport.sha256,
    contenu: rapport.contenu,
  }
  const decider = (champs: Record<string, string> = valide) =>
    deciderPaiement({ statut: 'inactif' }, formulaire(champs))

  test('l enveloppe de la console est acceptee telle quelle par le script administratif', () => {
    const lu = lireRapport(rapport.contenu, rapport.sha256)
    const script = configurationDecision({
      connexion: 'postgres://fictif@localhost/essai',
      operation,
      operateur: demande,
      decision: 'justifie',
      rapport,
    })
    expect(lu).toEqual({
      reference: script.reference,
      empreinte: script.empreinte,
      observeLe: script.observeLe,
    })
  })

  test.each([
    ['une empreinte qui n est pas celle du contenu', rapport.contenu, 'a'.repeat(64)],
    ['un contenu retouche', rapport.contenu.replace('cs_console', 'cs_autre'), rapport.sha256],
    ['un contenu qui n est pas du JSON', 'x', createHash('sha256').update('x').digest('hex')],
    ['un contenu absent', null, rapport.sha256],
  ])('refuse %s', (_nom, contenu, sha256) => {
    expect(lireRapport(contenu, sha256)).toBeNull()
  })

  test('refuse un rapport date du futur, d une autre version ou trop volumineux', () => {
    for (const autre of [
      { ...diagnostic, observe_le: new Date(Date.now() + 3_600_000).toISOString() },
      { ...diagnostic, version: 2 },
      { ...diagnostic, reference_session: 'pi_console' },
      { ...diagnostic, remplissage: 'x'.repeat(TAILLE_MAXIMALE_RAPPORT) },
    ]) {
      const r = envelopperRapport(autre)
      expect(lireRapport(r.contenu, r.sha256)).toBeNull()
    }
  })

  test('la decision porte la reference, l empreinte et la date du rapport lui-meme', async () => {
    expect(await decider()).toMatchObject({ statut: 'fait', detail: rapport.sha256 })
    expect(d.rpc).toHaveBeenCalledWith('exploitation_paiement_decider', {
      l_operation: operation,
      la_reference: 'cs_console',
      la_decision: 'justifie',
      le_rapport_sha256: rapport.sha256,
      rapport_observe: new Date(diagnostic.observe_le).toISOString(),
    })
  })

  test.each([
    ['sans confirmation', { ...valide, confirmation: '' }],
    ['avec une decision inconnue', { ...valide, decision: 'acquitte' }],
    ['pour une autre session que celle du rapport', { ...valide, reference: 'cs_autre' }],
    ['avec un rapport retouche', { ...valide, contenu: valide.contenu + ' ' }],
  ])('%s, la base n est pas appelee', async (_nom, champs) => {
    expect((await decider(champs)).statut).toBe('erreur')
    expect(d.rpc).not.toHaveBeenCalled()
  })

  test('un compte qui n est pas exploitant ne decide de rien', async () => {
    d.contexte.mockResolvedValue({ etat: 'refuse' })
    expect((await decider()).statut).toBe('erreur')
    expect(d.rpc).not.toHaveBeenCalled()
  })
})

test('chaque refus connu a sa phrase, et l inconnu ne promet rien', () => {
  const phrases = ['40001', '42501', '22023', 'P0002', '23505', 'P0001', undefined].map((code) =>
    refusConsole(code),
  )
  expect(phrases.every((p) => p.statut === 'erreur')).toBe(true)
  expect(new Set(phrases.map((p) => JSON.stringify(p))).size).toBe(7)
})
