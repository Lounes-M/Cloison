import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ contexte: vi.fn(), langue: vi.fn() }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: h.langue }))

import { GET } from '@/app/(agence)/espace/exports/cautionnements/route'
import type { Cautionnement, LigneRegistre } from '@/lib/agences/cautionnements'
import {
  csvCautionnements,
  ExportTropGrand,
  TAILLE_EXPORT_MAX,
} from '@/lib/agences/export-cautionnements'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { cautionnements as en } from '@/lib/content/en/cautionnements'
import { cautionnements as fr } from '@/lib/content/cautionnements'

// L'export du registre des cautionnements (0111) : le seul CSV de l'espace
// qui porte des noms. Ce qu'il contient, ce qu'il neutralise, et qui l'obtient.
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const maintenant = new Date('2026-12-16T10:00:00.000Z')

function cautionnement(o: Partial<Cautionnement> = {}): Cautionnement {
  return {
    id: id(1),
    modele: 'cloison-cautionnement-2026-11',
    environnement: 'production',
    archiveLe: '2026-12-15T14:00:00+01:00',
    conserverJusquAu: '2036-12-15T13:00:00+00:00',
    lisible: true,
    garant: 'Dominique Martin',
    registre: {
      source: 'modele',
      locataire: 'Alex Fictif',
      logement: '3 allée des Modèles, 75011 Paris',
      solidaire: true,
      couvre: 'loyer_charges',
      plafond_cents: 1200050,
      jusqu_au: '2029-08-31',
    },
    bien: 'T2 Gerland',
    logementId: null,
    duree: 'determinee',
    jusquAu: '2029-08-31',
    selon: 'acte',
    finLe: '2029-08-31',
    motif: 'echeance',
    etat: 'en_cours',
    evenements: [],
    colocationId: null,
    renouvelle: null,
    renouvelePar: null,
    dossierRenouvellement: null,
    ...o,
  }
}
// `Response.text()` retire la marque d'ordre des octets : elle est facultative ici.
const cellules = (csv: string) =>
  csv
    .replace(/^\ufeff/, '')
    .trimEnd()
    .split('\r\n')
    .map((l) => l.slice(1, -1).split('";"'))

test('une ligne par acte, sous les vingt-deux colonnes du registre', () => {
  const csv = csvCautionnements([cautionnement()], 'fr', maintenant)
  expect(csv.startsWith('﻿"Référence acte";"Locataire";"Logement";"Garant";')).toBe(true)
  expect(csv.endsWith('\r\n')).toBe(true)
  const [entete, ligne] = cellules(csv)
  expect(entete).toEqual([...fr.export.colonnes])
  expect(entete).toHaveLength(22)
  expect(ligne).toEqual([
    id(1),
    'Alex Fictif',
    '3 allée des Modèles, 75011 Paris',
    'Dominique Martin',
    'Caution solidaire',
    'loyers et charges',
    '12000,50',
    'Déterminée',
    '2029-08-31',
    'En cours',
    '2029-08-31',
    'Échéance de l’engagement',
    '',
    '',
    '',
    '',
    '',
    '2026-12-15T13:00:00.000Z',
    '2036-12-15T13:00:00.000Z',
    'Acte rédigé par Cloison',
    'production',
    '2026-12-16T10:00:00.000Z',
  ])
})

test('le plafond s ecrit en euros avec ses deux decimales, ou reste vide', () => {
  const plafond = (cents: number | null) =>
    cellules(
      csvCautionnements(
        [cautionnement({ registre: { ...cautionnement().registre!, plafond_cents: cents } })],
        'fr',
        maintenant,
      ),
    )[1]![6]
  expect(plafond(1200005)).toBe('12000,05')
  expect(plafond(90000)).toBe('900,00')
  expect(plafond(7)).toBe('0,07')
  expect(plafond(null)).toBe('')
})

test('les evenements notes par l agence ont chacun leurs colonnes', () => {
  const [, ligne] = cellules(
    csvCautionnements(
      [
        cautionnement({
          duree: 'indeterminee',
          jusquAu: null,
          etat: 'termine',
          finLe: '2027-01-31',
          motif: 'fin_bail',
          evenements: [
            {
              id: id(7),
              nature: 'resiliation',
              effet_le: '2027-08-31',
              recu_le: '2027-01-10',
              saisi_le: '2027-01-11T09:00:00+00:00',
            },
            {
              id: id(8),
              nature: 'fin_bail',
              effet_le: '2027-01-31',
              recu_le: null,
              saisi_le: '2027-02-01T09:00:00+00:00',
            },
          ],
        }),
      ],
      'fr',
      maintenant,
    ),
  )
  expect(ligne!.slice(7, 15)).toEqual([
    'Indéterminée',
    '',
    'Terminé',
    '2027-01-31',
    'Fin du bail',
    '2027-01-10',
    '2027-08-31',
    '2027-01-31',
  ])
})

