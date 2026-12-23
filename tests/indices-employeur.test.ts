import { afterEach, describe, expect, test, vi } from 'vitest'

import { ANNUAIRE } from '@/lib/agences/controle-siren'
import { controlerEmployeur } from '@/lib/indices/employeur'
import { controleEmployeur } from '@/lib/indices/resultat'
import { cleSiretValide, siretSaisi } from '@/lib/indices/siret'

/**
 * Le controle d'un employeur sur l'annuaire des entreprises.
 *
 * Aucun appel reel : l'annuaire est une doublure. Ce qu'on verifie est ce que
 * l'agent lira. Une panne ne doit jamais devenir une erreur ni un verdict, un
 * resultat voisin ne doit jamais passer pour l'entreprise demandee, et un etat
 * que l'annuaire ne dit pas ne doit jamais se lire « cessee ».
 */

// Numeros d'essai, bien formes : leur cle est juste. Rien ne dit qu'aucune
// entreprise ne les porte, et peu importe : l'annuaire est une doublure.
const SIREN = '123456782'
const SIRET = '12345678200010'
const AUTRE_SIRET = '98765432400019'

const lieu = (surcharge: Record<string, unknown> = {}) => ({
  siret: SIRET,
  est_siege: false,
  etat_administratif: 'A',
  date_creation: '2015-09-14',
  date_fermeture: null,
  libelle_commune: 'VILLEURBANNE',
  code_postal: '69100',
  activite_principale: '25.62B',
  ...surcharge,
})

const unite = (surcharge: Record<string, unknown> = {}) => ({
  siren: SIREN,
  nom_complet: 'ATELIER FICTIF DU PARC',
  nom_raison_sociale: 'ATELIER FICTIF',
  etat_administratif: 'A',
  date_creation: '2011-04-01',
  date_fermeture: null,
  activite_principale: '25.62B',
  siege: lieu({
    siret: SIREN + '00028',
    est_siege: true,
    libelle_commune: 'LYON',
    code_postal: '69003',
  }),
  matching_etablissements: [lieu()],
  ...surcharge,
})

/** L'annuaire rend, dans l'ordre, une liste de resultats par appel. */
const annuaire = (...reponses: (unknown[] | Response | Error)[]) => {
  const appel = vi.fn()
  for (const reponse of reponses)
    if (reponse instanceof Error) appel.mockRejectedValueOnce(reponse)
    else
      appel.mockResolvedValueOnce(
        reponse instanceof Response ? reponse : new Response(JSON.stringify({ results: reponse })),
      )
  vi.stubGlobal('fetch', appel)
  return appel
}

const controler = async (siret = SIRET) => {
  const resultat = await controlerEmployeur(siret)
  // Tout ce qui est rendu doit passer le schema que le navigateur relit.
  expect(controleEmployeur.parse(resultat)).toEqual(resultat)
  return resultat
}

afterEach(() => vi.unstubAllGlobals())

describe('la saisie d un SIRET', () => {
  test('une saisie de plus de quarante caracteres n est pas examinee', () => {
    expect(siretSaisi(`${' '.repeat(26)}${SIRET}`)).toBe(SIRET)
    expect(siretSaisi(`${' '.repeat(27)}${SIRET}`)).toBeNull()
  })

  test.each([
    ['12345678200010', '12345678200010'],
    ['123 456 782 00010', '12345678200010'],
    ['123.456.782-00010', '12345678200010'],
    [' 123\u00a0456\u202f782 00010 ', '12345678200010'],
  ])('%j donne quatorze chiffres', (saisie, attendu) => {
    expect(siretSaisi(saisie)).toBe(attendu)
  })

  test.each([
    '1234567820001',
    '123456782000100',
    '1234567820001O',
    'FR12345678200010',
    '',
    '1'.repeat(41),
    undefined,
    null,
    12345678200010,
  ])('%j n est pas un SIRET', (saisie) => {
    expect(siretSaisi(saisie)).toBeNull()
  })
})

