import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import { auditerAccessibilite } from './audit-accessibilite.mjs'
import { parcourirExport } from './parcours-exports-navigateur.mjs'

/**
 * Les fichiers d'une archive ZIP sans compression, lus depuis son repertoire
 * central : le format lui-meme, sans le code qui compose l'archive.
 */
function fichiersDuZip(zip) {
  const fin = zip.length - 22
  assert.equal(zip.readUInt32LE(fin), 0x06054b50, 'Fin d archive introuvable')
  const fichiers = new Map()
  let p = zip.readUInt32LE(fin + 16)
  for (let reste = zip.readUInt16LE(fin + 10); reste > 0; reste--) {
    assert.equal(zip.readUInt32LE(p), 0x02014b50, 'Repertoire central illisible')
    assert.equal(zip.readUInt16LE(p + 10), 0, 'Un fichier signe ne se compresse pas')
    const taille = zip.readUInt32LE(p + 24)
    const longueurNom = zip.readUInt16LE(p + 28)
    const local = zip.readUInt32LE(p + 42)
    const debut = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    fichiers.set(
      zip.subarray(p + 46, p + 46 + longueurNom).toString('latin1'),
      zip.subarray(debut, debut + taille),
    )
    p += 46 + longueurNom + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32)
  }
  return fichiers
}

