import { beforeEach, expect, test, vi } from 'vitest'
const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  porteur: vi.fn(),
  client: vi.fn(),
  rpc: vi.fn(),
  lecture: vi.fn(),
  revalider: vi.fn(),
  colonnes: vi.fn(),
  table: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/session', () => ({
  capaciteDepuisCookies: h.porteur,
  clientPorteurDeLien: h.client,
}))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
import { modifierComplement } from '@/lib/agences/action-complement'
const dossier = '22222222-2222-4222-8222-222222222222',
  cible = '33333333-3333-4333-8333-333333333333'
function formulaire(operation = 'demander') {
  const f = new FormData()
  for (const [cle, valeur] of Object.entries({
    dossier,
    cible,
    operation,
    motif: 'illisible',
    piece: '44444444-4444-4444-8444-444444444444',
  }))
    f.set(cle, valeur)
  return f
}
beforeEach(() => {
  vi.clearAllMocks()
  const requete = {
    select: (colonnes: string) => {
      h.colonnes(colonnes)
      return requete
    },
    eq: () => requete,
    maybeSingle: h.lecture,
  }
  const db = {
    from: (table: string) => {
      h.table(table)
      return requete
    },
    rpc: h.rpc,
  }
  h.contexte.mockResolvedValue({ etat: 'rattache', supabase: db })
  h.porteur.mockResolvedValue({
    capacite: { partie: 'garant', dossierId: dossier },
    jeton: 'fictif',
  })
  h.client.mockReturnValue(db)
  h.lecture.mockResolvedValue({ data: { id: cible }, error: null })
  h.rpc.mockResolvedValue({ data: true, error: null })
})
test.each([null, false, 'true', {}, undefined])(
  'un acquittement ambigu %j ne confirme aucune modification',
  async (data) => {
    h.rpc.mockResolvedValue({ data, error: null })
    expect(await modifierComplement({ statut: 'inactif' }, formulaire())).toEqual({
      statut: 'erreur',
    })
    expect(h.revalider).not.toHaveBeenCalled()
  },
)
test('une cible absente du dossier affiche ne declenche pas le RPC', async () => {
  h.lecture.mockResolvedValue({ data: null, error: null })
  expect(await modifierComplement({ statut: 'inactif' }, formulaire())).toEqual({
    statut: 'erreur',
  })
  expect(h.rpc).not.toHaveBeenCalled()
})
test('un ancien formulaire garant ne modifie pas son nouveau dossier actif', async () => {
  h.porteur.mockResolvedValue({ capacite: { partie: 'garant', dossierId: cible }, jeton: 'fictif' })
  expect(await modifierComplement({ statut: 'inactif' }, formulaire('fournir'))).toEqual({
    statut: 'erreur',
  })
  expect(h.client).not.toHaveBeenCalled()
})
test('le locataire ne propose pas de remplacement', async () => {
  h.porteur.mockResolvedValue({
    capacite: { partie: 'locataire', dossierId: dossier },
    jeton: 'fictif',
  })
  expect(await modifierComplement({ statut: 'inactif' }, formulaire('fournir'))).toEqual({
    statut: 'erreur',
  })
  expect(h.rpc).not.toHaveBeenCalled()
})
test.each(['demander', 'fournir', 'valider', 'refuser'])(
  'une operation %s confirmee actualise les espaces',
  async (op) => {
    expect(await modifierComplement({ statut: 'inactif' }, formulaire(op))).toEqual({
      statut: 'enregistre',
    })
    expect(h.rpc).toHaveBeenCalledOnce()
    expect(h.revalider).toHaveBeenCalledWith('/garant')
    expect(h.revalider).toHaveBeenCalledWith(`/espace/dossiers/${dossier}`)
  },
)

// La copie du titre (0118) : un motif reserve a la piece d'identite.
function demandeDeCopie() {
  const f = formulaire('demander')
  f.set('motif', 'copie_titre')
  return f
}
test('la copie du titre part vers la base pour une piece d identite', async () => {
  h.lecture.mockResolvedValue({ data: { id: cible, type: 'piece_identite' }, error: null })
  expect(await modifierComplement({ statut: 'inactif' }, demandeDeCopie())).toEqual({
    statut: 'enregistre',
  })
  expect(h.table).toHaveBeenCalledWith('pieces')
  // La nature de la piece se lit avec elle : c'est elle qui borne les motifs.
  expect(h.colonnes).toHaveBeenCalledWith('id,type')
  expect(h.rpc).toHaveBeenCalledExactlyOnceWith('demander_complement', {
    la_piece: cible,
    le_motif: 'copie_titre',
  })
})
test.each([
  ['un bulletin de paie', 'bulletin_paie'],
  ['un avis d imposition', 'avis_imposition'],
  ['une nature absente', undefined],
  ['une nature nulle', null],
  ['une nature qui n est pas un texte', 7],
])('la copie du titre ne part pas pour %s', async (_cas, type) => {
  h.lecture.mockResolvedValue({ data: { id: cible, type }, error: null })
  expect(await modifierComplement({ statut: 'inactif' }, demandeDeCopie())).toEqual({
    statut: 'erreur',
  })
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.revalider).not.toHaveBeenCalled()
})
test.each(['illisible', 'incomplet', 'incorrect'])(
  'le motif %s part pour toute nature, comme avant',
  async (motif) => {
    h.lecture.mockResolvedValue({ data: { id: cible, type: 'bulletin_paie' }, error: null })
    const f = formulaire('demander')
    f.set('motif', motif)
    expect(await modifierComplement({ statut: 'inactif' }, f)).toEqual({ statut: 'enregistre' })
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('demander_complement', {
      la_piece: cible,
      le_motif: motif,
    })
  },
)
test.each(['inconnu', '', 'COPIE_TITRE', '__proto__', 'toString'])(
  'un motif hors liste %j ne part pas',
  async (motif) => {
    h.lecture.mockResolvedValue({ data: { id: cible, type: 'piece_identite' }, error: null })
    const f = formulaire('demander')
    f.set('motif', motif)
    expect(await modifierComplement({ statut: 'inactif' }, f)).toEqual({ statut: 'erreur' })
    expect(h.rpc).not.toHaveBeenCalled()
  },
)
test.each(['fournir', 'valider', 'refuser'])(
  'une operation %s ne lit que l identifiant de la demande',
  async (operation) => {
    expect(await modifierComplement({ statut: 'inactif' }, formulaire(operation))).toEqual({
      statut: 'enregistre',
    })
    expect(h.table).toHaveBeenCalledWith('complements_documentaires')
    expect(h.colonnes).toHaveBeenCalledWith('id')
    expect(h.colonnes).not.toHaveBeenCalledWith('id,type')
  },
)
