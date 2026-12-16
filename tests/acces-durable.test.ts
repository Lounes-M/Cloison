import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// L'acces durable cote serveur (0108) : tenir l'index des adresses a jour,
// et envoyer le lien d'un acces a l'adresse scellee dans l'acte.
const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  charger: vi.fn(),
  ouvrir: vi.fn(),
  envoyer: vi.fn(),
  serveur: vi.fn(),
}))
vi.mock('@/lib/env', () => ({
  env: {
    supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets',
    supabaseUrl: 'https://base.example.invalid',
    supabasePublishableKey: 'cle-publiable-fictive',
  },
}))
vi.mock('@/lib/signature/parcours', () => ({
  chargerActe: h.charger,
  ouvrirContexteActe: h.ouvrir,
}))
vi.mock('@/lib/courriels/envoi', () => ({
  envoyer: h.envoyer,
  adresseDuSite: () => 'https://cloison.example.invalid',
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))

import { verifierAccesActe } from '@/lib/acces/acte'
import { cleDIndexCourante, empreinteGarant } from '@/lib/acces/empreinte-garant'
import { accesActe as fr } from '@/lib/content/acces-acte'
import { accesActe as en } from '@/lib/content/en/acces-acte'
import {
  livrerAccesActes,
  livrerAccesApresReponse,
  rattraperIndexGarants,
} from '@/lib/signature/acces-durable'
import { indexerGarantActe } from '@/lib/signature/index-garants'

const ACTE = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const AUTRE = '77777777-7777-4888-8999-aaaaaaaaaaaa'
const ACCES = '11111111-2222-4333-8444-555555555555'
const ADRESSE = 'garant@example.invalid'
const TERME = new Date(Date.now() + 7 * 86400000).toISOString()
const db = { rpc: h.rpc } as never
/** Les cles ouvertes pendant l'essai : chacune doit etre effacee avant le retour. */
let cles: Buffer[]

type Reponses = Record<string, (args: Record<string, unknown>) => unknown>
/** Une base qui repond par fonction, et note chaque appel. */
function base(reponses: Reponses) {
  h.rpc.mockImplementation(async (nom: string, args: Record<string, unknown>) => {
    const reponse = reponses[nom]
    if (!reponse) return { data: null, error: { code: 'PGRST202', message: 'absente' } }
    return reponse(args)
  })
}
const appels = (nom: string) => h.rpc.mock.calls.filter(([n]) => n === nom).map(([, a]) => a)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://cloison.example.invalid')
  cles = []
  h.charger.mockImplementation(async (_db: unknown, id: string) => ({ acte: { id } }))
  h.ouvrir.mockImplementation(() => {
    const cle = randomBytes(32)
    cles.push(cle)
    return { cle, contexte: { email: ADRESSE } }
  })
  h.envoyer.mockResolvedValue(true)
  h.serveur.mockResolvedValue(db)
})
afterEach(() => vi.unstubAllEnvs())

