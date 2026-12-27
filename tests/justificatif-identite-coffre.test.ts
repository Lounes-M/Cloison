import { PDFDocument, PDFName } from 'pdf-lib'
import { beforeAll, describe, expect, test, vi } from 'vitest'

import { nouvelleCle, ouvrir, sceller } from '@/lib/coffre/enveloppe'
import { filigranePour } from '@/lib/coffre/ouverture'
import { rasteriserAvecPages } from '@/lib/coffre/rasterisation'
import { verifierContenu } from '@/lib/coffre/type-reel'
import { verifierDocument } from '@/lib/coffre/validation-document'

import { justificatifFictif, type FormeDeSignature } from './justificatif-outils'
import {
  codesLus,
  encodeurZxing,
  lecteurZxing,
  pixelsDuPdf,
  type Ecrire,
  type Lire,
} from './qr-outils'

/**
 * Le justificatif d'identite a usage unique dans le coffre (ADR 0038).
 *
 * Trois choses que les textes promettent et que le coffre doit tenir :
 *
 *   - un PDF signe se depose tel quel : les controles du depot ne le refusent
 *     pas pour sa signature, ni pour la revision qu'elle ajoute au fichier ;
 *   - le garant retrouve son original a l'octet pres, signature comprise ;
 *   - l'agence ouvre une image de la page, sans signature, mais dont le QR
 *     code se relit sous le filigrane.
 *
 * Le fichier d'essai n'a que la forme d'un justificatif (voir
 * `justificatif-outils.ts`) : aucun exemplaire reel n'a servi ici.
 */

const CODE = `https://exemple.invalid/verifier?justificatif=${'JIU0FICTIF'.repeat(18)}`
const SIGNEES: FormeDeSignature[] = ['meme_revision', 'revision_ajoutee']
const FILIGRANE = filigranePour(
  'prenom.nom-compose@agence-immobiliere-du-centre.example',
  new Date('2026-12-23T10:00:00Z'),
)

let ecrire: Ecrire
let lire: Lire
const fichiers = new Map<FormeDeSignature, Buffer>()

beforeAll(async () => {
  ecrire = await encodeurZxing()
  lire = await lecteurZxing()
  for (const signature of ['aucune', ...SIGNEES] as FormeDeSignature[])
    fichiers.set(signature, await justificatifFictif(ecrire, { code: CODE, signature }))
})

const fichier = (signature: FormeDeSignature) => fichiers.get(signature)!

/** Les intervalles signes : tout le fichier, sauf la chaine de la signature. */
function intervalles(pdf: Buffer) {
  const texte = pdf.toString('latin1')
  const lus = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(texte)
  return lus ? lus.slice(1).map(Number) : null
}

describe('le fichier d essai a bien la forme d un PDF signe', () => {
  test.each(SIGNEES)('%s : un champ de signature PAdES couvre tout le fichier', async (forme) => {
    const pdf = fichier(forme)
    const texte = pdf.toString('latin1')
    expect(texte).toContain('/SubFilter /ETSI.CAdES.detached')
    const [a, b, c, d] = intervalles(pdf)!
    expect(a).toBe(0)
    // Entre les deux intervalles, la chaine hexadecimale de la signature, et elle seule.
    expect(texte.slice(b, c!)).toMatch(/^<[0-9a-f]+>$/)
    expect(c! + d!).toBe(pdf.length)
    const relu = await PDFDocument.load(pdf)
    const formulaire = relu.catalog.lookup(PDFName.of('AcroForm'))
    expect(formulaire?.toString()).toContain('/SigFlags 3')
    expect(relu.getPage(0).node.get(PDFName.of('Annots'))).toBeDefined()
  })

  test('la revision ajoutee laisse le fichier d avant intact, octet pour octet', () => {
    const avant = fichier('aucune')
    const apres = fichier('revision_ajoutee')
    expect(apres.length).toBeGreaterThan(avant.length)
    expect(apres.subarray(0, avant.length).equals(avant)).toBe(true)
    // Deux tables de references : celle d'avant, et celle de la revision qui la designe.
    expect(apres.toString('latin1').match(/startxref/g)).toHaveLength(2)
    expect(apres.toString('latin1')).toMatch(/\/Prev \d+/)
  })

  test('sans signature, le meme document n en porte aucune trace', () => {
    const texte = fichier('aucune').toString('latin1')
    expect(texte).not.toMatch(/\/ByteRange|\/Sig\b|\/AcroForm|ETSI\.CAdES/)
  })

  test.each(['aucune', ...SIGNEES] as FormeDeSignature[])(
    '%s : le fichier ne depend pas de l instant ou il est fabrique',
    async (signature) => {
      // pdf-lib date tout document qu'il cree, a la seconde pres. Si le fichier
      // d'essai gardait cette date, deux fabrications a cheval sur un changement
      // de seconde differeraient, et la comparaison octet pour octet ci-dessus
      // echouerait une fois de temps en temps. Seule l'horloge est simulee : les
      // minuteries restent vraies.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-06-15T08:00:00Z') })
      try {
        const plusTard = await justificatifFictif(ecrire, { code: CODE, signature })
        expect(plusTard.equals(fichier(signature))).toBe(true)
      } finally {
        vi.useRealTimers()
      }
    },
  )
})

