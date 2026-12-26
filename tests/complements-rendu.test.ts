import { expect, test, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
vi.mock('@/lib/agences/action-complement', () => ({
  modifierComplement: async () => ({ statut: 'enregistre' }),
}))
import { Complements } from '@/components/dossiers/Complements'
import type { Complement } from '@/lib/content/complements'
const demande: Complement = {
  id: '11111111-1111-4111-8111-111111111111',
  piece_initiale: '22222222-2222-4222-8222-222222222222',
  piece_fournie: null,
  nature: 'bulletin_paie',
  motif: 'illisible',
  etat: 'demande',
  cree_le: '2026-09-09T10:00:00Z',
  attendu_depuis: '2026-09-09T10:00:00Z',
}
const pieces = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    type: 'bulletin_paie',
    depose_le: '2026-09-09T11:00:00Z',
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    type: 'bulletin_paie',
    depose_le: '2026-09-09T09:00:00Z',
  },
]
// `Complements` est un composant serveur : on l'attend, puis on rend son arbre.
async function rendre(agence: boolean, etat: Complement['etat'] = 'demande', modifiable = true) {
  return renderToStaticMarkup(
    await Complements({
      dossierId: '55555555-5555-4555-8555-555555555555',
      agence,
      modifiable,
      pieces,
      demandes: [{ ...demande, etat, piece_fournie: etat === 'demande' ? null : pieces[0]!.id }],
    }),
  )
}
test('le garant propose seulement un fichier posterieur a la demande', async () => {
  const html = await rendre(false)
  expect(html).toContain(`value="${pieces[0]!.id}"`)
  expect(html).not.toContain(pieces[1]!.id)
  expect(html).not.toContain('value="valider"')
})
test('un remplacement fourni attend un examen distinct de l agence', async () => {
  const garant = await rendre(false, 'fourni'),
    agence = await rendre(true, 'fourni')
  expect(garant).not.toContain('<form')
  expect(agence).toContain('value="valider"')
  expect(agence).toContain('value="refuser"')
  expect(agence).toContain(`/espace/pieces/${pieces[0]!.id}`)
})
test('un dossier ferme conserve le suivi sans formulaire de modification', async () => {
  expect(await rendre(true, 'fourni', false)).not.toContain('<form')
  expect(await rendre(false, 'demande', false)).not.toContain('<form')
})
test('apercus optionnels des composants reels sur fixtures', async () => {
  const destination = process.env.CLOISON_APERCUS_COMPLEMENTS
  if (!destination) return
  mkdirSync(destination, { recursive: true })
  for (const agence of [false, true])
    writeFileSync(
      join(destination, agence ? 'agence.html' : 'garant.html'),
      await rendre(agence, agence ? 'fourni' : 'demande'),
    )
})

// La copie du titre (0118) : le garant lit ce que l'agence attend, pas « Document incorrect ».
test('une demande de copie du titre se lit en clair, cote garant comme cote agence', async () => {
  const identite = {
    id: '66666666-6666-4666-8666-666666666666',
    type: 'piece_identite',
    depose_le: '2026-09-09T11:00:00Z',
  }
  for (const agence of [false, true]) {
    const html = renderToStaticMarkup(
      await Complements({
        dossierId: '55555555-5555-4555-8555-555555555555',
        agence,
        modifiable: true,
        pieces: [identite],
        demandes: [{ ...demande, nature: 'piece_identite', motif: 'copie_titre' }],
      }),
    )
    expect(html).toContain('Copie de la carte d’identité ou du passeport attendue')
    expect(html).not.toContain('Document incorrect')
    // Le garant y repond comme a toute demande : avec la copie deposee depuis.
    if (!agence) expect(html).toContain(`value="${identite.id}"`)
  }
})
