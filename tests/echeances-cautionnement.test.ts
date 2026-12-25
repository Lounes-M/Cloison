import { beforeEach, expect, test, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const d = vi.hoisted(() => ({ envoyer: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/courriels/envoi', () => ({
  envoyer: d.envoyer,
  adresseDuSite: () => 'https://cloison.example.invalid',
}))

import { alerterEcheancesCautionnement } from '@/lib/courriels/echeances-cautionnement'

// L'alerte avant l'echeance d'un cautionnement (0111) : un courriel par
// agence et par langue, qui ne nomme personne, sous une cle stable, et des
// actes acquittes seulement une fois tout en file.
const A1 = '11111111-1111-4111-8111-111111111111'
const A2 = '22222222-2222-4222-8222-222222222222'
const ACTE = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
const bellevue = {
  agence: A1,
  actes: [ACTE(2), ACTE(1), ACTE(3)],
  premiere: '2027-03-01',
  nombre: 3,
  contacts: ['alice@bellevue.example.invalid', 'bob@bellevue.example.invalid'],
}
const lilas = {
  agence: A2,
  actes: [ACTE(9)],
  premiere: '2027-01-31',
  nombre: 1,
  contacts: ['carol@lilas.example.invalid'],
}
const db = { rpc: d.rpc } as unknown as SupabaseClient
let alertes: unknown
let erreur: unknown
let langues: { adresse: string; langue: string }[]
let acquittement: { data: unknown; error: unknown }
const alerter = (signal?: AbortSignal) => alerterEcheancesCautionnement(db, signal)
const acquittes = () =>
  d.rpc.mock.calls
    .filter((appel) => appel[0] === 'acquitter_alertes_cautionnement')
    .map((appel) => appel[1].les_actes)

beforeEach(() => {
  vi.clearAllMocks()
  alertes = [bellevue, lilas]
  erreur = null
  langues = []
  acquittement = { data: 3, error: null }
  d.envoyer.mockResolvedValue(true)
  d.rpc.mockImplementation(async (nom: string) => {
    if (nom === 'echeances_cautionnement_a_alerter') return { data: alertes, error: erreur }
    if (nom === 'langues_courriels') return { data: langues, error: null }
    if (nom === 'acquitter_alertes_cautionnement') return acquittement
    return { data: null, error: { message: 'inattendu' } }
  })
})

test('chaque agence recoit un courriel pour toutes ses echeances, puis ses actes sont acquittes', async () => {
  expect(await alerter()).toEqual({ echecs: 0 })
  expect(d.envoyer).toHaveBeenCalledTimes(2)
  const [plusieurs, une] = d.envoyer.mock.calls
  // Les membres d'une agence lisent le meme courriel.
  expect(plusieurs![0]).toEqual(bellevue.contacts)
  expect(plusieurs![1]).toBe('Des cautionnements arrivent à échéance')
  expect(plusieurs![2].text).toContain(
    '3 engagements de caution à durée déterminée, signés avec Cloison, prennent fin dans les 90 jours. Le premier se termine le 1 mars 2027.',
  )
  expect(plusieurs![2].text).toContain('le garant doit signer un nouvel acte')
  expect(plusieurs![2].text).toContain(
    'https://cloison.example.invalid/espace/cautionnements?filtre=fin_proche',
  )
  expect(plusieurs![2].html).toContain(
    'https://cloison.example.invalid/espace/cautionnements?filtre=fin_proche',
  )
  expect(plusieurs![2].html).toContain('Ouvrir le registre')
  expect(plusieurs![2].text).toContain('Ce rappel n’est envoyé qu’une fois par cautionnement.')
  expect(une![0]).toEqual(lilas.contacts)
  expect(une![1]).toBe('Un cautionnement arrive à échéance')
  expect(une![2].text).toContain(
    'Un engagement de caution à durée déterminée, signé avec Cloison, prend fin le 31 janvier 2027.',
  )
  // Differe, sous une cle stable, dans la file de la base qui vient de repondre.
  for (const appel of d.envoyer.mock.calls) {
    expect(appel[3]).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(appel[4]).toBeUndefined()
    expect(appel[5]).toBe(true)
    expect(appel[6]).toEqual({ db, signal: undefined })
  }
  expect(plusieurs![3]).not.toBe(une![3])
  expect(acquittes()).toEqual([bellevue.actes, lilas.actes])
})

test('le courriel ne nomme personne et ne designe aucun acte', async () => {
  await alerter()
  for (const appel of d.envoyer.mock.calls) {
    const tout = `${appel[1]}\n${appel[2].text}\n${appel[2].html}`
    for (const acte of [...bellevue.actes, ...lilas.actes]) expect(tout).not.toContain(acte)
    expect(tout).not.toContain(A1)
    expect(tout).not.toContain(A2)
    // Ni adresse d'un membre dans le corps, ni montant.
    expect(tout).not.toMatch(/bellevue\.example|lilas\.example/)
    expect(tout).not.toMatch(/\d\s?€/u)
  }
})

test('chacun lit le courriel dans sa langue, un envoi par langue', async () => {
  alertes = [bellevue]
  // La base rend les adresses comme elle les connait, sans egard a la casse.
  langues = [{ adresse: 'BOB@bellevue.example.invalid', langue: 'en' }]
  expect(await alerter()).toEqual({ echecs: 0 })
  expect(d.rpc).toHaveBeenCalledWith('langues_courriels', {
    le_dossier: null,
    adresses: bellevue.contacts,
  })
  expect(d.envoyer).toHaveBeenCalledTimes(2)
  const [fr, en] = d.envoyer.mock.calls
  expect(fr![0]).toEqual(['alice@bellevue.example.invalid'])
  expect(fr![1]).toBe('Des cautionnements arrivent à échéance')
  expect(en![0]).toEqual(['bob@bellevue.example.invalid'])
  expect(en![1]).toBe('Guarantees are about to end')
  expect(en![2].text).toContain(
    '3 fixed-term guarantee commitments signed with Cloison end within 90 days. The first one ends on 1 March 2027.',
  )
  expect(en![2].html).toContain('Open the register')
  // Deux langues, deux cles : aucune n'efface l'autre dans la file.
  expect(fr![3]).not.toBe(en![3])
  expect(acquittes()).toEqual([bellevue.actes])
})

test('la date de l echeance ne glisse pas d un jour selon le fuseau', async () => {
  const fuseau = process.env.TZ
  try {
    // Le serveur peut tourner a l'ouest comme a l'est de Greenwich.
    for (const tz of ['America/Los_Angeles', 'Europe/Paris', 'Pacific/Auckland']) {
      process.env.TZ = tz
      for (const [premiere, attendu] of [
        ['2027-01-01', '1 janvier 2027'],
        ['2026-12-31', '31 décembre 2026'],
        ['2027-03-28', '28 mars 2027'],
      ] as const) {
        d.envoyer.mockClear()
        alertes = [{ ...lilas, premiere }]
        await alerter()
        expect(d.envoyer.mock.calls[0]![2].text, tz).toContain(`prend fin le ${attendu}.`)
      }
    }
  } finally {
    if (fuseau === undefined) delete process.env.TZ
    else process.env.TZ = fuseau
  }
})

test('la meme alerte rejouee garde sa cle, quel que soit l ordre des actes', async () => {
  alertes = [bellevue]
  await alerter()
  alertes = [{ ...bellevue, actes: [...bellevue.actes].reverse() }]
  await alerter()
  // Un acte de plus, ou une autre agence : ce n'est plus la meme alerte.
  alertes = [{ ...bellevue, actes: [...bellevue.actes, ACTE(4)], nombre: 4 }]
  await alerter()
  alertes = [{ ...bellevue, agence: A2 }]
  await alerter()
  const cles = d.envoyer.mock.calls.map((appel) => appel[3])
  expect(cles[0]).toBe(cles[1])
  expect(cles[2]).not.toBe(cles[0])
  expect(cles[3]).not.toBe(cles[0])
  expect(new Set(cles).size).toBe(3)
})

test('une mise en file refusee laisse les actes a rejouer, sans retenir les autres agences', async () => {
  d.envoyer.mockResolvedValueOnce(false).mockResolvedValue(true)
  expect(await alerter()).toEqual({ echecs: 1 })
  expect(acquittes()).toEqual([lilas.actes])
})

test('une seule langue refusee suffit a ne rien acquitter pour l agence', async () => {
  alertes = [bellevue]
  langues = [{ adresse: 'bob@bellevue.example.invalid', langue: 'en' }]
  d.envoyer.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  expect(await alerter()).toEqual({ echecs: 1 })
  // Les deux langues ont ete tentees : la cle stable evitera le doublon au prochain passage.
  expect(d.envoyer).toHaveBeenCalledTimes(2)
  expect(acquittes()).toEqual([])
})

test('un acquittement refuse compte comme un echec', async () => {
  for (const reponse of [
    { data: null, error: { message: 'refus' } },
    { data: null, error: null },
    { data: true, error: null },
  ]) {
    acquittement = reponse
    alertes = [lilas]
    expect(await alerter()).toEqual({ echecs: 1 })
  }
  // Zero acte acquitte reste une reponse : un autre passage les a deja notes.
  acquittement = { data: 0, error: null }
  expect(await alerter()).toEqual({ echecs: 0 })
})

test('une agence sans personne a prevenir est acquittee sans courriel', async () => {
  alertes = [{ ...bellevue, contacts: [] }, lilas]
  expect(await alerter()).toEqual({ echecs: 0 })
  expect(d.envoyer).toHaveBeenCalledTimes(1)
  expect(d.envoyer.mock.calls[0]![0]).toEqual(lilas.contacts)
  // Elle ne retient pas la place des autres : ses actes sont notes quand meme.
  expect(acquittes()).toEqual([bellevue.actes, lilas.actes])
})

test('une adresse inattendue est ecartee, sans priver les autres de leur alerte', async () => {
  alertes = [{ ...bellevue, contacts: ['pas une adresse', ...bellevue.contacts, ''] }, lilas]
  expect(await alerter()).toEqual({ echecs: 0 })
  expect(d.envoyer.mock.calls.map((appel) => appel[0])).toEqual([bellevue.contacts, lilas.contacts])
  expect(acquittes()).toEqual([bellevue.actes, lilas.actes])
})

test('la base d avant la 0111 n a rien a alerter, et ce n est pas une panne', async () => {
  alertes = null
  erreur = { code: 'PGRST202', message: 'Could not find the function' }
  expect(await alerter()).toEqual({ echecs: 0 })
  expect(d.envoyer).not.toHaveBeenCalled()
  expect(acquittes()).toEqual([])
})

test('une panne ou une reponse inattendue se voit, et n envoie rien', async () => {
  erreur = { code: '57014', message: 'canceling statement due to statement timeout' }
  await expect(alerter()).rejects.toThrow('Alertes d’échéance indisponibles')
  erreur = null
  for (const faux of [
    null,
    'alertes',
    [{ ...bellevue, agence: 'pas-un-uuid' }],
    [{ ...bellevue, actes: [] }],
    [{ ...bellevue, actes: ['pas-un-uuid'] }],
    [{ ...bellevue, premiere: '01/03/2027' }],
    [{ ...bellevue, nombre: 0 }],
    [{ ...bellevue, nombre: 51 }],
    [{ ...bellevue, contacts: 'alice@bellevue.example.invalid' }],
    [{ ...bellevue, contacts: Array(51).fill('alice@bellevue.example.invalid') }],
    Array(21).fill(lilas),
  ]) {
    alertes = faux
    await expect(alerter(), JSON.stringify(faux).slice(0, 80)).rejects.toThrow(
      'Alertes d’échéance indisponibles',
    )
  }
  expect(d.envoyer).not.toHaveBeenCalled()
  expect(acquittes()).toEqual([])
  // Aucune alerte : rien a faire, et rien a signaler.
  alertes = []
  expect(await alerter()).toEqual({ echecs: 0 })
})

test('un passage interrompu s arrete avant le courriel suivant', async () => {
  const abandon = new AbortController()
  d.envoyer.mockImplementation(async () => {
    abandon.abort()
    return true
  })
  await expect(alerter(abandon.signal)).rejects.toThrow()
  // La premiere agence a ete servie et acquittee, la seconde attend le prochain passage.
  expect(d.envoyer).toHaveBeenCalledTimes(1)
  expect(d.envoyer.mock.calls[0]![6]).toEqual({ db, signal: abandon.signal })
  expect(acquittes()).toEqual([bellevue.actes])
})