describe('le coffre recoit le justificatif tel quel', () => {
  test.each(SIGNEES)('%s : les controles du depot ne le refusent pas', async (forme) => {
    const pdf = fichier(forme)
    expect(verifierContenu(pdf)).toEqual({ accepte: true, type: 'application/pdf' })
    // Le controle du moteur documentaire : structure, nombre de pages, dimensions.
    await expect(verifierDocument(pdf, 'application/pdf')).resolves.toBeUndefined()
  })

  test.each(SIGNEES)('%s : le garant le retrouve a l octet pres, signature comprise', (forme) => {
    const pdf = fichier(forme)
    const cle = nouvelleCle()
    const rendu = ouvrir(sceller(pdf, cle), cle)
    expect(rendu.equals(pdf)).toBe(true)
    expect(intervalles(rendu)).toEqual(intervalles(pdf))
  })

  test('une copie sans signature est recue aussi : le coffre ne trie pas', async () => {
    const pdf = fichier('aucune')
    expect(verifierContenu(pdf)).toEqual({ accepte: true, type: 'application/pdf' })
    await expect(verifierDocument(pdf, 'application/pdf')).resolves.toBeUndefined()
  })
})

describe('ce que l agence ouvre', () => {
  test.each(SIGNEES)(
    '%s : une image de la page, qui n a plus la signature du fichier depose',
    async (forme) => {
      const copie = await rasteriserAvecPages(fichier(forme), 'application/pdf', FILIGRANE)
      expect(copie.pages).toBe(1)
      const texte = copie.pdf.toString('latin1')
      expect(texte.startsWith('%PDF-')).toBe(true)
      expect(texte).not.toMatch(/\/ByteRange|\/Sig\b|\/AcroForm|ETSI\.CAdES|\/Annots/)
      const relu = await PDFDocument.load(copie.pdf)
      expect(relu.catalog.lookup(PDFName.of('AcroForm'))).toBeUndefined()
      // pdf-lib tend une liste vide a qui la demande : aucune annotation n'y figure.
      expect(relu.getPage(0).node.Annots()?.size() ?? 0).toBe(0)
      // C'est pourquoi les textes de l'agence lui disent de ne pas la soumettre au
      // service de verification en ligne : il n'y trouverait aucune signature.
    },
  )

  test('le QR code se relit sur cette image, sous le filigrane', async () => {
    const original = fichier('revision_ajoutee')
    const nue = await rasteriserAvecPages(original, 'application/pdf', '')
    const marquee = await rasteriserAvecPages(original, 'application/pdf', FILIGRANE)
    // A la resolution de l'image elle-meme, 150 points par pouce, sans agrandissement.
    const echelle = 150 / 72
    const [sans, avec] = await Promise.all([
      pixelsDuPdf(nue.pdf, echelle),
      pixelsDuPdf(marquee.pdf, echelle),
    ])
    expect((await codesLus(lire, avec)).map((c) => c.texte)).toEqual([CODE])
    expect((await codesLus(lire, sans)).map((c) => c.texte)).toEqual([CODE])

    // Le filigrane passe bien sur le code : dans son carre, des pixels different.
    const cote = Math.round((35 / 25.4) * 150)
    const gauche = Math.round(((595.28 - 60) / 72) * 150) - cote
    const haut = Math.round(((841.89 - 500) / 72) * 150) - cote
    let differents = 0
    for (let y = haut; y < haut + cote; y++)
      for (let x = gauche; x < gauche + cote; x++) {
        const i = (y * avec.width + x) * 4
        if (Math.abs(avec.data[i]! - sans.data[i]!) > 8) differents += 1
      }
    expect(avec.width).toBe(sans.width)
    expect(differents).toBeGreaterThan(200)
  })

  test('la copie d un justificatif sans signature se lit de la meme facon', async () => {
    const copie = await rasteriserAvecPages(fichier('aucune'), 'application/pdf', FILIGRANE)
    const pixels = await pixelsDuPdf(copie.pdf, 150 / 72)
    expect((await codesLus(lire, pixels)).map((c) => c.texte)).toEqual([CODE])
  })
})
