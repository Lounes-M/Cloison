import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SignJWT } from 'jose'
import { auditerAccessibilite } from './audit-accessibilite.mjs'

const SITE_OFFICIEL = 'https://france-identite.gouv.fr/justificatif/'
const MOTIFS = ['Document illisible', 'Document incomplet', 'Document incorrect']
const COPIE_DU_TITRE = 'Copie de la carte d’identité ou du passeport attendue'

/** Le site officiel s'ouvre dans un autre onglet, sans dire d'ou l'on vient, a portee de doigt. */
async function verifierLienOfficiel(aide, nom) {
  const lien = aide.getByRole('link', { name: /france-identite\.gouv\.fr/ })
  assert.equal(await lien.getAttribute('href'), SITE_OFFICIEL)
  assert.equal(await lien.getAttribute('target'), '_blank')
  assert.equal(await lien.getAttribute('rel'), 'noopener noreferrer')
  assert((await lien.boundingBox()).height >= 44, `${nom} : lien officiel trop petit pour un doigt`)
}

/** Une aide depliee tient dans sa colonne, et la page ne defile pas de cote. */
async function verifierLargeur(page, aide, nom) {
  assert(
    (await aide.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 1,
    `${nom} deborde de sa piece`,
  )
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `Debordement ${nom}`,
  )
}

/**
 * Le justificatif d'identite a usage unique de France Identite (ADR 0038) :
 * l'aide du garant sous sa piece d'identite, celle de l'agence sous la piece
 * deposee, et le motif de remplacement reserve a cette piece.
 *
 * `fixture.regler` change ce que le faux fournisseur rend : la nature de la
 * piece deposee, la demande de copie que l'agence a ouverte, et la provenance
 * d'une piece copiee depuis un autre dossier. `fixture.demandes` rend les
 * demandes de remplacement recues.
 */
