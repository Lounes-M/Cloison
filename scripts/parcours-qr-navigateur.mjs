import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

let lecteur

/**
 * Les QR codes d'une image, relus par zxing : un moteur de la famille de ceux
 * des telephones, et pas celui qui a dessine le code.
 */
async function codesLus(image) {
  if (!lecteur) {
    const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader')
    const binaire = readFileSync(
      createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'),
    )
    await prepareZXingModule({
      overrides: {
        wasmBinary: binaire.buffer.slice(
          binaire.byteOffset,
          binaire.byteOffset + binaire.byteLength,
        ),
      },
      fireImmediately: true,
    })
    lecteur = readBarcodes
  }
  const lus = await lecteur(new Uint8Array(image), { formats: ['QRCode'], tryHarder: true })
  return lus.map((l) => ({ texte: l.text, niveau: l.ecLevel, erreur: l.error }))
}

async function octets(telechargement) {
  const flux = await telechargement.createReadStream()
  assert(flux, 'Fichier telecharge illisible')
  const blocs = []
  for await (const bloc of flux) blocs.push(bloc)
  return Buffer.concat(blocs)
}

/**
 * Le QR code d'un logement, cote agence, puis cote candidat.
 *
 * Le code affiche est photographie tel que l'ecran le rend, et relu : la
 * preuve porte sur ce qu'un telephone verrait, pas sur le balisage. Les trois
 * fichiers sont telecharges par leurs liens, au clavier pour le premier.
 */
export async function parcourirQr(page, site, id, moteur, largeur) {
  await page.goto(`${site}/espace/logements/${id}`)
  const lien = await page.locator('#lien-candidature').inputValue()
  assert.match(lien, /^https?:\/\/[^/]+\/candidater\/c{32}$/, 'Lien de candidature inattendu')
  const marque = `${lien}?via=fiche`
  const attendu = [{ texte: marque, niveau: 'Q', erreur: '' }]

  await page.getByRole('heading', { name: 'QR code et fiche de visite', exact: true }).waitFor()
  const dessin = page.getByRole('img', {
    name: 'QR code du lien de candidature du logement « T2 fictif, 3e étage »',
    exact: true,
  })
  assert.equal(await dessin.count(), 1, 'Un seul QR code sur la page du logement')
  await dessin.scrollIntoViewIfNeeded()
  const boite = await dessin.boundingBox()
  assert(boite, 'QR code non rendu')
  assert(Math.abs(boite.width - boite.height) < 1, 'Le QR code doit rester carre')
  assert(boite.width >= 200, `QR code trop petit pour etre montre : ${boite.width}px`)
  assert(boite.x >= 0 && boite.x + boite.width <= largeur, 'QR code hors de l ecran')
  // Sombre sur clair, par les couleurs de la charte : un code inverse ne se lit pas partout.
  const couleurs = await dessin.evaluate((svg) => {
    // La couleur d'un jeton de la charte, telle que le navigateur la resout.
    const rvb = (jeton) => {
      const sonde = document.createElement('span')
      sonde.style.color = `var(${jeton})`
      document.body.append(sonde)
      const couleur = getComputedStyle(sonde).color
      sonde.remove()
      return couleur
    }
    return {
      fond: getComputedStyle(svg.querySelector('rect')).fill,
      modules: getComputedStyle(svg.querySelector('path')).fill,
      papier: rvb('--color-paper'),
      encre: rvb('--color-ink'),
    }
  })
  assert.equal(couleurs.fond, couleurs.papier, 'Le fond du QR code doit etre clair')
  assert.equal(couleurs.modules, couleurs.encre, 'Les modules du QR code doivent etre sombres')
  assert.deepEqual(await codesLus(await dessin.screenshot()), attendu, 'QR code affiche illisible')

  // La fiche dans la langue de l'espace, au clavier.
  const fiche = page.getByRole('link', {
    name: 'Télécharger la fiche de visite (PDF)',
    exact: true,
  })
  await fiche.focus()
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  assert.equal(pdf.suggestedFilename(), 'fiche-visite-t2-fictif-3e-etage.pdf')
  const contenu = (await octets(pdf)).toString('latin1')
  assert(contenu.startsWith('%PDF-'), 'La fiche de visite doit etre un PDF')
  // Le code et l'adresse de la fiche se cliquent, vers le lien marque.
  assert.equal(contenu.split(`/URI (${marque})`).length - 1, 2, 'Liens de la fiche inattendus')

  const anglaise = page.getByRole('link', { name: 'Fiche en anglais (PDF)', exact: true })
  const [pdfAnglais] = await Promise.all([page.waitForEvent('download'), anglaise.click()])
  assert.equal(pdfAnglais.suggestedFilename(), 'viewing-sheet-t2-fictif-3e-etage.pdf')
  const marqueAnglaise = marque.replace('/candidater/', '/en/candidater/')
  assert.equal(
    (await octets(pdfAnglais)).toString('latin1').split(`/URI (${marqueAnglaise})`).length - 1,
    2,
    'Liens de la fiche anglaise inattendus',
  )

  const image = page.getByRole('link', { name: 'Télécharger le QR code (PNG)', exact: true })
  const [png] = await Promise.all([page.waitForEvent('download'), image.click()])
  assert.equal(png.suggestedFilename(), 'qr-candidature-t2-fictif-3e-etage.png')
  assert.deepEqual(await codesLus(await octets(png)), attendu, 'Image du QR code illisible')

  // Un identifiant mal forme : un refus court, jamais un fichier.
  for (const chemin of ['fiche', 'qr']) {
    const refus = await page.request.get(`${site}/espace/logements/pas-un-identifiant/${chemin}`)
    assert.equal(refus.status(), 404)
    assert.equal(refus.headers()['cache-control'], 'private, no-store')
    assert.equal(await refus.text(), 'Fiche indisponible pour ce logement.')
  }

  // Cote candidat : le lien scanne garde sa marque jusqu'au formulaire, le lien nu n'en a pas.
  const code = 'c'.repeat(32)
  for (const prefixe of ['', '/en']) {
    await page.goto(`${site}${prefixe}/candidater/${code}?via=fiche`)
    await page.locator('h1').first().waitFor()
    assert.equal(await page.locator('input[name="candidature"]').inputValue(), code)
    assert.equal(await page.locator('input[name="origine"]').inputValue(), 'fiche')
    await page.goto(`${site}${prefixe}/candidater/${code}?via=affiche`)
    await page.locator('h1').first().waitFor()
    assert.equal(await page.locator('input[name="candidature"]').inputValue(), code)
    assert.equal(
      await page.locator('input[name="origine"]').count(),
      0,
      'Marque inconnue transmise',
    )
  }
  console.log(
    `OK : QR code ${moteur.name()} ${largeur}, code affiche relu, fiche en deux langues, image relue, marque d origine jusqu au formulaire`,
  )
}
