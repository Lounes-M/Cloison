import { isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type * as Registre from '@/lib/agences/cautionnements'

const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  langue: vi.fn(),
  lireRegistre: vi.fn(),
  lireCautionnement: vi.fn(),
  lirePrecedent: vi.fn(),
  accesActe: vi.fn(),
  ouvrir: vi.fn(),
  configuration: vi.fn(),
}))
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
vi.mock('@/lib/agences/cautionnements', async (importOriginal) => ({
  ...(await importOriginal<typeof Registre>()),
  lireRegistre: h.lireRegistre,
  lireCautionnement: h.lireCautionnement,
  lirePrecedent: h.lirePrecedent,
}))
vi.mock('@/lib/signature/lecture', () => ({ accesActe: h.accesActe }))
vi.mock('@/lib/signature/parcours', () => ({
  ouvrirContexteActe: h.ouvrir,
  ouvrirContexteScelle: vi.fn(),
}))
vi.mock('@/lib/signature/configuration-parcours', () => ({
  configurationParcours: h.configuration,
}))
// Les formulaires ont leurs propres essais : ici, seules leurs actions sont neutralisees.
vi.mock('@/lib/agences/action-cautionnement', () => ({
  noterEvenement: vi.fn(),
  annulerEvenement: vi.fn(),
  chercherCautionnements: vi.fn(),
}))
vi.mock('@/lib/agences/action-dossier', () => ({ ouvrirUnDossier: vi.fn() }))
vi.mock('@/lib/signature/actions', () => ({
  preparerActe: vi.fn(),
  validerActe: vi.fn(),
  reprendreDepotActe: vi.fn(),
}))
vi.mock('@/lib/signature/action-apercu', () => ({ apercevoirActe: vi.fn() }))

import PageRenouveler from '@/app/(agence)/espace/actes/[id]/renouveler/page'
import PageArchives from '@/app/(agence)/espace/archives/page'
import PageRegistre from '@/app/(agence)/espace/cautionnements/page'
import PageSignature from '@/app/(agence)/espace/dossiers/[id]/signature/page'
import { CarteCautionnement } from '@/components/agences/CarteCautionnement'
import { ExportRegistre } from '@/components/agences/ExportRegistre'
import { RechercheCautionnements } from '@/components/agences/RechercheCautionnements'
import { SectionCautionnement } from '@/components/dossiers/SectionCautionnement'
import { EvenementsCautionnement } from '@/components/forms/EvenementsCautionnement'
import { FormulaireActe } from '@/components/forms/FormulaireActe'
import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
import type { Cautionnement } from '@/lib/agences/cautionnements'
import { cautionnements as fr } from '@/lib/content/cautionnements'
import { cautionnements as en } from '@/lib/content/en/cautionnements'

// Le registre des cautionnements (0111), tel que l'agence le voit : une ligne
// par acte, la section du suivi d'un acte, la page du registre, celle du
// renouvellement, et ce que les pages voisines en reprennent.
const ID = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'
const DOSSIER = '33333333-3333-4333-8333-333333333333'
const LOGEMENT = '44444444-4444-4444-8444-444444444444'
// Le 2 mars 2027 a Paris.
const MAINTENANT = new Date('2027-03-02T09:00:00.000Z')

const ligne = (o: Partial<Cautionnement> = {}): Cautionnement => ({
  id: ID,
  modele: 'cloison-cautionnement-2026-11',
  environnement: 'production',
  archiveLe: '2026-12-15T23:30:00+00:00',
  conserverJusquAu: '2036-12-15T13:00:00+00:00',
  lisible: true,
  garant: 'Dominique Martin',
  registre: {
    source: 'modele',
    locataire: 'Camille Durand',
    logement: '12 rue des Lilas, 69003 Lyon',
    solidaire: true,
    couvre: 'loyer_charges',
    plafond_cents: 2880000,
    jusqu_au: '2029-08-31',
  },
  bien: null,
  logementId: null,
  duree: 'determinee',
  jusquAu: '2029-08-31',
  selon: 'acte',
  finLe: '2029-08-31',
  motif: 'echeance',
  etat: 'en_cours',
  evenements: [],
  colocationId: null,
  renouvelle: null,
  renouvelePar: null,
  dossierRenouvellement: null,
  ...o,
})