test('un acte d avant le registre, ou illisible, sort avec ce que la base sait', () => {
  const [, ancien, illisible] = cellules(
    csvCautionnements(
      [
        cautionnement({ registre: null, selon: 'dossier', etat: 'fin_proche' }),
        cautionnement({
          id: id(2),
          lisible: false,
          garant: null,
          registre: null,
          bien: null,
          duree: 'inconnue',
          jusquAu: null,
          selon: null,
          finLe: null,
          motif: null,
          environnement: 'sandbox',
        }),
      ],
      'fr',
      maintenant,
    ),
  )
  // Le libelle du bien tient lieu de logement quand l'acte ne le porte pas.
  expect(ancien!.slice(0, 10)).toEqual([
    id(1),
    '',
    'T2 Gerland',
    'Dominique Martin',
    '',
    '',
    '',
    'Déterminée',
    '2029-08-31',
    'Fin dans les 90 jours',
  ])
  expect(ancien![19]).toBe('')
  expect(illisible!.slice(0, 12)).toEqual([
    id(2),
    '',
    '',
    '',
    '',
    '',
    '',
    'Non enregistrée',
    '',
    'En cours',
    '',
    '',
  ])
  expect(illisible![20]).toBe('sandbox')
})

test('le depart d un colocataire a ses deux colonnes, et son motif de fin', () => {
  const evenement = (n: number, nature: 'conge' | 'remplacement', effet_le: string) => ({
    id: id(n),
    nature,
    effet_le,
    recu_le: null,
    saisi_le: '2027-02-01T09:00:00+00:00',
  })
  const lignes = cellules(
    csvCautionnements(
      [
        // Le conge seul : la fin est le maximum de la loi, six mois apres.
        cautionnement({
          etat: 'en_cours',
          finLe: '2027-09-30',
          motif: 'fin_solidarite',
          evenements: [evenement(7, 'conge', '2027-03-31')],
        }),
        cautionnement({
          id: id(2),
          etat: 'termine',
          finLe: '2027-04-02',
          motif: 'fin_solidarite',
          evenements: [
            evenement(8, 'conge', '2027-03-31'),
            evenement(9, 'remplacement', '2027-04-02'),
          ],
        }),
      ],
      'fr',
      maintenant,
    ),
  )
  expect(lignes[0]!.slice(12, 17)).toEqual([
    'Résiliation reçue le',
    'Résiliation à effet le',
    'Fin du bail le',
    'Congé du colocataire à effet le',
    'Nouveau colocataire au bail le',
  ])
  expect(lignes[1]!.slice(10, 17)).toEqual([
    '2027-09-30',
    'Fin de la solidarité du colocataire sortant',
    '',
    '',
    '',
    '2027-03-31',
    '',
  ])
  expect(lignes[2]!.slice(9, 17)).toEqual([
    'Terminé',
    '2027-04-02',
    'Fin de la solidarité du colocataire sortant',
    '',
    '',
    '',
    '2027-03-31',
    '2027-04-02',
  ])
  // Les colonnes d'avant ne bougent pas : un tableur deja branche lit les memes.
  expect(lignes[0]!.slice(0, 15)).toEqual(fr.export.colonnes.slice(0, 15))
  const anglais = cellules(csvCautionnements([cautionnement()], 'en', maintenant))[0]!
  expect(anglais.slice(15, 17)).toEqual([
    'Flatmate’s notice effective on',
    'New flatmate on the lease on',
  ])
})

test('un nom qui commence comme une formule devient du texte, un guillemet ne casse pas la ligne', () => {
  const csv = csvCautionnements(
    [
      cautionnement({
        garant: '=HYPERLINK("https://exemple.invalid";"clic")',
        registre: {
          source: 'saisie',
          locataire: '+33 6 00 00 00 00',
          logement: '@domicile; "Le Clos"\r\n-1',
          solidaire: false,
          couvre: 'loyer',
          plafond_cents: null,
          jusqu_au: null,
        },
      }),
    ],
    'fr',
    maintenant,
  )
  expect(csv.trimEnd().split('\r\n')).toHaveLength(2)
  expect(csv).toContain('"Texte : =HYPERLINK(""https://exemple.invalid"";""clic"")"')
  expect(csv).toContain('"Texte : +33 6 00 00 00 00"')
  expect(csv).toContain('"Texte : @domicile; ""Le Clos""  -1"')
  expect(csv).toContain('"Caution simple";"loyers";""')
  expect(csv).toContain('"Dossier et saisie de l’agence"')
})

