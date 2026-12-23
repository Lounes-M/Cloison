import { beforeEach, expect, test, vi } from 'vitest'
const h = vi.hoisted(() => ({ rpc: vi.fn(), locataire: vi.fn(), garant: vi.fn(), signer: vi.fn() }))
vi.mock('@/lib/courriels/liens', () => ({
  envoyerLienLocataire: h.locataire,
  envoyerLienGarant: h.garant,
}))
vi.mock('@/lib/acces/jeton', () => ({ signerJeton: h.signer }))
vi.mock('@/lib/acces/session', () => ({ urlDuLien: () => 'https://example.invalid/lien/fictif' }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: async () => ({ rpc: h.rpc }) }))
import { livrerLiens, reprendreLivraisonLiens } from '@/lib/courriels/livraison-liens'
const lien = {
  id: 'jti',
  dossier_id: 'dossier',
  partie: 'garant',
  expire_le: '2099-01-01T00:00:00Z',
  reference: 'REF',
  destinataire: 'garant@example.invalid',
  demande_par: 'locataire@example.invalid',
}
beforeEach(() => {
  vi.resetAllMocks()
  h.rpc.mockResolvedValue({ data: [lien], error: null })
  h.signer.mockResolvedValue('fictif')
  h.locataire.mockResolvedValue(true)
  h.garant.mockResolvedValue(true)
})
test('la reprise signe le jti durable et conserve son identifiant en file', async () => {
  const db = { rpc: h.rpc } as never
  expect(await livrerLiens(db)).toEqual({ echecs: 0 })
  expect(h.signer).toHaveBeenCalledWith('dossier', 'garant', 'jti', new Date(lien.expire_le))
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({
      a: lien.destinataire,
      demandePar: lien.demande_par,
      livraison: { db, id: 'jti', differer: true, signal: undefined },
    }),
  )
  expect(h.locataire).not.toHaveBeenCalled()
})
test('un refus de mise en file reste visible et ne demande pas un nouvel identifiant', async () => {
  h.garant.mockResolvedValue(false)
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 1 })
  // La liste des liens, la langue du destinataire, puis, pour un lien de
  // garant, la demande de presentation qu'il porte peut-etre et, sans elle,
  // l'accord deja donne pour cette candidature (0115) : quatre lectures, et
  // aucune emission.
  expect(h.rpc.mock.calls.map((appel) => appel[0])).toEqual([
    'liens_a_livrer',
    'langues_courriels',
    'demande_de_presentation',
    'presentation_recue',
  ])
})
/** `liens_a_livrer` rend le lien ; `demande_de_presentation` repond ce qu'on lui dit. */
const avecDemande = (reponse: unknown, partie = 'garant') =>
  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'demande_de_presentation' ? reponse : { data: [{ ...lien, partie }], error: null },
  )
test('le lien de la candidature d origine porte la demande de presentation (0115)', async () => {
  avecDemande({ data: 'Autre Agence', error: null })
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  // La demande se lit du cote de la source : c'est son lien qui repart.
  expect(h.rpc).toHaveBeenCalledWith('demande_de_presentation', {
    le_dossier: 'dossier',
    a_la_source: true,
  })
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({
      a: lien.destinataire,
      presentation: 'Autre Agence',
      presentee: null,
    }),
  )
  // La demande passe avant : l'accord deja donne ne se lit meme pas.
  expect(h.rpc).not.toHaveBeenCalledWith('presentation_recue', expect.anything())
})
/** Aucune demande n'attend ; `presentation_recue` repond ce qu'on lui dit. */
const avecAccord = (reponse: unknown) =>
  h.rpc.mockImplementation(async (nom: string) =>
    nom === 'presentation_recue'
      ? reponse
      : nom === 'demande_de_presentation'
        ? { data: null, error: null }
        : { data: [lien], error: null },
  )