const decoder = (html: string) =>
  html
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
/** Le texte d'un rendu, sans ses balises. */
const texte = (html: string) =>
  decoder(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
const liens = (html: string) =>
  [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [
    decoder(m[1]!),
    texte(m[2]!),
  ])
function elements(noeud: ReactNode, type: unknown): Record<string, unknown>[] {
  if (Array.isArray(noeud)) return noeud.flatMap((n) => elements(n, type))
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return []
  return [
    ...(noeud.type === type ? [noeud.props as Record<string, unknown>] : []),
    ...elements(noeud.props.children, type),
  ]
}
function texteVisible(noeud: ReactNode): string {
  if (typeof noeud === 'string' || typeof noeud === 'number') return String(noeud)
  if (Array.isArray(noeud)) return noeud.map(texteVisible).join('')
  return isValidElement<{ children?: ReactNode }>(noeud) ? texteVisible(noeud.props.children) : ''
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: MAINTENANT, toFake: ['Date'] })
  h.langue.mockResolvedValue('fr')
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    agence: { nom: 'Agence Témoin', statut: 'verifiee' },
    supabase: { rpc: vi.fn() },
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('une ligne du registre', () => {
  const carte = (c: Cautionnement, langue: 'fr' | 'en' = 'fr') =>
    renderToStaticMarkup(
      <ul>
        <CarteCautionnement c={c} langue={langue} />
      </ul>,
    )

  test('elle nomme le garant, le locataire et le logement, et dit l engagement', () => {
    const html = carte(ligne())
    const lu = texte(html)
    expect(html).toMatch(/<h2[^>]*>.*Garant.*Dominique Martin<\/h2>/s)
    expect(lu).toContain('En cours')
    expect(lu).toContain('Locataire : Camille Durand')
    expect(lu).toContain('Logement : 12 rue des Lilas, 69003 Lyon')
    expect(lu).toMatch(
      /Engagement : Caution solidaire · loyers et charges · plafond de 28.800,00.€/u,
    )
    expect(lu).toContain('Durée : Jusqu’au 31 août 2029')
    expect(lu).toContain(fr.ligne.selonActe)
    // 23 h 30 en temps universel : deja le 16 a Paris.
    expect(lu).toContain('Signé le 16 décembre 2026')
    expect(liens(html)).toEqual([[`/espace/actes/${ID}`, fr.ligne.suivi]])
    expect(lu).not.toContain(fr.ligne.test)
    expect(lu).not.toContain(fr.ligne.illisible)
  })

  test('une caution simple, sans plafond ni terme, se dit sans rien inventer', () => {
    const lu = texte(
      carte(
        ligne({
          registre: {
            ...ligne().registre!,
            solidaire: false,
            couvre: 'loyer',
            plafond_cents: null,
          },
          duree: 'indeterminee',
          jusquAu: null,
          finLe: null,
          motif: null,
        }),
      ),
    )
    expect(lu).toContain('Engagement : Caution simple · loyers')
    expect(lu).not.toContain('plafond')
    expect(lu).toContain('Durée : Durée indéterminée')
  })

  test('le bien de Cloison s ajoute au logement de l acte, ou le remplace quand l acte n en dit rien', () => {
    expect(texte(carte(ligne({ bien: 'T2 Gerland' })))).toContain(
      'Logement : 12 rue des Lilas, 69003 Lyon Bien dans Cloison : T2 Gerland',
    )
    const ancien = texte(carte(ligne({ registre: null, bien: 'T2 Gerland' })))
    expect(ancien).toContain('Logement : T2 Gerland')
    expect(ancien).not.toContain('Bien dans Cloison')
  })

  test('un acte d avant le registre dit ce qu il ne conserve pas, sans champ vide', () => {
    const lu = texte(carte(ligne({ registre: null })))
    expect(lu).toContain(`Locataire : ${fr.ligne.nonConserve}`)
    expect(lu).toContain(`Logement : ${fr.ligne.nonConserve}`)
    expect(lu).toContain(`Engagement : ${fr.ligne.nonConserve}`)
    // Le garant et la duree, eux, sont connus depuis plus longtemps.
    expect(lu).toContain('Dominique Martin')
    expect(lu).toContain('Durée : Jusqu’au 31 août 2029')
  })

  test('une ligne dont l acte ne s ouvre pas reste, sans noms, avec son suivi', () => {
    const html = carte(
      ligne({
        lisible: false,
        garant: null,
        registre: null,
        selon: 'dossier',
        jusquAu: '2029-08-31',
      }),
    )
    const lu = texte(html)
    expect(lu).toContain(fr.ligne.illisible)
    // Sans garant a nommer, la ligne s'intitule de son modele.
    expect(html).toMatch(/<h2[^>]*>cloison-cautionnement-2026-11<\/h2>/)
    expect(lu).not.toContain('Locataire')
    expect(lu).not.toContain('Logement')
    expect(lu).not.toContain('Engagement')
    expect(lu).toContain('Durée : Jusqu’au 31 août 2029')
    expect(liens(html)).toEqual([[`/espace/actes/${ID}`, fr.ligne.suivi]])
  })

  test('la fin proche se compte en jours de Paris, et son motif se dit', () => {
    const proche = (finLe: string, o: Partial<Cautionnement> = {}) =>
      texte(carte(ligne({ etat: 'fin_proche', finLe, jusquAu: finLe, ...o })))
    expect(proche('2027-03-02')).toContain('Prend fin aujourd’hui')
    expect(proche('2027-03-03')).toContain('Prend fin demain')
    expect(proche('2027-05-31')).toContain('Fin dans 90 jours')
    // A l'echeance, la duree le dit deja : pas de seconde ligne.
    expect(proche('2027-05-31')).not.toContain('Échéance de l’engagement le')
    expect(proche('2027-04-30', { motif: 'fin_bail', jusquAu: '2029-08-31' })).toContain(
      'Fin du bail le 30 avril 2027',
    )
    expect(proche('2027-04-30', { motif: 'resiliation', duree: 'indeterminee' })).toContain(
      'Résiliation par le garant le 30 avril 2027',
    )
    expect(texte(carte(ligne({ etat: 'termine', finLe: '2027-01-31' })))).toContain('Terminé')
  })

  test('le conge d un colocataire donne un maximum, puis une date une fois le remplacant au bail', () => {
    const evenement = (nature: 'conge' | 'remplacement', effet_le: string) => ({
      id: AUTRE,
      nature,
      effet_le,
      recu_le: null,
      saisi_le: '2027-03-01T09:00:00+00:00',
    })
    const conge = evenement('conge', '2027-03-31')
    const seul = texte(
      carte(
        ligne({
          etat: 'en_cours',
          finLe: '2027-09-30',
          motif: 'fin_solidarite',
          evenements: [conge],
        }),
      ),
    )
    expect(seul).toContain(
      'Fin de la solidarité du colocataire sortant au plus tard le 30 septembre 2027',
    )
    const remplace = texte(
      carte(
        ligne({
          etat: 'fin_proche',
          finLe: '2027-04-02',
          motif: 'fin_solidarite',
          evenements: [conge, evenement('remplacement', '2027-04-02')],
        }),
      ),
    )
    expect(remplace).toContain('Fin de la solidarité du colocataire sortant le 2 avril 2027')
    expect(remplace).not.toContain('au plus tard')
    // L'echeance, la resiliation et la fin du bail ne deviennent pas des maximums.
    expect(
      texte(carte(ligne({ etat: 'fin_proche', finLe: '2027-04-30', motif: 'fin_bail' }))),
    ).not.toContain('au plus tard')
    expect(
      texte(
        carte(ligne({ finLe: '2027-09-30', motif: 'fin_solidarite', evenements: [conge] }), 'en'),
      ),
    ).toContain(
      'End of the departing flatmate’s joint liability on 30 September 2027 at the latest',
    )
  })

  test('la duree dit d ou elle vient : de l acte, ou du dossier', () => {
    expect(texte(carte(ligne({ selon: 'dossier' })))).toContain(fr.ligne.selonDossier)
    const inconnue = texte(carte(ligne({ duree: 'inconnue', jusquAu: null, selon: null })))
    expect(inconnue).toContain(`Durée : ${fr.ligne.inconnue}`)
    expect(inconnue).not.toContain(fr.ligne.selonActe)
    expect(inconnue).not.toContain(fr.ligne.selonDossier)
  })

  test('un acte de test s annonce comme tel', () => {
    expect(texte(carte(ligne({ environnement: 'sandbox' })))).toContain(fr.ligne.test)
  })

  test('un renouvellement relie les deux actes, ou mene au dossier en cours', () => {
    expect(liens(carte(ligne({ renouvelle: AUTRE })))).toEqual([
      [`/espace/actes/${AUTRE}`, fr.ligne.voirPrecedent],
      [`/espace/actes/${ID}`, fr.ligne.suivi],
    ])
    expect(liens(carte(ligne({ renouvelePar: AUTRE })))).toEqual([
      [`/espace/actes/${AUTRE}`, fr.ligne.voirSuivant],
      [`/espace/actes/${ID}`, fr.ligne.suivi],
    ])
    const enCours = carte(ligne({ dossierRenouvellement: DOSSIER }))
    expect(liens(enCours)).toEqual([
      [`/espace/dossiers/${DOSSIER}`, fr.ligne.voirDossier],
      [`/espace/actes/${ID}`, fr.ligne.suivi],
    ])
    expect(texte(enCours)).toContain(fr.ligne.renouvellementEnCours)
    // Une fois le nouvel acte signe, c'est lui que la ligne montre, plus le dossier.
    expect(liens(carte(ligne({ renouvelePar: AUTRE, dossierRenouvellement: DOSSIER })))).toEqual([
      [`/espace/actes/${AUTRE}`, fr.ligne.voirSuivant],
      [`/espace/actes/${ID}`, fr.ligne.suivi],
    ])
  })

  test('les jours du registre ne glissent pas selon le fuseau du serveur', () => {
    const fuseau = process.env.TZ
    try {
      for (const tz of ['America/Los_Angeles', 'Pacific/Auckland']) {
        process.env.TZ = tz
        const lu = texte(carte(ligne()))
        expect(lu, tz).toContain('Durée : Jusqu’au 31 août 2029')
        // L'archivage, lui, se dit au jour de Paris : 23 h 30 en temps universel, deja le 16.
        expect(lu, tz).toContain('Signé le 16 décembre 2026')
      }
    } finally {
      if (fuseau === undefined) delete process.env.TZ
      else process.env.TZ = fuseau
    }
  })

  test('un nom ne devient jamais du balisage', () => {
    const hostile = '<script>alert(1)</script>'
    const html = carte(
      ligne({ garant: hostile, registre: { ...ligne().registre!, locataire: hostile } }),
    )
    expect(html).not.toContain('<script>')
    expect(texte(html)).toContain(hostile)
  })

  test('en anglais, la ligne suit la langue de l espace', () => {
    const html = carte(ligne(), 'en')
    const lu = texte(html)
    expect(lu).toContain(`${en.ligne.locataire}: Camille Durand`)
    expect(lu).toContain(en.ligne.jusquAu('31 August 2029'))
    expect(lu).toContain(en.ligne.signeLe('16 December 2026'))
    expect(liens(html)).toEqual([[`/espace/actes/${ID}`, en.ligne.suivi]])
    expect(lu).not.toContain('Locataire :')
  })
})

