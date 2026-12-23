import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { GlobalFonts, createCanvas } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'

/** Une photo d'essai : une page de couleur unie, au format d'un telephone. */
function photo(nom, couleur, type = 'image/jpeg') {
  const toile = createCanvas(1200, 1600)
  const ctx = toile.getContext('2d')
  ctx.fillStyle = couleur
  ctx.fillRect(0, 0, 1200, 1600)
  return { name: nom, mimeType: type, buffer: toile.toBuffer(type) }
}

/**
 * Une page de texte photographiee, nette ou floue.
 *
 * La police est celle que le moteur documentaire embarque : le parcours ne
 * depend d'aucune police installee sur la machine. `flou` est le rayon d'un
 * flou gaussien, en pixels de la photo.
 */
function pageDeTexte(nom, flou = 0) {
  if (!GlobalFonts.has('EssaiDepot'))
    GlobalFonts.registerFromPath(
      createRequire(import.meta.url).resolve(
        'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf',
      ),
      'EssaiDepot',
    )
  const nette = createCanvas(1200, 1600)
  const ctx = nette.getContext('2d')
  ctx.fillStyle = '#f7f5f0'
  ctx.fillRect(0, 0, 1200, 1600)
  ctx.fillStyle = '#1c1c1c'
  ctx.font = '20px EssaiDepot'
  for (let ligne = 0; ligne < 46; ligne += 1)
    ctx.fillText(
      `Bulletin de paie fictif, ligne ${ligne + 1} : net a payer 1 ${ligne}54,00 euros`,
      80,
      90 + ligne * 32,
    )
  if (!flou) return { name: nom, mimeType: 'image/jpeg', buffer: nette.toBuffer('image/jpeg', 85) }
  const floue = createCanvas(1200, 1600)
  const voile = floue.getContext('2d')
  voile.fillStyle = '#f7f5f0'
  voile.fillRect(0, 0, 1200, 1600)
  voile.filter = `blur(${flou}px)`
  voile.drawImage(nette, 0, 0)
  return { name: nom, mimeType: 'image/jpeg', buffer: floue.toBuffer('image/jpeg', 85) }
}

/** L'annee de revenus du dernier avis attendu, comme `anneeAttendue` cote serveur. */
function anneeAttendue() {
  const [annee, mois] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .split('-')
    .map(Number)
  return mois >= 9 ? annee - 1 : annee - 2
}

/** Ce que le champ enverrait : son seul fichier, lu dans la page. */
async function fichierDuChamp(champ) {
  return champ.evaluate(async (input) => ({
    nombre: input.files.length,
    type: input.files[0]?.type,
    octets: Array.from(new Uint8Array(await input.files[0].arrayBuffer())),
  }))
}

