import { describe, expect, test } from 'vitest'

import { TexteNonImprimable } from '@/lib/acte/pdf-cautionnement'
import { MENTION_IMPRIMABLE, releveEmis, type ReleveEmis } from '@/lib/paiement/modele-facture'
import { dessinerFacture } from '@/lib/paiement/pdf-facture'
import { releveDEssai } from './fixtures/releve'

/**
 * La facture mensuelle : ce que le modele accepte de dessiner, et ce que le
 * document dit une fois rendu.
 */

/** Ce qu'un autre moteur lit dans le PDF : son texte, page par page. */
async function relire(pdf: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const chargement = pdfjs.getDocument({ data: new Uint8Array(pdf) })
  const document = await chargement.promise
  const pages: string[] = []
  for (let n = 1; n <= document.numPages; n++) {
    const contenu = await (await document.getPage(n)).getTextContent()
    pages.push(
      contenu.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' '),
    )
  }
  const meta = (await document.getMetadata()).info as Record<string, unknown>
  await chargement.destroy()
  return { pages, texte: pages.join(' '), meta }
}

describe('le modele de la facture', () => {
  test('accepte un releve coherent, avec ou sans TVA', () => {
    expect(releveEmis.safeParse(releveDEssai()).success).toBe(true)
    expect(releveEmis.safeParse(releveDEssai({ taux: 20, regles: 1, mandat: true })).success).toBe(
      true,
    )
    // La base rend le taux comme un nombre, PostgREST parfois comme une chaine.
    const lu = releveEmis.parse({ ...releveDEssai({ taux: 20 }), tva_taux: '20.00' })
    expect(lu.tva_taux).toBe(20)
  })

  test.each<[string, (r: ReleveEmis) => unknown]>([
    ['un total qui n est pas la somme des lignes', (r) => ({ ...r, total_ttc_cents: 8701 })],
    ['un net qui oublie un acte deja regle', (r) => ({ ...r, deja_regle_cents: 2900 })],
    ['un nombre d actes qui ne suit pas les lignes', (r) => ({ ...r, actes: 4 })],
    [
      'une ligne dont la TVA ne suit pas le taux',
      (r) => ({
        ...r,
        lignes: r.lignes.map((l, i) => (i ? l : { ...l, ht_cents: 2500, tva_cents: 400 })),
        total_ht_cents: r.total_ht_cents - 400,
        total_tva_cents: 400,
      }),
    ],
    ['un taux sans numero de TVA du vendeur', (r) => ({ ...r, tva_taux: 20 })],
    ['un prelevement annonce sans mandat', (r) => ({ ...r, prelevement_prevu_le: '2026-12-06' })],
    ['une cle en trop', (r) => ({ ...r, locataire: 'Jeanne Martin' })],
    [
      'une ligne avec un nom',
      (r) => ({ ...r, lignes: r.lignes.map((l) => ({ ...l, garant: 'Paul Durand' })) }),
    ],
    ['un numero hors de la suite', (r) => ({ ...r, numero: 'F26-42' })],
    ['un acheteur hors de France', (r) => ({ ...r, acheteur: { ...r.acheteur, pays: 'BE' } })],
  ])('refuse %s', (_nom, alterer) => {
    expect(releveEmis.safeParse(alterer(releveDEssai())).success).toBe(false)
  })

  test('la regle des caracteres imprimables est celle des polices standard', () => {
    for (const texte of [
      'Agence de la Croix-Rousse',
      'Œuvre & Cie',
      'L’Haÿ-les-Roses n° 3',
      'Ångström',
    ])
      expect(MENTION_IMPRIMABLE.test(texte), texte).toBe(true)
    for (const texte of [
      'Agence \u0141\u00f3d\u017a',
      'Агентство',
      'Agence\u00a0\u2603',
      'ligne\nsuivante',
    ])
      expect(MENTION_IMPRIMABLE.test(texte), texte).toBe(false)
  })
})

