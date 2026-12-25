// @vitest-environment jsdom
import { createHash, webcrypto } from 'node:crypto'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre } from './outils'

// La remise du bail a l'ecran (0107) : ce que l'agence et le garant lisent
// dans le suivi de l'acte, et le depot par morceaux tel que le navigateur le
// mene. Les actions sont des doublures ; elles sont eprouvees a part.
const m = vi.hoisted(() => ({
  reserver: vi.fn(),
  deposer: vi.fn(),
  clore: vi.fn(),
  annoncer: vi.fn(),
  relire: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: m.relire }) }))
vi.mock('@/lib/signature/actions-bail', () => ({
  reserverDepotBail: m.reserver,
  deposerMorceauBail: m.deposer,
  cloreDepotBail: m.clore,
  annoncerBail: m.annoncer,
}))

import { RemiseBail } from '@/components/dossiers/RemiseBail'
import { AnnonceBail, DepotBail } from '@/components/forms/DepotBail'
import { signature as en } from '@/lib/content/en/signature'
import { signature } from '@/lib/content/signature'
import type { BailSuivi } from '@/lib/signature/bail-format'

const t = signature.bail
const MIO = 1024 * 1024
const ACTE = '11111111-1111-4111-8111-111111111111'
const BAIL = '22222222-2222-4222-8222-222222222222'

beforeEach(() => {
  // jsdom n'apporte pas SubtleCrypto : celui de Node est le meme que celui du navigateur.
  if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto)
})

function bail(plus: Partial<BailSuivi> = {}): BailSuivi {
  return {
    id: BAIL,
    empreinte: 'ab'.repeat(32),
    taille: 2 * MIO + 419430,
    // 23 h 30 en temps universel : deja le 16 a Paris.
    confirme_le: '2026-12-15T23:30:00.000Z',
    ouvert_le: null,
    ouvertures: 0,
    ...plus,
  }
}
const champFichier = () => document.querySelector<HTMLInputElement>('input[type="file"]')!
const liens = () =>
  screen.queryAllByRole('link').map((lien) => [lien.textContent, lien.getAttribute('href')])

// ---------------------------------------------------------------------------
// Le suivi de l'acte, cote agence
// ---------------------------------------------------------------------------

test('agence, aucun bail : le rappel de la loi, le depot, et l annonce possible', () => {
  rendre(
    <RemiseBail
      id={ACTE}
      partie="agence"
      langue="fr"
      baux={[]}
      etape="a_valider"
      attendu={false}
    />,
  )
  expect(screen.getByRole('heading', { name: t.titre })).toBeDefined()
  expect(screen.getByText(`${t.rappelLoi} ${t.aide}`)).toBeDefined()
  expect(screen.getByText(t.aucun)).toBeDefined()
  expect(champFichier().accept).toBe('application/pdf')
  expect(champFichier().required).toBe(true)
  expect(screen.getByRole('button', { name: t.deposer })).toBeDefined()
  expect(screen.getByRole('button', { name: t.annoncer })).toBeDefined()
  // Sans bail remis, il n'y a rien a attester.
  expect(liens()).toEqual([])
})

test('agence, bail annonce : le garant attend, et l agence peut y renoncer', () => {
  rendre(<RemiseBail id={ACTE} partie="agence" langue="fr" baux={[]} etape="a_valider" attendu />)
  expect(screen.getByText(t.attendu)).toBeDefined()
  expect(screen.queryByText(t.aucun)).toBeNull()
  expect(screen.getByRole('button', { name: t.renoncer })).toBeDefined()
  expect(screen.queryByRole('button', { name: t.annoncer })).toBeNull()
})

