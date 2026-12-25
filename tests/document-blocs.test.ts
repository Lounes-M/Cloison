import { expect, test } from 'vitest'

import { composerDocument, type BlocDocument } from '@/lib/signature/document-blocs'
import { pagesPdf as pages } from './pdf-outils'

// La mise en page commune a l'attestation de remise du bail et au bordereau
// de mise en jeu : des blocs, une colonne, des pages numerotees. Ces essais
// relisent le PDF avec un autre moteur que celui qui l'ecrit.

const LE = '2027-03-02T08:15:00.000Z'

const composer = (blocs: BlocDocument[]) =>
  composerDocument(LE, () => ({ titre: 'Document d’essai', pied: 'Essai', blocs }))

test('chaque page porte son pied et son numero, et le texte s y lit', async () => {
  const lu = await pages(
    await composer([
      { type: 'titre', texte: 'Un titre' },
      { type: 'sous-titre', texte: 'Un sous-titre' },
      { type: 'avertissement', texte: 'Un avertissement' },
      { type: 'rubrique', texte: 'Une rubrique' },
      { type: 'champ', libelle: 'Un libellé', valeur: 'Une valeur' },
      { type: 'champ', libelle: 'Une empreinte', valeur: 'ab'.repeat(32), chasse: true },
      { type: 'paragraphe', texte: 'Un paragraphe.' },
    ]),
  )
  expect(lu).toHaveLength(1)
  // Le titre s'imprime en capitales.
  expect(lu[0]).toContain('UN TITRE')
  for (const attendu of [
    'Un sous-titre',
    'Un avertissement',
    'Une rubrique',
    'Un libellé',
    'Une valeur',
    'ab'.repeat(32),
    'Un paragraphe.',
    'Essai Page 1 sur 1',
  ])
    expect(lu[0]).toContain(attendu)

  const long = await pages(
    await composer(
      Array.from({ length: 120 }, (_, i) => ({
        type: 'paragraphe' as const,
        texte: `Paragraphe ${i}.`,
      })),
    ),
  )
  expect(long.length).toBeGreaterThanOrEqual(3)
  long.forEach((texte, i) => expect(texte).toContain(`Essai Page ${i + 1} sur ${long.length}`))
  // Rien ne se perd d'une page a l'autre, et rien ne s'ecrit deux fois.
  const tout = long.join(' ')
  for (let i = 0; i < 120; i++) expect(tout.split(`Paragraphe ${i}.`)).toHaveLength(2)
})

test('memes blocs, meme date : memes octets', async () => {
  const blocs: BlocDocument[] = [
    { type: 'titre', texte: 'Un titre' },
    { type: 'champ', libelle: 'Un libellé', valeur: 'Une valeur' },
  ]
  const pdf = Buffer.from(await composer(blocs))
  expect(Buffer.from(await composer(blocs)).equals(pdf)).toBe(true)
  const autre = await composerDocument('2027-03-02T08:16:00.000Z', () => ({
    titre: 'Document d’essai',
    pied: 'Essai',
    blocs,
  }))
  expect(Buffer.from(autre).equals(pdf)).toBe(false)
})

test('un libelle ne se separe pas de sa valeur, ni un champ lie du champ suivant', async () => {
  // La paire descend d'une ligne a chaque essai : elle passe ainsi par toutes
  // les positions du bas de la page, y compris celles ou elle n'y tient plus.
  let sauts = 0
  for (let avant = 20; avant <= 50; avant++) {
    const lu = await pages(
      await composer([
        ...Array.from({ length: avant }, (_, i) => ({
          type: 'paragraphe' as const,
          texte: `Ligne ${i}.`,
        })),
        { type: 'champ', libelle: 'piece.pdf', valeur: 'Titre de la pièce', lie: true },
        { type: 'champ', libelle: 'Empreinte SHA-256', valeur: 'cd'.repeat(32), chasse: true },
        { type: 'paragraphe', texte: 'Fin.' },
      ]),
    )
    const page = lu.findIndex((texte) => texte.includes('piece.pdf'))
    expect(page, `avec ${avant} lignes`).toBeGreaterThanOrEqual(0)
    expect(lu[page], `avec ${avant} lignes`).toContain('Titre de la pièce')
    expect(lu[page], `avec ${avant} lignes`).toContain('Empreinte SHA-256')
    expect(lu[page], `avec ${avant} lignes`).toContain('cd'.repeat(32))
    if (page > 0 && lu[page - 1]!.includes(`Ligne ${avant - 1}.`)) sauts++
  }
  // L'essai a bien traverse le bas d'une page : la paire y a ete poussee a la suivante.
  expect(sauts).toBeGreaterThan(0)

  // Sans le lien, le second champ peut passer seul a la page suivante.
  let separes = 0
  for (let avant = 20; avant <= 50; avant++) {
    const lu = await pages(
      await composer([
        ...Array.from({ length: avant }, (_, i) => ({
          type: 'paragraphe' as const,
          texte: `Ligne ${i}.`,
        })),
        { type: 'champ', libelle: 'piece.pdf', valeur: 'Titre de la pièce' },
        { type: 'champ', libelle: 'Empreinte SHA-256', valeur: 'cd'.repeat(32), chasse: true },
      ]),
    )
    const page = lu.findIndex((texte) => texte.includes('piece.pdf'))
    // Le libelle et sa valeur, eux, restent toujours ensemble.
    expect(lu[page]).toContain('Titre de la pièce')
    if (!lu[page]!.includes('cd'.repeat(32))) separes++
  }
  expect(separes).toBeGreaterThan(0)
})

test('un texte que la police ne sait pas ecrire est refuse, pas approche', async () => {
  await expect(composer([{ type: 'paragraphe', texte: 'Lech Wałęsa' }])).rejects.toThrow()
})