/** Un jour du registre (AAAA-MM-JJ) en toutes lettres, comme l'espace l'ecrit. */
const enLettres = (jour) =>
  new Date(`${jour}T00:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
const jourPlus = (jour, n) =>
  new Date(Date.parse(`${jour}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

/**
 * Le registre des cautionnements (migration 0111), une fois l'acte archive
 * par le parcours qui precede : ce que l'agence lit du cautionnement sur le
 * suivi de l'acte, ce qu'elle y note, le dossier de mise en jeu, le registre
 * avec sa recherche et son export, puis la page du renouvellement.
 *
 * L'engagement du dossier prend fin dans soixante jours : le nombre de jours
 * affiche peut perdre une unite si minuit sonne a Paris pendant le parcours.
 */
export async function parcourirRegistre(page, site, id, moteur, largeur, fixture, visiter, outils) {
  const { originaux, locataire, logement, telecharger, sectionTitree } = outils
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const echeance = fixture.echeance()
  const faits = () => fixture.journal().map((f) => [f.action, f.agence, f.acces])

  // Le suivi de l'acte dit le cautionnement : les parties telles que l'agence
  // les a saisies, l'engagement tel que le dossier l'enoncait, et d'ou cela vient.
  await page.goto(`${site}/espace/actes/${id}`)
  const section = sectionTitree(page, 'Cautionnement')
  await section.waitFor()
  const lu = async (zone = section) => (await zone.innerText()).replace(/\s+/g, ' ')
  const texte = await lu()
  for (const attendu of [
    `Locataire : ${locataire}`,
    `Logement : ${logement}`,
    'Engagement : Caution solidaire · loyers et charges · plafond de 36 000,00 €',
    `Durée : Jusqu’au ${enLettres(echeance)}`,
    'D’après le dossier et votre saisie au dépôt du PDF.',
    'Rien pour l’instant.',
  ])
    assert(texte.includes(attendu), `Cautionnement sans « ${attendu} »`)
  assert.match(texte, /Fin dans (59|60) jours/)
  // Un acte de test n'ouvre pas de dossier reel : il ne se renouvelle pas.
  const renouveler = section.getByRole('link', { name: 'Renouveler ce cautionnement', exact: true })
  assert.equal(await renouveler.count(), 0, 'Un acte de test ne se renouvelle pas')

  // L'agence note la fin du bail, au clavier : la fin la plus proche l'emporte.
  const finBail = jourPlus(echeance, -30)
  const dernierJour = section.getByLabel('Dernier jour du bail', { exact: true })
  await dernierJour.fill(finBail)
  await section.getByRole('button', { name: 'Noter la fin du bail', exact: true }).focus()
  await page.keyboard.press('Enter')
  await section.getByRole('status').filter({ hasText: 'C’est noté.' }).waitFor()
  const note = section
    .getByRole('listitem')
    .filter({ hasText: `Fin du bail le ${enLettres(finBail)}` })
  await note.waitFor()
  await section.getByText(/^Fin dans (29|30) jours$/).waitFor()
  assert.deepEqual(
    fixture.evenements().map((e) => [e.nature, e.effet_le, e.recu_le, e.annule]),
    [['fin_bail', finBail, null, false]],
    'La fin du bail est notee une fois, sans date de reception',
  )
  assert.equal(await dernierJour.count(), 0, 'Un evenement note ne se note pas deux fois')
  await visiter(`/espace/actes/${id}`, 'acte-evenement-note')
  await note.waitFor()
  // Elle l'annule : la saisie n'est plus en vigueur, et reste en base.
  await note.getByRole('button', { name: 'Annuler cette saisie', exact: true }).click()
  await section.getByRole('status').filter({ hasText: 'Saisie annulée.' }).waitFor()
  await section.getByText('Rien pour l’instant.', { exact: true }).waitFor()
  await section.getByText(/^Fin dans (59|60) jours$/).waitFor()
  await dernierJour.waitFor()
  assert.deepEqual(
    fixture.evenements().map((e) => e.annule),
    [true],
    'Une saisie annulee n est pas effacee',
  )

  // Le dossier de mise en jeu : les fichiers signes tels quels, leur
  // bordereau, et une ligne au journal de l'acte avant le premier octet.
  assert(!faits().some(([action]) => action === 'mise_en_jeu'))
  const archive = fichiersDuZip(
    await telecharger(
      page,
      section.getByRole('link', { name: 'Télécharger le dossier de mise en jeu', exact: true }),
      `cloison-mise-en-jeu-${id.slice(0, 8)}.zip`,
    ),
  )
  assert.deepEqual(
    [...archive.keys()],
    [
      'bordereau.pdf',
      'acte-signe.pdf',
      'preuve-de-signature.pdf',
      'attestation-remise-du-bail.pdf',
    ],
  )
  assert(archive.get('acte-signe.pdf').equals(originaux.acte), 'L acte signe sort tel quel')
  assert(
    archive.get('preuve-de-signature.pdf').equals(originaux.preuve),
    'La preuve de signature sort telle quelle',
  )
  assert.equal(
    (await PDFDocument.load(archive.get('bordereau.pdf'))).getTitle(),
    'Dossier de mise en jeu du cautionnement',
  )
  assert.equal(
    (await PDFDocument.load(archive.get('attestation-remise-du-bail.pdf'))).getTitle(),
    'Attestation de remise du bail à la caution',
  )
  assert.deepEqual(
    faits().at(-1),
    ['mise_en_jeu', true, false],
    'Le telechargement est note au journal, sous le compte de l agence',
  )

  // Le registre : la ligne de l'acte, avec ce qu'il dit des parties.
  await visiter('/espace/cautionnements', 'cautionnements')
  await page.getByRole('heading', { name: 'Cautionnements', exact: true, level: 1 }).waitFor()
  const filtres = page.getByRole('navigation', { name: 'Afficher', exact: true })
  assert.equal(
    await filtres.getByRole('link', { name: 'En cours', exact: true }).getAttribute('aria-current'),
    'page',
  )
  const carte = page.locator('li.panneau-espace').filter({ hasText: 'Essai Fictif' })
  const texteCarte = await lu(carte)
  for (const attendu of [
    `Locataire : ${locataire}`,
    `Logement : ${logement}`,
    `Durée : Jusqu’au ${enLettres(echeance)}`,
    'Environnement de test : cet acte n’engage personne.',
  ])
    assert(texteCarte.includes(attendu), `Registre sans « ${attendu} »`)
  assert.equal(
    await carte
      .getByRole('link', { name: 'Ouvrir le suivi de l’acte', exact: true })
      .getAttribute('href'),
    `/espace/actes/${id}`,
  )

  // La recherche compare des noms chiffres, cote serveur, sans accent ni
  // casse ; elle ne s'ecrit jamais dans l'adresse de la page.
  const champ = page
    .getByRole('search')
    .getByLabel('Rechercher un locataire, un garant ou un logement', { exact: true })
  const reponse = (attendu) => page.getByRole('status').filter({ hasText: attendu }).waitFor()
  await champ.fill('ESSAI lea recette')
  await champ.press('Enter')
  await reponse('1 cautionnement correspond à « ESSAI lea recette ».')
  await carte.waitFor()
  assert.equal(new URL(page.url()).search, '', 'La recherche ne s ecrit pas dans l adresse')
  await champ.fill('introuvable')
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click()
  await reponse('Aucun cautionnement ne correspond à « introuvable ».')
  assert.equal(await carte.count(), 0, 'Une recherche sans resultat ne montre aucune ligne')
  assert(await sansDebordement())
  await auditerAccessibilite(page, nom('cautionnements-recherche'))
  await page.getByRole('button', { name: 'Effacer la recherche', exact: true }).click()
  await carte.waitFor()
  assert.equal(await champ.inputValue(), '', 'Effacer vide aussi le champ')

  // L'export suit l'affichage, porte les noms, et se note au journal de l'acte.
  await parcourirExport(page, 'cautionnements', id, [
    locataire,
    logement,
    'Essai Fictif',
    '"36000,00"',
  ])
  assert.deepEqual(
    faits().filter(([action]) => action === 'registre_exporte'),
    [['registre_exporte', true, false]],
    'Un seul export a atteint la base, et il est note au journal',
  )

  // Un autre affichage, au clavier : rien n'est termine.
  await filtres.getByRole('link', { name: 'Terminés', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.searchParams.get('filtre') === 'termines')
  await page.getByText('Aucun cautionnement terminé.', { exact: true }).waitFor()
  await page.getByText('« Terminé » signifie', { exact: false }).waitFor()
  assert(await sansDebordement())
  await auditerAccessibilite(page, nom('cautionnements-termines'))

  // Le renouvellement. Pour un acte de test, sa page n'existe pas.
  await page.goto(`${site}/espace/actes/${id}/renouveler`)
  await page.getByRole('heading', { name: 'Cette page est introuvable.', exact: true }).waitFor()
  // Le meme acte, signe en production : le suivi propose de le renouveler.
  fixture.environnement('production')
  try {
    await page.goto(`${site}/espace/actes/${id}`)
    await renouveler.focus()
    await page.keyboard.press('Enter')
    await page.waitForURL((u) => u.pathname === `/espace/actes/${id}/renouveler`)
    await visiter(`/espace/actes/${id}/renouveler`, 'renouvellement')
    const precedent = await lu(sectionTitree(page, 'L’acte à renouveler'))
    for (const attendu of [
      'Garant : Essai Fictif',
      `Locataire : ${locataire}`,
      `Logement : ${logement}`,
      `Durée : Jusqu’au ${enLettres(echeance)}`,
    ])
      assert(precedent.includes(attendu), `Renouvellement sans « ${attendu} »`)
    assert.equal(
      await page.locator('input[name="renouvelle"]').inputValue(),
      id,
      'Le dossier ouvert designera l acte qu il renouvelle',
    )
    // Entre-temps, un autre dossier renouvelle l'acte : l'action le lit dans
    // le registre et refuse avant d'ouvrir quoi que ce soit.
    const autre = randomUUID()
    fixture.renouveler(autre)
    const courriel = page.locator('input[name="courriel"]')
    await courriel.fill('locataire@example.invalid')
    await courriel.press('Enter')
    await page
      .getByRole('alert')
      .filter({ hasText: 'Ce cautionnement ne peut pas être renouvelé depuis cette page.' })
      .waitFor()
    // Rechargee, la page dit ou il en est, et ne propose plus d'ouvrir un dossier.
    await page.reload()
    await page
      .getByRole('status')
      .filter({ hasText: 'Un dossier de renouvellement est ouvert pour cet acte.' })
      .waitFor()
    assert.equal(
      await page
        .getByRole('link', { name: 'Ouvrir le dossier de renouvellement', exact: true })
        .getAttribute('href'),
      `/espace/dossiers/${autre}`,
    )
    assert.equal(await page.locator('input[name="renouvelle"]').count(), 0)
    assert(await sansDebordement())
    await auditerAccessibilite(page, nom('renouvellement-en-cours'))
    // Le suivi de l'acte le dit aussi : un seul renouvellement a la fois.
    await page.goto(`${site}/espace/actes/${id}`)
    await section.getByText('Renouvellement en cours', { exact: false }).waitFor()
    assert.equal(await renouveler.count(), 0, 'Un seul renouvellement a la fois')
  } finally {
    fixture.renouveler(null)
    fixture.environnement('sandbox')
  }
  console.log(
    `OK : registre ${moteur.name()} ${largeur}, cautionnement sur le suivi de l acte, fin de bail notee puis annulee, dossier de mise en jeu intact et journalise, recherche sans adresse, export nominatif journalise, renouvellement refuse quand un autre est en cours`,
  )
}