test('le lien de la nouvelle candidature porte l accord deja donne (0115)', async () => {
  avecAccord({ data: 'Autre Agence', error: null })
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.rpc).toHaveBeenCalledWith('presentation_recue', { le_dossier: 'dossier' })
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({
      a: lien.destinataire,
      presentation: null,
      presentee: 'Autre Agence',
    }),
  )
})
test.each([
  ['aucun accord', { data: null, error: null }, false],
  ['une base d avant la 0115', { data: null, error: { code: 'PGRST202' } }, false],
  ['une panne de lecture', { data: null, error: { code: '57014' } }, true],
  ['une reponse qui n est pas un nom', { data: { agence: 'Autre Agence' }, error: null }, false],
  ['un nom demesure', { data: 'A'.repeat(121), error: null }, false],
  ['un nom vide', { data: '', error: null }, false],
])('%s : le lien de cette candidature garde ses mots habituels', async (_cas, reponse, bruit) => {
  const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  avecAccord(reponse)
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({ presentation: null, presentee: null }),
  )
  // Un libelle constant, et seulement pour une vraie panne.
  expect(erreurs.mock.calls).toEqual(bruit ? [['[courriel] presentation recue illisible']] : [])
  erreurs.mockRestore()
})
test('une lecture de l accord qui leve ne retient pas le lien non plus', async () => {
  const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.rpc.mockImplementation(async (nom: string) => {
    if (nom === 'presentation_recue') throw new Error('reseau')
    return nom === 'demande_de_presentation'
      ? { data: null, error: null }
      : { data: [lien], error: null }
  })
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({ presentation: null, presentee: null }),
  )
  expect(erreurs.mock.calls).toEqual([['[courriel] presentation recue illisible']])
  erreurs.mockRestore()
})
test.each([
  ['aucune demande', { data: null, error: null }],
  ['une base d avant la 0115', { data: null, error: { code: 'PGRST202' } }],
  ['une panne de lecture', { data: null, error: { code: '57014' } }],
  ['une reponse qui n est pas un nom', { data: ['Autre Agence'], error: null }],
])('%s : le lien du garant part avec ses mots habituels', async (_cas, reponse) => {
  const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  avecDemande(reponse)
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.garant).toHaveBeenCalledWith(
    expect.objectContaining({ presentation: null, presentee: null }),
  )
  for (const [message, ...reste] of erreurs.mock.calls) {
    expect(message).toBe('[courriel] demande de presentation illisible')
    expect(reste).toEqual([])
  }
  erreurs.mockRestore()
})
test('une lecture qui leve ne retient pas le lien du garant', async () => {
  const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.rpc.mockImplementation(async (nom: string) => {
    if (nom === 'demande_de_presentation') throw new Error('reseau')
    return { data: [lien], error: null }
  })
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.garant).toHaveBeenCalledWith(expect.objectContaining({ presentation: null }))
  erreurs.mockRestore()
})
test('le lien d un locataire ne lit aucune demande de presentation', async () => {
  avecDemande({ data: 'Autre Agence', error: null }, 'locataire')
  expect(await livrerLiens({ rpc: h.rpc } as never)).toEqual({ echecs: 0 })
  expect(h.rpc).not.toHaveBeenCalledWith('demande_de_presentation', expect.anything())
  expect(h.rpc).not.toHaveBeenCalledWith('presentation_recue', expect.anything())
  expect(h.locataire).toHaveBeenCalledOnce()
  expect(h.garant).not.toHaveBeenCalled()
})
test('une panne de reprise immediate ne transforme pas le dossier ouvert en echec', async () => {
  h.rpc.mockRejectedValue(new Error('indisponible'))
  await expect(reprendreLivraisonLiens('dossier')).resolves.toBeUndefined()
  expect(h.signer).not.toHaveBeenCalled()
})
test('un budget termine ne signe ni ne prepare de nouveau courriel', async () => {
  const c = new AbortController()
  c.abort()
  await expect(livrerLiens({ rpc: h.rpc } as never, undefined, c.signal)).rejects.toThrow()
  expect(h.signer).not.toHaveBeenCalled()
  expect(h.garant).not.toHaveBeenCalled()
})