export async function parcourirDepot(page, site, moteur, largeur) {
  await page.goto(site + '/garant')
  const champ = page.locator('input[type="file"]').first()
  const formulaire = champ.locator('xpath=..')
  const envoyer = formulaire.getByRole('button', { name: 'Déposer le fichier sélectionné' })
  let envois = 0
  const compter = (requete) => {
    if (requete.method() === 'POST' && new URL(requete.url()).pathname === '/garant') envois++
  }
  page.on('request', compter)
  try {
    // L'envoi n'apparait qu'une fois un fichier choisi, apres l'hydratation.
    await envoyer.waitFor({ state: 'detached' })
    assert.equal(await champ.evaluate((input) => input.validity.valueMissing), true)
    await champ.setInputFiles({
      name: 'vide.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(0),
    })
    await formulaire.getByRole('alert').filter({ hasText: 'non vide' }).waitFor()
    await envoyer.click()
    await champ.setInputFiles({
      name: 'trop-grand.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(4 * 1024 * 1024 + 1),
    })
    await formulaire.getByRole('alert').filter({ hasText: 'dépasse 4 Mo' }).waitFor()
    assert.equal(await champ.getAttribute('aria-invalid'), 'true')
    await envoyer.click()
    await page.waitForTimeout(150)
    assert.equal(envois, 0, 'Aucun envoi des fichiers invalides')
    await champ.setInputFiles({
      name: 'selection.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-fictif'),
    })
    await formulaire.getByRole('status').filter({ hasText: 'selection.pdf' }).waitFor()
    assert.equal(await champ.evaluate((input) => input.checkValidity()), true)
    assert.equal(await formulaire.getByRole('alert').count(), 0)
    await formulaire.getByRole('button', { name: 'Annuler la sélection' }).click()
    assert.equal(await champ.inputValue(), '')
    assert.equal(await champ.evaluate((input) => input.validity.valueMissing), true)
    assert.equal(await envoyer.count(), 0)
    await champ.setInputFiles({
      name: 'autre.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-fictif'),
    })
    await formulaire.getByRole('status').filter({ hasText: 'autre.pdf' }).waitFor()
    await formulaire.evaluate((form) => form.reset())
    await formulaire
      .getByRole('button', { name: 'Annuler la sélection' })
      .waitFor({ state: 'hidden' })
    assert.equal(await champ.inputValue(), '')

    // Plusieurs photos choisies d'un coup partent en un seul PDF, dans l'ordre.
    const reunies = (nombre) =>
      formulaire
        .getByRole('status')
        .filter({ hasText: `${nombre} pages réunies en un seul PDF` })
        .waitFor()
    await champ.setInputFiles([
      photo('page-1.jpg', '#c00000'),
      photo('page-2.jpg', '#00a000'),
      photo('page-3.jpg', '#0000c0'),
    ])
    await reunies(3)
    let envoi = await fichierDuChamp(champ)
    assert.equal(envoi.nombre, 1, 'Un seul fichier part, pas trois photos')
    assert.equal(envoi.type, 'application/pdf')
    assert.equal((await PDFDocument.load(Buffer.from(envoi.octets))).getPageCount(), 3)
    assert.equal(await champ.evaluate((input) => input.checkValidity()), true)
    await envoyer.waitFor()

    // Sur un telephone, l'appareil photo rend une page a la fois : on en ajoute.
    const ajout = formulaire.locator('input[type="file"]').nth(1)
    await ajout.setInputFiles(photo('page-4.png', '#c0c000', 'image/png'))
    await reunies(4)
    envoi = await fichierDuChamp(champ)
    assert.equal((await PDFDocument.load(Buffer.from(envoi.octets))).getPageCount(), 4)
    await formulaire.getByRole('button', { name: 'Retirer la dernière page' }).click()
    await reunies(3)

    // Un PDF glisse dans un ajout est refuse sans perdre les pages deja reunies.
    await ajout.setInputFiles({
      name: 'autre.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-fictif'),
    })
    await formulaire.getByRole('alert').filter({ hasText: 'uniquement des photos' }).waitFor()
    envoi = await fichierDuChamp(champ)
    assert.equal((await PDFDocument.load(Buffer.from(envoi.octets))).getPageCount(), 3)
    await formulaire.getByRole('button', { name: 'Annuler la sélection' }).click()
    assert.equal(await champ.inputValue(), '')

    // Un choix qui melange photo et PDF ne laisse rien partir.
    await champ.setInputFiles([
      photo('page-1.jpg', '#c00000'),
      { name: 'autre.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fictif') },
    ])
    await formulaire.getByRole('alert').filter({ hasText: 'uniquement des photos' }).waitFor()
    assert.equal(await champ.inputValue(), '')
    assert.equal(await envoyer.count(), 0)

    // Une photo seule reste une photo, et devient un PDF des la deuxieme page.
    await champ.setInputFiles(photo('recto.jpg', '#c00000'))
    await formulaire.getByRole('status').filter({ hasText: 'recto.jpg' }).waitFor()
    assert.equal((await fichierDuChamp(champ)).type, 'image/jpeg')
    await ajout.setInputFiles(photo('verso.jpg', '#00a000'))
    await reunies(2)
    await formulaire.getByRole('button', { name: 'Retirer la dernière page' }).click()
    await formulaire.getByRole('status').filter({ hasText: 'recto.jpg' }).waitFor()
    assert.equal((await fichierDuChamp(champ)).type, 'image/jpeg')
    await formulaire.getByRole('button', { name: 'Annuler la sélection' }).click()
    assert.equal(await formulaire.locator('input[type="file"]').count(), 1)

    // Une photo nette ne dit rien. Une photo floue est signalee avant l'envoi,
    // et le depot reste possible : c'est un avis, pas un refus.
    const flou = formulaire.getByRole('status').filter({ hasText: /sembl(e|ent) floue/ })
    // Le rappel n'apparait qu'une fois la photo jugee : a ce moment, l'avis est rendu.
    const jugee = formulaire.getByRole('status').filter({ hasText: 'pas encore déposé' })
    await champ.setInputFiles(pageDeTexte('nette.jpg'))
    await formulaire.getByRole('status').filter({ hasText: 'nette.jpg' }).waitFor()
    await jugee.waitFor()
    assert.equal(await flou.count(), 0, 'Une page nette ne doit pas etre dite floue')
    await champ.setInputFiles(pageDeTexte('floue.jpg', 6))
    await formulaire.getByRole('status').filter({ hasText: 'floue.jpg' }).waitFor()
    await flou.filter({ hasText: 'Cette photo semble floue' }).waitFor()
    assert.equal(await formulaire.getByRole('alert').count(), 0)
    assert.equal(await champ.evaluate((input) => input.checkValidity()), true)
    assert.equal(await envoyer.isEnabled(), true)
    // Parmi plusieurs pages, la page floue est nommee par son numero.
    await ajout.setInputFiles(pageDeTexte('nette-2.jpg'))
    await reunies(2)
    await flou.filter({ hasText: 'La page 1 semble floue' }).waitFor()
    await ajout.setInputFiles(pageDeTexte('floue-3.jpg', 6))
    await reunies(3)
    await flou.filter({ hasText: 'Les pages 1 et 3 semblent floues' }).waitFor()
    await formulaire.getByRole('button', { name: 'Retirer la dernière page' }).click()
    await reunies(2)
    await flou.filter({ hasText: 'La page 1 semble floue' }).waitFor()
    await formulaire.getByRole('button', { name: 'Annuler la sélection' }).click()
    assert.equal(await flou.count(), 0, 'L avis de flou part avec la selection')

    // « Ou trouver ce document » : replie par defaut, et le site officiel
    // s'ouvre dans un autre onglet, sans dire d'ou l'on vient.
    const aide = page.locator('#piece-avis_imposition details')
    assert.equal(await aide.evaluate((element) => element.open), false)
    await aide.locator('summary').click()
    await aide.getByText('espace Finances publiques').waitFor()
    const officiel = aide.getByRole('link', { name: /impots\.gouv\.fr/ })
    assert.equal(await officiel.getAttribute('href'), 'https://www.impots.gouv.fr/')
    assert.equal(await officiel.getAttribute('target'), '_blank')
    assert.equal(await officiel.getAttribute('rel'), 'noopener noreferrer')
    assert((await officiel.boundingBox()).height >= 44, 'Lien officiel trop petit pour un doigt')
    assert(
      (await aide.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 1,
      'L aide deborde de sa piece',
    )
    await aide.locator('summary').click()
    assert.equal(await aide.evaluate((element) => element.open), false)
    // Une aide par piece, et sous la piece d'identite celle du justificatif (ADR 0038).
    assert.equal(await page.locator('#pieces details').count(), 6)

    assert.equal(envois, 0)

    // Ce que le depot de l'avis vient de dire : une annee reconnue, un avis
    // ancien, un fichier sans code. Rien pour une valeur que le serveur n'ecrit pas.
    const attendue = anneeAttendue()
    const piece = page.locator('#piece-avis_imposition')
    await page.goto(`${site}/garant?deposee=avis_imposition&avis=${attendue}`)
    await piece
      .getByRole('status')
      .filter({ hasText: `Avis d’impôt reconnu : il porte sur les revenus de ${attendue}.` })
      .waitFor()
    assert.equal(await piece.getByText('L’agence attend le dernier').count(), 0)
    await page.goto(`${site}/garant?deposee=avis_imposition&avis=${attendue - 1}`)
    await piece
      .getByRole('status')
      .filter({ hasText: `celui des revenus de ${attendue}` })
      .waitFor()
    assert.equal(await piece.getByText('Avis d’impôt reconnu').count(), 0)
    await page.goto(`${site}/garant?deposee=avis_imposition&avis=sans_code`)
    await piece.getByRole('status').filter({ hasText: 'Ce n’est pas un refus' }).waitFor()
    await page.goto(`${site}/garant?deposee=avis_imposition&avis=authentique`)
    await piece.getByRole('status').filter({ hasText: 'Pièce déposée.' }).waitFor()
    assert.deepEqual((await piece.getByRole('status').allTextContents()).filter(Boolean), [
      'Pièce déposée.',
    ])
    assert.equal(await page.getByText('2D-Doc').count(), 0)

    console.log(
      `OK : depot ${moteur.name()} ${largeur}, taille, vide, remplacement, annulation, pages reunies, photo floue, aide et avis reconnu`,
    )
  } finally {
    page.off('request', compter)
  }
}
