import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { stockageActe, stockageMorceauBail } from '@/lib/signature/stockage-actes'
import type { MorceauBail } from '@/lib/signature/bail-format'
import { empreintePdf, type FichierActe } from '@/lib/signature/archive-format'
vi.mock('@/lib/env', () => ({
  env: {
    supabaseUrl: 'https://storage.example.invalid',
    supabasePublishableKey: 'fixture',
    supabaseJwtSecret: 'fixture-sans-valeur-secrete',
  },
}))
const pdf = Buffer.from('%PDF-1.7 fictif'),
  ref: FichierActe = {
    id: randomUUID(),
    acte_id: randomUUID(),
    nature: 'acte',
    taille: pdf.length,
    empreinte: empreintePdf(pdf),
    nonce: `\\x${randomBytes(12).toString('hex')}`,
    confirme: true,
  }
const fetcher = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
})
afterEach(() => vi.unstubAllGlobals())
test('lit uniquement le chemin chiffre borne et refuse les redirections', async () => {
  const octets = Buffer.alloc(pdf.length + 16, 9)
  fetcher.mockResolvedValue(new Response(octets))
  const s = await stockageActe(ref, AbortSignal.timeout(1000))
  expect(await s.lire()).toEqual(octets)
  expect(fetcher).toHaveBeenCalledWith(
    `https://storage.example.invalid/storage/v1/object/authenticated/actes/${ref.acte_id}/${ref.id}`,
    expect.objectContaining({ redirect: 'error', cache: 'no-store' }),
  )
})
test('arrete un corps trop grand sans lire le reste', async () => {
  const annuler = vi.fn()
  fetcher.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array(pdf.length + 17))
        },
        cancel: annuler,
      }),
    ),
  )
  const s = await stockageActe(ref, AbortSignal.timeout(1000))
  await expect(s.lire()).rejects.toThrow('Archive invalide')
  expect(annuler).toHaveBeenCalled()
})
test('refuse les corps tronques et les erreurs fournisseur', async () => {
  const s = await stockageActe(ref, AbortSignal.timeout(1000))
  fetcher.mockResolvedValue(new Response(Buffer.alloc(8)))
  await expect(s.lire()).rejects.toThrow('Archive invalide')
  fetcher.mockResolvedValue(new Response('panne', { status: 503 }))
  await expect(s.lire()).rejects.toThrow('Archive indisponible')
})
test('une requete abandonnee ne lance aucun telechargement', async () => {
  const controle = new AbortController()
  controle.abort()
  const s = await stockageActe(ref, controle.signal)
  await expect(s.lire()).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
})

// Les morceaux d'un bail remis (0107) : meme bucket, meme prefixe d'acte, et
// un jeton qui ne designe qu'un morceau.
const morceau: MorceauBail = {
  id: randomUUID(),
  bail_id: randomUUID(),
  rang: 0,
  taille: 4096,
  empreinte: empreintePdf(Buffer.from('morceau fictif')),
  nonce: `\\x${randomBytes(12).toString('hex')}`,
  confirme: false,
}
function claims(appel: unknown[]) {
  const entetes = (appel[1] as { headers: Record<string, string> }).headers
  const jeton = entetes.Authorization!.replace('Bearer ', '')
  return JSON.parse(Buffer.from(jeton.split('.')[1]!, 'base64url').toString())
}
test('un morceau de bail se lit sous le chemin de son acte, avec un jeton qui ne nomme que lui', async () => {
  const octets = Buffer.alloc(morceau.taille + 16, 5)
  fetcher.mockResolvedValue(new Response(octets))
  const s = await stockageMorceauBail(ref.acte_id, morceau, AbortSignal.timeout(1000))
  expect(await s.lire()).toEqual(octets)
  expect(fetcher).toHaveBeenCalledWith(
    `https://storage.example.invalid/storage/v1/object/authenticated/actes/${ref.acte_id}/${morceau.id}`,
    expect.objectContaining({ redirect: 'error', cache: 'no-store' }),
  )
  const jeton = claims(fetcher.mock.calls[0]!)
  expect(jeton).toMatchObject({ role: 'archive_signature', morceau_bail: morceau.id })
  expect(jeton).not.toHaveProperty('fichier_signature')
  // Cinq minutes de vie a compter de maintenant, pas davantage : l'emission
  // est antidatee pour l'horloge de PostgREST, l'expiration ne l'est pas.
  const reste = jeton.exp - Math.floor(Date.now() / 1000)
  expect(reste).toBeLessThanOrEqual(300)
  expect(reste).toBeGreaterThan(290)
  expect(jeton.iat).toBeLessThan(jeton.exp - 300)
})
test('le jeton d un fichier d acte ne designe aucun morceau de bail', async () => {
  fetcher.mockResolvedValue(new Response(Buffer.alloc(pdf.length + 16, 9)))
  await (await stockageActe(ref, AbortSignal.timeout(1000))).lire()
  const jeton = claims(fetcher.mock.calls[0]!)
  expect(jeton).toMatchObject({ role: 'archive_signature', fichier_signature: ref.id })
  expect(jeton).not.toHaveProperty('morceau_bail')
})
test('un morceau de bail refuse un acte mal forme, un corps tronque et un chiffre de mauvaise taille', async () => {
  await expect(
    stockageMorceauBail('../autre', morceau, AbortSignal.timeout(1000)),
  ).rejects.toThrow()
  await expect(
    stockageMorceauBail(ref.acte_id, { ...morceau, taille: 0 }, AbortSignal.timeout(1000)),
  ).rejects.toThrow()
  const s = await stockageMorceauBail(ref.acte_id, morceau, AbortSignal.timeout(1000))
  fetcher.mockResolvedValue(new Response(Buffer.alloc(morceau.taille + 15)))
  await expect(s.lire()).rejects.toThrow('Archive invalide')
  fetcher.mockClear()
  // Un chiffre qui n'a pas la taille reservee n'est jamais envoye.
  await expect(s.deposer(Buffer.alloc(morceau.taille))).rejects.toThrow('Archive invalide')
  expect(fetcher).not.toHaveBeenCalled()
})
