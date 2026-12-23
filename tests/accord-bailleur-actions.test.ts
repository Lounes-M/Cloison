import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'

// L'accord du bailleur par lien (migration 0117), cote application : ce que
// l'agence envoie et relit, la porte ou le lien arrive, et les deux gestes du
// bailleur. La base est eprouvee dans `accord-bailleur-sql.test.ts`.
const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  rpcAgence: vi.fn(),
  rpcServeur: vi.fn(),
  serveur: vi.fn(),
  ecrire: vi.fn(),
  revalider: vi.fn(),
  cookies: new Map<string, string>(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/courriels/accord-bailleur', () => ({ ecrireAuBailleur: h.ecrire }))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nom: string) => (h.cookies.has(nom) ? { value: h.cookies.get(nom) } : undefined),
  }),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import { GET as porte } from '@/app/(porteur)/bailleur/lien/[jeton]/route'
import { lireAccordsBailleur, rubriqueBailleurVisible } from '@/lib/agences/accords-bailleur'
import { envoyerLienBailleur, retirerLienBailleur } from '@/lib/agences/action-accord-bailleur'
import { accordDeLaPage, lireAccordBailleur } from '@/lib/bailleur/accord'
import { afficherSyntheseBailleur, repondreAuDossier } from '@/lib/bailleur/action-accord'
import { accordBailleur as fr } from '@/lib/content/accord-bailleur'
import type { SupabaseClient } from '@supabase/supabase-js'

const DOSSIER = '11111111-1111-4111-8111-111111111111'
const ACCORD = '22222222-2222-4222-8222-222222222222'
const AUTRE = '33333333-3333-4333-8333-333333333333'
const JETON = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U_-'
const EMPREINTE = createHash('sha256').update(JETON).digest('hex')
const VUE = 'c'.repeat(64)
const t = fr.agence
const b = fr.bailleur

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
const reservation = {
  issue: 'reserve',
  id: ACCORD,
  expire_le: '2026-12-30T11:30:00+00:00',
  reference: 'CL-7K2M',
  agence: 'Agence des Lilas',
  logement: 'T2 rue des Lilas',
}
const synthese = {
  reference: 'CL-7K2M',
  statut: 'complet',
  demonstration: false,
  locataire: 'Camille Martin',
  loyer_cents: 95000,
  logement: 'T2 rue des Lilas',
  agence: 'Agence des Lilas',
  seuil: 3,
  engagement: {
    garant: 'Dominique Martin',
    couvre: 'loyer_charges',
    plafond_cents: 3420000,
    jusqu_au: '2029-12-31',
    solidaire: true,
    mention_le: '2026-12-20T09:00:00+00:00',
    ratio: 3.42,
    calcule_le: '2026-12-20T09:00:00+00:00',
  },
  groupe: null,
  pieces: [],
  acte: null,
}
const porteLue = {
  id: ACCORD,
  langue: 'fr',
  expire_le: new Date(Date.now() + 3 * 86400000).toISOString(),
  reference: 'CL-7K2M',
  agence: 'Agence des Lilas',
  logement: 'T2 rue des Lilas',
  consultable: false,
  epuise: false,
  discussion_le: null,
  accepte_le: null,
  synthese: null,
  empreinte: null,
}
const affichee = { ...porteLue, consultable: true, synthese, empreinte: VUE }

let erreur: MockInstance<typeof console.error>

beforeEach(() => {
  h.cookies.clear()
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    email: 'agent@agence-lilas.fr',
    utilisateurId: AUTRE,
    agence: {
      id: AUTRE,
      nom: 'Agence des Lilas',
      domaine: 'agence-lilas.fr',
      adresseIndependante: null,
      statut: 'verifiee',
    },
    supabase: { rpc: h.rpcAgence },
  })
  h.serveur.mockResolvedValue({ rpc: h.rpcServeur })
  h.rpcAgence.mockResolvedValue({ data: reservation, error: null })
  h.ecrire.mockResolvedValue('envoye')
  erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

