import { PDFDocument } from 'pdf-lib'
import { beforeAll, describe, expect, test } from 'vitest'

import {
  donneesDeLaFiche,
  lireLogementFiche,
  nomDeFichier,
  type LogementFiche,
} from '@/lib/agences/fiche-logement'
import { A4, dessinerFicheVisite, type DonneesFiche } from '@/lib/agences/fiche-visite'
import { candidature as fr } from '@/lib/content/candidature'
import { candidature as en } from '@/lib/content/en/candidature'
import { encoderQr } from '@/lib/qr/encodeur'
import { codesLus, lecteurZxing, pixelsDuPdf, type Lire } from './qr-outils'

/**
 * La fiche de visite d'un logement : ce qu'elle dit, ce que son QR code
 * porte, et ce qu'elle refuse de porter.
 */

const CODE = '0123456789abcdef'.repeat(2)
const SITE = 'https://cloison.immo'
const LE = new Date('2026-12-16T10:00:00Z')
const LOGEMENT: LogementFiche = {
  libelle: 'T2 lumineux, 3e étage, rue des Lilas',
  loyer_cents: 85000,
  ville: 'Lyon 7e',
  surface_m2: 42,
  pieces: 2,
  meuble: true,
  disponible_le: '2027-02-01',
  code: CODE,
}
let lire: Lire

beforeAll(async () => {
  lire = await lecteurZxing()
})

const donnees = (langue: 'fr' | 'en' = 'fr', l: LogementFiche = LOGEMENT) =>
  donneesDeLaFiche(l, 'Agence des Lilas', langue, SITE, LE)
const dessiner = (d: DonneesFiche, langue: 'fr' | 'en' = 'fr', le = LE) =>
  dessinerFicheVisite(d, { langue, textes: (langue === 'en' ? en : fr).fiche, le })

/** Ce qu'un autre moteur lit dans le PDF : son texte, ses pages, ses liens. */
async function relire(pdf: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const chargement = pdfjs.getDocument({ data: new Uint8Array(pdf) })
  const document = await chargement.promise
  const page = await document.getPage(1)
  const contenu = await page.getTextContent()
  const texte = contenu.items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
  const annotations = (await page.getAnnotations()) as { subtype: string; url?: string }[]
  const liens = annotations.filter((a) => a.subtype === 'Link').map((a) => a.url)
  const pages = document.numPages
  await chargement.destroy()
  return { texte, pages, liens }
}

describe('ce que la fiche montre', () => {
  test('les faits de la page publique et le loyer, avec deux adresses pour un meme lien', () => {
    expect(donnees()).toEqual({
      agence: 'Agence des Lilas',
      libelle: 'T2 lumineux, 3e étage, rue des Lilas',
      faits: [
        { terme: 'Ville', valeur: 'Lyon 7e' },
        { terme: 'Surface', valeur: '42 m²' },
        { terme: 'Pièces', valeur: '2' },
        { terme: 'Ameublement', valeur: 'Meublé' },
        { terme: 'Disponible', valeur: '1er février 2027' },
        { terme: 'Loyer de référence', valeur: expect.stringMatching(/^850\s€$/) },
      ],
      // Le code porte la marque d'origine ; l'adresse a recopier, non.
      adresseQr: `${SITE}/candidater/${CODE}?via=fiche`,
      adresseLisible: `cloison.immo/candidater/${CODE}`,
    })
  })

  test('en anglais, le code mene a la page anglaise', () => {
    const d = donnees('en')
    expect(d.adresseQr).toBe(`${SITE}/en/candidater/${CODE}?via=fiche`)
    expect(d.adresseLisible).toBe(`cloison.immo/en/candidater/${CODE}`)
    expect(d.faits.map((f) => f.terme)).toEqual([
      'City',
      'Floor area',
      'Rooms',
      'Furnishing',
      'Available',
      'Reference rent',
    ])
    expect(d.faits[4]!.valeur).toBe('1 February 2027')
  })

  test('un fait que l agence n a pas renseigne ne s invente pas', () => {
    const nu: LogementFiche = { libelle: 'Studio', loyer_cents: null, code: CODE }
    expect(donnees('fr', nu).faits).toEqual([])
    // Un logement deja disponible le dit sans date.
    expect(donnees('fr', { ...nu, disponible_le: '2026-12-01', meuble: false }).faits).toEqual([
      { terme: 'Ameublement', valeur: 'Non meublé' },
      { terme: 'Disponible', valeur: 'Dès maintenant' },
    ])
  })

  test('le nom du fichier se lit sans accent ni espace', () => {
    expect(nomDeFichier('fiche-visite', 'T2 lumineux, 3e étage', 'pdf')).toBe(
      'fiche-visite-t2-lumineux-3e-etage.pdf',
    )
    expect(nomDeFichier('qr-candidature', '  Île-de-Ré / « Çà & là »  ', 'png')).toBe(
      'qr-candidature-ile-de-re-ca-la.png',
    )
    // Un libelle sans lettre latine ni chiffre ne laisse que le prefixe.
    expect(nomDeFichier('fiche-visite', '住宅 !', 'pdf')).toBe('fiche-visite.pdf')
    // Borne a quarante caracteres, sans tiret final ; rien qui sorte de l'en-tete HTTP.
    const long = nomDeFichier('fiche-visite', `${'a'.repeat(39)} b "c"\r\n/../x`, 'pdf')
    expect(long).toBe(`fiche-visite-${'a'.repeat(39)}.pdf`)
    expect(nomDeFichier('f', 'a"b\\c\nd', 'pdf')).toMatch(/^[a-z0-9.-]+$/)
  })
})

