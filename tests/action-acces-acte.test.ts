import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// La page « Retrouver mon acte » (0108), cote actions : une demande qui
// repond toujours la meme chose, et une fermeture qui ne ment pas.
const h = vi.hoisted(() => ({
  serveur: vi.fn(),
  debit: vi.fn(),
  rpc: vi.fn(),
  rpcPorteur: vi.fn(),
  creer: vi.fn(),
  livrer: vi.fn(),
  apres: [] as (() => unknown)[],
  entetes: new Headers(),
  cookies: new Map<string, string>(),
  poser: vi.fn(),
}))
vi.mock('@/lib/env', () => ({
  env: {
    supabaseJwtSecret: 'secret-fictif-de-plus-de-trente-deux-octets',
    supabaseUrl: 'https://base.example.invalid',
    supabasePublishableKey: 'cle-publiable-fictive',
  },
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: h.debit }))
vi.mock('@/lib/signature/acces-durable', () => ({ livrerAccesApresReponse: h.livrer }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    h.creer(...args)
    return { rpc: h.rpcPorteur }
  },
}))
vi.mock('next/headers', () => ({
  headers: async () => h.entetes,
  cookies: async () => ({
    get: (nom: string) => (h.cookies.has(nom) ? { value: h.cookies.get(nom) } : undefined),
    set: h.poser,
  }),
}))
vi.mock('next/server', () => ({
  after: (tache: () => unknown) => {
    h.apres.push(tache)
  },
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import { NOM_COOKIE_ACTE, signerAccesActe } from '@/lib/acces/acte'
import { empreintesGarant } from '@/lib/acces/empreinte-garant'
import { accesActe as fr } from '@/lib/content/acces-acte'
import { accesActe as en } from '@/lib/content/en/acces-acte'
import { demanderAccesActe, fermerAccesActe } from '@/lib/signature/action-acces'

const ACCES = '11111111-2222-4333-8444-555555555555'
const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
const reponse = { message: fr.porte.resultat }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  h.apres.length = 0
  h.cookies.clear()
  h.entetes = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
  h.serveur.mockResolvedValue({ rpc: h.rpc })
  h.debit.mockResolvedValue(true)
  h.rpc.mockResolvedValue({ data: ACCES, error: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('la demande d un lien', () => {
  test('une adresse connue ouvre un acces, et le lien part apres la reponse', async () => {
    expect(await demanderAccesActe({}, form({ email: ' Garant@Example.invalid ' }))).toEqual(
      reponse,
    )
    // Deux plafonds : l'adresse IP du premier relais, puis l'adresse saisie, normalisee.
    expect(h.debit.mock.calls.map(([, sujet, valeur]) => [sujet, valeur])).toEqual([
      ['acces_acte_ip', '203.0.113.7'],
      ['acces_acte', 'garant@example.invalid'],
    ])
    // La base ne recoit que des empreintes, jamais l'adresse.
    expect(h.rpc).toHaveBeenCalledWith('ouvrir_acces_acte', {
      les_empreintes: empreintesGarant('garant@example.invalid'),
      la_langue: 'fr',
    })
    expect(JSON.stringify(h.rpc.mock.calls)).not.toContain('garant@')
    // Rien n'est envoye avant la reponse : le temps de reponse ne dit rien.
    expect(h.livrer).not.toHaveBeenCalled()
    expect(h.apres).toHaveLength(1)
    await h.apres[0]!()
    expect(h.livrer).toHaveBeenCalledWith(ACCES)
  })

  test('la demande se fait dans la langue de la page', async () => {
    expect(
      await demanderAccesActe({}, form({ email: 'garant@example.invalid', langue: 'en' })),
    ).toEqual({ message: en.porte.resultat })
    expect(h.rpc).toHaveBeenCalledWith(
      'ouvrir_acces_acte',
      expect.objectContaining({ la_langue: 'en' }),
    )
  })

  test.each([
    ['une adresse inconnue', () => h.rpc.mockResolvedValue({ data: null, error: null })],
    ['une base en panne', () => h.rpc.mockResolvedValue({ data: null, error: { code: '57014' } })],
    ['une base injoignable', () => h.rpc.mockRejectedValue(new Error('reseau'))],
    ['un client serveur indisponible', () => h.serveur.mockRejectedValue(new Error('budget'))],
    [
      'une reponse qui n est pas un acces',
      () => h.rpc.mockResolvedValue({ data: true, error: null }),
    ],
    ['un debit en panne', () => h.debit.mockRejectedValue(new Error('debit'))],
  ])('%s recoit la meme reponse, et rien ne part', async (_, preparer) => {
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
    preparer()
    expect(await demanderAccesActe({}, form({ email: 'garant@example.invalid' }))).toEqual(reponse)
    expect(h.apres).toHaveLength(0)
    expect(h.livrer).not.toHaveBeenCalled()
    // Une panne se trace sans l'adresse.
    expect(JSON.stringify(erreur.mock.calls)).not.toContain('garant@')
    erreur.mockRestore()
  })

  test.each([['pas-une-adresse'], [''], ['a@b'], [`${'a'.repeat(250)}@example.invalid`]])(
    'la saisie %s recoit la meme reponse sans rien interroger',
    async (email) => {
      expect(await demanderAccesActe({}, form({ email }))).toEqual(reponse)
      expect(h.serveur).not.toHaveBeenCalled()
      expect(h.debit).not.toHaveBeenCalled()
      expect(h.rpc).not.toHaveBeenCalled()
    },
  )

  test('sans champ d adresse, la reponse est la meme', async () => {
    expect(await demanderAccesActe({}, new FormData())).toEqual(reponse)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  test('le plafond par adresse IP arrete la demande avant tout le reste', async () => {
    h.debit.mockResolvedValueOnce(false)
    expect(await demanderAccesActe({}, form({ email: 'garant@example.invalid' }))).toEqual(reponse)
    expect(h.debit).toHaveBeenCalledTimes(1)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.apres).toHaveLength(0)
  })

  test('le plafond par adresse saisie arrete la demande avant la base', async () => {
    h.debit.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await demanderAccesActe({}, form({ email: 'garant@example.invalid' }))).toEqual(reponse)
    expect(h.debit).toHaveBeenCalledTimes(2)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.apres).toHaveLength(0)
  })

  test('sans adresse IP connue, le plafond porte sur un meme seau', async () => {
    h.entetes = new Headers()
    await demanderAccesActe({}, form({ email: 'garant@example.invalid' }))
    expect(h.debit.mock.calls[0]!.slice(1)).toEqual(['acces_acte_ip', 'inconnu'])
  })

  test('pendant une rotation, la base recoit une empreinte par cle du trousseau', async () => {
    vi.stubEnv('CLE_MAITRESSE_ACTIVE', Buffer.alloc(32, 9).toString('base64'))
    await demanderAccesActe({}, form({ email: 'garant@example.invalid' }))
    const { les_empreintes } = h.rpc.mock.calls[0]![1]
    expect(les_empreintes).toHaveLength(2)
    expect(new Set(les_empreintes).size).toBe(2)
  })
})

describe('la fermeture de l acces', () => {
  const jeton = () => signerAccesActe(ACCES, new Date(Date.now() + 86400000), 'fr')
  const fermer = () => fermerAccesActe().catch((e: Error) => e.message)
  const cookiePose = () => h.poser.mock.calls[0]?.[0]

  test('la base ferme l acces, puis le navigateur oublie le jeton', async () => {
    const j = await jeton()
    h.cookies.set(NOM_COOKIE_ACTE, j)
    h.rpcPorteur.mockResolvedValue({ data: true, error: null })
    expect(await fermer()).toBe('REDIRECTION:/mon-acte?etat=ferme')
    expect(h.rpcPorteur).toHaveBeenCalledWith('fermer_mon_acces_acte')
    // L'appel se fait sous le jeton de l'acces, pas sous le role du serveur.
    expect(h.creer.mock.calls[0]![2].global.headers).toEqual({ Authorization: `Bearer ${j}` })
    expect(h.serveur).not.toHaveBeenCalled()
    expect(cookiePose()).toMatchObject({
      name: 'cloison_acte',
      value: '',
      maxAge: 0,
      path: '/mon-acte',
      httpOnly: true,
    })
  })

  test('un acces qui ne valait deja plus se ferme aussi : il n y avait rien a fermer', async () => {
    h.cookies.set(NOM_COOKIE_ACTE, await jeton())
    h.rpcPorteur.mockResolvedValue({ data: false, error: null })
    expect(await fermer()).toBe('REDIRECTION:/mon-acte?etat=ferme')
    expect(cookiePose()).toMatchObject({ value: '', maxAge: 0 })
  })

  test.each([
    ['refuse', () => h.rpcPorteur.mockResolvedValue({ data: null, error: { code: '57014' } })],
    ['ne repond pas', () => h.rpcPorteur.mockRejectedValue(new Error('reseau'))],
  ])('quand la base %s, la page ne dit pas « ferme » et le jeton reste', async (_, preparer) => {
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.cookies.set(NOM_COOKIE_ACTE, await jeton())
    preparer()
    expect(await fermer()).toBe('REDIRECTION:/mon-acte?etat=fermeture')
    // Le lien vaut peut-etre encore : le navigateur garde de quoi reessayer.
    expect(h.poser).not.toHaveBeenCalled()
    expect(JSON.stringify(erreur.mock.calls)).not.toContain(ACCES)
    erreur.mockRestore()
  })

  test('sans cookie, ou avec un jeton illisible, il n y a rien a fermer en base', async () => {
    expect(await fermer()).toBe('REDIRECTION:/mon-acte?etat=ferme')
    h.cookies.set(NOM_COOKIE_ACTE, 'pas.un.jeton')
    expect(await fermer()).toBe('REDIRECTION:/mon-acte?etat=ferme')
    expect(h.rpcPorteur).not.toHaveBeenCalled()
    // Le cookie illisible est tout de meme retire.
    expect(h.poser).toHaveBeenCalledTimes(2)
  })
})