describe('le cautionnement dans le suivi d un acte', () => {
  const section = (c: Cautionnement, langue: 'fr' | 'en' = 'fr') =>
    SectionCautionnement({ c, langue, maintenant: MAINTENANT })

  test('la section dit ou en est l engagement et confie ses dates aux saisies', () => {
    const rendu = section(
      ligne({
        duree: 'indeterminee',
        jusquAu: null,
        etat: 'fin_proche',
        finLe: '2027-04-30',
        motif: 'fin_bail',
        evenements: [
          {
            id: AUTRE,
            nature: 'fin_bail',
            effet_le: '2027-04-30',
            recu_le: null,
            saisi_le: '2027-03-01T09:00:00+00:00',
          },
        ],
      }),
    )
    const lu = texteVisible(rendu)
    expect(lu).toContain(fr.acte.titre)
    expect(lu).toContain('Fin dans 59 jours')
    expect(lu).toContain('Fin du bail le 30 avril 2027')
    expect(lu).toContain('Locataire : Camille Durand')
    expect(lu).toContain('Durée : Durée indéterminée')
    // Les saisies sont bornees par le jour de la signature et par aujourd'hui, a Paris.
    expect(elements(rendu, EvenementsCautionnement)).toEqual([
      {
        acte: ID,
        evenements: [expect.objectContaining({ id: AUTRE, nature: 'fin_bail' })],
        colocationId: null,
        duree: 'indeterminee',
        signeLe: '2026-12-16',
        aujourdHui: '2027-03-02',
      },
    ])
  })

  test('la section dit le depart du colocataire, et confie sa colocation aux saisies', () => {
    const COLOCATION = '55555555-5555-4555-8555-555555555555'
    const rendu = section(
      ligne({
        colocationId: COLOCATION,
        etat: 'en_cours',
        finLe: '2027-09-30',
        motif: 'fin_solidarite',
        evenements: [
          {
            id: AUTRE,
            nature: 'conge',
            effet_le: '2027-03-31',
            recu_le: null,
            saisi_le: '2027-03-01T09:00:00+00:00',
          },
        ],
      }),
    )
    expect(texteVisible(rendu)).toContain(
      'Fin de la solidarité du colocataire sortant au plus tard le 30 septembre 2027',
    )
    expect(elements(rendu, EvenementsCautionnement)[0]).toMatchObject({
      colocationId: COLOCATION,
      evenements: [expect.objectContaining({ nature: 'conge' })],
    })
  })

  test('la section dit d ou viennent les informations de l acte', () => {
    const selonActe = texteVisible(section(ligne({ selon: 'acte' })))
    expect(selonActe).toContain(fr.ligne.selonActe)
    expect(selonActe).not.toContain(fr.ligne.selonDossier)
    const selonDossier = texteVisible(section(ligne({ selon: 'dossier' })))
    expect(selonDossier).toContain(fr.ligne.selonDossier)
    expect(selonDossier).not.toContain(fr.ligne.selonActe)
    const sansProvenance = texteVisible(section(ligne({ selon: null })))
    expect(sansProvenance).not.toContain(fr.ligne.selonActe)
    expect(sansProvenance).not.toContain(fr.ligne.selonDossier)
  })

  test('le dossier de mise en jeu se telecharge par un lien simple, avec le rappel de l article 24', () => {
    const html = renderToStaticMarkup(section(ligne()))
    expect(decoder(html)).toContain(fr.acte.miseEnJeu.rappel)
    expect(fr.acte.miseEnJeu.rappel).toContain('quinze jours')
    expect(fr.acte.miseEnJeu.rappel).toContain('article 24 de la loi du 6 juillet 1989')
    // Un lien ordinaire, a telecharger : rien ne le precharge, donc rien ne note un export au survol.
    expect(html).toMatch(
      new RegExp(`<a class="[^"]*" href="/espace/actes/${ID}/mise-en-jeu" download="">`),
    )
    expect(decoder(html)).toContain(fr.acte.miseEnJeu.aide)
    expect(fr.acte.miseEnJeu.aide).toContain('noté au journal')
    expect(liens(html)).toContainEqual(['/espace/cautionnements', fr.acte.registre])
  })

  test('le renouvellement n est propose que la ou il a un sens', () => {
    const propose = (c: Cautionnement) =>
      liens(renderToStaticMarkup(section(c))).some(
        ([href]) => href === `/espace/actes/${ID}/renouveler`,
      )
    expect(propose(ligne())).toBe(true)
    expect(propose(ligne({ duree: 'inconnue', jusquAu: null, selon: null }))).toBe(true)
    expect(propose(ligne({ etat: 'termine', finLe: '2027-01-31' }))).toBe(true)
    // Un engagement sans terme ne se renouvelle pas ; un acte de test n'ouvre pas de vrai dossier.
    expect(propose(ligne({ duree: 'indeterminee', jusquAu: null }))).toBe(false)
    expect(propose(ligne({ environnement: 'sandbox' }))).toBe(false)
    // Un seul renouvellement : ni deux dossiers, ni un second acte.
    expect(propose(ligne({ renouvelePar: AUTRE }))).toBe(false)
    expect(propose(ligne({ dossierRenouvellement: DOSSIER }))).toBe(false)
  })

  test('un engagement termine rappelle ce que « termine » veut dire', () => {
    expect(texteVisible(section(ligne({ etat: 'termine', finLe: '2027-01-31' })))).toContain(
      fr.termineAide,
    )
    expect(texteVisible(section(ligne()))).not.toContain(fr.termineAide)
    // Cloison ne dit rien de la dette : le texte le rappelle.
    expect(fr.termineAide).toContain('Cloison ne suit pas les paiements')
  })

  test('en anglais, la section suit la langue de l espace', () => {
    const lu = texteVisible(section(ligne(), 'en'))
    expect(lu).toContain(en.acte.titre)
    expect(lu).toContain(en.acte.miseEnJeu.lien)
    expect(lu).not.toContain(fr.acte.miseEnJeu.lien)
  })
})