describe('le logement, lu avec les droits de l agence', () => {
  const LIGNE = {
    libelle: 'T2 Gerland',
    loyer_cents: 78000,
    archive: false,
    code_candidature: CODE,
    ville: null,
    surface_m2: null,
    pieces: null,
    meuble: null,
    disponible_le: null,
  }
  const base = (reponse: { data: unknown; error: unknown }) => {
    const appels: unknown[] = []
    const chaine = {
      select: (colonnes: string) => (appels.push(['select', colonnes]), chaine),
      eq: (colonne: string, valeur: string) => (appels.push(['eq', colonne, valeur]), chaine),
      maybeSingle: async () => reponse,
    }
    return {
      appels,
      supabase: { from: (table: string) => (appels.push(['from', table]), chaine) } as never,
    }
  }
  const ID = '22222222-2222-4222-8222-222222222222'

  test('un logement ouvert d une agence verifiee', async () => {
    const b = base({ data: LIGNE, error: null })
    expect(await lireLogementFiche(b.supabase, { statut: 'verifiee' }, ID)).toEqual({
      ok: true,
      logement: {
        libelle: 'T2 Gerland',
        loyer_cents: 78000,
        code: CODE,
        ville: null,
        surface_m2: null,
        pieces: null,
        meuble: null,
        disponible_le: null,
      },
    })
    // Une seule lecture, bornee au logement demande ; l'agence vient de la session.
    expect(b.appels).toEqual([
      ['from', 'logements'],
      [
        'select',
        'libelle, loyer_cents, archive, code_candidature, ville, surface_m2, pieces, meuble, disponible_le',
      ],
      ['eq', 'id', ID],
    ])
  })

  test('un loyer rendu en texte, comme un entier long, se lit comme un nombre', async () => {
    const b = base({ data: { ...LIGNE, loyer_cents: '78000', ville: 'Lyon 7e' }, error: null })
    expect(await lireLogementFiche(b.supabase, { statut: 'verifiee' }, ID)).toMatchObject({
      ok: true,
      logement: { loyer_cents: 78000, ville: 'Lyon 7e' },
    })
    const sans = base({ data: { ...LIGNE, loyer_cents: null }, error: null })
    expect(await lireLogementFiche(sans.supabase, { statut: 'verifiee' }, ID)).toMatchObject({
      ok: true,
      logement: { loyer_cents: null },
    })
  })

  test('sans lien ouvert, archive, inconnu ou d une agence non verifiee : pas de fiche', async () => {
    for (const data of [
      null,
      { ...LIGNE, code_candidature: null },
      { ...LIGNE, archive: true },
      { ...LIGNE, archive: true, code_candidature: null },
    ])
      expect(
        await lireLogementFiche(base({ data, error: null }).supabase, { statut: 'verifiee' }, ID),
      ).toEqual({ ok: false, motif: 'absent' })
    for (const statut of ['decouverte', 'suspendue'] as const) {
      const b = base({ data: LIGNE, error: null })
      expect(await lireLogementFiche(b.supabase, { statut }, ID)).toEqual({
        ok: false,
        motif: 'absent',
      })
      // La base n'est meme pas interrogee.
      expect(b.appels).toEqual([])
    }
  })

  test('une lecture en panne ou inattendue ne dessine rien', async () => {
    for (const reponse of [
      { data: null, error: { message: 'panne' } },
      { data: { ...LIGNE, code_candidature: 'PAS-UN-CODE' }, error: null },
      { data: { ...LIGNE, libelle: '' }, error: null },
      { data: { ...LIGNE, archive: 'non' }, error: null },
      { data: { ...LIGNE, disponible_le: '01/02/2027' }, error: null },
      { data: [LIGNE], error: null },
    ])
      expect(await lireLogementFiche(base(reponse).supabase, { statut: 'verifiee' }, ID)).toEqual({
        ok: false,
        motif: 'panne',
      })
  })
})

