import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  session: vi.fn(),
  porteur: vi.fn(),
  serveur: vi.fn(),
  ouvrir: vi.fn(),
  livrer: vi.fn(),
  debit: vi.fn(),
  rpc: vi.fn(),
  prevenir: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.session,
  clientPorteurDeLien: h.porteur,
  ouvrirDossierAvecLien: h.ouvrir,
}))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/acces/debit', () => ({ consommerDebit: h.debit }))
vi.mock('@/lib/courriels/livraison-liens', () => ({ reprendreLivraisonLiens: h.livrer }))
vi.mock('@/lib/courriels/notifications', () => ({ prevenirSiLeStatutAChange: h.prevenir }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

import { decrireLeLogement, reglerLaCandidature } from '@/lib/agences/action-logements'
import { candidature } from '@/lib/content/candidature'
import { candidaterAuLogement } from '@/lib/locataire/action-candidature'
import { ouvrirMonDossier } from '@/lib/locataire/action-ouverture'
import { appelerCandidature } from '@/lib/locataire/candidater'
import {
  adresseCandidature,
  codeDeCandidature,
  lireOrigineCandidature,
  origineDeCandidature,
} from '@/lib/validation/candidature'

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const LOGEMENT = '22222222-2222-4222-8222-222222222222'
const CODE = '0123456789abcdef0123456789abcdef'

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}

beforeEach(() => {
  h.rpc.mockResolvedValue({ data: 'Agence Fictive', error: null })
  h.contexte.mockResolvedValue({ etat: 'rattache', supabase: { rpc: h.rpc } })
  h.porteur.mockReturnValue({ rpc: h.rpc })
  h.serveur.mockResolvedValue({ rpc: h.rpc })
  h.session.mockResolvedValue({
    jeton: 'jeton',
    capacite: { partie: 'locataire', dossierId: DOSSIER },
  })
  h.debit.mockResolvedValue(true)
  h.ouvrir.mockResolvedValue({ dossierId: DOSSIER })
})
afterEach(() => vi.resetAllMocks())

test('le code se lit depuis le lien complet ou seul, et rien d autre', () => {
  expect(codeDeCandidature(CODE)).toBe(CODE)
  expect(codeDeCandidature(` https://cloison.fr/candidater/${CODE.toUpperCase()}?utm=x `)).toBe(
    CODE,
  )
  expect(codeDeCandidature(`https://cloison.fr/autre/${CODE}`)).toBeNull()
  expect(codeDeCandidature(CODE.slice(1))).toBeNull()
  expect(codeDeCandidature('')).toBeNull()
})

test("l'agence ouvre ou ferme le lien par la fonction de la base", async () => {
  await reglerLaCandidature(form({ logement: LOGEMENT, candidature: 'ouvrir' }))
  await reglerLaCandidature(form({ logement: LOGEMENT, candidature: 'fermer' }))
  expect(h.rpc.mock.calls).toEqual([
    ['regler_candidature_logement', { le_logement: LOGEMENT, ouvrir: true }],
    ['regler_candidature_logement', { le_logement: LOGEMENT, ouvrir: false }],
  ])
  await reglerLaCandidature(form({ logement: 'pas-un-id', candidature: 'ouvrir' }))
  h.contexte.mockResolvedValue({ etat: 'anonyme' })
  await reglerLaCandidature(form({ logement: LOGEMENT, candidature: 'ouvrir' }))
  expect(h.rpc).toHaveBeenCalledTimes(2)
})

test('le locataire candidate avec son accord, depuis son propre dossier', async () => {
  const initial = { statut: 'inactif' } as const
  expect(
    await candidaterAuLogement(
      initial,
      form({ dossier: DOSSIER, code: `https://x.fr/candidater/${CODE}`, accord: 'on' }),
    ),
  ).toEqual({ statut: 'transmis', agence: 'Agence Fictive' })
  expect(h.porteur).toHaveBeenCalledWith('jeton')
  expect(h.rpc).toHaveBeenCalledExactlyOnceWith('candidater_au_logement', { le_code: CODE })
  expect(h.prevenir).toHaveBeenCalledExactlyOnceWith({ rpc: h.rpc }, DOSSIER, null)

  h.rpc.mockClear()
  expect(await candidaterAuLogement(initial, form({ dossier: DOSSIER, code: CODE }))).toEqual({
    statut: 'erreur',
    message: candidature.espace.accord,
  })
  expect(
    await candidaterAuLogement(initial, form({ dossier: DOSSIER, code: 'abc', accord: 'on' })),
  ).toEqual({ statut: 'erreur', message: candidature.espace.erreur })
  expect(
    (await candidaterAuLogement(initial, form({ dossier: LOGEMENT, code: CODE, accord: 'on' })))
      .statut,
  ).toBe('erreur')
  h.session.mockResolvedValue({ jeton: 'j', capacite: { partie: 'garant', dossierId: DOSSIER } })
  expect(
    (await candidaterAuLogement(initial, form({ dossier: DOSSIER, code: CODE, accord: 'on' })))
      .statut,
  ).toBe('erreur')
  expect(h.rpc).not.toHaveBeenCalled()

  h.session.mockResolvedValue({ jeton: 'j', capacite: { partie: 'locataire', dossierId: DOSSIER } })
  h.rpc.mockResolvedValue({ data: null, error: { message: 'Candidature indisponible.' } })
  expect(
    await candidaterAuLogement(initial, form({ dossier: DOSSIER, code: CODE, accord: 'on' })),
  ).toEqual({ statut: 'erreur', message: candidature.espace.erreur })
})

test('un dossier ouvert depuis le lien rejoint le logement avant l envoi du lien', async () => {
  const initial = { statut: 'inactif' } as const
  const ordre: string[] = []
  h.rpc.mockImplementation(async (nom: string) => {
    ordre.push(nom)
    return { data: 'Agence Fictive', error: null }
  })
  h.livrer.mockImplementation(async () => void ordre.push('livraison'))
  expect(
    await ouvrirMonDossier(
      initial,
      form({ courriel: 'toi@exemple.fr', candidature: CODE, accord: 'on' }),
    ),
  ).toEqual({ statut: 'envoye', candidature: 'rattachee' })
  expect(h.rpc).toHaveBeenCalledWith('candidater_dossier_neuf', {
    le_dossier: DOSSIER,
    le_code: CODE,
  })
  // La langue du dossier est rangee avant que le lien parte : il part dans cette langue.
  expect(ordre).toEqual(['candidater_dossier_neuf', 'regler_langue_dossier', 'livraison'])
  expect(h.prevenir).toHaveBeenCalledExactlyOnceWith({ rpc: h.rpc }, DOSSIER, null)
})

test('sans accord, ou avec un code mal forme, aucun dossier ne s ouvre', async () => {
  const initial = { statut: 'inactif' } as const
  expect(
    await ouvrirMonDossier(initial, form({ courriel: 'toi@exemple.fr', candidature: CODE })),
  ).toMatchObject({ statut: 'erreur', message: candidature.erreurs.accord })
  expect(
    (
      await ouvrirMonDossier(
        initial,
        form({ courriel: 'toi@exemple.fr', candidature: 'x', accord: 'on' }),
      )
    ).statut,
  ).toBe('erreur')
  expect(h.ouvrir).not.toHaveBeenCalled()
})

test('un rattachement refuse laisse le dossier ouvert et le dit', async () => {
  const initial = { statut: 'inactif' } as const
  h.rpc.mockResolvedValue({ data: null, error: { message: 'Candidature indisponible.' } })
  expect(
    await ouvrirMonDossier(
      initial,
      form({ courriel: 'toi@exemple.fr', candidature: CODE, accord: 'on' }),
    ),
  ).toEqual({ statut: 'envoye', candidature: 'echouee' })
  expect(h.livrer).toHaveBeenCalledWith(DOSSIER)
  expect(h.prevenir).not.toHaveBeenCalled()
  expect(await ouvrirMonDossier(initial, form({ courriel: 'toi@exemple.fr' }))).toEqual({
    statut: 'envoye',
  })
})

test('la description du bien se valide puis s ecrit avec les droits de l agence', async () => {
  const ecrit: unknown[] = []
  const filtres: unknown[] = []
  const chaine = {
    eq: (...x: unknown[]) => (filtres.push(x), chaine),
    select: () => chaine,
    maybeSingle: async () => ({ data: { id: LOGEMENT }, error: null }),
  }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    supabase: { from: () => ({ update: (v: unknown) => (ecrit.push(v), chaine) }) },
  })
  const initial = { statut: 'inactif' } as const
  expect(
    await decrireLeLogement(
      initial,
      form({
        logement: LOGEMENT,
        ville: ' Lyon 7e ',
        surface: '42',
        pieces: '2',
        meuble: 'non',
        disponible: '2026-12-01',
      }),
    ),
  ).toEqual({ statut: 'enregistre' })
  expect(ecrit).toEqual([
    { ville: 'Lyon 7e', surface_m2: 42, pieces: 2, meuble: false, disponible_le: '2026-12-01' },
  ])
  expect(filtres).toEqual([['id', LOGEMENT]])

  expect(await decrireLeLogement(initial, form({ logement: LOGEMENT }))).toEqual({
    statut: 'enregistre',
  })
  expect(ecrit[1]).toEqual({
    ville: null,
    surface_m2: null,
    pieces: null,
    meuble: null,
    disponible_le: null,
  })

  const e = candidature.description.erreurs
  for (const [champs, message] of [
    [{ surface: '3' }, e.surface],
    [{ surface: '42,5' }, e.surface],
    [{ pieces: '0' }, e.pieces],
    [{ ville: 'x'.repeat(81) }, e.ville],
    [{ disponible: '01/12/2026' }, e.date],
  ] as const)
    expect(await decrireLeLogement(initial, form({ logement: LOGEMENT, ...champs }))).toEqual({
      statut: 'erreur',
      message,
    })
  expect(ecrit).toHaveLength(2)
})