test('agence, bail remis : sa date, son ouverture par le garant, son empreinte et l attestation', () => {
  rendre(
    <RemiseBail
      id={ACTE}
      partie="agence"
      langue="fr"
      baux={[bail({ ouvert_le: '2026-12-16T08:05:00.000Z', ouvertures: 3 })]}
      etape="archive"
      attendu
    />,
  )
  const element = within(screen.getByRole('list', { name: t.liste })).getByRole('listitem')
  expect(element.textContent).toContain(`${t.depose} 16 décembre 2026 à 00:30`)
  expect(element.textContent).toContain(`${t.ouvert} 16 décembre 2026 à 09:05 (${t.ouvertures(3)})`)
  expect(element.textContent).toContain(`${t.poids} : 2,4 Mio`)
  expect(element.textContent).toContain(`${t.empreinte} : ${'ab'.repeat(32)}`)
  expect(liens()).toEqual([
    [t.consulter(1, 1), `/espace/actes/${ACTE}/bail/${BAIL}`],
    [t.attestation, `/espace/actes/${ACTE}/attestation-bail`],
  ])
  // Apres la signature, le bail signe se depose encore ; l'annonce n'a plus d'objet.
  expect(screen.getByRole('button', { name: t.deposer })).toBeDefined()
  expect(screen.queryByRole('button', { name: t.renoncer })).toBeNull()
  expect(screen.queryByText(t.attendu)).toBeNull()
})

test('agence : un bail pas encore ouvert le dit, sans date ni compte', () => {
  rendre(
    <RemiseBail id={ACTE} partie="agence" langue="fr" baux={[bail()]} etape="a_valider" attendu />,
  )
  expect(screen.getByText(t.nonOuvert)).toBeDefined()
  expect(screen.queryByText(t.ouvertures(0), { exact: false })).toBeNull()
  // Un bail est la : l'annonce n'a plus rien a annoncer.
  expect(screen.queryByRole('button', { name: t.renoncer })).toBeNull()
})

test('agence : trois baux remis, ou un acte refuse, ferment le depot', () => {
  const trois = [1, 2, 3].map((n) =>
    bail({ id: `22222222-2222-4222-8222-22222222222${n}`, empreinte: `${n}`.repeat(64) }),
  )
  const { unmount } = rendre(
    <RemiseBail
      id={ACTE}
      partie="agence"
      langue="fr"
      baux={trois}
      etape="archive"
      attendu={false}
    />,
  )
  expect(screen.queryByRole('button', { name: t.deposer })).toBeNull()
  // Trois liens distincts, que leur seul nom suffit a distinguer.
  expect(liens().map(([nom]) => nom)).toEqual([
    t.consulter(1, 3),
    t.consulter(2, 3),
    t.consulter(3, 3),
    t.attestation,
  ])
  expect(new Set(liens().map(([nom]) => nom)).size).toBe(4)
  unmount()

  rendre(
    <RemiseBail id={ACTE} partie="agence" langue="fr" baux={[]} etape="refuse" attendu={false} />,
  )
  expect(screen.queryByRole('button', { name: t.deposer })).toBeNull()
  expect(screen.queryByRole('button', { name: t.annoncer })).toBeNull()
})

// ---------------------------------------------------------------------------
// Le suivi de l'acte, cote garant
// ---------------------------------------------------------------------------

test('garant : il ouvre le bail, mais ne depose rien et ne telecharge pas l attestation', () => {
  rendre(
    <RemiseBail id={ACTE} partie="garant" langue="fr" baux={[bail()]} etape="a_valider" attendu />,
  )
  expect(screen.getByRole('heading', { name: t.titreGarant })).toBeDefined()
  expect(screen.getByText(t.aideGarant)).toBeDefined()
  expect(liens()).toEqual([[t.consulter(1, 1), `/garant/actes/${ACTE}/bail/${BAIL}`]])
  expect(screen.getByText(t.nonOuvertGarant)).toBeDefined()
  // Tant qu'il ne l'a pas ouvert, il sait pourquoi il ne peut pas valider.
  expect(screen.getByText(t.aOuvrir)).toBeDefined()
  expect(champFichier()).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.queryByText(t.rappelLoi, { exact: false })).toBeNull()
})

test('garant : le bail ouvert porte sa date, a l heure de Paris, et plus de consigne', () => {
  rendre(
    <RemiseBail
      id={ACTE}
      partie="garant"
      langue="fr"
      baux={[bail({ ouvert_le: '2026-12-16T08:05:00.000Z', ouvertures: 2 })]}
      etape="a_valider"
      attendu
    />,
  )
  expect(screen.getByText(`${t.ouvertGarant} 16 décembre 2026 à 09:05`)).toBeDefined()
  expect(screen.queryByText(t.aOuvrir)).toBeNull()
  // Le compte des ouvertures est une information pour l'agence.
  expect(screen.queryByText(t.ouvertures(2), { exact: false })).toBeNull()
})