describe('la cle du SIRET', () => {
  test.each([SIRET, AUTRE_SIRET, '11122233700011', '35600000000048'])('%s est bien forme', (n) => {
    expect(cleSiretValide(n)).toBe(true)
  })

  test.each([
    // Un chiffre change : la cle des quatorze ne tombe plus juste.
    '12345678200011',
    '12345678300010',
    '12345678000012',
    // La cle des quatorze est juste, pas celle des neuf premiers : ce n'est pas un SIREN.
    '12345678900015',
    '1234567820001',
    '123456782000100',
    'ABCDEFGHIJKLMN',
    '',
  ])('%s ne l est pas', (n) => {
    expect(cleSiretValide(n)).toBe(false)
  })

  test('les etablissements de La Poste suivent leur propre regle', () => {
    // Somme des chiffres multiple de cinq, sans la cle habituelle.
    expect(cleSiretValide('35600000000001')).toBe(true)
    expect(cleSiretValide('35600000000002')).toBe(false)
    // La regle ne vaut que pour ce SIREN.
    expect(cleSiretValide('12345678200005')).toBe(false)
  })
})

describe('ce que l annuaire dit d un employeur', () => {
  test('l etablissement du numero saisi, dans l entreprise qui le porte', async () => {
    const appel = annuaire([unite()])
    expect(await controler()).toEqual({
      etat: 'trouve',
      denomination: 'ATELIER FICTIF DU PARC',
      enActivite: true,
      creeeLe: '2011-04-01',
      cesseeLe: null,
      activite: '25.62B',
      etablissement: {
        enActivite: true,
        creeLe: '2015-09-14',
        fermeLe: null,
        commune: 'VILLEURBANNE',
        codePostal: '69100',
        siege: false,
        activite: '25.62B',
      },
    })
    // Seul le numero part, vers l'annuaire, sans cle ni identite.
    expect(appel).toHaveBeenCalledOnce()
    const [adresse, options] = appel.mock.calls[0]!
    expect(adresse).toBe(`${ANNUAIRE}?q=${SIRET}&page=1&per_page=5`)
    expect(options.headers).toEqual({ accept: 'application/json' })
    expect(options.method).toBeUndefined()
    expect(options.body).toBeUndefined()
    expect(options.cache).toBe('no-store')
    // L'appel est borne dans le temps : l'annuaire ne retient pas l'agent.
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(options.signal.aborted).toBe(false)
  })

  test('le siege, quand le numero saisi est le sien', async () => {
    annuaire([unite({ matching_etablissements: [] })])
    expect(await controler(SIREN + '00028')).toMatchObject({
      etat: 'trouve',
      etablissement: { siege: true, commune: 'LYON', codePostal: '69003' },
    })
  })

  test('le siege reste le siege, que l annuaire le dise par sa place ou par son champ', async () => {
    // Rendu a la place du siege, sans le champ qui le dit.
    annuaire([
      unite({
        siege: lieu({ siret: SIREN + '00028', est_siege: undefined }),
        matching_etablissements: [],
      }),
    ])
    expect(await controler(SIREN + '00028')).toMatchObject({ etablissement: { siege: true } })
    // Rendu parmi les etablissements seulement, avec son champ.
    annuaire([unite({ siege: null, matching_etablissements: [lieu({ est_siege: true })] })])
    expect(await controler()).toMatchObject({ etablissement: { siege: true } })
  })

  test('une entreprise cessee et un etablissement ferme se lisent avec leur date', async () => {
    annuaire([
      unite({
        etat_administratif: 'C',
        date_fermeture: '2024-06-30',
        matching_etablissements: [lieu({ etat_administratif: 'F', date_fermeture: '2023-01-31' })],
      }),
    ])
    expect(await controler()).toMatchObject({
      enActivite: false,
      cesseeLe: '2024-06-30',
      etablissement: { enActivite: false, fermeLe: '2023-01-31' },
    })
  })

  test('un etat que l annuaire ne dit pas reste inconnu, jamais « cessee »', async () => {
    annuaire([
      unite({
        etat_administratif: undefined,
        matching_etablissements: [lieu({ etat_administratif: 'X' })],
      }),
    ])
    expect(await controler()).toMatchObject({
      enActivite: null,
      etablissement: { enActivite: null },
    })
  })

  test('sans l etablissement, l entreprise est cherchee par son SIREN', async () => {
    const appel = annuaire([], [unite({ matching_etablissements: [] })])
    expect(await controler()).toMatchObject({
      etat: 'trouve',
      denomination: 'ATELIER FICTIF DU PARC',
      etablissement: null,
    })
    expect(appel.mock.calls.map(([adresse]) => adresse)).toEqual([
      `${ANNUAIRE}?q=${SIRET}&page=1&per_page=5`,
      `${ANNUAIRE}?q=${SIREN}&page=1&per_page=5`,
    ])
  })

  test('l entreprise est connue, pas l etablissement : il n est pas invente', async () => {
    annuaire([unite({ matching_etablissements: [lieu({ siret: SIREN + '00036' })] })])
    expect(await controler()).toMatchObject({ etat: 'trouve', etablissement: null })
  })

  test('un resultat voisin ne passe jamais pour l entreprise demandee', async () => {
    const voisine = unite({ siren: '987654324', nom_complet: 'HOMONYME FICTIF' })
    const appel = annuaire([voisine], [voisine])
    expect(await controler()).toEqual({ etat: 'introuvable' })
    expect(appel).toHaveBeenCalledTimes(2)
  })

  test('aucune entreprise a ce numero', async () => {
    annuaire([], [])
    expect(await controler()).toEqual({ etat: 'introuvable' })
  })

  test('ce qui ne se lit pas est tu, pas devine', async () => {
    annuaire([
      unite({
        nom_complet: '   ',
        date_creation: '01/04/2011',
        date_fermeture: 20240630,
        activite_principale: null,
        matching_etablissements: [
          lieu({
            date_creation: '2015-9-14',
            libelle_commune: '',
            code_postal: '6910',
            activite_principale: 12,
            est_siege: 'oui',
          }),
        ],
      }),
    ])
    expect(await controler()).toEqual({
      etat: 'trouve',
      // Le nom complet manque : la raison sociale le remplace.
      denomination: 'ATELIER FICTIF',
      enActivite: true,
      creeeLe: null,
      cesseeLe: null,
      activite: null,
      etablissement: {
        enActivite: true,
        creeLe: null,
        fermeLe: null,
        commune: null,
        codePostal: null,
        siege: false,
        activite: null,
      },
    })
  })

  test('un nom vient de l annuaire : il sort sur une ligne, borne, sans marque invisible', async () => {
    annuaire([
      unite({
        nom_complet: `  ATELIER\u0000\nFICTIF\u202E ${'X'.repeat(300)}`,
        nom_raison_sociale: null,
      }),
    ])
    const resultat = await controler()
    if (resultat.etat !== 'trouve') throw new Error('entreprise attendue')
    expect(resultat.denomination).toHaveLength(200)
    expect(resultat.denomination.startsWith('ATELIER FICTIF XXX')).toBe(true)
    annuaire([unite({ nom_complet: null, nom_raison_sociale: undefined })])
    expect(await controler()).toMatchObject({ denomination: '(sans nom)' })
  })

  test('la coupe d un nom ne laisse pas la moitie d un caractere', async () => {
    // Le deux centieme element tombe au milieu d'un caractere ecrit sur deux unites.
    annuaire([unite({ nom_complet: `${'X'.repeat(199)}\u{1F3ED}SUITE` })])
    expect(await controler()).toMatchObject({ denomination: 'X'.repeat(199) })
    // Entier, il est garde.
    annuaire([unite({ nom_complet: `${'X'.repeat(198)}\u{1F3ED}SUITE` })])
    expect(await controler()).toMatchObject({ denomination: `${'X'.repeat(198)}\u{1F3ED}` })
  })

  test.each(['2011-02-31', '2011-04-31', '2011-13-01', '2011-00-10', '0000-00-00', '0011-04-01'])(
    'une date qui n existe pas (%s) est tue',
    async (date) => {
      annuaire([
        unite({
          date_creation: date,
          date_fermeture: date,
          matching_etablissements: [lieu({ date_creation: date, date_fermeture: date })],
        }),
      ])
      expect(await controler()).toMatchObject({
        creeeLe: null,
        cesseeLe: null,
        etablissement: { creeLe: null, fermeLe: null },
      })
    },
  )

  test('un 29 fevrier d annee bissextile est un jour comme un autre', async () => {
    annuaire([unite({ date_creation: '2012-02-29', date_fermeture: '1900-01-01' })])
    expect(await controler()).toMatchObject({ creeeLe: '2012-02-29', cesseeLe: '1900-01-01' })
  })

  test('des resultats qui ne sont pas des objets ne cassent rien', async () => {
    annuaire([
      null,
      'texte',
      12,
      [unite()],
      unite({ siege: 'LYON', matching_etablissements: 'aucun' }),
    ])
    expect(await controler()).toMatchObject({ etat: 'trouve', etablissement: null })
  })
})