describe('le document de la facture', () => {
  test('porte les mentions obligatoires, en franchise de TVA', async () => {
    const r = releveDEssai({ regles: 1 })
    const pdf = await dessinerFacture(r)
    expect(Buffer.from(pdf.subarray(0, 5)).toString('latin1')).toBe('%PDF-')
    const { pages, texte, meta } = await relire(pdf)
    expect(pages).toHaveLength(1)
    for (const attendu of [
      'Facture n° F2026-000042',
      // 0 h 20 UTC le 1er decembre : la date d'emission est celle de Paris.
      'Émise le 1 décembre 2026',
      'Relevé des actes signés en novembre 2026',
      'LM Services',
      'SASU, société par actions simplifiée unipersonnelle au capital de 1 000 €',
      '231 rue Saint-Honoré, 75001 Paris',
      '994 493 435 R.C.S. Paris',
      'Facturé à',
      'Agence de la Croix-Rousse SAS',
      '12 rue de la Charité, bâtiment B',
      '69002 Lyon',
      'SIREN 552 100 554',
      'Acte de cautionnement signé, dossier Ab3xK9pQ0000 (déjà réglé par carte)',
      'Acte de cautionnement signé, dossier Ab3xK9pQ0002',
      '02/11/2026',
      'Total 87,00 €',
      'Déjà réglé par carte - 29,00 €',
      'Net à payer 58,00 €',
      'Échéance : 31 décembre 2026.',
      'Règlement par prélèvement SEPA ou par carte bancaire',
      'Nature des opérations : prestations de services.',
      'TVA non applicable, article 293 B du CGI.',
      'taux directeur de la Banque centrale européenne majoré de dix points',
      'indemnité forfaitaire pour frais de recouvrement de 40 €',
      'Pas d’escompte pour paiement anticipé.',
      'Page 1 sur 1',
    ])
      expect(texte, attendu).toContain(attendu)
    // Le dossier purge n'a plus de reference : la ligne reste, sans elle.
    expect(texte).toMatch(/Acte de cautionnement signé 29,00 €/)
    expect(texte).not.toContain('TVA intracommunautaire')
    expect(texte).not.toContain('Prix HT')
    expect(meta.Title).toBe('Facture n° F2026-000042')
    expect(meta.Author).toBe('LM Services')
  })

  test('avec la TVA : trois colonnes, les numeros des deux parties, pas de mention de franchise', async () => {
    const { texte } = await relire(await dessinerFacture(releveDEssai({ taux: 20, mandat: true })))
    for (const attendu of [
      'Prix HT',
      'TVA 20 %',
      'Prix TTC',
      '24,17 €',
      '4,83 €',
      'Total hors taxes 72,51 €',
      'TVA à 20 % 14,49 €',
      'Total toutes taxes comprises 87,00 €',
      'Net à payer 87,00 €',
      'TVA intracommunautaire FR40994493435',
      'TVA intracommunautaire FR40552100554',
      'Prélèvement SEPA présenté à partir du 6 décembre 2026 sur le compte se terminant par 2606, au titre du mandat CLOISON-19CNCI920C2M02O3.',
    ])
      expect(texte, attendu).toContain(attendu)
    expect(texte).not.toContain('article 293 B')
    expect(texte).not.toContain('Déjà réglé par carte')
  })

  test('tout regle par carte : la facture se dit acquittee, sans echeance', async () => {
    const { texte } = await relire(await dessinerFacture(releveDEssai({ actes: 2, regles: 2 })))
    expect(texte).toContain('Net à payer 0,00 €')
    expect(texte).toContain('Facture acquittée')
    expect(texte).not.toContain('Échéance')
  })

  test('un releve complementaire le dit', async () => {
    const { texte } = await relire(await dessinerFacture(releveDEssai({ rang: 2 })))
    expect(texte).toContain('Relevé complémentaire des actes signés en novembre 2026')
  })

  test('cent vingt actes tiennent sur plusieurs pages, chacune numerotee, sans perdre une ligne', async () => {
    const r = releveDEssai({ actes: 120, taux: 20 })
    const { pages, texte } = await relire(await dessinerFacture(r))
    expect(pages.length).toBeGreaterThanOrEqual(3)
    pages.forEach((page, i) => {
      expect(page).toContain(`Page ${i + 1} sur ${pages.length}`)
      expect(page).toContain('Facture n° F2026-000042')
      expect(page).toContain('LM Services, SASU')
    })
    for (const l of r.lignes)
      if (l.reference) expect(texte, l.reference).toContain(`dossier ${l.reference}`)
    expect(texte.match(/Acte de cautionnement signé/g)).toHaveLength(120)
    // Les totaux ne figurent qu'une fois, sur la derniere page.
    expect(texte.match(/Net à payer/g)).toHaveLength(1)
    expect(pages.at(-1)).toContain('Net à payer 3 480,00 €')
  })

  test('le meme releve rend les memes octets ; un autre releve, d autres', async () => {
    const r = releveDEssai({ taux: 20, regles: 1, mandat: true })
    const [a, b] = await Promise.all([dessinerFacture(r), dessinerFacture(structuredClone(r))])
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const autre = await dessinerFacture({ ...r, numero: 'F2026-000043' })
    expect(Buffer.from(a).equals(Buffer.from(autre))).toBe(false)
  })

  test('un caractere que la police ne sait pas ecrire fait echouer le rendu, sans rien remplacer', async () => {
    const r = releveDEssai()
    await expect(
      dessinerFacture({
        ...r,
        acheteur: { ...r.acheteur, raison_sociale: 'Agence \u0141\u00f3d\u017a' },
      }),
    ).rejects.toBeInstanceOf(TexteNonImprimable)
  })
})
