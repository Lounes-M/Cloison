import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
const d = vi.hoisted(() => ({ sceller: vi.fn(), ouvrir: vi.fn(), envoyer: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/coffre/rotation-maitresse', () => ({
  scellerMaitresse: d.sceller,
  ouvrirMaitresse: d.ouvrir,
}))
vi.mock('@/lib/env', () => ({
  env: {
    emailExpediteur: 'Cloison <test@example.invalid>',
    emailSupport: 'support@example.invalid',
    resendApiKey: 'fictif',
  },
}))
vi.mock('@/lib/courriels/envoi', () => ({ adresseDuSite: () => 'https://example.invalid' }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: d.envoyer }
  },
}))
import { preparerRappels as preparer } from '@/lib/courriels/rappels'
// Un mardi ordinaire : le resultat ne depend pas du jour ou la suite tourne.
const OUVRE = new Date('2026-11-24T11:00:00Z')
const preparerRappels = (base: SupabaseClient, signal?: AbortSignal, maintenant = OUVRE) =>
  preparer(base, signal, maintenant)
import { distribuerCourriels } from '@/lib/courriels/file'
const id = '11111111-1111-4111-8111-111111111111'
const dossier = '22222222-2222-4222-8222-222222222222'
const rappel = {
  id,
  dossier_id: dossier,
  reference: 'ABCD1234',
  nature: 'depot',
  email: 'garant@example.invalid',
  expiration: '2026-09-15T10:00:00+00:00',
}
const db = { rpc: d.rpc } as unknown as SupabaseClient
beforeEach(() => {
  d.sceller.mockReturnValue(Buffer.from('chiffre'))
  d.ouvrir.mockReturnValue(
    Buffer.from(
      JSON.stringify({
        from: 'test@example.invalid',
        to: ['garant@example.invalid'],
        subject: 'Rappel',
        text: 'Texte',
      }),
    ),
  )
  d.envoyer.mockResolvedValue({ data: { id: 'fournisseur-fictif' }, error: null })
  d.rpc.mockImplementation(async (n: string) => ({
    data:
      n === 'programmer_rappels'
        ? 1
        : n === 'rappels_a_preparer'
          ? [rappel]
          : n === 'rappels_locataire_a_preparer'
            ? []
            : n === 'mettre_rappel_en_file'
              ? 'prepare'
              : n === 'prendre_courriels'
                ? [{ id, bail: dossier, contenu: 'eA==', rappel_id: id }]
                : n === 'confirmer_rappel_avant_envoi'
                  ? 'pret'
                  : n === 'acquitter_courriel'
                    ? true
                    : 0,
    error: null,
  }))
})
afterEach(() => vi.resetAllMocks())
test('chiffre un rappel sans capacite ni piece et ne livre rien pendant la preparation', async () => {
  expect(await preparerRappels(db)).toEqual({ echecs: 0 })
  const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
  expect(contenu.to).toEqual(['garant@example.invalid'])
  expect(contenu.text).toContain('ABCD1234')
  expect(contenu.text).not.toContain('https://')
  expect(Object.keys(contenu)).toEqual(['from', 'replyTo', 'to', 'subject', 'text', 'html'])
  // Le HTML ne porte que les liens publics du pied : ni capacite, ni dossier.
  expect(contenu.html).not.toMatch(/\/lien\/|\/espace\//)
  expect(d.rpc).toHaveBeenCalledWith('mettre_rappel_en_file', {
    identifiant: id,
    chiffre: Buffer.from('chiffre').toString('base64'),
  })
  expect(d.envoyer).not.toHaveBeenCalled()
})
test.each(['echeance', 'epuise'])(
  'le rappel agence %s pointe seulement vers son espace authentifie',
  async (nature) => {
    d.rpc.mockImplementation(async (n: string) => ({
      data:
        n === 'programmer_rappels'
          ? 1
          : n === 'rappels_a_preparer'
            ? [{ ...rappel, nature, email: 'membre@agence.invalid' }]
            : n === 'rappels_locataire_a_preparer'
              ? []
              : 'prepare',
      error: null,
    }))
    await preparerRappels(db)
    const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
    expect(contenu.text).toContain(`https://example.invalid/espace/dossiers/${dossier}`)
    expect(contenu.to).toEqual(['membre@agence.invalid'])
    if (nature === 'epuise') {
      expect(contenu.subject).toBe('Un garant n’a pas répondu aux relances Cloison')
      expect(contenu.text).not.toContain('garant@example.invalid')
    }
  },
)
/** La base du premier test, ou `demande_de_presentation` repond ce qu'on lui dit. */
const avecDemande = (reponse: { data: unknown; error: unknown }, nature = 'depot') =>
  d.rpc.mockImplementation(async (n: string) =>
    n === 'demande_de_presentation'
      ? reponse
      : {
          data:
            n === 'programmer_rappels'
              ? 1
              : n === 'rappels_a_preparer'
                ? [{ ...rappel, nature }]
                : n === 'rappels_locataire_a_preparer'
                  ? []
                  : n === 'mettre_rappel_en_file'
                    ? 'prepare'
                    : 0,
          error: null,
        },
  )
test('une demande de presentation en attente change les mots de la relance du garant (0115)', async () => {
  avecDemande({ data: 'Autre Agence', error: null })
  expect(await preparerRappels(db)).toEqual({ echecs: 0 })
  // La relance est celle de la nouvelle candidature : c'est de ce cote que
  // la demande se lit.
  expect(d.rpc).toHaveBeenCalledWith('demande_de_presentation', {
    le_dossier: dossier,
    a_la_source: false,
  })
  const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
  expect(contenu.subject).toBe('Une demande Cloison attend votre réponse')
  expect(contenu.text).toContain('présenter votre dossier à Autre Agence')
  // Il n'a rien a deposer dans cette candidature : la relance ne le dit plus.
  expect(contenu.text).not.toContain('Votre dépôt ou une correction')
  // Toujours ni capacite, ni lien vers un dossier.
  expect(contenu.text).not.toContain('https://')
  expect(contenu.html).not.toMatch(/\/lien\/|\/espace\//)
  expect(contenu.to).toEqual(['garant@example.invalid'])
})
test.each([
  ['aucune demande', { data: null, error: null }],
  ['une base d avant la 0115', { data: null, error: { code: 'PGRST202' } }],
  ['une panne de lecture', { data: null, error: { code: '57014' } }],
  ['une reponse qui n est pas un nom', { data: { nom: 'Autre Agence' }, error: null }],
  ['un nom demesure', { data: 'a'.repeat(121), error: null }],
])('%s : la relance du garant garde ses mots habituels', async (_cas, reponse) => {
  const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
  avecDemande(reponse)
  expect(await preparerRappels(db)).toEqual({ echecs: 0 })
  const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
  expect(contenu.subject).toBe('Votre dépôt Cloison attend votre retour')
  expect(contenu.text).toContain('Votre dépôt ou une correction')
  for (const [message, ...reste] of erreurs.mock.calls) {
    expect(message).toBe('[courriel] demande de presentation illisible')
    expect(reste).toEqual([])
  }
  erreurs.mockRestore()
})
test.each(['echeance', 'epuise'])(
  'un rappel d agence (%s) ne lit aucune demande de presentation',
  async (nature) => {
    avecDemande({ data: 'Autre Agence', error: null }, nature)
    await preparerRappels(db)
    expect(d.rpc).not.toHaveBeenCalledWith('demande_de_presentation', expect.anything())
    const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
    expect(contenu.text).not.toContain('Autre Agence')
  },
)
test.each([null, -1, 21, 1.5, '1'])('refuse un compte de planification %s', async (data) => {
  d.rpc.mockImplementation(async (n: string) => ({
    data: n === 'programmer_rappels' ? data : n === 'rappels_a_preparer' ? [rappel] : 'prepare',
    error: null,
  }))
  await expect(preparerRappels(db)).rejects.toThrow('Planification des rappels indisponible')
  expect(d.sceller).not.toHaveBeenCalled()
})
test.each([
  null,
  [{ ...rappel, email: 'invalide' }],
  [{ ...rappel, nature: 'autre' }],
  Array.from({ length: 21 }, () => rappel),
])('refuse une projection invalide %#', async (data) => {
  d.rpc.mockImplementation(async (n: string) => ({
    data: n === 'programmer_rappels' ? 1 : data,
    error: null,
  }))
  await expect(preparerRappels(db)).rejects.toThrow('Rappels indisponibles')
  expect(d.sceller).not.toHaveBeenCalled()
})
test.each(['obsolete', 'refuse', null])(
  'la confirmation de preparation %s est interpretee strictement',
  async (etat) => {
    d.rpc.mockImplementation(async (n: string) => ({
      data:
        n === 'programmer_rappels'
          ? 1
          : n === 'rappels_a_preparer'
            ? [rappel]
            : n === 'rappels_locataire_a_preparer'
              ? []
              : etat,
      error: null,
    }))
    expect(await preparerRappels(db)).toEqual({ echecs: etat === 'obsolete' ? 0 : 1 })
  },
)
test('un budget expire empeche de chiffrer et preparer', async () => {
  await expect(preparerRappels(db, AbortSignal.abort())).rejects.toThrow()
  expect(d.sceller).not.toHaveBeenCalled()
})
test.each(['refuse', 'annule', null, false])(
  'une confirmation avant envoi %s empeche tout appel fournisseur',
  async (etat) => {
    const original = d.rpc.getMockImplementation()!
    d.rpc.mockImplementation(async (n: string, ...args: unknown[]) =>
      n === 'confirmer_rappel_avant_envoi' ? { data: etat, error: null } : original(n, ...args),
    )
    expect(await distribuerCourriels(db)).toEqual({ traites: 0, echecs: etat === 'annule' ? 0 : 1 })
    expect(d.envoyer).not.toHaveBeenCalled()
    expect(d.ouvrir).not.toHaveBeenCalled()
    expect(d.rpc.mock.calls.some((c) => c[0] === 'acquitter_courriel')).toBe(false)
  },
)
test('une erreur RPC ne devient jamais un accord de livraison', async () => {
  const original = d.rpc.getMockImplementation()!
  d.rpc.mockImplementation(async (n: string, ...args: unknown[]) =>
    n === 'confirmer_rappel_avant_envoi'
      ? { data: 'pret', error: { message: 'prive' } }
      : original(n, ...args),
  )
  expect(await distribuerCourriels(db)).toEqual({ traites: 0, echecs: 1 })
  expect(d.envoyer).not.toHaveBeenCalled()
})
test('revalide le bail avant le dechiffrement puis acquitte le seul envoi confirme', async () => {
  expect(await distribuerCourriels(db)).toEqual({ traites: 1, echecs: 0 })
  expect(d.rpc).toHaveBeenCalledWith('confirmer_rappel_avant_envoi', {
    identifiant: id,
    le_bail: dossier,
  })
  expect(d.envoyer).toHaveBeenCalledOnce()
  expect(d.rpc).toHaveBeenCalledWith('acquitter_courriel', {
    identifiant: id,
    le_bail: dossier,
    reference_fournisseur: 'fournisseur-fictif',
  })
  const verification = d.rpc.mock.calls.findIndex((c) => c[0] === 'confirmer_rappel_avant_envoi')
  expect(d.rpc.mock.invocationCallOrder[verification]).toBeLessThan(
    d.ouvrir.mock.invocationCallOrder[0]!,
  )
})

const relance = {
  id,
  dossier_id: dossier,
  reference: 'ABCD1234',
  motif: 'paiement',
  email: 'locataire@example.invalid',
  expiration: '2026-09-15T10:00:00+00:00',
}
function avecRelances(relances: unknown, confirmation: unknown = 'prepare') {
  d.rpc.mockImplementation(async (n: string) => ({
    data:
      n === 'programmer_rappels'
        ? 1
        : n === 'rappels_a_preparer'
          ? []
          : n === 'rappels_locataire_a_preparer'
            ? relances
            : n === 'mettre_rappel_en_file'
              ? confirmation
              : 0,
    error: null,
  }))
}
test.each([
  ['paiement', 'Ton dossier Cloison attend son règlement'],
  ['garant', 'Ton dossier Cloison attend ton garant'],
  ['loyer', 'Ton dossier Cloison attend ton loyer'],
])('la relance du locataire %s le tutoie et ne porte aucune capacite', async (motif, sujet) => {
  avecRelances([{ ...relance, motif }])
  expect(await preparerRappels(db)).toEqual({ echecs: 0 })
  const contenu = JSON.parse(d.sceller.mock.calls[0]![0].toString())
  expect(contenu.to).toEqual(['locataire@example.invalid'])
  expect(contenu.subject).toBe(sujet)
  expect(contenu.text).toContain('ABCD1234')
  expect(contenu.text).toContain('ton lien habituel')
  expect(contenu.text).not.toMatch(/\bvous\b|\bvotre\b/i)
  // Le seul lien est la page publique ou redemander son lien.
  expect(contenu.text).toContain('https://example.invalid/demarrer')
  expect(`${contenu.text}${contenu.html}`).not.toMatch(/\/lien\/|\/espace\/|\/locataire/)
  expect(d.rpc).toHaveBeenCalledWith('mettre_rappel_en_file', {
    identifiant: id,
    chiffre: Buffer.from('chiffre').toString('base64'),
  })
  expect(d.envoyer).not.toHaveBeenCalled()
})
test.each([
  null,
  [{ ...relance, motif: 'autre' }],
  [{ ...relance, email: 'invalide' }],
  Array.from({ length: 21 }, () => relance),
])('refuse une projection invalide des relances du locataire %#', async (data) => {
  avecRelances(data)
  await expect(preparerRappels(db)).rejects.toThrow('Relances du locataire indisponibles')
  expect(d.sceller).not.toHaveBeenCalled()
})
test.each(['obsolete', 'refuse', null])(
  'la mise en file %s d une relance du locataire est interpretee strictement',
  async (etat) => {
    avecRelances([relance], etat)
    expect(await preparerRappels(db)).toEqual({ echecs: etat === 'obsolete' ? 0 : 1 })
  },
)

test.each([
  ['2026-12-25T11:00:00Z', 'Noel'],
  ['2026-05-14T09:00:00Z', 'Ascension'],
  ['2026-07-13T22:30:00Z', '14 juillet, deja commence a Paris'],
])('un jour ferie (%s, %s), rien n est programme', async (instant) => {
  expect(await preparerRappels(db, undefined, new Date(instant))).toEqual({ echecs: 0 })
  expect(d.rpc).not.toHaveBeenCalledWith('programmer_rappels')
  // Ce qui a ete programme la veille est prepare quand meme : il expire en 24 h.
  expect(d.rpc).toHaveBeenCalledWith('rappels_a_preparer')
  expect(d.rpc).toHaveBeenCalledWith('rappels_locataire_a_preparer')
  expect(d.rpc).toHaveBeenCalledWith('mettre_rappel_en_file', expect.anything())
})
test.each([
  ['2026-12-26T11:00:00Z', 'samedi'],
  ['2026-12-27T11:00:00Z', 'dimanche'],
  ['2026-12-24T22:30:00Z', 'veille de Noel a Paris'],
  ['2026-12-28T11:00:00Z', 'lundi suivant'],
])('hors jour ferie (%s, %s), la programmation a lieu', async (instant) => {
  await preparerRappels(db, undefined, new Date(instant))
  expect(d.rpc).toHaveBeenCalledWith('programmer_rappels')
})