describe('une panne de l annuaire', () => {
  test.each([
    ['une erreur HTTP', () => new Response('{}', { status: 500 })],
    ['un quota depasse', () => new Response('{}', { status: 429 })],
    // Le statut l'emporte sur le corps : une erreur qui porte des resultats reste une erreur.
    [
      'une erreur HTTP qui porte une entreprise',
      () => new Response(JSON.stringify({ results: [unite()] }), { status: 500 }),
    ],
    [
      'un quota depasse qui porte une liste vide',
      () => new Response(JSON.stringify({ results: [] }), { status: 429 }),
    ],
    ['une reponse qui n est pas du JSON', () => new Response('<html>')],
    ['une reponse sans resultats', () => new Response(JSON.stringify({ erreur: 'x' }))],
    [
      'des resultats qui ne sont pas une liste',
      () => new Response(JSON.stringify({ results: {} })),
    ],
    ['une reponse nulle', () => new Response('null')],
    ['un reseau coupe', () => new Error('reseau coupe')],
  ])('%s donne « indisponible », jamais une erreur ni « introuvable »', async (_nom, panne) => {
    // La meme panne aux deux recherches : aucune ne doit passer pour une liste vide.
    annuaire(panne(), panne())
    expect(await controler()).toEqual({ etat: 'indisponible' })
  })

  test('passe quatre secondes sans reponse, l annuaire est dit indisponible', async () => {
    // La borne commune aux appels sortants est de dix secondes : c'est trop
    // pour un agent qui attend. Celle de l'annuaire est tenue ici par une
    // horloge de l'essai, sans attendre quatre vraies secondes.
    const horloge = new AbortController()
    const origine = AbortSignal.timeout.bind(AbortSignal)
    const borne = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((delai) => (delai === 4000 ? horloge.signal : origine(delai)))
    try {
      const appel = vi.fn(
        (_adresse: string, options: RequestInit) =>
          new Promise<Response>((_, rejeter) => {
            options.signal!.addEventListener('abort', () => rejeter(options.signal!.reason))
          }),
      )
      vi.stubGlobal('fetch', appel)
      const attente = controler()
      await vi.waitFor(() => expect(appel).toHaveBeenCalledOnce())
      expect(borne).toHaveBeenCalledWith(4000)
      expect(appel.mock.calls[0]![1].signal!.aborted).toBe(false)
      horloge.abort(new DOMException('delai depasse', 'TimeoutError'))
      expect(await attente).toEqual({ etat: 'indisponible' })
      // Une recherche qui n'a pas abouti n'en lance pas une seconde.
      expect(appel).toHaveBeenCalledOnce()
    } finally {
      borne.mockRestore()
    }
  })

  test('une panne a la seconde recherche ne devient pas « introuvable »', async () => {
    annuaire([], new Response('{}', { status: 503 }))
    expect(await controler()).toEqual({ etat: 'indisponible' })
  })

  test('un numero dont la cle est fausse ne part jamais vers l annuaire', async () => {
    const appel = annuaire([unite()])
    expect(await controler('12345678200011')).toEqual({ etat: 'indisponible' })
    expect(await controler('pas un numero')).toEqual({ etat: 'indisponible' })
    expect(appel).not.toHaveBeenCalled()
  })
})