test('le message aux candidats porte le bien et le lien, sans tutoyer', () => {
  const lien = `https://cloison.fr/candidater/${CODE}`
  const message = candidature.agence.message('T2 Gerland', lien)
  expect(message).toContain('« T2 Gerland »')
  expect(message).toContain(lien)
  expect(codeDeCandidature(lien)).toBe(CODE)
  expect(message).not.toMatch(/\b(tu|ton|ta|tes)\b/i)
})

test('la marque d origine d un lien se lit, et aucune autre', () => {
  expect(lireOrigineCandidature('fiche')).toBe('fiche')
  for (const valeur of ['', 'FICHE', 'fiche ', 'qr', 'domaine', undefined, null, ['fiche'], 1])
    expect(lireOrigineCandidature(valeur), String(valeur)).toBeNull()

  const lien = `https://cloison.fr/candidater/${CODE}`
  expect(origineDeCandidature(`${lien}?via=fiche`)).toBe('fiche')
  expect(origineDeCandidature(`  ${lien.toUpperCase()}/?UTM=x&VIA=FICHE#haut `)).toBe('fiche')
  expect(origineDeCandidature(`https://cloison.fr/en/candidater/${CODE}?via=fiche`)).toBe('fiche')
  for (const saisie of [
    CODE,
    lien,
    `${lien}?via=autre`,
    `${lien}?via=`,
    `${lien}?autre=fiche`,
    // La marque ne se lit que dans la requete d'un lien de candidature.
    `${lien}#via=fiche`,
    `https://cloison.fr/autre/${CODE}?via=fiche`,
    `${CODE}?via=fiche`,
    '',
  ])
    expect(origineDeCandidature(saisie), saisie).toBeNull()
})

