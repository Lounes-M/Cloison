import { createCanvas } from '@napi-rs/canvas'
import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, test } from 'vitest'

import { lireProprietesDuDocument } from '@/lib/coffre/traitement-document'
import {
  chainePropre,
  compterEnregistrements,
  datePdf,
  dateXmp,
  proprieteXmp,
} from '@/workers/proprietes-pdf'

/**
 * La lecture des proprietes d'un PDF.
 *
 * D'abord ce que le moteur fait d'une valeur venue d'un inconnu : une chaine,
 * une date, un paquet XMP, une structure de fichier. Puis le vrai moteur, de
 * bout en bout, sur des fichiers fabriques ici : seules dix proprietes en
 * sortent, bornees et nettoyees, et jamais le titre, l'auteur ou une page.
 */

const CREATION = new Date('2026-11-28T09:30:00Z')

type Bulletin = {
  producteur?: string
  createur?: string
  cree?: Date
  modifie?: Date
  xmp?: string
  fluxDObjets?: boolean
  signe?: boolean
}

/** Un bulletin fictif d'une page, qui ne declare que ce qu'on lui demande. */
async function bulletin(options: Bulletin = {}): Promise<Buffer> {
  const document = await PDFDocument.create({ updateMetadata: false })
  document.addPage([595, 842]).drawText('Bulletin de paie fictif', { x: 50, y: 780, size: 14 })
  document.setTitle('Titre secret du bulletin')
  document.setAuthor('Auteur secret')
  document.setSubject('Sujet secret')
  document.setKeywords(['motcle-secret'])
  if (options.producteur !== undefined) document.setProducer(options.producteur)
  if (options.createur !== undefined) document.setCreator(options.createur)
  if (options.cree) document.setCreationDate(options.cree)
  if (options.modifie) document.setModificationDate(options.modifie)
  if (options.xmp !== undefined)
    document.catalog.set(
      PDFName.of('Metadata'),
      document.context.register(
        document.context.stream(options.xmp, { Type: 'Metadata', Subtype: 'XML' }),
      ),
    )
  if (options.signe)
    document.catalog.set(PDFName.of('AcroForm'), document.context.obj({ SigFlags: 3, Fields: [] }))
  return Buffer.from(await document.save({ useObjectStreams: options.fluxDObjets ?? true }))
}

const dernier = (texte: string, motif: RegExp) => {
  const trouves = [...texte.matchAll(motif)]
  return trouves[trouves.length - 1]![1]!
}

/**
 * Un enregistrement « a la suite », comme le fait un outil de retouche : le
 * fichier d'origine reste intact, et une section ajoutee en fin de fichier
 * remplace son dictionnaire d'informations.
 */
function enregistrerALaSuite(pdf: Buffer, informations: string): Buffer {
  const texte = pdf.toString('latin1')
  const numero = Number(dernier(texte, /\/Size (\d+)/g))
  const objet = `\n${numero} 0 obj\n<< ${informations} >>\nendobj\n`
  const table = pdf.length + objet.length
  const suite =
    objet +
    `xref\n0 1\n0000000000 65535 f \n${numero} 1\n${String(pdf.length + 1).padStart(10, '0')} 00000 n \n` +
    `trailer\n<< /Size ${numero + 1} /Root ${dernier(texte, /\/Root (\d+) 0 R/g)} 0 R /Info ${numero} 0 R ` +
    `/Prev ${dernier(texte, /startxref\s+(\d+)\s+%%EOF/g)} >>\nstartxref\n${table}\n%%EOF\n`
  return Buffer.concat([pdf, Buffer.from(suite, 'latin1')])
}

const xmpEnElements = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Titre secret du paquet</rdf:li></rdf:Alt></dc:title>
<xmp:CreatorTool>Paie fictive 12 &amp; Cie</xmp:CreatorTool>
<pdf:Producer>Moteur PDF fictif 3.2</pdf:Producer>
<xmp:CreateDate>2026-11-28T10:30:00+01:00</xmp:CreateDate>
<xmp:ModifyDate>2026-12-02T18:05:00+01:00</xmp:ModifyDate>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`

const xmpEnAttributs = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
  xmp:CreatorTool="Paie fictive 12" pdf:Producer='Moteur PDF fictif 3.2'
  xmp:CreateDate="2026-11-28T09:30:00Z" xmp:ModifyDate="2026-11-28T09:30:00Z"/>
</rdf:RDF></x:xmpmeta>`

