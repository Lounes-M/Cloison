// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { ouvrirAutreCandidature, repondreALaPresentation } = vi.hoisted(() => ({
  ouvrirAutreCandidature: vi.fn(),
  repondreALaPresentation: vi.fn(),
}))
vi.mock('@/lib/locataire/action-autre-candidature', () => ({ ouvrirAutreCandidature }))
vi.mock('@/lib/garant/action-presentation', () => ({ repondreALaPresentation }))

import { FormulaireAutreCandidature } from '@/components/forms/FormulaireAutreCandidature'
import { ReponsePresentation, type DemandeAffichee } from '@/components/forms/ReponsePresentation'
import { autreCandidature } from '@/lib/content/autre-candidature'
import { autreCandidature as autreCandidatureEn } from '@/lib/content/en/autre-candidature'

/**
 * Candidater ailleurs (migration 0115), cote navigateur : le formulaire du
 * locataire, et la reponse du garant avec sa copie qui s'enchaine.
 */

const t = autreCandidature.locataire
const g = autreCandidature.garant
const CIBLE = '22222222-2222-4222-8222-222222222222'

describe('le locataire ouvre une autre candidature', () => {
  const formulaire = (v: { reglee?: boolean; garant?: string | null } = {}) => (
    <FormulaireAutreCandidature
      dossierId="d1"
      reglee={v.reglee ?? false}
      garant={v.garant ?? null}
    />
  )

  test('un seul champ, decrit par son aide, et un accord a cocher', () => {
    rendre(formulaire())
    const champ = screen.getByLabelText(t.nouvelle.champ)
    expect(champ.hasAttribute('required')).toBe(true)
    expect(champ.hasAttribute('aria-invalid')).toBe(false)
    const aide = document.getElementById(champ.getAttribute('aria-describedby')!)
    expect(aide?.textContent).toBe(t.nouvelle.aide)
    const accord = screen.getByLabelText(t.nouvelle.consentement)
    expect(accord.getAttribute('type')).toBe('checkbox')
    expect(accord.hasAttribute('required')).toBe(true)
    expect(screen.getByRole('button', { name: t.nouvelle.bouton })).toBeDefined()
  })

  test('le prix annonce suit ce que la base dit de la recherche', () => {
    // Le prix s'ecrit avec une espace insecable, que la recherche par texte
    // lit comme une espace ordinaire.
    const aRegler = t.nouvelle.tarifARegler.replace(/\s+/g, ' ')
    expect(aRegler).toContain('9 €')
    const { unmount } = rendre(formulaire({ reglee: false }))
    expect(screen.getByText(aRegler)).toBeDefined()
    expect(screen.queryByText(t.nouvelle.tarifRegle)).toBeNull()
    unmount()
    rendre(formulaire({ reglee: true }))
    expect(screen.getByText(t.nouvelle.tarifRegle)).toBeDefined()
    expect(screen.queryByText(aRegler)).toBeNull()
  })

  test('avec un garant qui a commence son dossier, le formulaire dit quand sa demande part', () => {
    const { unmount } = rendre(formulaire({ reglee: true, garant: 'garant@exemple.test' }))
    expect(screen.getByText(t.nouvelle.garant('garant@exemple.test'))).toBeDefined()
    unmount()
    rendre(formulaire({ reglee: false, garant: 'garant@exemple.test' }))
    expect(screen.getByText(t.nouvelle.garantApresReglement('garant@exemple.test'))).toBeDefined()
  })

  test('sans garant, rien n est promis en son nom', () => {
    rendre(formulaire({ reglee: true }))
    expect(screen.queryByText(/garant/i)).toBeNull()
  })

  test("l'envoi porte le dossier, la saisie et l'accord", async () => {
    ouvrirAutreCandidature.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.type(screen.getByLabelText(t.nouvelle.champ), 'agence-exemple.fr')
    await utilisateur.click(screen.getByLabelText(t.nouvelle.consentement))
    await utilisateur.click(screen.getByRole('button', { name: t.nouvelle.bouton }))
    expect(champsEnvoyes(ouvrirAutreCandidature)).toEqual({
      dossier: 'd1',
      cible: 'agence-exemple.fr',
      accord: 'on',
    })
  })

  test('un refus de la saisie se rattache au champ, qui garde ce qui a ete tape', async () => {
    ouvrirAutreCandidature.mockResolvedValue({
      statut: 'erreur',
      message: t.erreurs.agence,
      valeur: 'agence-inconnue.fr',
      champ: 'cible',
    })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.type(screen.getByLabelText(t.nouvelle.champ), 'agence-inconnue.fr')
    await utilisateur.click(screen.getByLabelText(t.nouvelle.consentement))
    await utilisateur.click(screen.getByRole('button', { name: t.nouvelle.bouton }))

    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toBe(t.erreurs.agence)
    const champ = screen.getByLabelText(t.nouvelle.champ)
    expect(valeur(champ)).toBe('agence-inconnue.fr')
    expect(champ.getAttribute('aria-invalid')).toBe('true')
    expect(champ.getAttribute('aria-describedby')?.split(' ')).toContain(alerte.id)
  })

  test('un accord manquant se rattache a la case', async () => {
    ouvrirAutreCandidature.mockResolvedValue({
      statut: 'erreur',
      message: t.erreurs.accord,
      valeur: 'agence-exemple.fr',
      champ: 'accord',
    })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.type(screen.getByLabelText(t.nouvelle.champ), 'agence-exemple.fr')
    await utilisateur.click(screen.getByRole('button', { name: t.nouvelle.bouton }))

    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toBe(t.erreurs.accord)
    const accord = screen.getByLabelText(t.nouvelle.consentement)
    expect(accord.getAttribute('aria-invalid')).toBe('true')
    expect(accord.getAttribute('aria-describedby')).toBe(alerte.id)
    expect(screen.getByLabelText(t.nouvelle.champ).hasAttribute('aria-invalid')).toBe(false)
  })

  test('un refus sans champ s affiche sous le bouton', async () => {
    ouvrirAutreCandidature.mockResolvedValue({
      statut: 'erreur',
      message: t.erreurs.debit,
      valeur: 'agence-exemple.fr',
    })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.type(screen.getByLabelText(t.nouvelle.champ), 'agence-exemple.fr')
    await utilisateur.click(screen.getByRole('button', { name: t.nouvelle.bouton }))
    expect((await screen.findByRole('alert')).textContent).toBe(t.erreurs.debit)
    expect(screen.getByLabelText(t.nouvelle.champ).hasAttribute('aria-invalid')).toBe(false)
  })

  test('ouverte sans bascule : le formulaire laisse la place au lien parti par courriel', async () => {
    ouvrirAutreCandidature.mockResolvedValue({ statut: 'ouverte' })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.type(screen.getByLabelText(t.nouvelle.champ), 'agence-exemple.fr')
    await utilisateur.click(screen.getByLabelText(t.nouvelle.consentement))
    await utilisateur.click(screen.getByRole('button', { name: t.nouvelle.bouton }))
    expect((await screen.findByRole('status')).textContent).toBe(t.messages.parCourriel)
    // Plus de formulaire : il ne doit pas ouvrir la meme candidature deux fois.
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('en anglais, le formulaire parle anglais', () => {
    rendre(formulaire(), 'en')
    expect(screen.getByLabelText(autreCandidatureEn.locataire.nouvelle.champ)).toBeDefined()
    expect(
      screen.getByRole('button', { name: autreCandidatureEn.locataire.nouvelle.bouton }),
    ).toBeDefined()
  })
})

describe('le garant repond a la demande', () => {
  const demande = (v: Partial<DemandeAffichee> = {}): DemandeAffichee => ({
    dossier: CIBLE,
    agence: 'Autre Agence',
    logement: null,
    locataire: 'locataire@exemple.test',
    acceptee: false,
    aCopier: 3,
    ...v,
  })
  const reponse = (v: Partial<DemandeAffichee> = {}) => (
    <ReponsePresentation dossierId="origine" demande={demande(v)} />
  )

  test('la demande nomme le locataire, l agence, et ce que l accord autorise', () => {
    rendre(reponse({ logement: 'T2 rue des Lilas' }))
    expect(screen.getByText(g.demande('locataire@exemple.test', 'Autre Agence'))).toBeDefined()
    expect(screen.getByText(g.logement('T2 rue des Lilas'))).toBeDefined()
    expect(screen.getByText(g.effet(3))).toBeDefined()
    expect(screen.getByText(g.limites)).toBeDefined()
    // La phrase de consentement est juste au-dessus du bouton qui la porte.
    expect(screen.getByText(g.consentement('Autre Agence'))).toBeDefined()
    expect(screen.getByRole('button', { name: g.accepter('Autre Agence') })).toBeDefined()
    expect(screen.getByRole('button', { name: g.refuser })).toBeDefined()
    expect(screen.getByText(g.refuserAide)).toBeDefined()
  })

  test('accepter porte la demande, l intention et la version du consentement', async () => {
    repondreALaPresentation.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(reponse())
    await utilisateur.click(screen.getByRole('button', { name: g.accepter('Autre Agence') }))
    expect(champsEnvoyes(repondreALaPresentation)).toEqual({
      dossier: 'origine',
      presentation: CIBLE,
      intention: 'accepter',
      consentement: 'presentation-v1',
    })
  })

  test('refuser ne porte aucun consentement', async () => {
    repondreALaPresentation.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(reponse())
    await utilisateur.click(screen.getByRole('button', { name: g.refuser }))
    expect(champsEnvoyes(repondreALaPresentation)).toEqual({
      dossier: 'origine',
      presentation: CIBLE,
      intention: 'refuser',
    })
  })

  test('une reponse refusee par le serveur s affiche, et les deux gestes restent', async () => {
    repondreALaPresentation.mockResolvedValue({
      statut: 'erreur',
      message: g.messages.indisponible,
    })
    const { utilisateur } = rendre(reponse())
    await utilisateur.click(screen.getByRole('button', { name: g.accepter('Autre Agence') }))
    expect((await screen.findByRole('alert')).textContent).toBe(g.messages.indisponible)
    expect(screen.getByRole('button', { name: g.refuser })).toBeDefined()
  })

  test('la copie s enchaine d elle-meme tant qu elle avance, en rendant les echecs', async () => {
    const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
    repondreALaPresentation
      .mockResolvedValueOnce({ statut: 'copie', faites: 1, total: 3, echecs: [] })
      .mockResolvedValueOnce({ statut: 'copie', faites: 1, total: 3, echecs: [P1] })
      // La derniere reponse n'avance plus : le navigateur s'arrete et laisse
      // la main au bouton.
      .mockResolvedValue({ statut: 'copie', faites: 1, total: 3, echecs: [P1] })
    const { utilisateur } = rendre(reponse())
    await utilisateur.click(screen.getByRole('button', { name: g.accepter('Autre Agence') }))

    await waitFor(() => expect(repondreALaPresentation).toHaveBeenCalledTimes(3))
    expect(repondreALaPresentation.mock.calls.map(([, f]) => f.get('intention'))).toEqual([
      'accepter',
      'continuer',
      'continuer',
    ])
    // Les echecs de l'appel precedent repartent avec le suivant.
    expect(repondreALaPresentation.mock.calls.map(([, f]) => f.get('echecs'))).toEqual([
      null,
      '',
      P1,
    ])
    expect(screen.getByRole('status').textContent).toBe(g.copie.avancement(1, 3))
    expect(screen.getByText(g.copie.patience)).toBeDefined()
    // Aucun quatrieme appel : sans progres, plus rien ne part tout seul.
    await new Promise((r) => setTimeout(r, 50))
    expect(repondreALaPresentation).toHaveBeenCalledTimes(3)

    // Le bouton reste, pour reprendre a la main.
    await utilisateur.click(screen.getByRole('button', { name: g.copie.continuer }))
    expect(repondreALaPresentation).toHaveBeenCalledTimes(4)
    expect(champsEnvoyes(repondreALaPresentation)).toEqual({
      dossier: 'origine',
      presentation: CIBLE,
      intention: 'continuer',
      echecs: P1,
    })
  })

  test('une copie interrompue se reprend d ici, sans redonner l accord', async () => {
    repondreALaPresentation.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(reponse({ acceptee: true, aCopier: 2 }))
    expect(screen.getByRole('status').textContent).toBe(g.copie.reprise('Autre Agence', 2))
    // Ni phrase de consentement, ni refus : l'accord est deja donne.
    expect(screen.queryByText(g.consentement('Autre Agence'))).toBeNull()
    expect(screen.queryByRole('button', { name: g.refuser })).toBeNull()
    // Rien ne part sans un geste : la page ne relance pas la copie seule.
    expect(repondreALaPresentation).not.toHaveBeenCalled()
    await utilisateur.click(screen.getByRole('button', { name: g.copie.reprendre }))
    expect(champsEnvoyes(repondreALaPresentation)).toEqual({
      dossier: 'origine',
      presentation: CIBLE,
      intention: 'continuer',
      echecs: '',
    })
  })

  test('tout est copie mais la fin n a pas ete notee : il reste a ouvrir la candidature', () => {
    rendre(reponse({ acceptee: true, aCopier: 0 }))
    expect(screen.getByRole('status').textContent).toBe(g.copie.terminer('Autre Agence'))
    expect(screen.getByRole('button', { name: g.copie.ouvrir })).toBeDefined()
  })

  test('sans piece a copier, la demande dit ce que l accord changera quand meme', () => {
    rendre(reponse({ aCopier: 0 }))
    expect(screen.getByText(g.effet(0))).toBeDefined()
  })

  test('en anglais, la demande parle anglais', () => {
    rendre(reponse(), 'en')
    expect(
      screen.getByRole('button', { name: autreCandidatureEn.garant.accepter('Autre Agence') }),
    ).toBeDefined()
  })
})
