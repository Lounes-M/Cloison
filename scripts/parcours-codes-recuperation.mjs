import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// Reglages : creation, affichage unique, masquage, puis remplacement confirme.
export async function parcourirCodesRecuperation(page, site, moteur, largeur, fixture) {
  const principal = {
    id: '11111111-1111-4111-8111-111111111111',
    factor_type: 'totp',
    status: 'verified',
    friendly_name: 'Principal',
  }
  fixture.preparer([principal], { total: 0, restant: 0, cree_le: null })
  try {
    await page.goto(site + '/espace/securite')
    const section = page.getByRole('region', { name: 'Codes de récupération', exact: true })
    await section.getByText('Aucun jeu de codes n’est préparé.', { exact: true }).waitFor()
    await section
      .getByRole('button', { name: 'Créer mes codes de récupération', exact: true })
      .click()
    const liste = section.getByRole('list', { name: 'Vos codes à usage unique', exact: true })
    await liste.waitFor()
    // Un element a la fois : la lecture groupee (allTextContents) fait planter
    // la page du Firefox de Playwright ici, alors que chaque element se lit seul.
    const lireCodes = async () => {
      const lus = []
      const total = await liste.locator('li').count()
      for (let i = 0; i < total; i++) lus.push(await liste.locator('li').nth(i).textContent())
      return lus
    }
    const codes = await lireCodes()
    assert.equal(codes.length, 10)
    assert.equal(new Set(codes).size, 10)
    for (const code of codes) assert.match(code, /^([a-hjkmnp-z2-9]{4}-){3}[a-hjkmnp-z2-9]{4}$/)
    assert.deepEqual(
      fixture.empreintes(),
      codes.map((code) =>
        createHash('sha256')
          .update(`cloison:recuperation-mfa:${code.replaceAll('-', '')}`)
          .digest('hex'),
      ),
      'La base ne recoit que les empreintes des codes affiches',
    )
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Pas de debordement des codes',
    )
    if (process.env.CLOISON_CAPTURE_CODES_DIR && moteur.name() === 'chromium') {
      await mkdir(process.env.CLOISON_CAPTURE_CODES_DIR, { recursive: true })
      await section.screenshot({
        path: join(process.env.CLOISON_CAPTURE_CODES_DIR, `codes-${largeur}.png`),
        animations: 'disabled',
      })
    }
    const telechargement = page.waitForEvent('download')
    await section.getByRole('button', { name: 'Télécharger mes codes', exact: true }).click()
    assert.equal((await telechargement).suggestedFilename(), 'cloison-codes-recuperation.txt')
    await section
      .getByRole('button', { name: 'J’ai conservé mes codes, les masquer', exact: true })
      .click()
    await section.getByText('Codes masqués.', { exact: false }).waitFor()
    assert.equal(await liste.count(), 0, 'Les codes masques quittent la page')

    await page.reload()
    await section.getByText('10 codes encore disponibles.', { exact: true }).waitFor()
    assert.equal(await page.getByText(codes[0], { exact: true }).count(), 0)
    const remplacer = section.getByRole('button', {
      name: 'Remplacer mes codes de récupération',
      exact: true,
    })
    await remplacer.click()
    assert.equal(await liste.count(), 0, 'Sans confirmation, aucun remplacement')
    assert.deepEqual(fixture.empreintes().length, 10)
    const anciennes = fixture.empreintes()
    await section
      .getByRole('checkbox', { name: 'Je confirme le remplacement', exact: false })
      .check()
    await remplacer.click()
    await liste.waitFor()
    assert.notDeepEqual(fixture.empreintes(), anciennes, 'Le remplacement pose un nouveau jeu')

    // Connexion : saisie hors forme, refus, verrou, puis code accepte.
    const nouveaux = await lireCodes()
    await fixture.niveau('aal1')
    await page.goto(site + '/connexion/securite')
    const secours = page.locator('details').filter({ hasText: 'Utiliser un code de récupération' })
    const saisie = secours.getByLabel('Code de récupération', { exact: true })
    assert.equal(await saisie.isVisible(), false, 'La recuperation est repliee au depart')
    await secours.locator('summary').focus()
    await page.keyboard.press('Enter')
    await saisie.fill('0000-0000-0000-0000')
    const valider = secours.getByRole('button', { name: 'Utiliser ce code', exact: true })
    await valider.click()
    await secours.getByRole('alert').filter({ hasText: 'Code non reconnu' }).waitFor()
    assert.deepEqual(fixture.essais(), [], 'Une saisie hors forme n atteint pas la base')
    await saisie.fill(nouveaux[0].toUpperCase())
    await valider.click()
    // Le meme message est deja a l'ecran : on attend l'appel, pas le texte.
    for (let i = 0; i < 100 && fixture.essais().length === 0; i++) await page.waitForTimeout(100)
    await secours.getByRole('alert').filter({ hasText: 'Code non reconnu' }).waitFor()
    assert.deepEqual(fixture.essais(), [fixture.empreintes()[0]], 'Seule l empreinte du code part')
    fixture.repondre('verrouille')
    await saisie.fill(nouveaux[0])
    await valider.click()
    await secours.getByRole('alert').filter({ hasText: 'Trop d’essais.' }).waitFor()
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Pas de debordement a la connexion',
    )
    if (process.env.CLOISON_CAPTURE_CODES_DIR && moteur.name() === 'chromium') {
      await page.screenshot({
        path: join(process.env.CLOISON_CAPTURE_CODES_DIR, `connexion-${largeur}.png`),
        fullPage: true,
        animations: 'disabled',
      })
    }
    fixture.repondre('ok')
    await saisie.fill(nouveaux[0])
    await valider.click()
    await page.waitForURL((u) => u.searchParams.get('recuperation') === 'ok')
    await page.getByRole('status').filter({ hasText: 'Code accepté.' }).waitFor()
    await page
      .getByRole('button', { name: 'Configurer l’authentification à deux facteurs', exact: true })
      .waitFor()
    assert.equal(await secours.count(), 0, 'Sans application, plus rien a recuperer')
    console.log(
      `OK : codes de recuperation ${moteur.name()} ${largeur}, creation, masquage, remplacement et connexion`,
    )
  } finally {
    await fixture.niveau('aal2')
    fixture.preparer([], null)
  }
}