describe('une chaine venue du fichier', () => {
  test('elle sort sur une ligne, sans controle ni marque invisible', () => {
    expect(chainePropre('  Paie\r\nfictive\t12\u0000  ')).toBe('Paie fictive 12')
    // Retour a la ligne Unicode, inversion du sens d'ecriture, espace sans chasse.
    expect(chainePropre('Paie\u2028fictive\u202E12\u200B')).toBe('Paie fictive 12')
    expect(chainePropre('\u0007\u200B \n')).toBeNull()
  })

  test('elle est bornee a quatre-vingts caracteres, sans couper un caractere en deux', () => {
    expect(chainePropre('a'.repeat(200))).toBe('a'.repeat(80))
    const longue = chainePropre('\u{1F4C4}'.repeat(100))!
    expect([...longue]).toHaveLength(80)
    expect(longue).toBe('\u{1F4C4}'.repeat(80))
    // La coupe ne laisse pas d'espace en fin de chaine.
    expect(chainePropre('a'.repeat(79) + ' b')).toBe('a'.repeat(79))
  })

  test.each([undefined, null, 12, {}, ['Paie']])('%j n est pas une chaine', (valeur) => {
    expect(chainePropre(valeur)).toBeNull()
  })
})

describe('une date du dictionnaire d informations', () => {
  test.each([
    ["D:20261128103000+01'00'", '2026-11-28T09:30:00Z'],
    ['D:20261128093000Z', '2026-11-28T09:30:00Z'],
    ["D:20261128093000Z00'00'", '2026-11-28T09:30:00Z'],
    ["D:20261128043000-05'00'", '2026-11-28T09:30:00Z'],
    ['D:20261128103000+01', '2026-11-28T09:30:00Z'],
    ['20261128093000', '2026-11-28T09:30:00Z'],
    ['D:202611280930', '2026-11-28T09:30:00Z'],
    ['D:20261128', '2026-11-28T00:00:00Z'],
    ['D:2026', '2026-01-01T00:00:00Z'],
    ["D:20270101003000+01'00'", '2026-12-31T23:30:00Z'],
    // Les minutes du decalage comptent, dans les deux sens.
    ["D:20261128150000+05'30'", '2026-11-28T09:30:00Z'],
    ["D:20261128090000-00'30'", '2026-11-28T09:30:00Z'],
    ['  D:20261128093000Z  ', '2026-11-28T09:30:00Z'],
  ])('%s se lit %s', (ecrite, lue) => {
    expect(datePdf(ecrite)).toBe(lue)
  })

  test.each([
    'D:20261328093000Z',
    'D:20260231093000Z',
    'D:20261128243000Z',
    'D:20261128096000Z',
    'D:20261128093060Z',
    'D:20261100093000Z',
    'D:20260010093000Z',
    "D:20261128093000+15'00'",
    "D:20261128093000-15'00'",
    // Une date noyee dans des blancs n'est pas cherchee au-dela de quarante caracteres.
    ' '.repeat(30) + 'D:20261128093000Z',
    "D:20261128093000+01'60'",
    'D:19791231235959Z',
    'D:21010101000000Z',
    'D:2026112',
    '28/11/2026',
    'D:20261128093000Z et la suite',
    '',
    'D:' + '2'.repeat(60),
  ])('%s ne se lit pas : rien, plutot qu une date devinee', (ecrite) => {
    expect(datePdf(ecrite)).toBeNull()
  })

  test.each([undefined, null, 20261128, new Date()])('%j n est pas une date ecrite', (v) => {
    expect(datePdf(v)).toBeNull()
  })
})

