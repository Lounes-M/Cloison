import assert from 'node:assert/strict'

/**
 * L'export CSV d'un registre de l'espace, du telechargement aux refus.
 *
 * `noms` : ce que l'export doit porter des parties. Seul le registre des
 * cautionnements (0111) en porte ; les autres n'ont ni nom ni adresse.
 */
export async function parcourirExport(page, registre, id, noms = []) {
  const section = page.getByRole('region', { name: 'Exporter le registre', exact: true })
  const bouton = section.getByRole('button', {
    name:
      registre === 'cautionnements'
        ? 'Télécharger le registre en CSV'
        : 'Télécharger le registre CSV',
    exact: true,
  })
  const telechargements = []
  const memoriser = (fichier) => telechargements.push(fichier)
  // Par le chemin seul : l'export des cautionnements porte son filtre dans l'adresse.
  const chemin = (url) => url.pathname === `/espace/exports/${registre}`
  page.on('download', memoriser)
  try {
    const reception = page.waitForEvent('download')
    await bouton.focus()
    await page.keyboard.press('Enter')
    const fichier = await reception
    assert.equal(fichier.suggestedFilename(), `cloison-${registre}.csv`)
    const flux = await fichier.createReadStream()
    assert(flux)
    const blocs = []
    for await (const bloc of flux) blocs.push(bloc)
    const contenu = Buffer.concat(blocs).toString('utf8')
    assert(contenu.startsWith('﻿"Référence '))
    assert(contenu.includes(id))
    assert(!/example\.invalid|Mention personnelle|%PDF|cle_scellee/.test(contenu))
    for (const nom of noms) assert(contenu.includes(nom), `Export sans « ${nom} »`)
    assert.equal(contenu.split('\r\n').length, registre === 'reglements' ? 4 : 3)
    if (registre === 'reglements') assert(contenu.includes('"29,00"'))
    await section.getByRole('status').filter({ hasText: 'Fichier préparé.' }).waitFor()
    for (const refus of [
      { status: 403 },
      { status: 503 },
      { status: 413 },
      { status: 200, contentType: 'text/html', body: '<p>Connexion</p>' },
      { status: 200, contentType: 'text/csv', body: 'x'.repeat(2 * 1024 * 1024 + 1) },
    ]) {
      await page.route(chemin, (route) => route.fulfill(refus))
      await bouton.click()
      await section.getByRole('status').filter({ hasText: 'Aucun fichier partiel' }).waitFor()
      assert.equal(telechargements.length, 1, 'Aucun téléchargement pour un export refusé')
      await page.unroute(chemin)
    }
  } finally {
    await page.unroute(chemin)
    page.off('download', memoriser)
  }
}