export async function parcourirJustificatif(page, site, id, moteur, largeur, fixture) {
  const contexte = page.context()
  const nom = (quoi) => `${quoi} ${moteur.name()} ${largeur}`
  const regler = (etat) =>
    fixture.regler({ identite: false, copieDemandee: false, copiee: false, ...etat })
  // Une capture par etat, cadree sur la piece : c'est elle qu'on relit.
  const capturer = async (quoi, piece) => {
    const dossier = process.env.CLOISON_CAPTURE_INTERFACE_DIR
    if (!dossier) return
    await mkdir(dossier, { recursive: true })
    await piece.screenshot({
      path: join(dossier, `justificatif-${quoi}-${moteur.name()}-${largeur}.png`),
    })
  }
  try {
    const jwt = await new SignJWT({ role: 'porteur_lien', dossier_id: id, role_partie: 'garant' })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(id)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('fixture'))
    await contexte.addCookies([{ name: 'cloison_capacite', value: jwt, url: site, httpOnly: true }])

    // Cote garant : une aide repliee, sous la seule piece d'identite, qui
    // nomme l'agence a indiquer comme destinataire.
    regler({})
    await page.goto(site + '/garant')
    const TITRE_GARANT = 'Déposer un justificatif France Identité à la place'
    const aideGarant = page
      .locator('#piece-piece_identite details')
      .filter({ hasText: TITRE_GARANT })
    assert.equal(await aideGarant.count(), 1)
    assert.equal(await page.locator('#piece-piece_identite details').count(), 2)
    assert.equal(
      await page.locator('#pieces details').filter({ hasText: 'France Identité' }).count(),
      1,
      nom('Aide hors de la piece d identite'),
    )
    assert.equal(await aideGarant.evaluate((element) => element.open), false)
    await aideGarant.locator('summary').click()
    await aideGarant
      .getByText('Destinataire : Agence fictive, l’agence qui examine ce dossier.', { exact: true })
      .waitFor()
    await aideGarant.getByText('Durée de validité : trois mois', { exact: false }).waitFor()
    await aideGarant.getByText('Motif : cautionnement d’une location.', { exact: true }).waitFor()
    await aideGarant.getByText('il perd sa signature', { exact: false }).waitFor()
    assert.equal(await aideGarant.getByRole('listitem').count(), 3)
    await verifierLienOfficiel(aideGarant, nom('Aide du garant'))
    await verifierLargeur(page, aideGarant, nom('aide du garant'))
    await capturer('garant', page.locator('#piece-piece_identite'))
    await auditerAccessibilite(page, nom('justificatif garant'))
    // Le champ de depot reste celui de la piece : l'aide ne le deplace pas hors d'atteinte.
    assert.equal(await page.locator('#piece-piece_identite input[type="file"]').count(), 1)
    await aideGarant.locator('summary').click()
    assert.equal(await aideGarant.evaluate((element) => element.open), false)

    // Une piece d'identite copiee depuis un autre dossier : un avis, visible
    // sans rien deplier, previent qu'un justificatif y nommerait une autre
    // agence. L'aide reste proposee : elle nomme l'agence de ce dossier.
    regler({ identite: true, copiee: true })
    await page.goto(site + '/garant')
    const avisDeCopie = page
      .locator('#piece-piece_identite')
      .getByText('a été copiée depuis un autre de vos dossiers', { exact: false })
    await avisDeCopie.waitFor()
    assert.equal(await avisDeCopie.isVisible(), true)
    assert.match(await avisDeCopie.innerText(), /le nom d’une autre agence/)
    assert.equal(await aideGarant.count(), 1, nom('Aide retiree avec l avis de copie'))
    assert.equal(await aideGarant.evaluate((element) => element.open), false)
    assert(
      (await avisDeCopie.boundingBox()).y < (await aideGarant.boundingBox()).y,
      nom('Avis de copie sous l aide'),
    )
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      nom('Debordement avis de copie'),
    )
    await capturer('copiee', page.locator('#piece-piece_identite'))
    await auditerAccessibilite(page, nom('piece d identite copiee'))
    // La meme piece, deposee ici : aucun avis.
    regler({ identite: true })
    await page.goto(site + '/garant')
    await aideGarant.waitFor()
    assert.equal(await avisDeCopie.count(), 0, nom('Avis de copie sans copie'))

    // L'agence attend la copie du titre : l'aide laisse place a un avis, et
    // la demande se lit avec son motif.
    regler({ identite: true, copieDemandee: true, copiee: true })
    await page.goto(site + '/garant')
    await page
      .locator('#piece-piece_identite')
      .getByText('un justificatif France Identité ne la remplacera pas', { exact: false })
      .waitFor()
    assert.equal(await aideGarant.count(), 0, nom('Aide encore proposee malgre la demande'))
    assert.equal(await page.locator('#piece-piece_identite details').count(), 1)
    await page.getByText(COPIE_DU_TITRE, { exact: false }).first().waitFor()
    assert.equal(await avisDeCopie.count(), 0, nom('Deux avis sous la meme piece'))
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      nom('Debordement avis de copie attendue'),
    )
    await capturer('copie-attendue', page.locator('#piece-piece_identite'))
    await auditerAccessibilite(page, nom('copie du titre attendue'))

    // Cote agence : sous la piece d'identite, ce qu'un justificatif permet de
    // controler, et ce que la copie filigranee ne permet pas.
    regler({ identite: true })
    await page.goto(`${site}/espace/dossiers/${id}`)
    const aideAgence = page
      .locator('#pieces details')
      .filter({ hasText: 'Si c’est un justificatif France Identité' })
    assert.equal(await aideAgence.count(), 1)
    assert.equal(await aideAgence.evaluate((element) => element.open), false)
    await aideAgence.locator('summary').click()
    await aideAgence.getByText('Le destinataire nommé est votre agence.', { exact: true }).waitFor()
    assert.equal(await aideAgence.getByRole('listitem').count(), 3)
    await aideAgence.getByText('scannez son QR code à l’écran', { exact: false }).waitFor()
    await aideAgence.getByText('c’est une image filigranée', { exact: false }).waitFor()
    await aideAgence
      .getByText(`demandez un remplacement avec le motif « ${COPIE_DU_TITRE} ».`, { exact: false })
      .waitFor()
    await verifierLienOfficiel(aideAgence, nom('Aide de l agence'))
    await verifierLargeur(page, aideAgence, nom('aide de l agence'))
    await capturer('agence', aideAgence.locator('xpath=ancestor::li'))
    await auditerAccessibilite(page, nom('justificatif agence'))
    await aideAgence.locator('summary').click()

    // Le motif reserve a cette piece est propose, et il part tel quel.
    const motif = page.locator('#pieces select[name="motif"]')
    assert.deepEqual(await motif.locator('option').allTextContents(), [...MOTIFS, COPIE_DU_TITRE])
    await motif.selectOption('copie_titre')
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      nom('Debordement du motif de remplacement'),
    )
    await capturer('motif', motif.locator('xpath=ancestor::li'))
    const boite = await motif.boundingBox()
    assert(boite.x >= 0 && boite.x + boite.width <= largeur + 1, nom('Liste des motifs hors ecran'))
    const avant = fixture.demandes().length
    await motif
      .locator('xpath=ancestor::form')
      .getByRole('button', { name: 'Demander un remplacement', exact: true })
      .click()
    await page
      .locator('#pieces')
      .getByRole('status')
      .filter({ hasText: 'Demande mise à jour.' })
      .waitFor()
    assert.deepEqual(fixture.demandes().slice(avant), [{ la_piece: id, le_motif: 'copie_titre' }])

    // Sur une autre piece, ni aide ni motif reserve.
    regler({})
    await page.goto(`${site}/espace/dossiers/${id}`)
    await motif.waitFor()
    assert.equal(await aideAgence.count(), 0, nom('Aide sous une autre piece'))
    assert.deepEqual(await motif.locator('option').allTextContents(), MOTIFS)
    console.log(
      `OK : justificatif ${moteur.name()} ${largeur}, aide du garant, piece copiee, copie attendue, aide de l agence et motif reserve`,
    )
  } finally {
    regler({})
  }
}