describe('une date du paquet XMP', () => {
  test.each([
    ['2026-11-28T10:30:00+01:00', '2026-11-28T09:30:00Z'],
    ['2026-11-28T09:30:00Z', '2026-11-28T09:30:00Z'],
    ['2026-11-28T09:30:00.123Z', '2026-11-28T09:30:00Z'],
    ['2026-11-28T04:30:00-05:00', '2026-11-28T09:30:00Z'],
    ['2026-11-28T15:00:00+05:30', '2026-11-28T09:30:00Z'],
    ['2026-11-28T09:00:00-00:30', '2026-11-28T09:30:00Z'],
    ['2026-11-28T09:30', '2026-11-28T09:30:00Z'],
    ['2026-11-28T09:30:00', '2026-11-28T09:30:00Z'],
    ['2026-11-28', '2026-11-28T00:00:00Z'],
    ['2026-11', '2026-11-01T00:00:00Z'],
    ['2026', '2026-01-01T00:00:00Z'],
  ])('%s se lit %s', (ecrite, lue) => {
    expect(dateXmp(ecrite)).toBe(lue)
  })

  test.each([
    '2026-13-01',
    '2026-02-30',
    '2026-11-28T24:00:00Z',
    '2026-11-28T09:30:00+15:00',
    '2026-11-28T09:30:00-15:00',
    '2026-11-28T09:30:00+01:60',
    '2026-00-10',
    ' '.repeat(35) + '2026-11-28',
    '1979-12-31',
    '28/11/2026',
    '2026-11-28T09:30:00Z suite',
    '',
  ])('%s ne se lit pas', (ecrite) => {
    expect(dateXmp(ecrite)).toBeNull()
  })

  test.each([undefined, null, 2026])('%j n est pas une date ecrite', (valeur) => {
    expect(dateXmp(valeur)).toBeNull()
  })
})

describe('une propriete du paquet XMP', () => {
  test('elle se lit en element comme en attribut, entites comprises', () => {
    expect(proprieteXmp(xmpEnElements, ['xmp:CreatorTool'])).toBe('Paie fictive 12 & Cie')
    expect(proprieteXmp(xmpEnAttributs, ['xmp:CreatorTool'])).toBe('Paie fictive 12')
    expect(proprieteXmp(xmpEnAttributs, ['pdf:Producer'])).toBe('Moteur PDF fictif 3.2')
    expect(
      proprieteXmp('<a xmp:CreatorTool="caf&#233; &#xE9;t&#233; &lt;b&gt;"/>', ['xmp:CreatorTool']),
    ).toBe('café été <b>')
    expect(
      proprieteXmp('<xmp:CreatorTool xml:lang="fr">Paie</xmp:CreatorTool>', ['xmp:CreatorTool']),
    ).toBe('Paie')
  })

  test('le premier nom trouve l emporte, et un ancien prefixe reste lu', () => {
    const ancien = '<xap:CreatorTool>Ancien outil</xap:CreatorTool>'
    expect(proprieteXmp(ancien, ['xmp:CreatorTool', 'xap:CreatorTool'])).toBe('Ancien outil')
    expect(
      proprieteXmp(ancien + '<xmp:CreatorTool>Outil</xmp:CreatorTool>', [
        'xmp:CreatorTool',
        'xap:CreatorTool',
      ]),
    ).toBe('Outil')
  })

  test('un nom voisin, une valeur structuree ou une entite inconnue ne trompent pas', () => {
    expect(proprieteXmp(xmpEnElements, ['dc:creator'])).toBeNull()
    expect(
      proprieteXmp('<pdf:ProducerVersion>9</pdf:ProducerVersion>', ['pdf:Producer']),
    ).toBeNull()
    expect(proprieteXmp('<a pdf:ProducerVersion="9"/>', ['pdf:Producer'])).toBeNull()
    // Le titre est une valeur structuree : elle n'est jamais rendue comme une chaine.
    expect(proprieteXmp(xmpEnElements, ['dc:title'])).toBeNull()
    expect(
      proprieteXmp('<pdf:Producer>a &inconnue; b &#0; c</pdf:Producer>', ['pdf:Producer']),
    ).toBe('a &inconnue; b   c')
    expect(proprieteXmp('', ['pdf:Producer'])).toBeNull()
  })
})

describe('le nombre d enregistrements', () => {
  const marque = (position: number, fin = '\n') => `startxref${fin}${position}${fin}%%EOF${fin}`

  test('il compte les fins de section, pas la position zero d un PDF linearise', () => {
    expect(compterEnregistrements(Buffer.from('%PDF-1.7\nrien'))).toBe(0)
    expect(compterEnregistrements(Buffer.from('%PDF-1.7\n' + marque(1234)))).toBe(1)
    expect(compterEnregistrements(Buffer.from('%PDF-1.7\n' + marque(0) + marque(1234)))).toBe(1)
    expect(
      compterEnregistrements(Buffer.from('%PDF-1.7\n' + marque(120) + marque(900) + marque(4000))),
    ).toBe(3)
    expect(compterEnregistrements(Buffer.from('%PDF-1.7\n' + marque(1234, '\r\n')))).toBe(1)
  })

  test('il est borne, et une marque incomplete ne compte pas', () => {
    expect(compterEnregistrements(Buffer.from(marque(5).repeat(150)))).toBe(99)
    expect(compterEnregistrements(Buffer.from('startxref\n1234\n'))).toBe(0)
    expect(compterEnregistrements(Buffer.from('startxref 12a4 %%EOF'))).toBe(0)
  })
})