describe("l'agence envoie un lien", () => {
  const envoyer = (v: Record<string, string> = {}) =>
    envoyerLienBailleur(
      { statut: 'inactif' },
      form({ dossier: DOSSIER, adresse: 'proprietaire@exemple.fr', langue: 'fr', ...v }),
    )

  test('le lien part : la base reserve sous l identite du collaborateur, le serveur emet', async () => {
    expect(await envoyer({ adresse: '  Proprietaire@Exemple.FR ' })).toEqual({
      statut: 'envoye',
      adresse: 'proprietaire@exemple.fr',
    })
    expect(h.rpcAgence).toHaveBeenCalledTimes(1)
    expect(h.rpcAgence).toHaveBeenCalledWith('demander_accord_bailleur', {
      le_dossier: DOSSIER,
      la_langue: 'fr',
    })
    expect(h.ecrire).toHaveBeenCalledTimes(1)
    const [client, lien] = h.ecrire.mock.calls[0]!
    // Le lien s'emet avec le client du serveur, jamais avec celui du collaborateur.
    expect(client).toEqual({ rpc: h.rpcServeur })
    expect(lien).toEqual({
      accord: ACCORD,
      adresse: 'proprietaire@exemple.fr',
      langue: 'fr',
      agence: 'Agence des Lilas',
      logement: 'T2 rue des Lilas',
      reference: 'CL-7K2M',
      expireLe: reservation.expire_le,
      repondreA: 'agent@agence-lilas.fr',
    })
    expect(h.revalider).toHaveBeenCalledWith(`/espace/dossiers/${DOSSIER}`)
  })

  test('la langue du message est celle que le collaborateur choisit pour le bailleur', async () => {
    await envoyer({ langue: 'en' })
    expect(h.rpcAgence).toHaveBeenCalledWith('demander_accord_bailleur', {
      le_dossier: DOSSIER,
      la_langue: 'en',
    })
    expect(h.ecrire.mock.calls[0]![1].langue).toBe('en')
  })

  test('ce que l action rend ne contient ni lien ni jeton', async () => {
    const rendu = await envoyer()
    expect(Object.keys(rendu).sort()).toEqual(['adresse', 'statut'])
    expect(JSON.stringify(rendu)).not.toMatch(/bailleur\/lien|[A-Za-z0-9_-]{43}/)
  })

  test.each([
    ['un dossier mal forme', { dossier: 'pas-un-identifiant' }],
    ['une langue inconnue', { langue: 'de' }],
    ['une langue absente', { langue: '' }],
  ])('%s : rien ne part, et la base n est pas appelee', async (_cas, v) => {
    expect(await envoyer(v)).toMatchObject({
      statut: 'erreur',
      message: t.erreurs.echec,
      valeur: 'proprietaire@exemple.fr',
    })
    expect(h.contexte).not.toHaveBeenCalled()
    expect(h.rpcAgence).not.toHaveBeenCalled()
    expect(h.ecrire).not.toHaveBeenCalled()
  })

  test.each(['', 'proprietaire', 'a@b', 'jean dupont@exemple.fr'])(
    'une adresse qui n en est pas une (« %s ») se rattache au champ, qui garde la saisie',
    async (adresse) => {
      expect(await envoyer({ adresse })).toEqual({
        statut: 'erreur',
        message: t.erreurs.adresse,
        champ: 'adresse',
        valeur: adresse,
        langue: 'fr',
      })
      expect(h.rpcAgence).not.toHaveBeenCalled()
    },
  )

  test('un refus rend la langue choisie avec la saisie, et jamais une langue inconnue', async () => {
    h.ecrire.mockResolvedValue('adresse')
    expect(await envoyer({ langue: 'en' })).toMatchObject({ statut: 'erreur', langue: 'en' })
    expect(await envoyer({ langue: 'de' })).not.toHaveProperty('langue')
  })

  test('une saisie demesuree n est rendue qu en partie', async () => {
    const rendu = await envoyer({ adresse: 'x'.repeat(5000) })
    expect(rendu).toMatchObject({ statut: 'erreur', champ: 'adresse' })
    expect((rendu as { valeur: string }).valeur).toHaveLength(300)
  })

  test('sans session rattachee, rien ne part', async () => {
    h.contexte.mockResolvedValue({ etat: 'anonyme' })
    expect(await envoyer()).toMatchObject({ statut: 'erreur', message: 'Session expirée.' })
    expect(h.rpcAgence).not.toHaveBeenCalled()
  })

  test('une adresse de l agence est refusee avant toute reservation', async () => {
    for (const adresse of ['agent@agence-lilas.fr', 'Direction@AGENCE-LILAS.fr'])
      expect(await envoyer({ adresse })).toMatchObject({
        statut: 'erreur',
        message: t.erreurs.interdite,
        champ: 'adresse',
      })
    expect(h.rpcAgence).not.toHaveBeenCalled()
    // Un sous-domaine, ou un domaine qui finit pareil, n'est pas celui de l'agence.
    expect(await envoyer({ adresse: 'jean@mail.agence-lilas.fr' })).toMatchObject({
      statut: 'envoye',
    })
    expect(await envoyer({ adresse: 'jean@autre-agence-lilas.fr' })).toMatchObject({
      statut: 'envoye',
    })
  })

  test('une agence independante ne s exclut que par sa propre adresse', async () => {
    h.contexte.mockResolvedValue({
      etat: 'rattache',
      email: 'cabinet.durand@gmail.com',
      agence: {
        id: AUTRE,
        nom: 'Cabinet Durand',
        domaine: 'gmail.com',
        adresseIndependante: 'cabinet.durand@gmail.com',
        statut: 'verifiee',
      },
      supabase: { rpc: h.rpcAgence },
    })
    expect(await envoyer({ adresse: 'Cabinet.Durand@gmail.com' })).toMatchObject({
      statut: 'erreur',
      message: t.erreurs.interdite,
    })
    expect(h.rpcAgence).not.toHaveBeenCalled()
    // Son fournisseur est celui de milliers de bailleurs.
    expect(await envoyer({ adresse: 'proprietaire@gmail.com' })).toEqual({
      statut: 'envoye',
      adresse: 'proprietaire@gmail.com',
    })
  })

  test('sans adresse de reponse a promettre au bailleur, rien ne part', async () => {
    h.contexte.mockResolvedValue({
      etat: 'rattache',
      email: null,
      agence: { domaine: 'agence-lilas.fr', adresseIndependante: null },
      supabase: { rpc: h.rpcAgence },
    })
    expect(await envoyer()).toMatchObject({ statut: 'erreur', message: t.erreurs.echec })
    expect(h.rpcAgence).not.toHaveBeenCalled()
  })

  test('un refus de la base se dit, sans rien emettre', async () => {
    h.rpcAgence.mockResolvedValue({ data: { issue: 'refus' }, error: null })
    expect(await envoyer()).toEqual({
      statut: 'erreur',
      message: t.erreurs.refus,
      valeur: 'proprietaire@exemple.fr',
      langue: 'fr',
    })
    expect(h.ecrire).not.toHaveBeenCalled()
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test.each(['ouverts', 'dossier', 'agence'] as const)(
    'un plafond atteint (%s) se dit avec sa raison',
    async (motif) => {
      h.rpcAgence.mockResolvedValue({ data: { issue: 'plafond', motif }, error: null })
      const rendu = await envoyer()
      expect(rendu).toMatchObject({ statut: 'erreur', message: t.erreurs.plafonds[motif] })
      expect(t.erreurs.plafonds[motif]).toBeTruthy()
      expect(h.ecrire).not.toHaveBeenCalled()
    },
  )

  test.each([
    ['une erreur', { data: null, error: { message: 'boom' } }],
    [
      'une erreur, meme accompagnee d une reservation',
      { data: reservation, error: { message: 'boom' } },
    ],
    ['une reponse vide', { data: null, error: null }],
    ['une issue inconnue', { data: { issue: 'envoye' }, error: null }],
    ['un plafond sans raison connue', { data: { issue: 'plafond', motif: 'lune' }, error: null }],
    ['une reservation sans identifiant', { data: { ...reservation, id: 'x' }, error: null }],
    ['une reservation qui en dit trop', { data: { ...reservation, jeton: JETON }, error: null }],
  ])('%s de la base vaut echec, sans rien emettre', async (_cas, reponse) => {
    h.rpcAgence.mockResolvedValue(reponse)
    expect(await envoyer()).toMatchObject({ statut: 'erreur', message: t.erreurs.echec })
    expect(h.ecrire).not.toHaveBeenCalled()
    expect(erreur).toHaveBeenCalledWith('[agence] reservation du lien bailleur impossible')
  })

  test('la base refuse l adresse du locataire ou du garant : le champ le dit', async () => {
    h.ecrire.mockResolvedValue('adresse')
    expect(await envoyer()).toEqual({
      statut: 'erreur',
      message: t.erreurs.interdite,
      champ: 'adresse',
      valeur: 'proprietaire@exemple.fr',
      langue: 'fr',
    })
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test.each(['echec', 'absente'] as const)(
    'une emission qui n aboutit pas (%s) ne pretend pas que le lien est parti',
    async (issue) => {
      h.ecrire.mockResolvedValue(issue)
      expect(await envoyer()).toMatchObject({ statut: 'erreur', message: t.erreurs.echec })
      expect(h.revalider).not.toHaveBeenCalled()
    },
  )
})

describe("l'agence retire un lien", () => {
  const retirer = (v: Record<string, string> = {}) =>
    retirerLienBailleur({ statut: 'inactif' }, form({ dossier: DOSSIER, accord: ACCORD, ...v }))

  test('le retrait passe par la base, sous l identite du collaborateur', async () => {
    h.rpcAgence.mockResolvedValue({ data: true, error: null })
    expect(await retirer()).toEqual({ statut: 'retire' })
    expect(h.rpcAgence).toHaveBeenCalledWith('retirer_accord_bailleur', { l_accord: ACCORD })
    expect(h.revalider).toHaveBeenCalledWith(`/espace/dossiers/${DOSSIER}`)
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test.each<Record<string, string>>([{ dossier: 'x' }, { accord: 'x' }, { accord: '' }])(
    'un identifiant mal forme ne va pas jusqu a la base : %o',
    async (v) => {
      expect(await retirer(v)).toEqual({ statut: 'erreur', message: t.erreurs.retrait })
      expect(h.rpcAgence).not.toHaveBeenCalled()
    },
  )

  test('sans session rattachee, rien n est retire', async () => {
    h.contexte.mockResolvedValue({ etat: 'anonyme' })
    expect(await retirer()).toEqual({ statut: 'erreur', message: 'Session expirée.' })
    expect(h.rpcAgence).not.toHaveBeenCalled()
  })

  test('un refus de la base ne pretend pas que le lien est retire', async () => {
    h.rpcAgence.mockResolvedValue({ data: false, error: null })
    expect(await retirer()).toEqual({ statut: 'erreur', message: t.erreurs.retrait })
    expect(erreur).not.toHaveBeenCalled()
    h.rpcAgence.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await retirer()).toEqual({ statut: 'erreur', message: t.erreurs.retrait })
    expect(erreur).toHaveBeenCalledWith('[agence] retrait du lien bailleur refuse')
    expect(h.revalider).not.toHaveBeenCalled()
  })
})

describe("ce que l'agence relit", () => {
  const db = { rpc: h.rpcAgence } as unknown as SupabaseClient
  const lien = {
    id: ACCORD,
    destinataire: 'p***@exemple.fr',
    langue: 'fr',
    par: 'agent@agence-lilas.fr',
    envoye_le: '2026-12-23T10:00:00+00:00',
    expire_le: '2026-12-30T10:00:00+00:00',
    etat: 'ouvert',
    ouvert_le: null,
    ouvertures: 0,
    discussion_le: null,
    accepte_le: null,
    a_jour: null,
    retire_le: null,
  }

  test('les liens d un dossier, tels que la base les rend', async () => {
    h.rpcAgence.mockResolvedValue({ data: { envoi: 'ouvert', liens: [lien] }, error: null })
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({
      panne: false,
      accords: { envoi: 'ouvert', liens: [lien] },
    })
    expect(h.rpcAgence).toHaveBeenCalledWith('accords_bailleur_du_dossier', {
      le_dossier: DOSSIER,
    })
  })

  test('un dossier que la base ne montre pas n est pas une panne', async () => {
    h.rpcAgence.mockResolvedValue({ data: null, error: null })
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({ panne: false, accords: null })
    expect(erreur).not.toHaveBeenCalled()
  })

  test('une base qui ne connait pas encore la fonction se tait', async () => {
    h.rpcAgence.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'x' } })
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({ panne: true, accords: null })
    expect(erreur).not.toHaveBeenCalled()
  })

  test('une panne se dit, sans rien de ce que la base a repondu', async () => {
    h.rpcAgence.mockResolvedValue({ data: null, error: { code: '57014', message: 'secret' } })
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({ panne: true, accords: null })
    expect(erreur).toHaveBeenCalledWith('[agence] liens du bailleur illisibles')
    h.rpcAgence.mockRejectedValue(new Error('reseau'))
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({ panne: true, accords: null })
    expect(erreur.mock.calls.every((c) => c.length === 1)).toBe(true)
  })

  test.each([
    ['une liste nue', [lien]],
    ['un envoi inconnu', { envoi: 'peut-etre', liens: [] }],
    ['un etat inconnu', { envoi: 'ouvert', liens: [{ ...lien, etat: 'perdu' }] }],
    ['une adresse entiere en plus', { envoi: 'ouvert', liens: [{ ...lien, adresse: 'x@y.fr' }] }],
    ['un jeton en plus', { envoi: 'ouvert', liens: [{ ...lien, empreinte_jeton: EMPREINTE }] }],
    ['plus de liens que le plafond', { envoi: 'ferme', liens: Array(11).fill(lien) }],
    ['une cle en trop a cote des liens', { envoi: 'ouvert', liens: [], adresses: ['x@y.fr'] }],
    ['plus d affichages que le plafond', { envoi: 'ouvert', liens: [{ ...lien, ouvertures: 51 }] }],
    ['un compteur negatif', { envoi: 'ouvert', liens: [{ ...lien, ouvertures: -1 }] }],
    [
      'un compteur qui n est pas entier',
      { envoi: 'ouvert', liens: [{ ...lien, ouvertures: 1.5 }] },
    ],
  ])('une reponse inattendue (%s) est ecartee plutot qu affichee', async (_cas, data) => {
    h.rpcAgence.mockResolvedValue({ data, error: null })
    expect(await lireAccordsBailleur(db, DOSSIER)).toEqual({ panne: true, accords: null })
    expect(erreur).toHaveBeenCalledWith('[agence] liens du bailleur inattendus')
  })

  test('la rubrique se montre la ou un lien peut partir, et partout ou il en est parti un', () => {
    const avec = { envoi: 'ferme' as const, liens: [lien as never] }
    for (const statut of ['complet', 'garant_insuffisant', 'transmis'])
      expect(rubriqueBailleurVisible(statut, true, null), statut).toBe(true)
    for (const statut of ['ouvert', 'depot_en_cours', 'signe', 'refuse', 'clos', ''])
      expect(rubriqueBailleurVisible(statut, true, null), statut).toBe(false)
    // Une agence qui n'est pas verifiee n'envoie rien.
    expect(rubriqueBailleurVisible('complet', false, null)).toBe(false)
    expect(rubriqueBailleurVisible('complet', false, { envoi: 'ferme', liens: [] })).toBe(false)
    // Un dossier signe garde la trace de l'accord qui l'a precede.
    expect(rubriqueBailleurVisible('signe', true, avec)).toBe(true)
    expect(rubriqueBailleurVisible('refuse', false, avec)).toBe(true)
  })
})

describe('la lecture du lien par le serveur', () => {
  test('la base ne recoit que l empreinte du jeton', async () => {
    h.rpcServeur.mockResolvedValue({ data: porteLue, error: null })
    expect(await lireAccordBailleur(JETON)).toEqual({ etat: 'lu', accord: porteLue })
    expect(h.rpcServeur).toHaveBeenCalledTimes(1)
    expect(h.rpcServeur).toHaveBeenCalledWith('lire_accord_bailleur', { l_empreinte: EMPREINTE })
    expect(JSON.stringify(h.rpcServeur.mock.calls)).not.toContain(JETON)
  })

  test.each([undefined, null, '', 'court', `${JETON}x`, JETON.replace('_', '/'), 42, [JETON]])(
    'ce qui n a pas la forme d un jeton ne va pas jusqu a la base : %o',
    async (jeton) => {
      expect(await lireAccordBailleur(jeton)).toEqual({ etat: 'absent' })
      expect(h.serveur).not.toHaveBeenCalled()
    },
  )

  test('un lien que la base ne rend pas est absent, sans raison', async () => {
    h.rpcServeur.mockResolvedValue({ data: null, error: null })
    expect(await lireAccordBailleur(JETON)).toEqual({ etat: 'absent' })
    expect(erreur).not.toHaveBeenCalled()
  })

  test('une panne n est pas un lien mort', async () => {
    h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'secret' } })
    expect(await lireAccordBailleur(JETON)).toEqual({ etat: 'panne' })
    h.serveur.mockRejectedValue(new Error('signature impossible'))
    expect(await lireAccordBailleur(JETON)).toEqual({ etat: 'panne' })
    expect(erreur).toHaveBeenCalledWith('[bailleur] lecture du lien impossible')
    expect(erreur.mock.calls.every((c) => c.length === 1)).toBe(true)
  })

  test('la synthese affichee est rendue avec son empreinte', async () => {
    h.rpcServeur.mockResolvedValue({ data: affichee, error: null })
    const lecture = await lireAccordBailleur(JETON)
    expect(lecture).toEqual({ etat: 'lu', accord: affichee })
  })

  test.each([
    ['une cle en trop', { ...porteLue, adresse: 'proprietaire@exemple.fr' }],
    ['un revenu dans la synthese', { ...affichee, synthese: { ...synthese, revenu_cents: 3 } }],
    [
      'un revenu dans l engagement',
      {
        ...affichee,
        synthese: { ...synthese, engagement: { ...synthese.engagement, revenu_cents: 3 } },
      },
    ],
    [
      'un revenu dans le groupe',
      {
        ...affichee,
        synthese: { ...synthese, groupe: { reference: 'CL-8N3P', ratio: 5, revenu_cents: 3 } },
      },
    ],
    [
      'un chemin de fichier dans une piece',
      {
        ...affichee,
        synthese: {
          ...synthese,
          pieces: [
            {
              type: 'bulletin_paie',
              documents: 3,
              depose_le: '2026-12-20T09:00:00+00:00',
              examen: null,
              examine_le: null,
              chemin: 'dossier/piece',
            },
          ],
        },
      },
    ],
    ['une synthese sans empreinte', { ...affichee, empreinte: null }],
    ['une empreinte sans synthese', { ...porteLue, empreinte: VUE }],
    ['une synthese hors de l affichage', { ...affichee, consultable: false }],
    ['un affichage sans synthese', { ...porteLue, consultable: true }],
    ['une empreinte mal formee', { ...affichee, empreinte: 'abc' }],
    ['une langue inconnue', { ...porteLue, langue: 'de' }],
    ['un identifiant mal forme', { ...porteLue, id: 'x' }],
  ])('une reponse inattendue (%s) vaut panne : rien n est affiche', async (_cas, data) => {
    h.rpcServeur.mockResolvedValue({ data, error: null })
    expect(await lireAccordBailleur(JETON)).toEqual({ etat: 'panne' })
  })
})