describe('la page dessinee', () => {
  test('une page A4, en francais, avec tout ce qu un candidat doit lire', async () => {
    const d = donnees()
    const pdf = await dessiner(d)
    const { texte, pages, liens } = await relire(pdf)
    expect(pages).toBe(1)
    for (const attendu of [
      'Proposé par Agence des Lilas',
      'Cloison',
      'DOSSIER DE LOCATION',
      'Candidatez à ce logement',
      'T2 lumineux, 3e étage, rue des Lilas',
      'Ville',
      'Lyon 7e',
      '42 m²',
      'Meublé',
      '1er février 2027',
      'Loyer de référence',
      '850 €',
      'ENSUITE',
      'Gratuit pour vous et pour votre garant.',
      'Sans appareil photo, saisissez cette adresse :',
      `cloison.immo/candidater/${CODE}`,
      'Fiche éditée le 16 décembre 2026.',
    ])
      expect(texte, attendu).toContain(attendu)
    // Les trois etapes, numerotees, dans l'ordre.
    const rangs = ['1.', '2.', '3.'].map((n) => texte.indexOf(` ${n} `))
    expect(rangs.every((r) => r > 0)).toBe(true)
    expect([...rangs].sort((a, b) => a - b)).toEqual(rangs)
    // La marque d'origine ne s'ecrit nulle part : elle ne vit que dans le code et les liens.
    expect(texte).not.toContain('via=')
    // Le code et l'adresse se cliquent, vers la meme adresse que le code.
    expect(liens).toEqual([d.adresseQr, d.adresseQr])

    const relu = await PDFDocument.load(pdf, { updateMetadata: false })
    const taille = relu.getPage(0).getSize()
    expect(taille.width).toBeCloseTo(A4.largeur, 2)
    expect(taille.height).toBeCloseTo(A4.hauteur, 2)
    expect(relu.getTitle()).toBe('Fiche de visite, T2 lumineux, 3e étage, rue des Lilas')
    expect(relu.getAuthor()).toBe('Agence des Lilas')
    expect(relu.getCreationDate()).toEqual(LE)
    expect(relu.getModificationDate()).toEqual(LE)
  })

  test('le code imprime se relit, et mene a l adresse marquee', async () => {
    const d = donnees()
    const image = await pixelsDuPdf(await dessiner(d), 2)
    expect(await codesLus(lire, image)).toEqual([{ texte: d.adresseQr, niveau: 'Q', erreur: '' }])
    // Le texte est bien dessine sur cette image, a l'encre et dans les marges : sans lui, les
    // mesures qui suivent, ici et plus bas, ne prouveraient rien de la page.
    expect(encreHorsMarges(image, 2 * 40)).toBe(0)
    expect(encreHorsMarges(image, 2 * 62)).toBeGreaterThan(500)
    // Le code occupe la place prevue : un peu plus de sept centimetres, hors marge.
    const qr = encoderQr(d.adresseQr)
    const boite = boiteDuCode(image)
    const cote = (boite.droite - boite.gauche + 1) / 2
    expect(cote).toBeGreaterThan(203)
    expect(cote).toBeLessThan(205)
    expect((boite.bas - boite.haut + 1) / 2).toBeCloseTo(cote, 0)
    expect((cote / 72) * 2.54).toBeGreaterThan(7)
    // Autour de lui, la marge blanche de la norme : quatre modules, au trait du cadre pres.
    expect(margeBlanche(image, boite) / 2).toBeGreaterThanOrEqual(4 * (cote / qr.cote) - 1.5)
  })

  test('en anglais : le texte, et un code vers la page anglaise', async () => {
    const d = donnees('en')
    const pdf = await dessiner(d, 'en')
    const { texte, pages, liens } = await relire(pdf)
    expect(pages).toBe(1)
    for (const attendu of [
      'Offered by Agence des Lilas',
      'RENTAL FILE',
      'Apply for this home',
      'Scan this code with your phone camera.',
      'THEN',
      'Free for you and for your guarantor.',
      'No camera? Type this address:',
      `cloison.immo/en/candidater/${CODE}`,
      '1 February 2027',
      'Sheet issued on 16 December 2026.',
    ])
      expect(texte, attendu).toContain(attendu)
    expect(liens).toEqual([d.adresseQr, d.adresseQr])
    expect(await codesLus(lire, await pixelsDuPdf(pdf, 2))).toEqual([
      { texte: `${SITE}/en/candidater/${CODE}?via=fiche`, niveau: 'Q', erreur: '' },
    ])
    expect((await PDFDocument.load(pdf, { updateMetadata: false })).getTitle()).toBe(
      'Viewing sheet, T2 lumineux, 3e étage, rue des Lilas',
    )
  })

  test('la date d edition est celle de Paris, pas celle du serveur', async () => {
    // 23 h 30 UTC le 31 decembre : deja le 1er janvier a Paris.
    const pdf = await dessiner(donnees(), 'fr', new Date('2026-12-31T23:30:00Z'))
    expect((await relire(pdf)).texte).toContain('Fiche éditée le 1 janvier 2027.')
  })

  test('memes donnees et meme date : memes octets', async () => {
    const d = donnees()
    const [a, b] = await Promise.all([dessiner(d), dessiner(d)])
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const autreJour = await dessiner(d, 'fr', new Date('2026-12-17T10:00:00Z'))
    expect(Buffer.from(a).equals(Buffer.from(autreJour))).toBe(false)
    const autreLien = await dessiner({ ...d, adresseQr: d.adresseQr.replace('0123', '3210') })
    expect(Buffer.from(a).equals(Buffer.from(autreLien))).toBe(false)
  })

  test('sans aucun fait, la fiche tient toujours, et son code se relit', async () => {
    const d = donnees('fr', { libelle: 'Studio', loyer_cents: null, code: CODE })
    const pdf = await dessiner(d)
    const { texte, pages } = await relire(pdf)
    expect(pages).toBe(1)
    expect(texte).toContain('Studio')
    expect(texte).not.toContain('Loyer')
    expect(await codesLus(lire, await pixelsDuPdf(pdf, 2))).toEqual([
      { texte: d.adresseQr, niveau: 'Q', erreur: '' },
    ])
  })

  test('des saisies longues sont bornees : une page, un code lisible, rien qui deborde', async () => {
    const long = (mot: string, n: number) => Array.from({ length: n }, () => mot).join(' ')
    const d: DonneesFiche = {
      agence: long('Immobilière', 30),
      libelle: long('Appartement traversant', 20).slice(0, 200),
      faits: Array.from({ length: 9 }, (_, i) => ({
        terme: long(`Terme${i}`, 12),
        valeur: i === 1 ? 'x'.repeat(300) : long(`Valeur${i}`, 12),
      })),
      adresseQr: `https://${'sous-domaine-de-recette.'.repeat(3)}cloison.immo/en/candidater/${CODE}?via=fiche`,
      adresseLisible: `${'sous-domaine-de-recette.'.repeat(3)}cloison.immo/en/candidater/${CODE}`,
    }
    for (const langue of ['fr', 'en'] as const) {
      const pdf = await dessiner(d, langue)
      const { texte, pages } = await relire(pdf)
      expect(pages).toBe(1)
      // Six faits au plus, et les lignes trop longues finissent par des points de suspension.
      expect(texte).toContain('Terme5')
      expect(texte).not.toContain('Terme6')
      expect(texte).toContain('…')
      expect(texte).not.toContain('x'.repeat(60))
      // L'adresse reste entiere : elle doit pouvoir se recopier.
      expect(texte.replace(/\s/g, '')).toContain(d.adresseLisible)
      const image = await pixelsDuPdf(pdf, 2)
      expect(await codesLus(lire, image)).toEqual([{ texte: d.adresseQr, niveau: 'Q', erreur: '' }])
      // Rien ne sort des marges de la page : les bords restent blancs.
      expect(encreHorsMarges(image, 2 * 40)).toBe(0)
    }
  })

  test('un caractere hors du jeu des polices est omis, sans faire echouer la fiche', async () => {
    const d: DonneesFiche = {
      ...donnees(),
      agence: 'Agence \u{1F3E0} du Port',
      libelle: 'T2 住宅 \u2728 vue mer\u00a0\u202fcalme',
      faits: [
        { terme: 'Ville', valeur: '東京' },
        { terme: '\u{1F4CD}', valeur: 'Lyon' },
        { terme: 'Surface', valeur: '42 m²' },
      ],
    }
    const pdf = await dessiner(d)
    const { texte, pages } = await relire(pdf)
    expect(pages).toBe(1)
    expect(texte).toContain('Proposé par Agence du Port')
    expect(texte).toContain('T2 vue mer calme')
    // Un fait dont il ne reste que le terme, ou que la valeur, disparait entier.
    expect(texte).not.toContain('Ville')
    expect(texte).not.toContain('Lyon')
    expect(texte).toContain('42 m²')

    // Un libelle dont rien ne s'imprime laisse le titre seul.
    const muet = await dessiner({ ...d, libelle: '住宅', faits: [] })
    expect((await relire(muet)).pages).toBe(1)
    expect((await PDFDocument.load(muet, { updateMetadata: false })).getTitle()).toBe(
      'Candidatez à ce logement',
    )
  })

  test('une adresse trop longue pour un QR code ne donne pas de fiche fausse', async () => {
    const d = { ...donnees(), adresseQr: `https://cloison.immo/${'a'.repeat(140)}` }
    await expect(dessiner(d)).rejects.toThrow('Texte trop long pour un QR code')
  })
})