describe('la page du registre', () => {
  const page = (q: { filtre?: string; avant?: string } = {}) =>
    PageRegistre({ searchParams: Promise.resolve(q) })
  const rendre = async (q: { filtre?: string; avant?: string } = {}) =>
    renderToStaticMarkup(await page(q))
  beforeEach(() => {
    h.lireRegistre.mockResolvedValue({ etat: 'lu', lignes: [ligne()], suite: null })
  })

  test('par defaut, les cautionnements en cours, avec les quatre affichages', async () => {
    const html = await rendre()
    const session = await h.contexte.mock.results[0]!.value
    expect(h.lireRegistre).toHaveBeenCalledWith(session.supabase, 'en_cours', null)
    const navigation = html.match(/<nav class="navigation-sections"[^>]*>[\s\S]*?<\/nav>/)![0]
    expect(decoder(navigation)).toContain(`aria-label="${fr.filtres.titre}"`)
    expect(liens(navigation)).toEqual([
      ['/espace/cautionnements', fr.filtres.en_cours],
      ['/espace/cautionnements?filtre=fin_proche', fr.filtres.fin_proche],
      ['/espace/cautionnements?filtre=termines', fr.filtres.termines],
      ['/espace/cautionnements?filtre=tous', fr.filtres.tous],
    ])
    // Un seul affichage est marque comme courant.
    expect(navigation.match(/aria-current="page"/g)).toHaveLength(1)
    expect(navigation).toMatch(/<a aria-current="page"[^>]*href="\/espace\/cautionnements">/)
    expect(texte(html)).toContain('Dominique Martin')
    expect(texte(html)).toContain(fr.intro)
    expect(liens(html)).toContainEqual(['/espace/archives', fr.archives])
    // « Termine » n'est explique que la ou des lignes terminees peuvent paraitre.
    expect(texte(html)).not.toContain(fr.termineAide)
  })

  test.each(['fin_proche', 'termines', 'tous'] as const)(
    'l affichage « %s » est lu, marque et exporte tel quel',
    async (filtre) => {
      const arbre = await page({ filtre })
      expect(h.lireRegistre).toHaveBeenCalledWith(expect.anything(), filtre, null)
      expect(elements(arbre, RechercheCautionnements)).toEqual([
        expect.objectContaining({ filtre }),
      ])
      expect(elements(arbre, ExportRegistre)).toEqual([{ registre: 'cautionnements', filtre }])
      const html = renderToStaticMarkup(arbre)
      expect(html).toMatch(
        new RegExp(`<a aria-current="page"[^>]*href="/espace/cautionnements\\?filtre=${filtre}">`),
      )
      expect(texte(html).includes(fr.termineAide)).toBe(filtre !== 'fin_proche')
    },
  )

  test('la page suivante garde l affichage et reprend apres le dernier acte', async () => {
    h.lireRegistre.mockResolvedValue({ etat: 'lu', lignes: [ligne()], suite: AUTRE })
    expect(liens(await rendre())).toContainEqual([
      `/espace/cautionnements?avant=${AUTRE}`,
      fr.suite,
    ])
    expect(liens(await rendre({ filtre: 'tous' }))).toContainEqual([
      `/espace/cautionnements?filtre=tous&avant=${AUTRE}`,
      fr.suite,
    ])
    await rendre({ filtre: 'tous', avant: AUTRE })
    expect(h.lireRegistre).toHaveBeenLastCalledWith(expect.anything(), 'tous', AUTRE)
    h.lireRegistre.mockResolvedValue({ etat: 'lu', lignes: [ligne()], suite: null })
    expect(texte(await rendre())).not.toContain(fr.suite)
  })

  test.each(['en_cours', 'fin_proche', 'termines', 'tous'] as const)(
    'un affichage vide (%s) le dit, avec ce qui fait apparaitre une ligne',
    async (filtre) => {
      h.lireRegistre.mockResolvedValue({ etat: 'lu', lignes: [], suite: null })
      const lu = texte(await rendre({ filtre }))
      expect(lu).toContain(fr.aucun[filtre])
      expect(lu).toContain(fr.aucunAide)
    },
  )

  test('avant la 0111, la page dit que le registre n est pas encore disponible', async () => {
    h.lireRegistre.mockResolvedValue({ etat: 'absent' })
    const arbre = await page()
    const html = renderToStaticMarkup(arbre)
    expect(decoder(html)).toContain(`<p role="status" class="message-info">${fr.indisponible}</p>`)
    // Ni recherche, ni export : il n'y a rien a chercher ni a exporter.
    expect(elements(arbre, RechercheCautionnements)).toEqual([])
    expect(elements(arbre, ExportRegistre)).toEqual([])
    expect(liens(html)).toContainEqual(['/espace/archives', fr.archives])
  })

  test('seule une agence verifiee peut exporter le registre', async () => {
    for (const statut of ['decouverte', 'suspendue']) {
      h.contexte.mockResolvedValue({
        etat: 'rattache',
        agence: { nom: 'Agence Témoin', statut },
        supabase: { rpc: vi.fn() },
      })
      const arbre = await page()
      expect(elements(arbre, ExportRegistre)).toEqual([])
      // Le registre, lui, se lit : la base ne rend que ce que l'agence a le droit de voir.
      expect(elements(arbre, CarteCautionnement)).toHaveLength(1)
    }
  })

  test('un affichage inconnu, une suite mal formee ou une session absente : la page n existe pas', async () => {
    await expect(page({ filtre: 'archives' })).rejects.toThrow('introuvable')
    await expect(page({ filtre: '' })).rejects.toThrow('introuvable')
    await expect(page({ avant: 'pas-un-uuid' })).rejects.toThrow('introuvable')
    await expect(page({ avant: `${AUTRE}' or 1=1` })).rejects.toThrow('introuvable')
    expect(h.lireRegistre).not.toHaveBeenCalled()
    h.contexte.mockResolvedValue({ etat: 'anonyme' })
    await expect(page()).rejects.toThrow('introuvable')
    h.contexte.mockResolvedValue({ etat: 'sans_agence' })
    await expect(page()).rejects.toThrow('introuvable')
    expect(h.lireRegistre).not.toHaveBeenCalled()
  })

  test('une panne du registre remonte, elle ne passe pas pour un registre vide', async () => {
    h.lireRegistre.mockRejectedValue(new Error('Registre indisponible'))
    await expect(page()).rejects.toThrow('Registre indisponible')
  })

  test('en anglais, la page suit la langue de l espace', async () => {
    h.langue.mockResolvedValue('en')
    const html = await rendre({ filtre: 'tous' })
    expect(liens(html)).toContainEqual(['/espace/cautionnements?filtre=tous', en.filtres.tous])
    expect(texte(html)).toContain(en.intro)
    expect(texte(html)).not.toContain(fr.intro)
  })
})