describe('l index des garants', () => {
  test('a l archivage, l empreinte de l adresse scellee s inscrit pour l acte', async () => {
    base({ indexer_garant_acte: () => ({ data: true, error: null }) })
    expect(await indexerGarantActe(db, ACTE, ADRESSE)).toBe(true)
    expect(appels('indexer_garant_acte')).toEqual([
      { le_id: ACTE, l_empreinte: empreinteGarant(ADRESSE) },
    ])
    // Ce qui part en base ne contient pas l'adresse.
    expect(JSON.stringify(h.rpc.mock.calls)).not.toContain('garant@')
  })

  test.each([
    ['la base refuse', () => ({ data: false, error: null })],
    ['la base est en panne', () => ({ data: null, error: { message: 'panne' } })],
    [
      'le reseau cede',
      () => {
        throw new Error('reseau')
      },
    ],
  ])('quand %s, l inscription se dit manquee sans lever', async (_, reponse) => {
    base({ indexer_garant_acte: reponse })
    expect(await indexerGarantActe(db, ACTE, ADRESSE)).toBe(false)
  })

  test('le rattrapage inscrit ce qui manque, avec la cle courante', async () => {
    base({
      actes_a_indexer: () => ({ data: [ACTE, AUTRE], error: null }),
      indexer_garant_acte: () => ({ data: true, error: null }),
    })
    expect(await rattraperIndexGarants(db)).toEqual({ indexes: 2, echecs: 0 })
    expect(appels('actes_a_indexer')).toEqual([{ la_cle: cleDIndexCourante() }])
    expect(appels('indexer_garant_acte').map((a) => a.le_id)).toEqual([ACTE, AUTRE])
    // La cle de chaque acte n'a servi qu'a lire son contexte.
    expect(cles).toHaveLength(2)
    for (const cle of cles) expect(cle.equals(Buffer.alloc(32))).toBe(true)
  })

  test('un acte illisible compte en echec sans retenir les autres', async () => {
    base({
      actes_a_indexer: () => ({ data: [ACTE, AUTRE], error: null }),
      indexer_garant_acte: () => ({ data: true, error: null }),
    })
    h.charger.mockImplementationOnce(async () => {
      throw new Error('Acte indisponible')
    })
    expect(await rattraperIndexGarants(db)).toEqual({ indexes: 1, echecs: 1 })
    expect(appels('indexer_garant_acte').map((a) => a.le_id)).toEqual([AUTRE])
  })

  test('une inscription refusee compte en echec', async () => {
    base({
      actes_a_indexer: () => ({ data: [ACTE], error: null }),
      indexer_garant_acte: () => ({ data: false, error: null }),
    })
    expect(await rattraperIndexGarants(db)).toEqual({ indexes: 0, echecs: 1 })
  })

  test('avant la migration, il n y a rien a faire et ce n est pas une panne', async () => {
    base({})
    expect(await rattraperIndexGarants(db)).toEqual({ indexes: 0, echecs: 0 })
    expect(h.charger).not.toHaveBeenCalled()
  })

  test('une file vide ou absente ne fait rien', async () => {
    for (const data of [[], null]) {
      base({ actes_a_indexer: () => ({ data, error: null }) })
      expect(await rattraperIndexGarants(db)).toEqual({ indexes: 0, echecs: 0 })
    }
  })

  test('une base en panne se dit, sans nommer d acte', async () => {
    base({ actes_a_indexer: () => ({ data: null, error: { code: '57014', message: ACTE } }) })
    await expect(rattraperIndexGarants(db)).rejects.toThrow('Index des garants indisponible')
  })

  test('une file qui deborde de son plafond est refusee', async () => {
    base({
      actes_a_indexer: () => ({
        data: Array.from({ length: 6 }, () => ACTE),
        error: null,
      }),
    })
    await expect(rattraperIndexGarants(db)).rejects.toThrow()
    expect(h.charger).not.toHaveBeenCalled()
  })

  test('un budget termine arrete le rattrapage avant le prochain acte', async () => {
    base({
      actes_a_indexer: () => ({ data: [ACTE, AUTRE], error: null }),
      indexer_garant_acte: () => ({ data: true, error: null }),
    })
    const c = new AbortController()
    h.charger.mockImplementation(async (_db: unknown, id: string) => {
      c.abort()
      return { acte: { id } }
    })
    await expect(rattraperIndexGarants(db, c.signal)).rejects.toThrow()
    expect(appels('indexer_garant_acte')).toHaveLength(1)
  })
})