test('en anglais, les colonnes et les libelles suivent la langue', () => {
  const [entete, ligne] = cellules(csvCautionnements([cautionnement()], 'en', maintenant))
  expect(entete).toEqual([...en.export.colonnes])
  expect(entete).toHaveLength(fr.export.colonnes.length)
  expect(ligne![4]).toBe(en.ligne.solidaire)
  expect(ligne![9]).toBe(en.etats.en_cours)
  // Les montants gardent la virgule : c'est le separateur decimal du fichier.
  expect(ligne![6]).toBe('12000,50')
})

test('memes lignes, meme instant : memes octets ; un registre vide n a que son en-tete', () => {
  const lignes = [cautionnement(), cautionnement({ id: id(2) })]
  expect(csvCautionnements(lignes, 'fr', maintenant)).toBe(
    csvCautionnements(lignes, 'fr', maintenant),
  )
  expect(cellules(csvCautionnements([], 'fr', maintenant))).toHaveLength(1)
})

test('au-dela de deux mebioctets, aucun fichier n est rendu', () => {
  const long = 'x'.repeat(400)
  const lignes = Array.from({ length: 1000 }, (_, i) =>
    cautionnement({
      id: id(i),
      garant: long.slice(0, 201),
      registre: { ...cautionnement().registre!, locataire: long.slice(0, 240), logement: long },
    }),
  )
  // Mille lignes aux champs les plus longs tiennent sous la limite.
  const csv = csvCautionnements(lignes, 'fr', maintenant)
  expect(new TextEncoder().encode(csv).byteLength).toBeLessThan(TAILLE_EXPORT_MAX)
  // Des champs hors gabarit, que le schema refuserait : le garde-fou reste.
  const enorme = lignes.map((l) => ({ ...l, bien: 'é'.repeat(900) }))
  expect(() => csvCautionnements(enorme, 'fr', maintenant)).not.toThrow()
  const demesure = lignes.map((l) => ({ ...l, garant: 'é'.repeat(1200) }))
  expect(() => csvCautionnements(demesure, 'fr', maintenant)).toThrow(ExportTropGrand)
})

// ---------------------------------------------------------------------------
// La route
// ---------------------------------------------------------------------------

const hex = (b: Buffer) => `\\x${b.toString('hex')}`
function ligneBase(n: number): LigneRegistre {
  const cle = randomBytes(32)
  const contexte = {
    version: 4,
    id: id(n),
    dossier: id(500),
    prenom: 'Dominique',
    nom: `Martin ${n}`,
    email: 'garant@example.invalid',
    telephone: '+33600000000',
    page: 1,
    x: 40,
    y: 40,
    validite: { bailleur: 'physique', couverture: 'aucune', locataire: 'autre' },
    declare_le: '2026-12-15T09:30:00.000Z',
    engagement: null,
    registre: cautionnement().registre,
  }
  return {
    id: id(n),
    modele: 'recette-v1',
    archive_le: '2026-12-15T13:00:00+00:00',
    conserver_jusqu_au: '2036-12-15T13:00:00+00:00',
    environnement: 'production',
    cle_scellee: hex(scellerMaitresse(cle)),
    contexte_chiffre: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
    duree: 'indeterminee',
    jusqu_au: null,
    fin_le: null,
    motif: null,
    etat: 'en_cours',
    logement_id: null,
    logement: null,
    colocation_id: null,
    renouvelle: null,
    renouvele_par: null,
    dossier_renouvellement: null,
    evenements: [],
  }
}

const rpc = vi.fn()
const session = (statut = 'verifiee') => ({
  etat: 'rattache',
  agence: { id: id(90), statut },
  utilisateurId: id(91),
  supabase: { rpc },
})
const appeler = (filtre?: string, signal = new AbortController().signal) =>
  GET(
    new Request(
      `https://cloison.test/espace/exports/cautionnements${filtre === undefined ? '' : `?filtre=${filtre}`}`,
      { signal },
    ),
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  h.langue.mockResolvedValue('fr')
  h.contexte.mockResolvedValue(session())
  rpc.mockImplementation(async () => ({ data: [ligneBase(1), ligneBase(2)], error: null }))
})
afterEach(() => {
  vi.unstubAllEnvs()
})