describe('le lien de la page', () => {
  beforeEach(() => h.rpcServeur.mockResolvedValue({ data: porteLue, error: null }))

  test('le cookie de la page porte le jeton, et la base repond pour ce lien', async () => {
    h.cookies.set('cloison_bailleur', JETON)
    expect(await accordDeLaPage(ACCORD)).toEqual({ etat: 'lu', accord: porteLue })
  })

  test('sans cookie, ou avec un cookie qui n est pas un jeton, la base n est pas appelee', async () => {
    expect(await accordDeLaPage(ACCORD)).toEqual({ etat: 'absent' })
    h.cookies.set('cloison_bailleur', 'autre-chose')
    expect(await accordDeLaPage(ACCORD)).toEqual({ etat: 'absent' })
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test('un identifiant de page mal forme ne lit rien', async () => {
    h.cookies.set('cloison_bailleur', JETON)
    expect(await accordDeLaPage('pas-un-identifiant')).toEqual({ etat: 'absent' })
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test('le jeton d un autre lien ne lit rien sur cette page', async () => {
    h.cookies.set('cloison_bailleur', JETON)
    expect(await accordDeLaPage(AUTRE)).toEqual({ etat: 'absent' })
  })

  test('aucun autre cookie ne fait office de lien', async () => {
    h.cookies.set('cloison_capacite', JETON)
    h.cookies.set('cloison_acte', JETON)
    expect(await accordDeLaPage(ACCORD)).toEqual({ etat: 'absent' })
  })

  test('une panne reste une panne', async () => {
    h.cookies.set('cloison_bailleur', JETON)
    h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'x' } })
    expect(await accordDeLaPage(ACCORD)).toEqual({ etat: 'panne' })
  })
})

describe('la porte ou le lien arrive', () => {
  const ouvrir = (jeton = JETON, origine = 'https://cloison.example.invalid') =>
    porte(new NextRequest(`${origine}/bailleur/lien/${jeton}`), {
      params: Promise.resolve({ jeton }),
    })
  const cookie = (reponse: Response, nom: string) =>
    reponse.headers.getSetCookie().find((c) => c.startsWith(`${nom}=`))

  test('un lien valable pose son cookie et quitte l adresse du jeton', async () => {
    h.rpcServeur.mockResolvedValue({ data: porteLue, error: null })
    const reponse = await ouvrir()
    expect(reponse.status).toBe(307)
    expect(reponse.headers.get('location')).toBe(
      `https://cloison.example.invalid/bailleur/${ACCORD}`,
    )
    expect(reponse.headers.get('location')).not.toContain(JETON)
    const pose = cookie(reponse, 'cloison_bailleur')!
    expect(pose).toContain(`cloison_bailleur=${JETON}`)
    expect(pose).toContain(`Path=/bailleur/${ACCORD}`)
    expect(pose).toMatch(/HttpOnly/i)
    expect(pose).toMatch(/Secure/i)
    expect(pose).toMatch(/SameSite=lax/i)
    // Trois jours restants : le cookie ne vit pas plus longtemps que le lien.
    const duree = Number(/Max-Age=(\d+)/.exec(pose)![1])
    expect(duree).toBeGreaterThan(3 * 86400 - 60)
    expect(duree).toBeLessThanOrEqual(3 * 86400)
  })

  test('la porte ne montre rien et n inscrit rien : elle lit, c est tout', async () => {
    h.rpcServeur.mockResolvedValue({ data: porteLue, error: null })
    await ouvrir()
    expect(h.rpcServeur.mock.calls.map((c) => c[0])).toEqual(['lire_accord_bailleur'])
  })

  test('la langue choisie par l agence suit le bailleur', async () => {
    h.rpcServeur.mockResolvedValue({ data: { ...porteLue, langue: 'en' }, error: null })
    const reponse = await ouvrir()
    expect(cookie(reponse, 'cloison_langue')).toContain('cloison_langue=en')
  })

  test('en local, sans https, le cookie revient quand meme', async () => {
    h.rpcServeur.mockResolvedValue({ data: porteLue, error: null })
    const reponse = await ouvrir(JETON, 'http://localhost:3000')
    expect(cookie(reponse, 'cloison_bailleur')).not.toMatch(/Secure/i)
    expect(reponse.headers.get('location')).toBe(`http://localhost:3000/bailleur/${ACCORD}`)
  })

  test('un lien d un autre temps ne garde pas un cookie de sept jours', async () => {
    h.rpcServeur.mockResolvedValue({
      data: { ...porteLue, expire_le: new Date(Date.now() + 90_000).toISOString() },
      error: null,
    })
    const duree = Number(/Max-Age=(\d+)/.exec(cookie(await ouvrir(), 'cloison_bailleur')!)![1])
    expect(duree).toBeGreaterThan(60)
    expect(duree).toBeLessThanOrEqual(90)
  })

  test('un lien refuse renvoie a la page qui le dit, sans cookie ni raison', async () => {
    h.rpcServeur.mockResolvedValue({ data: null, error: null })
    const reponse = await ouvrir()
    expect(reponse.headers.get('location')).toBe('https://cloison.example.invalid/bailleur')
    expect(reponse.headers.getSetCookie()).toEqual([])
  })

  test('un jeton mal forme n interroge pas la base', async () => {
    const reponse = await ouvrir('pas-un-jeton')
    expect(reponse.headers.get('location')).toBe('https://cloison.example.invalid/bailleur')
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test('une panne ne dit pas que le lien est mort', async () => {
    h.rpcServeur.mockResolvedValue({ data: null, error: { message: 'x' } })
    const reponse = await ouvrir()
    expect(reponse.headers.get('location')).toBe(
      'https://cloison.example.invalid/bailleur?etat=indisponible',
    )
    expect(reponse.headers.getSetCookie()).toEqual([])
  })
})

describe('le bailleur affiche la synthese', () => {
  const afficher = (v: Record<string, string> = {}) =>
    afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord: ACCORD, ...v }))

  beforeEach(() => h.cookies.set('cloison_bailleur', JETON))

  test('le geste va a la base sur l empreinte du jeton, et la page se relit', async () => {
    h.rpcServeur.mockResolvedValue({ data: true, error: null })
    expect(await afficher()).toEqual({ statut: 'inactif' })
    expect(h.rpcServeur).toHaveBeenCalledWith('ouvrir_accord_bailleur', { l_empreinte: EMPREINTE })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${ACCORD}`)
  })

  test('un lien trop ouvert, ou ferme entre-temps : la page relit et le dit elle-meme', async () => {
    h.rpcServeur.mockResolvedValue({ data: false, error: null })
    expect(await afficher()).toEqual({ statut: 'inactif' })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${ACCORD}`)
  })

  test('sans cookie, ou avec un identifiant mal forme, retour a la page du lien refuse', async () => {
    await expect(afficher({ accord: 'x' })).rejects.toThrow('REDIRECTION:/bailleur')
    h.cookies.clear()
    await expect(afficher()).rejects.toThrow('REDIRECTION:/bailleur')
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test.each(['autre-chose', `${JETON}x`, JETON.slice(1), ''])(
    'un cookie qui n est pas un jeton (%s) n interroge pas la base',
    async (cookie) => {
      h.cookies.set('cloison_bailleur', cookie)
      await expect(afficher()).rejects.toThrow(/^REDIRECTION:\/bailleur$/)
      expect(h.serveur).not.toHaveBeenCalled()
      expect(h.revalider).not.toHaveBeenCalled()
    },
  )

  test.each([
    ['une erreur', { data: null, error: { message: 'x' } }],
    ['une reponse qui n est pas un oui ou un non', { data: 'oui', error: null }],
    ['une reponse vide', { data: null, error: null }],
  ])('%s de la base se dit, et rien n est rafraichi', async (_cas, reponse) => {
    h.rpcServeur.mockResolvedValue(reponse)
    expect(await afficher()).toEqual({ statut: 'erreur', message: b.porte.echec })
    expect(h.revalider).not.toHaveBeenCalled()
    expect(erreur).toHaveBeenCalledWith('[bailleur] affichage de la synthese impossible')
  })

  test('une panne du serveur ne leve pas', async () => {
    h.serveur.mockRejectedValue(new Error('reseau'))
    expect(await afficher()).toEqual({ statut: 'erreur', message: b.porte.echec })
  })
})

describe('le bailleur repond', () => {
  const repondre = (v: Record<string, string> = {}, sans: string[] = []) => {
    const champs: Record<string, string> = {
      accord: ACCORD,
      empreinte: VUE,
      reponse: 'accepte',
      lu: 'on',
      ...v,
    }
    for (const nom of sans) delete champs[nom]
    return repondreAuDossier({ statut: 'inactif' }, form(champs))
  }
  const echec = { statut: 'erreur', message: b.reponse.erreurs.echec }

  beforeEach(() => {
    h.cookies.set('cloison_bailleur', JETON)
    h.rpcServeur.mockResolvedValue({ data: 'accepte', error: null })
  })

  test('un accord va a la base avec l empreinte de ce qui etait affiche', async () => {
    expect(await repondre()).toEqual({ statut: 'inactif' })
    expect(h.rpcServeur).toHaveBeenCalledTimes(1)
    expect(h.rpcServeur).toHaveBeenCalledWith('repondre_accord_bailleur', {
      l_empreinte: EMPREINTE,
      la_reponse: 'accepte',
      l_empreinte_vue: VUE,
    })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${ACCORD}`)
  })

  test('une demande d en parler part sans case a cocher', async () => {
    h.rpcServeur.mockResolvedValue({ data: 'discussion', error: null })
    expect(await repondre({ reponse: 'discussion' }, ['lu'])).toEqual({ statut: 'inactif' })
    expect(h.rpcServeur.mock.calls[0]![1].la_reponse).toBe('discussion')
  })

  test('un accord sans la case « j ai lu » ne part pas, et l erreur vise la case', async () => {
    expect(await repondre({}, ['lu'])).toEqual({
      statut: 'erreur',
      message: b.reponse.erreurs.lu,
      champ: 'lu',
    })
    expect(await repondre({ lu: 'off' })).toMatchObject({ champ: 'lu' })
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test.each([
    ['un refus', { reponse: 'refuse' }],
    ['une reponse libre', { reponse: 'il ne me plait pas' }],
    ['aucune reponse', { reponse: '' }],
    ['une empreinte mal formee', { empreinte: 'abc' }],
    ['une empreinte en majuscules', { empreinte: 'C'.repeat(64) }],
    ['aucune empreinte', { empreinte: '' }],
  ])('%s ne va pas jusqu a la base', async (_cas, v) => {
    expect(await repondre(v)).toEqual(echec)
    expect(h.serveur).not.toHaveBeenCalled()
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('sans cookie, ou avec un identifiant mal forme, retour a la page du lien refuse', async () => {
    await expect(repondre({ accord: 'x' })).rejects.toThrow('REDIRECTION:/bailleur')
    h.cookies.clear()
    await expect(repondre()).rejects.toThrow('REDIRECTION:/bailleur')
    expect(h.serveur).not.toHaveBeenCalled()
  })

  test.each(['autre-chose', `${JETON}x`, JETON.slice(1), ''])(
    'un cookie qui n est pas un jeton (%s) n interroge pas la base',
    async (cookie) => {
      h.cookies.set('cloison_bailleur', cookie)
      await expect(repondre()).rejects.toThrow(/^REDIRECTION:\/bailleur$/)
      expect(h.serveur).not.toHaveBeenCalled()
      expect(h.revalider).not.toHaveBeenCalled()
    },
  )

  test('un lien ferme entre l affichage et la reponse renvoie a la page qui le dit', async () => {
    h.rpcServeur.mockResolvedValue({ data: 'absent', error: null })
    await expect(repondre()).rejects.toThrow(/^REDIRECTION:\/bailleur$/)
    expect(h.revalider).not.toHaveBeenCalled()
  })

  test('les trente minutes passees, la page redemande le geste et le dit', async () => {
    h.rpcServeur.mockResolvedValue({ data: 'relire', error: null })
    await expect(repondre()).rejects.toThrow(`REDIRECTION:/bailleur/${ACCORD}?etat=relire`)
  })

  test('un dossier qui a change : la page se relit, et la reponse n est pas prise', async () => {
    h.rpcServeur.mockResolvedValue({ data: 'change', error: null })
    expect(await repondre()).toEqual({ statut: 'erreur', message: b.reponse.erreurs.change })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${ACCORD}`)
  })

  test('une reponse deja donnee ne produit pas d erreur : la page affiche celle qui vaut', async () => {
    h.rpcServeur.mockResolvedValue({ data: 'deja', error: null })
    expect(await repondre()).toEqual({ statut: 'inactif' })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${ACCORD}`)
  })

  test.each([
    ['un refus de la base', { data: 'refus', error: null }],
    ['une issue inconnue', { data: 'peut-etre', error: null }],
    ['une reponse vide', { data: null, error: null }],
    ['une erreur', { data: 'accepte', error: { message: 'x' } }],
  ])('%s ne pretend pas que la reponse est enregistree', async (_cas, reponse) => {
    h.rpcServeur.mockResolvedValue(reponse)
    expect(await repondre()).toEqual(echec)
    expect(h.revalider).not.toHaveBeenCalled()
    expect(erreur).toHaveBeenCalledWith('[bailleur] reponse non enregistree')
  })

  test('une panne du serveur ne leve pas', async () => {
    h.serveur.mockRejectedValue(new Error('reseau'))
    expect(await repondre()).toEqual(echec)
  })
})