describe('l envoi du lien', () => {
  const intention = (ecart: Record<string, unknown> = {}) => ({
    id: ACCES,
    langue: 'fr',
    expire_le: TERME,
    acte_id: ACTE,
    ...ecart,
  })

  test('le lien part a l adresse scellee dans l acte, et vaut pour cet acces', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention()], error: null }) })
    expect(await livrerAccesActes(db)).toEqual({ echecs: 0 })
    expect(appels('acces_actes_a_livrer')).toEqual([{ le_id: null }])
    expect(h.charger).toHaveBeenCalledWith(db, ACTE)
    const [a, sujet, corps, id, , differer, contexte] = h.envoyer.mock.calls[0]!
    expect(a).toBe(ADRESSE)
    expect(sujet).toBe(fr.courriel.sujet)
    // L'identifiant de mise en file est celui de l'acces : rejoue, rien ne double.
    expect(id).toBe(ACCES)
    expect(differer).toBe(true)
    expect(contexte).toEqual({ db, signal: undefined, acces: true })
    const url = corps.text.match(/https:\/\/cloison\.example\.invalid\/mon-acte\/lien\/(\S+)/)
    expect(url).not.toBeNull()
    expect(corps.html).toContain(`/mon-acte/lien/${url![1]}`)
    // Le jeton du lien designe cet acces, et s'eteint avec lui.
    const lu = await verifierAccesActe(url![1]!)
    expect(lu).toMatchObject({ id: ACCES, langue: 'fr' })
    expect(lu!.expireLe.getTime()).toBe(Math.floor(Date.parse(TERME) / 1000) * 1000)
    expect(cles[0]!.equals(Buffer.alloc(32))).toBe(true)
  })

  test('le courriel ne dit rien de l acte : ni identifiant, ni agence, ni dossier', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention()], error: null }) })
    await livrerAccesActes(db)
    const corps = h.envoyer.mock.calls[0]![2]
    for (const version of [corps.text, corps.html]) {
      expect(version).not.toContain(ACTE)
      expect(version).not.toContain(ADRESSE)
      expect(version).not.toContain('/garant')
      expect(version).not.toContain('/espace')
      expect(version).toContain('heure de Paris')
    }
    expect(corps.text).toContain(fr.courriel.texte)
    expect(corps.text).toContain(fr.courriel.pasVous)
  })

  test('le lien arrive dans la langue de la page ou il a ete demande', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention({ langue: 'en' })], error: null }) })
    await livrerAccesActes(db)
    const [, sujet, corps] = h.envoyer.mock.calls[0]!
    expect(sujet).toBe(en.courriel.sujet)
    expect(corps.text).toContain(en.courriel.texte)
    expect(corps.text).not.toContain(fr.courriel.texte)
    const jeton = corps.text.match(/\/mon-acte\/lien\/(\S+)/)![1]!
    expect((await verifierAccesActe(jeton))?.langue).toBe('en')
  })

  test('juste apres la demande, seul cet acces part, et sans attendre la maintenance', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention()], error: null }) })
    await livrerAccesApresReponse(ACCES)
    expect(appels('acces_actes_a_livrer')).toEqual([{ le_id: ACCES }])
    expect(h.envoyer.mock.calls[0]![5]).toBe(false)
    // Le client serveur porte le budget de l'envoi.
    expect(h.serveur.mock.calls[0]![0]).toBeInstanceOf(AbortSignal)
  })

  test('un envoi refuse reste en attente : l intention n est pas perdue', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention()], error: null }) })
    h.envoyer.mockResolvedValue(false)
    expect(await livrerAccesActes(db)).toEqual({ echecs: 1 })
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(livrerAccesApresReponse(ACCES)).resolves.toBeUndefined()
    // La trace ne nomme ni l'acces, ni l'acte, ni l'adresse.
    const trace = JSON.stringify(erreur.mock.calls)
    expect(trace).toContain('lien en attente de reprise')
    for (const secret of [ACCES, ACTE, ADRESSE]) expect(trace).not.toContain(secret)
    erreur.mockRestore()
  })

  test('une panne apres la reponse ne leve jamais', async () => {
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.serveur.mockRejectedValue(new Error('base injoignable'))
    await expect(livrerAccesApresReponse(ACCES)).resolves.toBeUndefined()
    base({ acces_actes_a_livrer: () => ({ data: null, error: { code: '57014' } }) })
    h.serveur.mockResolvedValue(db)
    await expect(livrerAccesApresReponse(ACCES)).resolves.toBeUndefined()
    expect(h.envoyer).not.toHaveBeenCalled()
    erreur.mockRestore()
  })

  test('un acte illisible compte en echec sans retenir les autres liens', async () => {
    base({
      acces_actes_a_livrer: () => ({
        data: [
          intention(),
          intention({ id: '22222222-2222-4333-8444-555555555555', acte_id: AUTRE }),
        ],
        error: null,
      }),
    })
    h.charger.mockImplementationOnce(async () => {
      throw new Error('Acte indisponible')
    })
    expect(await livrerAccesActes(db)).toEqual({ echecs: 1 })
    expect(h.envoyer).toHaveBeenCalledTimes(1)
    expect(h.envoyer.mock.calls[0]![3]).toBe('22222222-2222-4333-8444-555555555555')
  })

  test('un acces deja perime, ou sans terme lisible, n envoie rien', async () => {
    base({
      acces_actes_a_livrer: () => ({
        data: [
          intention({ expire_le: new Date(Date.now() - 1000).toISOString() }),
          intention({ expire_le: 'jamais' }),
        ],
        error: null,
      }),
    })
    expect(await livrerAccesActes(db)).toEqual({ echecs: 0 })
    expect(h.envoyer).not.toHaveBeenCalled()
    expect(h.charger).not.toHaveBeenCalled()
  })

  test('avant la migration, il n y a rien a envoyer et ce n est pas une panne', async () => {
    base({})
    expect(await livrerAccesActes(db)).toEqual({ echecs: 0 })
    base({ acces_actes_a_livrer: () => ({ data: null, error: null }) })
    expect(await livrerAccesActes(db)).toEqual({ echecs: 0 })
  })

  test('une base en panne se dit', async () => {
    base({ acces_actes_a_livrer: () => ({ data: null, error: { code: '57014' } }) })
    await expect(livrerAccesActes(db)).rejects.toThrow('Livraisons d acces indisponibles')
  })

  test.each([
    ['une langue inconnue', { langue: 'de' }],
    ['un acces qui n est pas un identifiant', { id: 'tous' }],
    ['un champ en trop', { destinataire: 'intrus@example.invalid' }],
  ])('%s dans la file est refuse avant tout envoi', async (_, ecart) => {
    base({ acces_actes_a_livrer: () => ({ data: [intention(ecart)], error: null }) })
    await expect(livrerAccesActes(db)).rejects.toThrow()
    expect(h.envoyer).not.toHaveBeenCalled()
  })

  test('un budget termine ne signe ni n envoie rien de plus', async () => {
    base({ acces_actes_a_livrer: () => ({ data: [intention()], error: null }) })
    const c = new AbortController()
    c.abort()
    await expect(livrerAccesActes(db, undefined, c.signal)).rejects.toThrow()
    expect(h.envoyer).not.toHaveBeenCalled()
  })
})