type Image = { data: Uint8ClampedArray; width: number; height: number }
type Boite = { gauche: number; droite: number; haut: number; bas: number }

/**
 * La boite du code sur la page : lui seul est dessine en noir pur, le texte
 * et les filets sont a l'encre de la charte, plus claire.
 */
function boiteDuCode(image: Image): Boite {
  const boite = { gauche: image.width, droite: -1, haut: image.height, bas: -1 }
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const p = (y * image.width + x) * 4
      if (image.data[p]! > 6 || image.data[p + 1]! > 6 || image.data[p + 2]! > 6) continue
      boite.gauche = Math.min(boite.gauche, x)
      boite.droite = Math.max(boite.droite, x)
      boite.haut = Math.min(boite.haut, y)
      boite.bas = Math.max(boite.bas, y)
    }
  return boite
}

/**
 * La largeur, en pixels, de la bande entierement blanche autour d'une boite.
 * Les deux premiers anneaux sont ceux du lissage des bords : ils ne comptent pas.
 */
function margeBlanche(image: Image, b: Boite) {
  const blanc = (x: number, y: number) => {
    const p = (y * image.width + x) * 4
    return image.data[p]! >= 250 && image.data[p + 1]! >= 250 && image.data[p + 2]! >= 250
  }
  for (let k = 3; ; k++) {
    const [x1, x2, y1, y2] = [b.gauche - k, b.droite + k, b.haut - k, b.bas + k]
    if (x1 < 0 || y1 < 0 || x2 >= image.width || y2 >= image.height) return k - 1
    for (let x = x1; x <= x2; x++) if (!blanc(x, y1) || !blanc(x, y2)) return k - 1
    for (let y = y1; y <= y2; y++) if (!blanc(x1, y) || !blanc(x2, y)) return k - 1
  }
}

/** Le nombre de pixels non blancs dans la bande de bord de la page. */
function encreHorsMarges(image: Image, bande: number) {
  let encre = 0
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      if (x >= bande && x < image.width - bande && y >= bande && y < image.height - bande) continue
      if (image.data[(y * image.width + x) * 4]! < 250) encre++
    }
  return encre
}