test('l agence verifiee recoit son registre, prive et non mis en cache', async () => {
  const reponse = await appeler('fin_proche')
  expect(reponse.status).toBe(200)
  expect(reponse.headers.get('content-type')).toBe('text/csv; charset=utf-8')
  expect(reponse.headers.get('content-disposition')).toBe(
    'attachment; filename="cloison-cautionnements.csv"',
  )
  expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  expect(reponse.headers.get('x-content-type-options')).toBe('nosniff')
  expect(reponse.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(reponse.headers.get('referrer-policy')).toBe('no-referrer')
  // Les octets du fichier commencent par la marque que les tableurs attendent.
  const octets = Buffer.from(await reponse.arrayBuffer())
  expect([...octets.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  const lignes = cellules(octets.toString('utf8'))
  expect(lignes).toHaveLength(3)
  expect(lignes[1]!.slice(0, 4)).toEqual([
    id(1),
    'Alex Fictif',
    '3 allée des Modèles, 75011 Paris',
    'Dominique Martin 1',
  ])
  // Les lignes viennent de la fonction qui les note au journal, sous la session de l'agence.
  expect(rpc).toHaveBeenCalledExactlyOnceWith('exporter_cautionnements', {
    le_filtre: 'fin_proche',
    avant: null,
  })
})

test('sans filtre, tout le registre ; un filtre inconnu n existe pas', async () => {
  expect((await appeler()).status).toBe(200)
  expect(rpc.mock.calls[0]![1]).toEqual({ le_filtre: 'tous', avant: null })
  rpc.mockClear()
  for (const filtre of ['', 'autre', 'tous%00', 'EN_COURS']) {
    const reponse = await appeler(filtre)
    expect([filtre, reponse.status]).toEqual([filtre, 404])
    expect(reponse.headers.get('cache-control')).toBe('private, no-store')
  }
  expect(rpc).not.toHaveBeenCalled()
  expect(h.contexte).toHaveBeenCalledTimes(2)
})

test.each([
  ['une session anonyme', { etat: 'anonyme' }],
  ['un compte sans agence', { etat: 'non-rattache' }],
  ['une agence en decouverte', session('decouverte')],
])('%s n exporte rien et ne note rien', async (_, contexte) => {
  h.contexte.mockResolvedValue(contexte)
  const reponse = await appeler('tous')
  expect(reponse.status).toBe(403)
  expect(await reponse.text()).toBe('Export indisponible.')
  expect(rpc).not.toHaveBeenCalled()
})

test('une session qui change pendant la collecte ne recoit pas le fichier', async () => {
  for (const apres of [
    { etat: 'anonyme' },
    session('decouverte'),
    { ...session(), agence: { id: id(92), statut: 'verifiee' } },
    { ...session(), utilisateurId: id(93) },
  ]) {
    h.contexte.mockReset()
    h.contexte.mockResolvedValueOnce(session()).mockResolvedValueOnce(apres)
    const reponse = await appeler('tous')
    expect(reponse.status).toBe(403)
    expect(await reponse.text()).not.toContain('Martin')
  }
})

test('un registre de plus de mille lignes rend 413, une panne 503, sans fichier partiel', async () => {
  rpc.mockResolvedValue({ data: null, error: null })
  const tropGrand = await appeler('tous')
  expect(tropGrand.status).toBe(413)
  expect(await tropGrand.text()).toBe('Export indisponible.')
  rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'SECRET' } })
  const panne = await appeler('tous')
  expect(panne.status).toBe(503)
  expect(await panne.text()).not.toContain('SECRET')
  // Une base d'avant la 0111 : pas de fichier vide qui passerait pour un registre.
  rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
  expect((await appeler('tous')).status).toBe(503)
  // Une session a renouveler redirige : la route ne la suit pas, elle refuse.
  h.contexte.mockRejectedValue(new Error('NEXT_REDIRECT'))
  expect((await appeler('tous')).status).toBe(503)
})

test('une requete abandonnee ne lit pas la base', async () => {
  const reponse = await appeler('tous', AbortSignal.abort())
  expect(reponse.status).toBe(503)
  expect(rpc).not.toHaveBeenCalled()
})

test('une requete abandonnee pendant la collecte ne recoit pas le fichier', async () => {
  const controleur = new AbortController()
  rpc.mockImplementation(async () => {
    // La derniere page est rendue, puis le navigateur s'en va.
    controleur.abort()
    return { data: [ligneBase(1)], error: null }
  })
  const reponse = await appeler('tous', controleur.signal)
  expect(reponse.status).toBe(503)
  expect(await reponse.text()).not.toContain('Martin')
})

test('le fichier suit la langue de l espace', async () => {
  h.langue.mockResolvedValue('en')
  const lignes = cellules(await (await appeler('tous')).text())
  expect(lignes[0]).toEqual([...en.export.colonnes])
})