test('l adresse d un lien se compose dans les deux langues, avec ou sans marque', () => {
  const site = 'https://cloison.fr'
  expect(adresseCandidature(site, CODE)).toBe(`${site}/candidater/${CODE}`)
  expect(adresseCandidature(site, CODE, { langue: 'fr', origine: null })).toBe(
    `${site}/candidater/${CODE}`,
  )
  expect(adresseCandidature(site, CODE, { langue: 'en' })).toBe(`${site}/en/candidater/${CODE}`)
  expect(adresseCandidature(site, CODE, { origine: 'fiche' })).toBe(
    `${site}/candidater/${CODE}?via=fiche`,
  )
  // Ce qui est compose se relit : le code, et l'origine quand elle y est.
  for (const langue of ['fr', 'en'] as const)
    for (const origine of ['fiche', null] as const) {
      const adresse = adresseCandidature(site, CODE, { langue, origine })
      expect(codeDeCandidature(adresse)).toBe(CODE)
      expect(origineDeCandidature(adresse)).toBe(origine)
    }
})

test('un lien colle depuis un QR code dit son origine a la base, sans rien changer d autre', async () => {
  const initial = { statut: 'inactif' } as const
  expect(
    await candidaterAuLogement(
      initial,
      form({ dossier: DOSSIER, code: `https://x.fr/candidater/${CODE}?via=fiche`, accord: 'on' }),
    ),
  ).toEqual({ statut: 'transmis', agence: 'Agence Fictive' })
  expect(h.rpc).toHaveBeenCalledExactlyOnceWith('candidater_au_logement', {
    le_code: CODE,
    l_origine: 'fiche',
  })
  expect(h.prevenir).toHaveBeenCalledExactlyOnceWith({ rpc: h.rpc }, DOSSIER, null)

  // Une marque inconnue n'est pas transmise : l'appel est celui d'avant.
  h.rpc.mockClear()
  await candidaterAuLogement(
    initial,
    form({ dossier: DOSSIER, code: `https://x.fr/candidater/${CODE}?via=affiche`, accord: 'on' }),
  )
  expect(h.rpc).toHaveBeenCalledExactlyOnceWith('candidater_au_logement', { le_code: CODE })
})

