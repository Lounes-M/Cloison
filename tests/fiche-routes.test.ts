import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ contexte: vi.fn(), langue: vi.fn() }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: h.langue }))

import * as routeFiche from '@/app/(agence)/espace/logements/[id]/fiche/route'
import * as routeQr from '@/app/(agence)/espace/logements/[id]/qr/route'
import { candidature as fr } from '@/lib/content/candidature'
import { candidature as en } from '@/lib/content/en/candidature'
import { site } from '@/lib/site'
import { codesLus, lecteurZxing, pixelsDuPdf, pixelsDuPng, type Lire } from './qr-outils'

/**
 * Les deux routes qui rendent le QR code d'un logement : la fiche de visite
 * en PDF et l'image du code. Ce qu'elles rendent, a qui, et sous quels
 * en-tetes.
 */

const ID = '22222222-2222-4222-8222-222222222222'
const CODE = '0123456789abcdef'.repeat(2)
const LIGNE = {
  libelle: 'T2 Gerland',
  loyer_cents: 78000,
  archive: false,
  code_candidature: CODE,
  ville: 'Lyon 7e',
  surface_m2: 42,
  pieces: 2,
  meuble: false,
  disponible_le: null,
}
const PRIVE = {
  'cache-control': 'private, no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
}
let lire: Lire
let lectures: unknown[]

/** Une session d'agence dont la base rend cette ligne, ou cette erreur. */
function session(
  reponse: { data: unknown; error: unknown } = { data: LIGNE, error: null },
  statut: 'decouverte' | 'verifiee' | 'suspendue' = 'verifiee',
) {
  const chaine = {
    select: () => chaine,
    eq: (colonne: string, valeur: string) => (lectures.push([colonne, valeur]), chaine),
    maybeSingle: async () => reponse,
  }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { nom: 'Logis Lyon', statut },
    supabase: { from: (table: string) => (lectures.push(table), chaine) },
  })
}
const appeler = (route: typeof routeFiche | typeof routeQr, chemin: string, id = ID) =>
  route.GET(new Request(`http://localhost/espace/logements/${id}/${chemin}`), {
    params: Promise.resolve({ id }),
  })
const enTetes = (r: Response) =>
  Object.fromEntries(Object.keys(PRIVE).map((cle) => [cle, r.headers.get(cle)]))
async function texteDuPdf(pdf: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const chargement = pdfjs.getDocument({ data: new Uint8Array(pdf) })
  const page = await (await chargement.promise).getPage(1)
  const texte = (await page.getTextContent()).items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
  await chargement.destroy()
  return texte
}

beforeAll(async () => {
  lire = await lecteurZxing()
})
beforeEach(() => {
  vi.resetAllMocks()
  lectures = []
  h.langue.mockResolvedValue('fr')
  session()
})

test('les deux routes sont dynamiques et tournent sous Node', () => {
  for (const route of [routeFiche, routeQr]) {
    expect(route.runtime).toBe('nodejs')
    expect(route.dynamic).toBe('force-dynamic')
  }
})

describe('la fiche de visite', () => {
  test('un PDF a telecharger, jamais mis en cache, dont le code porte le lien marque', async () => {
    const r = await appeler(routeFiche, 'fiche')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="fiche-visite-t2-gerland.pdf"',
    )
    expect(enTetes(r)).toEqual(PRIVE)
    const pdf = new Uint8Array(await r.arrayBuffer())
    expect(Buffer.from(pdf.subarray(0, 5)).toString('latin1')).toBe('%PDF-')
    expect(await codesLus(lire, await pixelsDuPdf(pdf, 2))).toEqual([
      { texte: `${site.url}/candidater/${CODE}?via=fiche`, niveau: 'Q', erreur: '' },
    ])
    const texte = await texteDuPdf(pdf)
    // Le nom de l'agence vient de la session, pas de la requete.
    expect(texte).toContain('Proposé par Logis Lyon')
    expect(texte).toContain('T2 Gerland')
    expect(texte).toContain('Non meublé')
    expect(texte).toContain('780 €')
    // Une seule lecture, celle du logement demande, avec les droits de la session.
    expect(lectures).toEqual(['logements', ['id', ID]])
  })

  test('la langue demandee l emporte sur celle de l espace, si elle existe', async () => {
    const anglaise = await appeler(routeFiche, 'fiche?langue=en')
    expect(anglaise.headers.get('content-disposition')).toBe(
      'attachment; filename="viewing-sheet-t2-gerland.pdf"',
    )
    const pdf = new Uint8Array(await anglaise.arrayBuffer())
    expect(await texteDuPdf(pdf)).toContain('Offered by Logis Lyon')
    expect(await codesLus(lire, await pixelsDuPdf(pdf, 2))).toEqual([
      { texte: `${site.url}/en/candidater/${CODE}?via=fiche`, niveau: 'Q', erreur: '' },
    ])
    // Une langue nommee ne lit pas le cookie de l'espace.
    expect(h.langue).not.toHaveBeenCalled()

    h.langue.mockResolvedValue('en')
    const francaise = await appeler(routeFiche, 'fiche?langue=fr')
    expect(francaise.headers.get('content-disposition')).toContain('fiche-visite-')

    // Sans langue, ou avec une langue inconnue : celle de l'espace.
    for (const chemin of ['fiche', 'fiche?langue=de', 'fiche?langue=']) {
      const r = await appeler(routeFiche, chemin)
      expect(r.status).toBe(200)
      expect(r.headers.get('content-disposition'), chemin).toContain('viewing-sheet-')
    }
  })
})