describe('la page de renouvellement', () => {
  const page = (id = ID) => PageRenouveler({ params: Promise.resolve({ id }) })
  let cle: Buffer
  beforeEach(() => {
    cle = Buffer.alloc(32, 1)
    h.accesActe.mockResolvedValue({
      db: { rpc: vi.fn() },
      d: { acte: { id: ID, etape: 'archive' } },
    })
    h.ouvrir.mockReturnValue({ cle, contexte: { version: 4 } })
    h.lireCautionnement.mockResolvedValue(ligne({ logementId: LOGEMENT, bien: 'T2 Gerland' }))
  })

  test('elle rappelle l acte a renouveler et ouvre le dossier qui le designera', async () => {
    const arbre = await page()
    const acces = await h.accesActe.mock.results[0]!.value
    expect(h.accesActe).toHaveBeenCalledWith(ID, 'agence')
    expect(h.lireCautionnement).toHaveBeenCalledWith(acces.db, ID, { version: 4 })
    const lu = texteVisible(arbre)
    expect(lu).toContain(fr.renouvellement.explication)
    expect(lu).toContain('Garant : Dominique Martin')
    expect(lu).toContain('Locataire : Camille Durand')
    expect(lu).toContain('Logement : 12 rue des Lilas, 69003 Lyon')
    expect(lu).toContain('Durée : Jusqu’au 31 août 2029')
    // L'agence sait ce que ce dossier coute, et a qui, avant de l'ouvrir.
    expect(lu).toContain(fr.renouvellement.tarif)
    expect(elements(arbre, FormulaireNouveauDossier)).toEqual([
      { verifiee: true, renouvelle: ID, logementId: LOGEMENT },
    ])
    // La cle de l'acte ne survit pas a la lecture de son contexte.
    expect(cle.every((octet) => octet === 0)).toBe(true)
    const html = renderToStaticMarkup(arbre)
    expect(liens(html)).toContainEqual([`/espace/actes/${ID}`, fr.renouvellement.retour])
    expect(html).toContain(`<input type="hidden" name="renouvelle" value="${ID}"/>`)
    expect(html).toContain(`<input type="hidden" name="logement" value="${LOGEMENT}"/>`)
  })

  test('un acte sans bien dans Cloison ouvre un dossier sans logement', async () => {
    h.lireCautionnement.mockResolvedValue(ligne())
    expect(elements(await page(), FormulaireNouveauDossier)).toEqual([
      { verifiee: true, renouvelle: ID, logementId: undefined },
    ])
  })

  test('deja renouvele, ou renouvellement en cours : la page y mene, sans second dossier', async () => {
    h.lireCautionnement.mockResolvedValue(ligne({ renouvelePar: AUTRE }))
    let arbre = await page()
    expect(elements(arbre, FormulaireNouveauDossier)).toEqual([])
    expect(texteVisible(arbre)).toContain(fr.renouvellement.dejaRenouvele)
    expect(liens(renderToStaticMarkup(arbre))).toContainEqual([
      `/espace/actes/${AUTRE}`,
      fr.ligne.voirSuivant,
    ])

    h.lireCautionnement.mockResolvedValue(ligne({ dossierRenouvellement: DOSSIER }))
    arbre = await page()
    expect(elements(arbre, FormulaireNouveauDossier)).toEqual([])
    expect(texteVisible(arbre)).toContain(fr.renouvellement.dejaEnCours)
    expect(liens(renderToStaticMarkup(arbre))).toContainEqual([
      `/espace/dossiers/${DOSSIER}`,
      fr.ligne.voirDossier,
    ])
  })

  test('un acte de test, sans terme, pas encore archive ou hors du registre : la page n existe pas', async () => {
    for (const c of [
      ligne({ environnement: 'sandbox' }),
      ligne({ duree: 'indeterminee', jusquAu: null }),
      null,
    ]) {
      h.lireCautionnement.mockResolvedValue(c)
      await expect(page()).rejects.toThrow('introuvable')
    }
    h.lireCautionnement.mockRejectedValue(new Error('Registre indisponible'))
    await expect(page()).rejects.toThrow('introuvable')
    h.lireCautionnement.mockResolvedValue(ligne())
    h.accesActe.mockResolvedValue({ db: {}, d: { acte: { id: ID, etape: 'en_cours' } } })
    await expect(page()).rejects.toThrow('introuvable')
    // Un acte d'une autre agence, ou une agence non verifiee : la lecture de l'acte echoue.
    h.accesActe.mockRejectedValue(new Error('Acte indisponible'))
    await expect(page()).rejects.toThrow('introuvable')
    await expect(page('pas-un-uuid')).rejects.toThrow('introuvable')
    // Un identifiant mal forme ne va pas jusqu'a la lecture de l'acte, meme si elle repondrait.
    h.accesActe.mockReset()
    h.accesActe.mockResolvedValue({
      db: { rpc: vi.fn() },
      d: { acte: { id: ID, etape: 'archive' } },
    })
    await expect(page('pas-un-uuid')).rejects.toThrow('introuvable')
    expect(h.accesActe).not.toHaveBeenCalled()
    // Le meme decor, avec le bon identifiant, donne bien la page.
    expect(texteVisible(await page())).toContain(fr.renouvellement.explication)
  })
})