test('garant : apres son telechargement, la page se relit pour dire l ouverture notee', () => {
  vi.useFakeTimers()
  try {
    const { unmount } = rendre(
      <RemiseBail
        id={ACTE}
        partie="garant"
        langue="fr"
        baux={[bail()]}
        etape="a_valider"
        attendu
      />,
    )
    const lien = screen.getByRole('link', { name: t.consulter(1, 1) })
    // jsdom ne navigue pas : seul le geste compte ici.
    lien.addEventListener('click', (evenement) => evenement.preventDefault())
    // Le changement s'annoncera aussi a qui ne le voit pas.
    expect(screen.getByText(t.nonOuvertGarant).getAttribute('aria-live')).toBe('polite')
    fireEvent.click(lien)
    expect(m.relire).not.toHaveBeenCalled()
    // Un petit bail est note en une seconde, un gros en quelques-unes : deux relectures.
    vi.advanceTimersByTime(2500)
    expect(m.relire).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(6500)
    expect(m.relire).toHaveBeenCalledTimes(2)
    // Un second clic repart de zero, et quitter la page annule ce qui reste.
    fireEvent.click(lien)
    fireEvent.click(lien)
    vi.advanceTimersByTime(2500)
    expect(m.relire).toHaveBeenCalledTimes(3)
    unmount()
    vi.advanceTimersByTime(60000)
    expect(m.relire).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})

test('agence : relire son propre depot ne relit pas la page', () => {
  vi.useFakeTimers()
  try {
    rendre(
      <RemiseBail id={ACTE} partie="agence" langue="fr" baux={[bail()]} etape="archive" attendu />,
    )
    const lien = screen.getByRole('link', { name: t.consulter(1, 1) })
    lien.addEventListener('click', (evenement) => evenement.preventDefault())
    expect(screen.getByText(t.nonOuvert).getAttribute('aria-live')).toBeNull()
    fireEvent.click(lien)
    vi.advanceTimersByTime(60000)
    expect(m.relire).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

test('garant, sans bail : annonce ou non, il sait a quoi s en tenir', () => {
  const { unmount } = rendre(
    <RemiseBail id={ACTE} partie="garant" langue="fr" baux={[]} etape="a_valider" attendu />,
  )
  expect(screen.getByText(t.attenduGarant)).toBeDefined()
  unmount()
  const second = rendre(
    <RemiseBail
      id={ACTE}
      partie="garant"
      langue="fr"
      baux={[]}
      etape="a_valider"
      attendu={false}
    />,
  )
  expect(screen.getByText(t.aucunGarant)).toBeDefined()
  second.unmount()
  // Une fois l'acte valide, l'annonce n'attend plus rien : elle ne s'affiche plus.
  rendre(<RemiseBail id={ACTE} partie="garant" langue="fr" baux={[]} etape="archive" attendu />)
  expect(screen.getByText(t.aucunGarant)).toBeDefined()
  expect(screen.queryByText(t.attenduGarant)).toBeNull()
})

test('en anglais, le suivi suit la langue de l espace', () => {
  rendre(
    <RemiseBail
      id={ACTE}
      partie="agence"
      langue="en"
      baux={[bail({ ouvert_le: '2026-12-16T08:05:00.000Z', ouvertures: 1 })]}
      etape="a_valider"
      attendu
    />,
    'en',
  )
  const element = within(screen.getByRole('list', { name: en.bail.liste })).getByRole('listitem')
  expect(element.textContent).toContain(`${en.bail.depose} 16 December 2026 at 00:30`)
  expect(element.textContent).toContain(`${en.bail.poids}: 2.4 MiB`)
  expect(screen.getByRole('link', { name: en.bail.attestation })).toBeDefined()
  expect(screen.getByRole('button', { name: en.bail.deposer })).toBeDefined()
})

// ---------------------------------------------------------------------------
// Le depot par morceaux
// ---------------------------------------------------------------------------

function pdf(taille: number) {
  const octets = new Uint8Array(taille)
  for (let i = 0; i < taille; i += 4099) octets[i] = (i * 31) & 0xff
  octets.set(new TextEncoder().encode('%PDF-1.7\n'))
  return octets
}
const fichier = (octets: Uint8Array, nom = 'bail.pdf') =>
  new File([octets as BlobPart], nom, { type: 'application/pdf' })
const recu = (appel: unknown[]) => Object.fromEntries((appel[0] as FormData).entries())

async function envoyer(octets: Uint8Array) {
  const rendu = rendre(<DepotBail acte={ACTE} />)
  // jsdom tient un champ de fichier requis pour vide, meme rempli : le
  // navigateur, lui, exige bien le fichier (verifie plus haut).
  champFichier().required = false
  await rendu.utilisateur.upload(champFichier(), fichier(octets))
  await rendu.utilisateur.click(screen.getByRole('button', { name: t.deposer }))
  return rendu
}

test('un PDF de trois morceaux part dans l ordre, puis le depot est clos', async () => {
  const octets = pdf(2 * 3 * MIO + 10)
  m.reserver.mockResolvedValue({ ok: true, bail: BAIL, morceaux: 3, confirmes: [] })
  m.deposer.mockResolvedValue({ ok: true, message: '' })
  m.clore.mockResolvedValue({ ok: true, message: t.succes })
  await envoyer(octets)
  expect(await screen.findByText(t.succes)).toBeDefined()

  // L'empreinte annoncee est celle du fichier entier, calculee par le navigateur.
  expect(recu(m.reserver.mock.calls[0]!)).toEqual({
    acte: ACTE,
    empreinte: createHash('sha256').update(octets).digest('hex'),
    taille: String(octets.length),
  })
  expect(m.deposer).toHaveBeenCalledTimes(3)
  const morceaux: Uint8Array[] = []
  for (const [rang, appel] of m.deposer.mock.calls.entries()) {
    const champs = recu(appel)
    expect([champs.acte, champs.bail, champs.rang]).toEqual([ACTE, BAIL, String(rang)])
    morceaux.push(new Uint8Array(await (champs.morceau as File).arrayBuffer()))
  }
  expect(morceaux.map((morceau) => morceau.length)).toEqual([3 * MIO, 3 * MIO, 10])
  // Remis bout a bout, les morceaux sont le fichier choisi.
  expect(Buffer.concat(morceaux).equals(Buffer.from(octets))).toBe(true)
  expect(recu(m.clore.mock.calls[0]!)).toEqual({ acte: ACTE, bail: BAIL })
  // Le champ est vide : un second bail se choisit sans equivoque.
  expect(champFichier().value).toBe('')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('une reprise n envoie que les morceaux qui manquent', async () => {
  m.reserver.mockResolvedValue({ ok: true, bail: BAIL, morceaux: 3, confirmes: [0, 2] })
  m.deposer.mockResolvedValue({ ok: true, message: '' })
  m.clore.mockResolvedValue({ ok: true, message: t.succes })
  await envoyer(pdf(2 * 3 * MIO + 10))
  await screen.findByText(t.succes)
  expect(m.deposer.mock.calls.map((appel) => recu(appel).rang)).toEqual(['1'])
  expect(m.clore).toHaveBeenCalledTimes(1)
})

test('pendant l envoi, la progression s annonce et le formulaire est fige', async () => {
  let finir: (v: { ok: boolean; message: string }) => void = () => {}
  m.reserver.mockResolvedValue({ ok: true, bail: BAIL, morceaux: 2, confirmes: [] })
  m.deposer.mockImplementationOnce(() => new Promise((resoudre) => (finir = resoudre)))
  m.deposer.mockResolvedValue({ ok: true, message: '' })
  m.clore.mockResolvedValue({ ok: true, message: t.succes })
  await envoyer(pdf(3 * MIO + 10))
  expect((await screen.findByRole('status')).textContent).toBe(t.envoi(1, 2))
  expect(screen.getByRole('button', { name: t.deposer })).toHaveProperty('disabled', true)
  expect(champFichier().disabled).toBe(true)
  finir({ ok: true, message: '' })
  expect(await screen.findByText(t.succes)).toBeDefined()
  expect(screen.getByRole('button', { name: t.deposer })).toHaveProperty('disabled', false)
})

test('un fichier qui n est pas un PDF, ou trop gros, est refuse sans appeler le serveur', async () => {
  const image = new Uint8Array(2048)
  image.set([0x89, 0x50, 0x4e, 0x47])
  const { utilisateur } = await envoyer(image)
  expect((await screen.findByRole('alert')).textContent).toBe(t.pdfInvalide)

  const gros = fichier(pdf(64))
  Object.defineProperty(gros, 'size', { value: 20 * MIO + 1 })
  await utilisateur.upload(champFichier(), gros)
  await utilisateur.click(screen.getByRole('button', { name: t.deposer }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t.tropGros))

  await utilisateur.upload(champFichier(), fichier(new Uint8Array(4)))
  await utilisateur.click(screen.getByRole('button', { name: t.deposer }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t.pdfInvalide))
  expect(m.reserver).not.toHaveBeenCalled()
})

test('le refus du serveur s affiche en alerte et arrete l envoi', async () => {
  m.reserver.mockResolvedValueOnce({ ok: false, message: t.refus })
  const { utilisateur } = await envoyer(pdf(3 * MIO + 10))
  expect((await screen.findByRole('alert')).textContent).toBe(t.refus)
  expect(m.deposer).not.toHaveBeenCalled()

  // Un morceau refuse : les suivants ne partent pas, et rien n'est clos.
  m.reserver.mockResolvedValue({ ok: true, bail: BAIL, morceaux: 2, confirmes: [] })
  m.deposer.mockResolvedValueOnce({ ok: false, message: t.erreur })
  await utilisateur.click(screen.getByRole('button', { name: t.deposer }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t.erreur))
  expect(m.deposer).toHaveBeenCalledTimes(1)
  expect(m.clore).not.toHaveBeenCalled()
  // Le fichier reste choisi : reessayer reprend le meme depot.
  expect(champFichier().files).toHaveLength(1)

  // La cloture refusee se dit aussi comme une alerte.
  m.deposer.mockResolvedValue({ ok: true, message: '' })
  m.clore.mockResolvedValueOnce({ ok: false, message: t.erreur })
  await utilisateur.click(screen.getByRole('button', { name: t.deposer }))
  await waitFor(() => expect(m.clore).toHaveBeenCalledTimes(1))
  expect(screen.getByRole('alert').textContent).toBe(t.erreur)
})

test('une panne pendant l envoi rend la main avec le message de reprise', async () => {
  m.reserver.mockRejectedValue(new Error('reseau'))
  await envoyer(pdf(1024))
  expect((await screen.findByRole('alert')).textContent).toBe(t.erreur)
  expect(screen.getByRole('button', { name: t.deposer })).toHaveProperty('disabled', false)
})

// ---------------------------------------------------------------------------
// L'annonce
// ---------------------------------------------------------------------------

test('annoncer le bail envoie l acte et le choix, et la reponse se lit dans le statut', async () => {
  m.annoncer.mockResolvedValue({ message: t.annonce })
  const { utilisateur } = rendre(<AnnonceBail acte={ACTE} attendu={false} />)
  await utilisateur.click(screen.getByRole('button', { name: t.annoncer }))
  expect(champsEnvoyes(m.annoncer)).toEqual({ acte: ACTE, attendu: 'oui' })
  expect((await screen.findByRole('status')).textContent).toBe(t.annonce)
})

test('renoncer au bail avant la validation envoie le choix inverse', async () => {
  m.annoncer.mockResolvedValue({ message: t.renonce })
  const { utilisateur } = rendre(<AnnonceBail acte={ACTE} attendu />)
  await utilisateur.click(screen.getByRole('button', { name: t.renoncer }))
  expect(champsEnvoyes(m.annoncer)).toEqual({ acte: ACTE, attendu: 'non' })
  expect(await screen.findByText(t.renonce)).toBeDefined()
})
