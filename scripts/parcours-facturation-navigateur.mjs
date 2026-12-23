import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { auditerAccessibilite } from './audit-accessibilite.mjs'

/**
 * La facturation mensuelle (migration 0116) sur la page des reglements de
 * l'agence, apres le reglement a l'acte que le parcours precedent vient de
 * jouer : les coordonnees saisies au clavier, avec un refus qui rend la
 * saisie ; le mandat ; les factures, leur document et leur reglement ; la page
 * en anglais ; puis ce qu'en lit un membre qui n'administre pas l'agence.
 *
 * Le harnais n'a pas de prestataire de paiement : signer un mandat ou regler
 * une facture aboutit au refus prudent, sans quitter le site. Ce que la base
 * a reserve avant ce refus se lit dans la fixture.
 */
export async function parcourirFacturation(page, site, moteur, largeur, fixture, visiter, outils) {
  const { factures, telecharger, sectionTitree } = outils
  const [refusee, reglee] = factures
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const lu = async (zone) => (await zone.innerText()).replace(/\s+/g, ' ')
  const coordonnees = sectionTitree(page, 'Coordonnées de facturation')
  const mandat = sectionTitree(page, 'Prélèvement SEPA')
  const emises = sectionTitree(page, 'Factures')
  const facture = (f) => emises.getByRole('listitem').filter({ hasText: `Facture n° ${f.numero}` })
  const champ = (libelle) => coordonnees.getByLabel(libelle, { exact: true })
  const enregistrer = coordonnees.getByRole('button', {
    name: 'Enregistrer les coordonnées',
    exact: true,
  })
  const signer = mandat.getByRole('button', {
    name: 'Signer un mandat de prélèvement',
    exact: true,
  })
  const avertissement = coordonnees.getByText('Aucune facture ne peut être émise', { exact: false })

  // Sans coordonnees, aucune facture ne sortira : la page le dit, et le mandat attend.
  await visiter('/espace/facturation', 'facturation-mensuelle')
  await avertissement.waitFor()
  await mandat
    .getByText('Enregistrez d’abord vos coordonnées de facturation.', { exact: true })
    .waitFor()
  assert.equal(await mandat.getByRole('button').count(), 0, 'Pas de mandat sans coordonnees')
  await emises.getByText('Aucune facture pour l’instant.', { exact: true }).waitFor()
  await auditerAccessibilite(page, nom('facturation-sans-coordonnees'))

  // La saisie au clavier. Un numero de TVA d'une autre societe est refuse, et
  // la saisie revient telle quelle : seule la TVA est a corriger.
  await champ('Raison sociale').fill('Agence   Fictive SAS')
  await champ('Adresse').fill('12 rue de la Recette')
  await champ('Code postal').fill('75011')
  await champ('Ville').fill('Paris')
  await champ('Numéro de TVA intracommunautaire').fill('FR40123456789')
  await enregistrer.focus()
  await page.keyboard.press('Enter')
  await coordonnees
    .getByRole('alert')
    .filter({ hasText: 'Ce numéro de TVA ne correspond pas au SIREN de votre agence.' })
    .waitFor()
  assert.equal(await champ('Raison sociale').inputValue(), 'Agence   Fictive SAS')
  assert.equal(await champ('Adresse').inputValue(), '12 rue de la Recette')
  assert.equal(await champ('Code postal').inputValue(), '75011')
  assert.equal(await champ('Ville').inputValue(), 'Paris')
  assert.equal(fixture.facturation().coordonnees, null, 'Un refus n enregistre rien')
  assert(await sansDebordement(), 'Debordement apres un refus de coordonnees')
  await auditerAccessibilite(page, nom('facturation-coordonnees-refusees'))
  // Corrigee, la saisie est enregistree telle que la base l'a resserree.
  await champ('Numéro de TVA intracommunautaire').fill('fr 40 552100554')
  await page.keyboard.press('Enter')
  await coordonnees.getByRole('status').filter({ hasText: 'Coordonnées enregistrées.' }).waitFor()
  assert.deepEqual(fixture.facturation().coordonnees, {
    raison_sociale: 'Agence Fictive SAS',
    adresse: '12 rue de la Recette',
    code_postal: '75011',
    ville: 'Paris',
    tva: 'FR40552100554',
  })
  await signer.waitFor()
  assert.equal(await champ('Raison sociale').inputValue(), 'Agence Fictive SAS')
  assert.equal(await champ('Numéro de TVA intracommunautaire').inputValue(), 'FR40552100554')
  assert.equal(await avertissement.count(), 0, 'L avertissement tombe avec les coordonnees')

  // Le mandat se signe chez le prestataire. Sans lui, la demande est reservee
  // une fois, puis le refus prudent garde l'administrateur sur le site.
  await signer.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.searchParams.get('mandat') === 'indisponible')
  assert.equal(
    new URL(page.url()).origin,
    new URL(site).origin,
    'Aucune sortie vers le prestataire',
  )
  await page.getByRole('status').filter({ hasText: 'Le mandat n’a pas pu être ouvert.' }).waitFor()
  assert.equal(fixture.facturation().demandesMandat, 1, 'Une seule demande de mandat')
  assert(await sansDebordement(), 'Debordement apres le mandat indisponible')

  // Deux factures emises. Celle de novembre a vu son prelevement refuse : sans
  // mandat, elle se regle par carte.
  const pdf = await PDFDocument.create()
  pdf.addPage([595, 842]).drawText(`Facture ${refusee.numero}, recette sans engagement`, {
    x: 40,
    y: 740,
  })
  const document = Buffer.from(await pdf.save())
  fixture.facturer(document)
  await visiter('/espace/facturation', 'facturation-factures')
  const texte = await lu(facture(refusee))
  for (const attendu of [
    'Actes signés en novembre 2026 · 3 actes · Émise le 2 décembre 2026',
    'À régler',
    'Total 87,00 €',
    'Déjà réglé par carte 29,00 €',
    'Reste à régler 58,00 €',
    'Échéance le 1 janvier 2027',
    'Le prélèvement a été refusé : provision insuffisante.',
  ])
    assert(texte.includes(attendu), `Facture sans « ${attendu} » : ${texte}`)
  const gestes = async (f) =>
    (await facture(f).getByRole('button').allInnerTexts()).map((x) => x.trim())
  assert.deepEqual(await gestes(refusee), ['Régler par carte'])
  const soldee = await lu(facture(reglee))
  assert(
    soldee.includes('Actes signés en octobre 2026 · 1 acte · Émise le 2 novembre 2026'),
    soldee,
  )
  assert(soldee.includes('Réglée'), soldee)
  assert(!soldee.includes('Échéance'), 'Une facture reglee n a plus d echeance a rappeler')
  assert.deepEqual(await gestes(reglee), [])
  // Dans la liste des actes, celui que la facture porte la nomme et ne se regle plus seul.
  const acte = page
    .getByRole('listitem')
    .filter({ hasText: /^(?!.*Actes signés).*Facture n° F2026-000002/s })
  await acte.waitFor()
  assert.equal(await acte.getByRole('button').count(), 0, 'Un acte facture ne se regle pas seul')
  assert(await sansDebordement(), 'Debordement des factures')
  await auditerAccessibilite(page, nom('facturation-factures'))

  // Le document remis est celui que la base garde, octet pour octet.
  const lien = (f) => facture(f).getByRole('link', { name: 'Télécharger la facture', exact: true })
  const recu = await telecharger(page, lien(refusee), `facture-${refusee.numero}.pdf`)
  assert(recu.equals(document), 'La facture remise n est pas celle que la base garde')
  assert.equal((await PDFDocument.load(recu)).getPageCount(), 1)
  assert.equal(await lien(reglee).count(), 1, 'Une facture reglee se telecharge toujours')

  // Le reglement par carte, au clavier : reserve une fois, pour le reste a payer.
  const carte = facture(refusee).getByRole('button', { name: 'Régler par carte', exact: true })
  await carte.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.searchParams.get('paiement') === 'indisponible')
  assert.equal(new URL(page.url()).origin, new URL(site).origin, 'Aucune sortie vers Checkout')
  await page
    .getByRole('status')
    .filter({ hasText: 'Le paiement n’a pas pu être confirmé.' })
    .waitFor()
  assert.deepEqual(fixture.facturation().essais, [{ releve: refusee.id, moyen: 'carte' }])

  // Avec un mandat signe : le compte, sa reference, et le prelevement a la demande.
  fixture.mandater()
  await visiter('/espace/facturation', 'facturation-mandat')
  const signe = await lu(mandat)
  assert(
    signe.includes(
      'Mandat signé le 12 octobre 2026, sur le compte se terminant par 2606. Référence du mandat : CLOISON-RECETTE1.',
    ),
    signe,
  )
  assert.deepEqual(
    (await mandat.getByRole('button').allInnerTexts()).map((x) => x.trim()),
    ['Changer de compte bancaire', 'Retirer le mandat'],
  )
  assert.deepEqual(await gestes(refusee), ['Régler par prélèvement', 'Régler par carte'])
  assert.deepEqual(await gestes(reglee), [])
  assert(await sansDebordement(), 'Debordement avec un mandat')
  await auditerAccessibilite(page, nom('facturation-mandat'))
  // La meme page en anglais, dans l'etat qui montre tous ses gestes : la langue
  // de l'espace vient d'un cookie, retire ensuite pour la suite du parcours.
  const contexte = page.context()
  await contexte.addCookies([{ name: 'cloison_langue', value: 'en', url: site }])
  try {
    await visiter('/espace/facturation', 'en-facturation-mandat')
    assert.deepEqual(
      (await sectionTitree(page, 'SEPA direct debit').getByRole('button').allInnerTexts()).map(
        (x) => x.trim(),
      ),
      ['Change bank account', 'Withdraw the mandate'],
    )
    const invoice = sectionTitree(page, 'Invoices')
      .getByRole('listitem')
      .filter({ hasText: `Invoice no. ${refusee.numero}` })
    assert.deepEqual(
      (await invoice.getByRole('button').allInnerTexts()).map((x) => x.trim()),
      ['Pay by direct debit', 'Pay by card'],
    )
    await invoice.getByRole('link', { name: 'Download the invoice', exact: true }).waitFor()
  } finally {
    await contexte.clearCookies({ name: 'cloison_langue' })
  }
  await page.goto(site + '/espace/facturation')
  await mandat.waitFor()
  // L'agence retire son mandat : la page le confirme, et la carte redevient le seul moyen.
  await mandat.getByRole('button', { name: 'Retirer le mandat', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.searchParams.get('mandat') === 'retire')
  await page
    .getByRole('status')
    .filter({ hasText: 'Mandat retiré. Vos prochaines factures se régleront par carte.' })
    .waitFor()
  assert.equal(fixture.facturation().retraits, 1)
  await mandat.getByText('Aucun mandat signé.', { exact: false }).waitFor()
  assert.deepEqual(await gestes(refusee), ['Régler par carte'])

  // Un membre qui n'administre pas l'agence lit tout, et ne peut rien changer.
  fixture.administrer(false)
  await visiter('/espace/facturation', 'facturation-membre')
  await page
    .getByText('Seul un administrateur de l’agence modifie ces coordonnées', { exact: false })
    .waitFor()
  const adresse = await lu(coordonnees)
  for (const attendu of ['Agence Fictive SAS', '12 rue de la Recette', '75011 Paris'])
    assert(adresse.includes(attendu), `Coordonnees sans « ${attendu} »`)
  assert.equal(await coordonnees.getByRole('textbox').count(), 0, 'Un membre ne saisit rien')
  for (const zone of [coordonnees, mandat, emises])
    assert.equal(await zone.getByRole('button').count(), 0, 'Un membre n a aucun geste')
  assert.equal(await lien(refusee).count(), 1, 'Un membre telecharge la facture')
  assert(await sansDebordement(), 'Debordement pour un membre')
  await auditerAccessibilite(page, nom('facturation-membre'))
  fixture.administrer(true)
  console.log(
    `OK : facturation mensuelle ${moteur.name()} ${largeur}, coordonnees au clavier apres un refus, mandat et reglement sans prestataire, facture telechargee a l octet pres, page en anglais, mandat retire, lecture d un membre`,
  )
}