describe('l image du code', () => {
  test('un PNG a telecharger, dont le code est celui de la page du logement', async () => {
    const r = await appeler(routeQr, 'qr')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('image/png')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="qr-candidature-t2-gerland.png"',
    )
    expect(enTetes(r)).toEqual(PRIVE)
    const png = new Uint8Array(await r.arrayBuffer())
    expect(await codesLus(lire, await pixelsDuPng(png))).toEqual([
      { texte: `${site.url}/candidater/${CODE}?via=fiche`, niveau: 'Q', erreur: '' },
    ])
    expect(lectures).toEqual(['logements', ['id', ID]])
  })

  test('dans un espace en anglais, le fichier change de nom, pas le code', async () => {
    h.langue.mockResolvedValue('en')
    const r = await appeler(routeQr, 'qr')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="application-qr-t2-gerland.png"',
    )
    expect(await codesLus(lire, await pixelsDuPng(new Uint8Array(await r.arrayBuffer())))).toEqual([
      { texte: `${site.url}/candidater/${CODE}?via=fiche`, niveau: 'Q', erreur: '' },
    ])
  })
})

describe.each([
  ['la fiche', routeFiche, 'fiche'],
  ['l image', routeQr, 'qr'],
] as const)('les refus de %s', (_nom, route, chemin) => {
  /** Un refus : un texte court, sans fichier, et jamais mis en cache non plus. */
  async function refus(r: Response, statut: number, message: string = fr.agence.qr.indisponible) {
    expect(r.status).toBe(statut)
    expect(r.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(r.headers.get('content-disposition')).toBeNull()
    expect(enTetes(r)).toEqual(PRIVE)
    expect(await r.text()).toBe(message)
  }

  test('un identifiant mal forme ne lit ni la session ni la base', async () => {
    for (const id of [
      'pas-un-id',
      'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      `${ID}0`,
      '../../etc/passwd',
    ])
      await refus(await appeler(route, chemin, id), 404)
    expect(h.contexte).not.toHaveBeenCalled()
    expect(lectures).toEqual([])
  })

  test('sans agence rattachee, rien ne se lit', async () => {
    for (const contexte of [{ etat: 'anonyme' }, { etat: 'non-rattache', email: 'a@exemple.fr' }]) {
      h.contexte.mockResolvedValue(contexte)
      await refus(await appeler(route, chemin), 403)
    }
    expect(lectures).toEqual([])
  })

  test('une agence non verifiee n a ni fiche ni code : son lien ne repond a personne', async () => {
    for (const statut of ['decouverte', 'suspendue'] as const) {
      session({ data: LIGNE, error: null }, statut)
      await refus(await appeler(route, chemin), 404)
    }
    expect(lectures).toEqual([])
  })

  test('un logement inconnu, archive ou sans lien ouvert repond de la meme facon', async () => {
    for (const data of [
      // Ce que la base rend pour le logement d'une autre agence : rien.
      null,
      { ...LIGNE, archive: true },
      { ...LIGNE, code_candidature: null },
    ]) {
      session({ data, error: null })
      await refus(await appeler(route, chemin), 404)
    }
  })

  test('une lecture en panne, inattendue, ou une session a completer : aucun fichier', async () => {
    session({ data: null, error: { message: 'panne' } })
    await refus(await appeler(route, chemin), 503)
    session({ data: { ...LIGNE, code_candidature: 'x'.repeat(32) }, error: null })
    await refus(await appeler(route, chemin), 503)
    // Une session sans second facteur redirige : un telechargement ne suit pas une page.
    h.contexte.mockRejectedValue(new Error('NEXT_REDIRECT'))
    await refus(await appeler(route, chemin), 503)
    h.langue.mockRejectedValue(new Error('cookies indisponibles'))
    await refus(await appeler(route, chemin), 503)
  })

  test('le refus se dit dans la langue de l espace', async () => {
    h.langue.mockResolvedValue('en')
    h.contexte.mockResolvedValue({ etat: 'anonyme' })
    await refus(await appeler(route, chemin), 403, en.agence.qr.indisponible)
  })
})
