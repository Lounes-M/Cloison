import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Une navigation lente dans l'espace agence : la page precedente reste en
 * place, marquee occupee, le filet et la pastille apparaissent sans rien
 * decaler, puis tout s'efface a l'arrivee de la page.
 */
export async function parcourirChargement(page, site, moteur, largeur, simuler) {
  await page.goto(`${site}/espace`)
  const contenu = page.locator('main#contenu-espace')
  const filet = page.locator('.filet-chargement')
  const pastille = page.locator('.pastille-chargement')
  const lien = page
    .getByRole('region', { name: 'Vos priorités' })
    .getByRole('link', { name: /^À examiner/ })
  await lien.waitFor()
  assert.equal(await contenu.getAttribute('aria-busy'), 'false', 'Page au repos marquee occupee')
  assert.equal(await pastille.getAttribute('role'), 'status')
  assert.equal(await pastille.innerText(), '', 'Annonce de chargement au repos')
  assert(await pastille.isHidden(), 'Pastille visible au repos')

  const geometrie = () =>
    page.evaluate(() => {
      const boite = (e) => {
        const { x, y, width, height } = e.getBoundingClientRect()
        return [x, y, width, height].map((v) => Math.round(v * 100) / 100)
      }
      return {
        contenu: boite(document.querySelector('main#contenu-espace')),
        titre: boite(document.querySelector('h1')),
        page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      }
    })
  const avant = await geometrie()

  simuler.lenteur(1500)
  try {
    await lien.click()
    await page.locator('main#contenu-espace[aria-busy="true"]').waitFor()
    await pastille.getByText('Chargement en cours', { exact: true }).waitFor()
    assert.notEqual(await filet.getAttribute('data-actif'), null, 'Filet de chargement absent')
    assert.equal(
      await filet.evaluate((e) => getComputedStyle(e, '::before').animationName),
      'filet-chargement',
    )
    assert.equal(new URL(page.url()).search, '', 'La page precedente doit rester en place')
    assert.deepEqual(await geometrie(), avant, 'Le chargement decale la mise en page')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const repertoire = process.env.CLOISON_CAPTURE_INTERFACE_DIR
    if (repertoire && moteur.name() === 'chromium') {
      await mkdir(repertoire, { recursive: true })
      await page.screenshot({ path: join(repertoire, `chargement-${largeur}.png`) })
    }
    assert.equal(
      await filet.evaluate((e) => getComputedStyle(e, '::before').animationName),
      'none',
      'Le filet bouge malgre la preference de mouvement reduit',
    )
  } finally {
    simuler.lenteur(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  }

  await page.waitForURL(/[?&]statut=/)
  await page.locator('main#contenu-espace[aria-busy="false"]').waitFor()
  await pastille.waitFor({ state: 'hidden' })
  assert.equal(await pastille.innerText(), '', 'Annonce de chargement restee apres la page')
  assert.equal(await filet.getAttribute('data-actif'), null, 'Filet reste apres la page')
  console.log(
    `OK : chargement ${moteur.name()} ${largeur}, aria-busy, annonce, aucun decalage, mouvement reduit`,
  )
}