describe('le vrai moteur', () => {
  const declare = {
    producteur: 'Moteur PDF fictif 3.2',
    createur: 'Paie fictive 12',
    cree: CREATION,
    modifie: CREATION,
  }
  const lu = {
    producteur: 'Moteur PDF fictif 3.2',
    createur: 'Paie fictive 12',
    creeLe: '2026-11-28T09:30:00Z',
    modifieLe: '2026-11-28T09:30:00Z',
    xmpProducteur: null,
    xmpOutil: null,
    xmpCreeLe: null,
    xmpModifieLe: null,
    enregistrements: 1,
    signe: false,
  }

  test.each([true, false])(
    'un bulletin ecrit une fois rend ses dix proprietes (flux d objets : %s)',
    async (fluxDObjets) => {
      expect(
        await lireProprietesDuDocument(
          await bulletin({ ...declare, fluxDObjets }),
          'application/pdf',
        ),
      ).toEqual(lu)
    },
    30_000,
  )

  test('ni le titre, ni l auteur, ni le sujet, ni les mots-cles ne sortent', async () => {
    const sortie = JSON.stringify(
      await lireProprietesDuDocument(
        await bulletin({ ...declare, xmp: xmpEnElements }),
        'application/pdf',
      ),
    )
    expect(sortie).not.toMatch(/secret/i)
    expect(sortie).not.toContain('Bulletin de paie fictif')
  }, 30_000)

  test('le paquet XMP est lu a part, en elements comme en attributs', async () => {
    expect(
      await lireProprietesDuDocument(
        await bulletin({ ...declare, xmp: xmpEnElements }),
        'application/pdf',
      ),
    ).toEqual({
      ...lu,
      xmpProducteur: 'Moteur PDF fictif 3.2',
      xmpOutil: 'Paie fictive 12 & Cie',
      xmpCreeLe: '2026-11-28T09:30:00Z',
      xmpModifieLe: '2026-12-02T17:05:00Z',
    })
    expect(
      await lireProprietesDuDocument(await bulletin({ xmp: xmpEnAttributs }), 'application/pdf'),
    ).toEqual({
      ...lu,
      producteur: null,
      createur: null,
      creeLe: null,
      modifieLe: null,
      xmpProducteur: 'Moteur PDF fictif 3.2',
      xmpOutil: 'Paie fictive 12',
      xmpCreeLe: '2026-11-28T09:30:00Z',
      xmpModifieLe: '2026-11-28T09:30:00Z',
    })
  }, 30_000)

  test('un fichier qui ne declare rien rend dix champs vides, et un seul enregistrement', async () => {
    expect(await lireProprietesDuDocument(await bulletin(), 'application/pdf')).toEqual({
      ...lu,
      producteur: null,
      createur: null,
      creeLe: null,
      modifieLe: null,
    })
  }, 30_000)

  test('une retouche enregistree a la suite se voit : logiciel, date et compte', async () => {
    const origine = await bulletin({ ...declare, fluxDObjets: false })
    const retouche = enregistrerALaSuite(
      origine,
      "/Producer (Outil de retouche fictif) /Creator (Paie fictive 12) /CreationDate (D:20261128093000Z) /ModDate (D:20261202180500+01'00')",
    )
    expect(await lireProprietesDuDocument(retouche, 'application/pdf')).toEqual({
      ...lu,
      producteur: 'Outil de retouche fictif',
      modifieLe: '2026-12-02T17:05:00Z',
      enregistrements: 2,
    })
    // Une seconde retouche, qui remet les dates en ordre : le compte, lui, reste.
    const maquillee = enregistrerALaSuite(
      retouche,
      '/Producer (Moteur PDF fictif 3.2) /Creator (Paie fictive 12) /CreationDate (D:20261128093000Z) /ModDate (D:20261128093000Z)',
    )
    expect(await lireProprietesDuDocument(maquillee, 'application/pdf')).toEqual({
      ...lu,
      enregistrements: 3,
    })
  }, 30_000)

  test('une chaine hostile sort nettoyee et bornee, une date fantaisiste ne sort pas', async () => {
    const hostile = enregistrerALaSuite(
      await bulletin({ ...declare, fluxDObjets: false }),
      `/Producer (Ligne une\\nLigne deux\\t${'x'.repeat(200)}) /Creator (\\200\\201 <script>alert\\(1\\)</script>) /CreationDate (D:20261328093000Z) /ModDate (hier)`,
    )
    const proprietes = await lireProprietesDuDocument(hostile, 'application/pdf')
    expect(proprietes.producteur).toBe(`Ligne une Ligne deux ${'x'.repeat(59)}`)
    expect(proprietes.createur).toMatch(/<script>alert\(1\)<\/script>$/)
    expect(proprietes.createur).not.toMatch(/[\p{C}\p{Zl}\p{Zp}]/u)
    expect(proprietes.creeLe).toBeNull()
    expect(proprietes.modifieLe).toBeNull()
  }, 30_000)

  test('une signature electronique est signalee, jamais verifiee', async () => {
    expect(
      await lireProprietesDuDocument(
        await bulletin({ ...declare, signe: true }),
        'application/pdf',
      ),
    ).toEqual({ ...lu, signe: true })
  }, 30_000)

  test('un paquet XMP a l ancien prefixe est lu, et ses chaines sortent nettoyees', async () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xap="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<xap:CreatorTool>Ancienne&#10;paie&#x202E; ${'x'.repeat(200)}</xap:CreatorTool>
<pdf:Producer>Moteur&#9;PDF&#0;fictif</pdf:Producer>
<xap:CreateDate>2026-11-28T09:30:00Z</xap:CreateDate>
<xap:ModifyDate>2026-11-29T09:30:00Z</xap:ModifyDate>
</rdf:Description></rdf:RDF></x:xmpmeta>`
    expect(await lireProprietesDuDocument(await bulletin({ xmp }), 'application/pdf')).toEqual({
      ...lu,
      producteur: null,
      createur: null,
      creeLe: null,
      modifieLe: null,
      // Une ligne, quatre-vingts caracteres, ni retour a la ligne ni inversion du sens d'ecriture.
      xmpOutil: `Ancienne paie ${'x'.repeat(66)}`,
      xmpProducteur: 'Moteur PDF fictif',
      xmpCreeLe: '2026-11-28T09:30:00Z',
      xmpModifieLe: '2026-11-29T09:30:00Z',
    })
  }, 30_000)

  test('le paquet XMP n est lu que sur ses deux cent mille premiers caracteres', async () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">' +
      '<xmp:CreatorTool>Paie fictive 12</xmp:CreatorTool>' +
      `<!-- ${'x'.repeat(200_000)} -->` +
      '<pdf:Producer>Moteur PDF fictif 3.2</pdf:Producer>' +
      '</rdf:Description></rdf:RDF></x:xmpmeta>'
    expect(
      await lireProprietesDuDocument(await bulletin({ xmp }), 'application/pdf'),
    ).toMatchObject({ xmpOutil: 'Paie fictive 12', xmpProducteur: null })
  }, 30_000)

  test('un document que le depot refuserait n est pas lu davantage', async () => {
    const long = await PDFDocument.create({ updateMetadata: false })
    for (let i = 0; i < 41; i++) long.addPage([595, 842])
    long.setProducer('Moteur PDF fictif 3.2')
    await expect(
      lireProprietesDuDocument(Buffer.from(await long.save()), 'application/pdf'),
    ).rejects.toThrow('Ce document compte 41 pages')
  }, 30_000)

  test('une image n a pas de proprietes, et un document refuse le reste', async () => {
    await expect(
      lireProprietesDuDocument(createCanvas(80, 80).toBuffer('image/png'), 'image/png'),
    ).rejects.toThrow('Document invalide ou trop volumineux a traiter')
    await expect(
      lireProprietesDuDocument(Buffer.from('%PDF-1.7 invalide'), 'application/pdf'),
    ).rejects.toThrow('Document invalide ou trop volumineux a traiter')
  }, 30_000)
})