test('un dossier ouvert depuis un QR code transmet l origine avec le code', async () => {
  const initial = { statut: 'inactif' } as const
  expect(
    await ouvrirMonDossier(
      initial,
      form({ courriel: 'toi@exemple.fr', candidature: CODE, accord: 'on', origine: 'fiche' }),
    ),
  ).toEqual({ statut: 'envoye', candidature: 'rattachee' })
  expect(h.rpc).toHaveBeenCalledWith('candidater_dossier_neuf', {
    le_dossier: DOSSIER,
    le_code: CODE,
    l_origine: 'fiche',
  })

  // Le champ cache est une saisie comme une autre : une valeur inconnue ne part pas.
  for (const origine of ['FICHE', 'domaine', "fiche'; drop table dossiers; --", '']) {
    h.rpc.mockClear()
    await ouvrirMonDossier(
      initial,
      form({ courriel: 'toi@exemple.fr', candidature: CODE, accord: 'on', origine }),
    )
    expect(h.rpc, origine).toHaveBeenCalledWith('candidater_dossier_neuf', {
      le_dossier: DOSSIER,
      le_code: CODE,
    })
  }

  // Sans candidature, l'origine seule ne declenche aucun rattachement.
  h.rpc.mockClear()
  await ouvrirMonDossier(initial, form({ courriel: 'toi@exemple.fr', origine: 'fiche' }))
  expect(h.rpc.mock.calls.map((a) => a[0])).not.toContain('candidater_dossier_neuf')
})

test('une base d avant la migration 0110 recoit l appel sans origine, une seule fois de plus', async () => {
  const initial = { statut: 'inactif' } as const
  const inconnue = {
    data: null,
    error: { code: 'PGRST202', message: 'Could not find the function' },
  }
  const appels: unknown[][] = []
  h.rpc.mockImplementation(async (...a: unknown[]) => {
    appels.push(a)
    const arguments_ = a[1] as Record<string, unknown> | undefined
    if (arguments_ && 'l_origine' in arguments_) return inconnue
    return { data: 'Agence Fictive', error: null }
  })
  expect(
    await candidaterAuLogement(
      initial,
      form({ dossier: DOSSIER, code: `https://x.fr/candidater/${CODE}?via=fiche`, accord: 'on' }),
    ),
  ).toEqual({ statut: 'transmis', agence: 'Agence Fictive' })
  expect(appels).toEqual([
    ['candidater_au_logement', { le_code: CODE, l_origine: 'fiche' }],
    ['candidater_au_logement', { le_code: CODE }],
  ])

  appels.length = 0
  expect(
    await ouvrirMonDossier(
      initial,
      form({ courriel: 'toi@exemple.fr', candidature: CODE, accord: 'on', origine: 'fiche' }),
    ),
  ).toEqual({ statut: 'envoye', candidature: 'rattachee' })
  expect(appels.filter((a) => a[0] === 'candidater_dossier_neuf')).toEqual([
    ['candidater_dossier_neuf', { le_dossier: DOSSIER, le_code: CODE, l_origine: 'fiche' }],
    ['candidater_dossier_neuf', { le_dossier: DOSSIER, le_code: CODE }],
  ])
})

test('un refus de la base n est jamais rejoue sans l origine', async () => {
  const rpc = vi.fn()
  const appel = {
    fonction: 'candidater_dossier_neuf',
    arguments: { le_dossier: DOSSIER, le_code: CODE },
  } as const
  // Le refus du rattachement lui-meme, une panne, un delai : la reponse est rendue telle quelle.
  for (const error of [
    { code: '42501', message: 'Candidature indisponible.' },
    { code: 'PGRST301', message: 'JWT expired' },
    { code: '57014', message: 'canceling statement due to statement timeout' },
    { message: 'fetch failed' },
  ]) {
    rpc.mockReset()
    rpc.mockResolvedValue({ data: null, error })
    expect(await appelerCandidature({ rpc }, appel, 'fiche')).toEqual({ data: null, error })
    expect(rpc).toHaveBeenCalledExactlyOnceWith('candidater_dossier_neuf', {
      le_dossier: DOSSIER,
      le_code: CODE,
      l_origine: 'fiche',
    })
  }
  // Sans origine, un seul appel, meme si la base dit ne pas connaitre la fonction.
  rpc.mockReset()
  rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
  expect((await appelerCandidature({ rpc }, appel, null)).error).toEqual({ code: 'PGRST202' })
  expect(rpc).toHaveBeenCalledExactlyOnceWith('candidater_dossier_neuf', {
    le_dossier: DOSSIER,
    le_code: CODE,
  })
  // Et si l'appel sans origine echoue a son tour, c'est son erreur qui remonte.
  rpc.mockReset()
  rpc
    .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
    .mockResolvedValueOnce({ data: null, error: { code: '42501' } })
  expect((await appelerCandidature({ rpc }, appel, 'fiche')).error).toEqual({ code: '42501' })
  expect(rpc).toHaveBeenCalledTimes(2)
})
