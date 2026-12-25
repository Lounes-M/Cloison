import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ contexte: vi.fn(), langue: vi.fn() }))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/langue-espace', () => ({
  langueEspace: h.langue,
  titreEspace: async (fr: string) => ({ title: fr }),
}))
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Error(`redirection ${chemin}`)
  },
  notFound: () => {
    throw new Error('introuvable')
  },
}))
// Les formulaires de la page n'ont rien a voir avec le code : ils ont leurs propres essais.
vi.mock('@/lib/agences/action-logements', () => ({ reglerLaCandidature: async () => {} }))
vi.mock('@/components/forms/FormulaireAttributionLogement', () => ({
  FormulaireAttributionLogement: () => null,
}))
vi.mock('@/components/forms/FormulaireDescriptionLogement', () => ({
  FormulaireDescriptionLogement: () => null,
}))
vi.mock('@/components/forms/FormulaireColocation', () => ({ FormulaireColocation: () => null }))
vi.mock('@/components/forms/FormulaireNouveauDossier', () => ({
  FormulaireNouveauDossier: () => null,
}))

import PageLogement from '@/app/(agence)/espace/logements/[id]/page'
import { candidature as fr } from '@/lib/content/candidature'
import { candidature as en } from '@/lib/content/en/candidature'
import { MARGE_QR, cheminQr, encoderQr } from '@/lib/qr/encodeur'
import { site } from '@/lib/site'

/**
 * La page d'un logement, cote agence : le QR code de son lien de candidature
 * et les trois fichiers a telecharger.
 */

const ID = '22222222-2222-4222-8222-222222222222'
const CODE = '0123456789abcdef'.repeat(2)
const LOGEMENT = {
  id: ID,
  libelle: 'T2 « Gerland » & jardin',
  loyer_cents: 78000,
  archive: false,
  code_candidature: CODE as string | null,
  ville: null,
  surface_m2: null,
  pieces: null,
  meuble: null,
  disponible_le: null,
}

function session(
  logement: typeof LOGEMENT | null = LOGEMENT,
  statut: 'decouverte' | 'verifiee' | 'suspendue' = 'verifiee',
) {
  const table = (data: unknown) => {
    const chaine = {
      select: () => chaine,
      eq: () => chaine,
      order: () => chaine,
      limit: async () => ({ data, error: null }),
      maybeSingle: async () => ({ data, error: null }),
    }
    return chaine
  }
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { nom: 'Logis Lyon', statut, seuilRatio: 3 },
    supabase: { from: (nom: string) => table(nom === 'logements' ? logement : []) },
  })
}
const rendre = async () =>
  renderToStaticMarkup(await PageLogement({ params: Promise.resolve({ id: ID }) }))
const decoder = (html: string) =>
  html
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

beforeEach(() => {
  vi.resetAllMocks()
  h.langue.mockResolvedValue('fr')
  session()
})

test('le code de la page porte le lien marque, et le champ a copier le lien nu', async () => {
  const html = await rendre()
  const lienNu = `${site.url}/candidater/${CODE}`
  // Le lien a coller dans une annonce ne change pas : pas de marque d'origine.
  expect(html).toContain(`value="${lienNu}"`)
  expect(decoder(html)).toContain(fr.agence.qr.titre)
  expect(decoder(html)).toContain(fr.agence.qr.aide)
  expect(decoder(html)).toContain(fr.agence.qr.note)

  // Un seul dessin, nomme pour qui ne le voit pas, avec la marge blanche de la norme.
  const dessins = html.match(/<svg[^>]*role="img"[^>]*>[\s\S]*?<\/svg>/g) ?? []
  expect(dessins).toHaveLength(1)
  const qr = encoderQr(`${lienNu}?via=fiche`)
  const cote = qr.cote + 2 * MARGE_QR
  expect(dessins[0]).toContain(`viewBox="0 0 ${cote} ${cote}"`)
  expect(dessins[0]).toContain(`<rect width="${cote}" height="${cote}" class="fill-paper"`)
  expect(dessins[0]).toContain(`transform="translate(${MARGE_QR} ${MARGE_QR})"`)
  expect(dessins[0]).toContain(`d="${cheminQr(qr)}"`)
  expect(decoder(dessins[0]!)).toContain(
    `aria-label="QR code du lien de candidature du logement « T2 « Gerland » & jardin »"`,
  )
  // Ce n'est pas le dessin du lien nu.
  expect(dessins[0]).not.toContain(`d="${cheminQr(encoderQr(lienNu))}"`)
})

test('trois fichiers a telecharger : la fiche, la fiche dans l autre langue, l image', async () => {
  const liens = (html: string) =>
    [...html.matchAll(/<a href="([^"]+)" download="" class="lien-espace">([^<]+)<\/a>/g)].map(
      (m) => [decoder(m[1]!), decoder(m[2]!)],
    )
  expect(liens(await rendre())).toEqual([
    [`/espace/logements/${ID}/fiche?langue=fr`, fr.agence.qr.fiche],
    [`/espace/logements/${ID}/fiche?langue=en`, fr.agence.qr.ficheAutre],
    [`/espace/logements/${ID}/qr`, fr.agence.qr.image],
  ])
  h.langue.mockResolvedValue('en')
  expect(liens(await rendre())).toEqual([
    [`/espace/logements/${ID}/fiche?langue=en`, en.agence.qr.fiche],
    [`/espace/logements/${ID}/fiche?langue=fr`, en.agence.qr.ficheAutre],
    [`/espace/logements/${ID}/qr`, en.agence.qr.image],
  ])
})

test('sans lien ouvert, logement archive ou agence non verifiee : ni code ni fichier', async () => {
  const sans = async () => {
    const html = await rendre()
    expect(html).not.toContain('role="img"')
    expect(html).not.toContain('/fiche?langue=')
    expect(html).not.toContain(`/espace/logements/${ID}/qr`)
    expect(decoder(html)).not.toContain(fr.agence.qr.titre)
    return html
  }
  session({ ...LOGEMENT, code_candidature: null })
  expect(decoder(await sans())).toContain(fr.agence.ferme)
  session({ ...LOGEMENT, archive: true, code_candidature: null })
  await sans()
  // Une agence suspendue garde son lien affiche, pour pouvoir le fermer, mais
  // son code ne mene nulle part : la page ne le dessine pas.
  for (const statut of ['decouverte', 'suspendue'] as const) {
    session(LOGEMENT, statut)
    expect(await sans()).toContain(`value="${site.url}/candidater/${CODE}"`)
  }
})
