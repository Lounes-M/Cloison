import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ envoyer: vi.fn() }))
vi.mock('@/lib/courriels/envoi', () => ({
  adresseDuSite: () => 'https://cloison.test',
  envoyer: h.envoyer,
}))

import { envoyerLienGarant } from '@/lib/courriels/liens'

/**
 * Le lien du garant, quand il porte une demande de presentation (migration
 * 0115) : le meme lien, d'autres mots. Le courriel nomme le locataire et
 * l'agence, pour que le garant sache de quoi il s'agit avant d'ouvrir.
 *
 * Et le lien de la nouvelle candidature, une fois son accord donne : ses
 * pieces y sont copiees, le courriel ne lui demande plus de les deposer.
 */

const URL_LIEN = 'https://cloison.test/lien/aaa.bbb.ccc'
const envoi = {
  a: 'garant@exemple.test',
  url: URL_LIEN,
  reference: 'CLO-AAAA-1111',
  demandePar: 'locataire@exemple.test',
}
const parti = () => {
  const [a, sujet, corps] = h.envoyer.mock.calls.at(-1)!
  return { a, sujet, texte: corps.text as string, html: corps.html as string }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.envoyer.mockResolvedValue(true)
})

test('la demande se lit des le sujet : qui demande, pour quelle agence', async () => {
  expect(await envoyerLienGarant({ ...envoi, presentation: 'Autre Agence' })).toBe(true)
  const { a, sujet, texte, html } = parti()
  expect(a).toBe('garant@exemple.test')
  expect(sujet).toBe(
    'locataire@exemple.test vous demande de présenter votre dossier à Autre Agence (CLO-AAAA-1111)',
  )
  expect(texte).toContain('On vous demande de présenter votre dossier à une autre agence.')
  expect(texte).toContain(
    'locataire@exemple.test candidate aussi auprès de Autre Agence et vous demande d’y présenter le dossier de garant que vous avez déjà constitué.',
  )
  expect(texte).toContain('Rien n’est transmis sans votre accord.')
  // Ce n'est plus une invitation a deposer.
  expect(texte).not.toContain('vous a désigné comme garant')
  expect(texte).not.toContain('pour déposer vos pièces')
  // Le lien, et lui seul : celui de la candidature d'origine.
  expect(texte).toContain(URL_LIEN)
  expect(texte.split(URL_LIEN)).toHaveLength(2)
  expect(html).toContain(URL_LIEN)
  expect(texte).toContain('CLO-AAAA-1111')
})

test('sans demande, le courriel du garant est celui de toujours', async () => {
  for (const presentation of [undefined, null, '']) {
    await envoyerLienGarant({ ...envoi, presentation })
    const { sujet, texte } = parti()
    expect(sujet).not.toContain('présenter votre dossier')
    expect(texte).toContain(
      'locataire@exemple.test constitue un dossier de location et vous a désigné comme garant.',
    )
    expect(texte).not.toContain('Rien n’est transmis sans votre accord.')
  }
})

test('apres son accord, le lien de la nouvelle candidature ne l invite pas a deposer', async () => {
  expect(await envoyerLienGarant({ ...envoi, presentee: 'Autre Agence' })).toBe(true)
  const { a, sujet, texte, html } = parti()
  expect(a).toBe('garant@exemple.test')
  expect(sujet).toBe('Votre dossier présenté à Autre Agence : votre lien (CLO-AAAA-1111)')
  expect(texte).toContain('Votre dossier est présenté à une autre agence.')
  expect(texte).toContain(
    'Vous avez accepté de présenter à Autre Agence le dossier de garant que vous avez constitué pour locataire@exemple.test.',
  )
  expect(texte).toContain('Vous y retrouvez les pièces copiées')
  // Ni une invitation a deposer, ni une demande a laquelle repondre.
  expect(texte).not.toContain('vous a désigné comme garant')
  expect(texte).not.toContain('pour déposer vos pièces')
  expect(`${sujet} ${texte}`).not.toContain('vous demande')
  expect(texte).not.toContain('Rien n’est transmis sans votre accord.')
  // Le lien, et lui seul : celui de la nouvelle candidature.
  expect(texte.split(URL_LIEN)).toHaveLength(2)
  expect(html).toContain(URL_LIEN)
  expect(texte).toContain('CLO-AAAA-1111')
  // Le garant est vouvoye, sans tiret long ni espace insecable.
  expect(texte).not.toMatch(/\b(tu|ton|tes)\b/i)
  expect(`${sujet}${texte}`).not.toMatch(/[\u2013\u2014\u00a0\u202f]/)
})

test('une demande en attente passe avant un accord deja donne', async () => {
  await envoyerLienGarant({ ...envoi, presentation: 'Agence Trois', presentee: 'Autre Agence' })
  const { sujet, texte } = parti()
  expect(sujet).toBe(
    'locataire@exemple.test vous demande de présenter votre dossier à Agence Trois (CLO-AAAA-1111)',
  )
  expect(texte).not.toContain('Autre Agence')
  expect(texte).not.toContain('Vous avez accepté')
})

test('sans accord, le courriel du garant est celui de toujours', async () => {
  for (const presentee of [undefined, null, '']) {
    await envoyerLienGarant({ ...envoi, presentee })
    const { sujet, texte } = parti()
    expect(sujet).toBe('locataire@exemple.test vous demande de vous porter garant (CLO-AAAA-1111)')
    expect(texte).toContain('pour déposer vos pièces')
    expect(texte).not.toContain('Vous avez accepté')
  }
})

test('en anglais, la demande part en anglais', async () => {
  await envoyerLienGarant({ ...envoi, presentation: 'Autre Agence', langue: 'en' })
  const { sujet, texte } = parti()
  expect(sujet).toContain('Autre Agence')
  expect(sujet).toContain('CLO-AAAA-1111')
  expect(texte).toContain('Autre Agence')
  expect(texte).not.toContain('Rien n’est transmis sans votre accord.')
  expect(texte).toContain(URL_LIEN)

  await envoyerLienGarant({ ...envoi, presentee: 'Autre Agence', langue: 'en' })
  const accord = parti()
  expect(accord.sujet).toBe('Your file presented to Autre Agence: your link (CLO-AAAA-1111)')
  expect(accord.texte).toContain('You agreed to present to Autre Agence')
  expect(accord.texte).not.toContain('Vous avez accepté')
  expect(accord.texte).not.toContain('to upload your documents')
  expect(accord.texte).toContain(URL_LIEN)
})

test('le nom de l agence est du texte : il ne devient jamais du HTML', async () => {
  await envoyerLienGarant({ ...envoi, presentation: 'Agence <b>&</b> "Fils"' })
  const { html, texte } = parti()
  expect(html).not.toContain('<b>&</b>')
  expect(html).toContain('Agence &lt;b&gt;&amp;&lt;/b&gt;')
  expect(texte).toContain('Agence <b>&</b> "Fils"')

  await envoyerLienGarant({ ...envoi, presentee: 'Agence <b>&</b> "Fils"' })
  const accord = parti()
  expect(accord.html).not.toContain('<b>&</b>')
  expect(accord.html).toContain('Agence &lt;b&gt;&amp;&lt;/b&gt;')
  expect(accord.texte).toContain('Agence <b>&</b> "Fils"')
})
