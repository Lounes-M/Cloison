import { beforeEach, expect, test, vi } from 'vitest'

const d = vi.hoisted(() => ({
  rattacher: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  revalider: vi.fn(),
}))
vi.mock('@/lib/agences/rattachement', () => ({ rattacher: d.rattacher }))
vi.mock('@/lib/acces/agence', () => ({ clientAgence: d.client }))
vi.mock('next/cache', () => ({ revalidatePath: d.revalider }))

import { nommerAgence } from '@/lib/agences/action-rattachement'
import { rattachement as textes } from '@/lib/content/rattachement'

/**
 * Nommer son agence : la saisie est bornee et ramenee sur une ligne avant
 * tout appel a la base, et chaque reponse du rattachement a son ecran.
 */
function form(nom?: string) {
  const f = new FormData()
  if (nom !== undefined) f.set('nom', nom)
  return f
}
const envoyer = (nom?: string) => nommerAgence({ statut: 'inactif' }, form(nom))

beforeEach(() => {
  vi.resetAllMocks()
  d.rattacher.mockResolvedValue({ etat: 'rattache', agenceId: 'agence' })
  d.client.mockResolvedValue({ rpc: d.rpc })
  d.rpc.mockResolvedValue({ data: null, error: null })
})

test.each([
  ['absent', undefined, ''],
  ['vide', '', ''],
  ['d une lettre', 'A', 'A'],
  ['fait d espaces', '   ', ''],
  ['fait de sauts de ligne', '\n\r\n\t', ''],
  ['d une lettre entouree de controles', '‮A ', 'A'],
])('refuse un nom %s sans appeler la base', async (_nom, saisie, valeur) => {
  expect(await envoyer(saisie)).toEqual({
    statut: 'erreur',
    message: textes.nomRequis.requis,
    valeur,
  })
  expect(d.rattacher).not.toHaveBeenCalled()
  expect(d.revalider).not.toHaveBeenCalled()
})

test('refuse un nom de plus de 120 caracteres et rend la saisie tronquee', async () => {
  expect(await envoyer('A'.repeat(121))).toEqual({
    statut: 'erreur',
    message: textes.nomRequis.long,
    valeur: 'A'.repeat(120),
  })
  expect(d.rattacher).not.toHaveBeenCalled()
})

test('accepte les bornes : deux et 120 caracteres', async () => {
  expect(await envoyer('AB')).toEqual({ statut: 'inactif' })
  expect(await envoyer('A'.repeat(120))).toEqual({ statut: 'inactif' })
  expect(d.rattacher.mock.calls).toEqual([['AB'], ['A'.repeat(120)]])
})

test('le nom part vers la base sur une seule ligne', async () => {
  expect(await envoyer('  Agence\r\ndu ‮Port   ')).toEqual({ statut: 'inactif' })
  expect(d.rattacher).toHaveBeenCalledWith('Agence du Port')
})

test('une agence creee enregistre la langue de son premier collaborateur', async () => {
  expect(await envoyer('Agence du Port')).toEqual({ statut: 'inactif' })
  expect(d.rpc).toHaveBeenCalledWith('regler_ma_langue', { la_langue: 'fr' })
  expect(d.revalider).toHaveBeenCalledWith('/espace')
})

test('une langue non enregistree ne fait pas echouer la creation', async () => {
  d.rpc.mockRejectedValue(new Error('prive'))
  expect(await envoyer('Agence du Port')).toEqual({ statut: 'inactif' })
  d.client.mockRejectedValue(new Error('prive'))
  expect(await envoyer('Agence du Port')).toEqual({ statut: 'inactif' })
  expect(d.revalider).toHaveBeenCalledTimes(2)
})

test('une demande deposee entre-temps rafraichit la page sans regler de langue', async () => {
  d.rattacher.mockResolvedValue({ etat: 'en-attente' })
  expect(await envoyer('Agence du Port')).toEqual({ statut: 'inactif' })
  expect(d.client).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
  expect(d.revalider).toHaveBeenCalledWith('/espace')
})

test('un refus de la base rend son message traduit et la saisie', async () => {
  d.rattacher.mockResolvedValue({ etat: 'refus', message: textes.refus.parDefaut })
  expect(await envoyer(' Agence du Port ')).toEqual({
    statut: 'erreur',
    message: textes.refus.parDefaut,
    valeur: 'Agence du Port',
  })
  expect(d.revalider).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
})

test.each(['panne', 'nom-requis'])('%s rend un message generique', async (etat) => {
  d.rattacher.mockResolvedValue({ etat })
  expect(await envoyer('Agence du Port')).toEqual({
    statut: 'erreur',
    message: "L'enregistrement n'a pas abouti. Réessayez dans un instant.",
    valeur: 'Agence du Port',
  })
  expect(d.revalider).not.toHaveBeenCalled()
  expect(d.rpc).not.toHaveBeenCalled()
})