describe('ce que les pages voisines reprennent du registre', () => {
  test('les archives menent au registre', async () => {
    const chaine = {
      select: () => chaine,
      eq: () => chaine,
      lt: () => chaine,
      order: () => chaine,
      limit: async () => ({ data: [], error: null }),
    }
    h.contexte.mockResolvedValue({
      etat: 'rattache',
      agence: { nom: 'Agence Témoin', statut: 'verifiee' },
      supabase: { from: () => chaine, rpc: vi.fn(async () => ({ data: [], error: null })) },
    })
    const html = renderToStaticMarkup(await PageArchives({ searchParams: Promise.resolve({}) }))
    expect(liens(html)).toContainEqual(['/espace/cautionnements', fr.depuisArchives])
  })

  describe('la preparation de l acte d un dossier de renouvellement', () => {
    const page = () => PageSignature({ params: Promise.resolve({ id: DOSSIER }) })
    function session(dossier: Record<string, unknown> | null) {
      const chaine = {
        select: () => chaine,
        eq: () => chaine,
        maybeSingle: async () => ({ data: dossier, error: null }),
      }
      const supabase = { from: () => chaine, rpc: vi.fn() }
      h.contexte.mockResolvedValue({
        etat: 'rattache',
        agence: { nom: 'Agence Témoin', statut: 'verifiee' },
        supabase,
      })
      return supabase
    }
    beforeEach(() => {
      h.configuration.mockReturnValue({ mode: 'production', modele: 'recette-v1', jours: 3650 })
    })

    test('le locataire et le logement de l acte precedent sont proposes, et la page le dit', async () => {
      const supabase = session({ id: DOSSIER, statut: 'transmis', demonstration: false })
      h.lirePrecedent.mockResolvedValue({
        acte: ID,
        locataire: 'Camille Durand',
        logement: '12 rue des Lilas, 69003 Lyon',
      })
      const arbre = await page()
      expect(h.lirePrecedent).toHaveBeenCalledWith(supabase, DOSSIER)
      expect(texteVisible(arbre)).toContain(fr.preremplissage)
      expect(elements(arbre, FormulaireActe)).toEqual([
        { dossier: DOSSIER, locataire: 'Camille Durand', logement: '12 rue des Lilas, 69003 Lyon' },
      ])
    })

    test('le nom que le locataire a saisi lui-meme passe avant celui de l acte precedent', async () => {
      session({
        id: DOSSIER,
        statut: 'transmis',
        demonstration: false,
        locataire_nom: 'Camille Durand-Petit',
      })
      h.lirePrecedent.mockResolvedValue({
        acte: ID,
        locataire: 'Camille Durand',
        logement: '12 rue des Lilas, 69003 Lyon',
      })
      expect(elements(await page(), FormulaireActe)).toEqual([
        {
          dossier: DOSSIER,
          locataire: 'Camille Durand-Petit',
          logement: '12 rue des Lilas, 69003 Lyon',
        },
      ])
    })

    test('un dossier ordinaire ne propose que le nom saisi par le locataire, sans message', async () => {
      session({
        id: DOSSIER,
        statut: 'transmis',
        demonstration: false,
        locataire_nom: 'Alex Fictif',
      })
      h.lirePrecedent.mockResolvedValue(null)
      const arbre = await page()
      expect(texteVisible(arbre)).not.toContain(fr.preremplissage)
      expect(elements(arbre, FormulaireActe)).toEqual([
        { dossier: DOSSIER, locataire: 'Alex Fictif', logement: '' },
      ])
      session({ id: DOSSIER, statut: 'transmis', demonstration: false })
      expect(elements(await page(), FormulaireActe)).toEqual([
        { dossier: DOSSIER, locataire: '', logement: '' },
      ])
    })

    test('un dossier pas encore transmis ne lit aucun acte precedent', async () => {
      session({ id: DOSSIER, statut: 'complet', demonstration: false })
      await expect(page()).rejects.toThrow('introuvable')
      session(null)
      await expect(page()).rejects.toThrow('introuvable')
      expect(h.lirePrecedent).not.toHaveBeenCalled()
    })
  })
})
