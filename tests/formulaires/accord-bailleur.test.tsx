// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { envoyerLienBailleur, retirerLienBailleur, afficherSyntheseBailleur, repondreAuDossier } =
  vi.hoisted(() => ({
    envoyerLienBailleur: vi.fn(),
    retirerLienBailleur: vi.fn(),
    afficherSyntheseBailleur: vi.fn(),
    repondreAuDossier: vi.fn(),
  }))
vi.mock('@/lib/agences/action-accord-bailleur', () => ({
  envoyerLienBailleur,
  retirerLienBailleur,
}))
vi.mock('@/lib/bailleur/action-accord', () => ({ afficherSyntheseBailleur, repondreAuDossier }))

import { FormulaireAffichageBailleur } from '@/components/forms/FormulaireAffichageBailleur'
import { FormulaireLienBailleur } from '@/components/forms/FormulaireLienBailleur'
import { FormulaireReponseBailleur } from '@/components/forms/FormulaireReponseBailleur'
import { FormulaireRetraitLienBailleur } from '@/components/forms/FormulaireRetraitLienBailleur'
import { accordBailleur } from '@/lib/content/accord-bailleur'
import { accordBailleur as accordBailleurEn } from '@/lib/content/en/accord-bailleur'

/**
 * L'accord du bailleur par lien (migration 0117), cote navigateur : l'envoi et
 * le retrait par l'agence, puis les deux gestes du bailleur sur sa page.
 */

const a = accordBailleur.agence
const b = accordBailleur.bailleur
const DOSSIER = '11111111-1111-4111-8111-111111111111'
const ACCORD = '22222222-2222-4222-8222-222222222222'
const VUE = 'c'.repeat(64)

describe("l'agence envoie le lien", () => {
  const formulaire = <FormulaireLienBailleur dossierId={DOSSIER} />

  test('une adresse a saisir, decrite par son aide, et la langue du message', () => {
    rendre(formulaire)
    const adresse = screen.getByLabelText(a.envoi.adresse)
    expect(adresse.getAttribute('type')).toBe('email')
    expect(adresse.hasAttribute('required')).toBe(true)
    expect(adresse.getAttribute('autocomplete')).toBe('off')
    expect(adresse.hasAttribute('aria-invalid')).toBe(false)
    const aide = document.getElementById(adresse.getAttribute('aria-describedby')!)
    expect(aide?.textContent).toBe(a.envoi.adresseAide)
    const langue = screen.getByLabelText(a.envoi.langue)
    expect([...langue.querySelectorAll('option')].map((o) => [o.value, o.textContent])).toEqual([
      ['fr', a.envoi.langues.fr],
      ['en', a.envoi.langues.en],
    ])
    expect(screen.getByRole('button', { name: a.envoi.bouton })).toBeDefined()
  })

  test('la langue proposee d abord est celle de l ecran du collaborateur', () => {
    const { unmount } = rendre(formulaire)
    expect(valeur(screen.getByLabelText(a.envoi.langue))).toBe('fr')
    unmount()
    rendre(formulaire, 'en')
    expect(valeur(screen.getByLabelText(accordBailleurEn.agence.envoi.langue))).toBe('en')
  })

  test("l'envoi porte le dossier, l'adresse et la langue choisie", async () => {
    envoyerLienBailleur.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire@exemple.fr')
    await utilisateur.selectOptions(screen.getByLabelText(a.envoi.langue), 'en')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    expect(champsEnvoyes(envoyerLienBailleur)).toEqual({
      dossier: DOSSIER,
      adresse: 'proprietaire@exemple.fr',
      langue: 'en',
    })
  })

  test('pendant l envoi, le bouton le dit et ne se presse pas deux fois', async () => {
    let finir: (etat: object) => void = () => {}
    envoyerLienBailleur.mockImplementationOnce(() => new Promise((resoudre) => (finir = resoudre)))
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire@exemple.fr')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    expect(await screen.findByRole('button', { name: a.envoi.enCours })).toHaveProperty(
      'disabled',
      true,
    )
    finir({ statut: 'envoye', adresse: 'proprietaire@exemple.fr' })
    expect(await screen.findByRole('status')).toBeDefined()
    expect(screen.getByRole('button', { name: a.envoi.bouton })).toHaveProperty('disabled', false)
    expect(envoyerLienBailleur).toHaveBeenCalledTimes(1)
  })

  test('le lien parti, l ecran dit a quelle adresse, vide le champ, et ne montre aucun lien', async () => {
    envoyerLienBailleur.mockResolvedValue({ statut: 'envoye', adresse: 'proprietaire@exemple.fr' })
    const { utilisateur, container } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire@exemple.fr')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    const statut = await screen.findByRole('status')
    expect(statut.textContent).toBe(a.envoi.succes('proprietaire@exemple.fr'))
    expect(valeur(screen.getByLabelText(a.envoi.adresse))).toBe('')
    expect(container.innerHTML).not.toContain('/bailleur/')
    // Un second envoi reste possible : des coindivisaires, une adresse corrigee.
    expect(screen.getByRole('button', { name: a.envoi.bouton })).toBeDefined()
  })

  test('une adresse refusee se rattache au champ, qui garde ce qui a ete tape', async () => {
    envoyerLienBailleur.mockResolvedValue({
      statut: 'erreur',
      message: a.erreurs.interdite,
      champ: 'adresse',
      valeur: 'agent@agence-lilas.fr',
    })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'agent@agence-lilas.fr')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toBe(a.erreurs.interdite)
    const adresse = screen.getByLabelText(a.envoi.adresse)
    expect(valeur(adresse)).toBe('agent@agence-lilas.fr')
    expect(adresse.getAttribute('aria-invalid')).toBe('true')
    const decrit = adresse.getAttribute('aria-describedby')!.split(' ')
    expect(decrit).toContain(alerte.id)
    expect(decrit).toHaveLength(2)
  })

  test('apres un refus, la langue choisie pour le bailleur reste choisie', async () => {
    envoyerLienBailleur.mockResolvedValue({
      statut: 'erreur',
      message: a.erreurs.echec,
      valeur: 'proprietaire@exemple.fr',
      langue: 'en',
    })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire@exemple.fr')
    await utilisateur.selectOptions(screen.getByLabelText(a.envoi.langue), 'en')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    await screen.findByRole('alert')
    expect(valeur(screen.getByLabelText(a.envoi.langue))).toBe('en')
    expect(valeur(screen.getByLabelText(a.envoi.adresse))).toBe('proprietaire@exemple.fr')
  })

  test('une adresse mal formee va jusqu a l action : c est elle qui repond, dans la page', async () => {
    envoyerLienBailleur.mockResolvedValue({
      statut: 'erreur',
      message: a.erreurs.adresse,
      champ: 'adresse',
      valeur: 'proprietaire',
    })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    expect((await screen.findByRole('alert')).textContent).toBe(a.erreurs.adresse)
    expect(envoyerLienBailleur).toHaveBeenCalledTimes(1)
  })

  test('un refus sans champ s affiche sous le bouton, sans accuser l adresse', async () => {
    envoyerLienBailleur.mockResolvedValue({
      statut: 'erreur',
      message: a.erreurs.plafonds.ouverts,
      valeur: 'proprietaire@exemple.fr',
    })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.type(screen.getByLabelText(a.envoi.adresse), 'proprietaire@exemple.fr')
    await utilisateur.click(screen.getByRole('button', { name: a.envoi.bouton }))
    expect((await screen.findByRole('alert')).textContent).toBe(a.erreurs.plafonds.ouverts)
    const adresse = screen.getByLabelText(a.envoi.adresse)
    expect(adresse.hasAttribute('aria-invalid')).toBe(false)
    expect(valeur(adresse)).toBe('proprietaire@exemple.fr')
  })
})

describe("l'agence retire un lien", () => {
  const formulaire = <FormulaireRetraitLienBailleur dossierId={DOSSIER} accord={ACCORD} />

  test('le retrait porte le dossier et le lien', async () => {
    retirerLienBailleur.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.click(screen.getByRole('button', { name: a.retirer }))
    expect(champsEnvoyes(retirerLienBailleur)).toEqual({ dossier: DOSSIER, accord: ACCORD })
  })

  test('le lien retire, le bouton laisse place a la confirmation', async () => {
    retirerLienBailleur.mockResolvedValue({ statut: 'retire' })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.click(screen.getByRole('button', { name: a.retirer }))
    expect((await screen.findByRole('status')).textContent).toBe(a.retireSucces)
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('pendant le retrait, le bouton le dit et ne se presse pas deux fois', async () => {
    let finir: (etat: object) => void = () => {}
    retirerLienBailleur.mockImplementationOnce(() => new Promise((resoudre) => (finir = resoudre)))
    const { utilisateur } = rendre(formulaire)
    await utilisateur.click(screen.getByRole('button', { name: a.retirer }))
    expect(await screen.findByRole('button', { name: a.retraitEnCours })).toHaveProperty(
      'disabled',
      true,
    )
    finir({ statut: 'erreur', message: a.erreurs.retrait })
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('button', { name: a.retirer })).toHaveProperty('disabled', false)
  })

  test('un refus se dit, et le bouton reste', async () => {
    retirerLienBailleur.mockResolvedValue({ statut: 'erreur', message: a.erreurs.retrait })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.click(screen.getByRole('button', { name: a.retirer }))
    expect((await screen.findByRole('alert')).textContent).toBe(a.erreurs.retrait)
    expect(screen.getByRole('button', { name: a.retirer })).toBeDefined()
  })
})

describe('le bailleur demande a voir la synthese', () => {
  const formulaire = <FormulaireAffichageBailleur accord={ACCORD} />

  test('un seul bouton, qui n envoie que le lien de la page', async () => {
    afficherSyntheseBailleur.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await utilisateur.click(screen.getByRole('button', { name: b.porte.bouton }))
    expect(champsEnvoyes(afficherSyntheseBailleur)).toEqual({ accord: ACCORD })
  })

  test('pendant l affichage, le bouton ne se presse pas deux fois', async () => {
    let finir: (etat: object) => void = () => {}
    afficherSyntheseBailleur.mockImplementationOnce(
      () => new Promise((resoudre) => (finir = resoudre)),
    )
    const { utilisateur } = rendre(formulaire)
    const bouton = () => screen.getByRole('button', { name: b.porte.bouton })
    await utilisateur.click(bouton())
    await vi.waitFor(() => expect(bouton()).toHaveProperty('disabled', true))
    finir({ statut: 'erreur', message: b.porte.echec })
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(bouton()).toHaveProperty('disabled', false)
  })

  test('une panne se dit, et le geste reste possible', async () => {
    afficherSyntheseBailleur.mockResolvedValue({ statut: 'erreur', message: b.porte.echec })
    const { utilisateur } = rendre(formulaire)
    await utilisateur.click(screen.getByRole('button', { name: b.porte.bouton }))
    expect((await screen.findByRole('alert')).textContent).toBe(b.porte.echec)
    expect(screen.getByRole('button', { name: b.porte.bouton })).toBeDefined()
  })

  test('en anglais, le bouton suit', () => {
    rendre(formulaire, 'en')
    expect(
      screen.getByRole('button', { name: accordBailleurEn.bailleur.porte.bouton }),
    ).toBeDefined()
  })
})

describe('le bailleur repond', () => {
  const formulaire = (discussion: string | null = null) => (
    <FormulaireReponseBailleur accord={ACCORD} empreinte={VUE} discussion={discussion} />
  )

  test('deux reponses, et rien a ecrire', () => {
    const { container } = rendre(formulaire())
    expect(screen.getAllByRole('button').map((e) => e.textContent)).toEqual([
      b.reponse.accepter,
      b.reponse.discuter,
    ])
    expect(container.querySelector('textarea, input[type="text"]')).toBeNull()
    const lu = screen.getByLabelText(b.reponse.lu)
    expect(lu.getAttribute('type')).toBe('checkbox')
    expect((lu as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText(b.reponse.definitif)).toBeDefined()
  })

  test("l'accord porte le lien, l'empreinte de ce qui est affiche et la case cochee", async () => {
    repondreAuDossier.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.click(screen.getByLabelText(b.reponse.lu))
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.accepter }))
    expect(champsEnvoyes(repondreAuDossier)).toEqual({
      accord: ACCORD,
      empreinte: VUE,
      reponse: 'accepte',
      lu: 'on',
    })
  })

  test('pendant l envoi d une reponse, aucune des deux ne se presse', async () => {
    let finir: (etat: object) => void = () => {}
    repondreAuDossier.mockImplementationOnce(() => new Promise((resoudre) => (finir = resoudre)))
    const { utilisateur } = rendre(formulaire())
    await utilisateur.click(screen.getByLabelText(b.reponse.lu))
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.accepter }))
    expect(await screen.findByRole('button', { name: b.reponse.enCours })).toHaveProperty(
      'disabled',
      true,
    )
    expect(screen.getByRole('button', { name: b.reponse.discuter })).toHaveProperty(
      'disabled',
      true,
    )
    finir({ statut: 'erreur', message: b.reponse.erreurs.echec })
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('button', { name: b.reponse.accepter })).toHaveProperty(
      'disabled',
      false,
    )
    expect(screen.getByRole('button', { name: b.reponse.discuter })).toHaveProperty(
      'disabled',
      false,
    )
  })

  test('la demande d en parler part seule, sans la case', async () => {
    repondreAuDossier.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.discuter }))
    expect(champsEnvoyes(repondreAuDossier)).toEqual({
      accord: ACCORD,
      empreinte: VUE,
      reponse: 'discussion',
    })
  })

  test('un accord sans la case va jusqu a l action, et son refus vise la case', async () => {
    repondreAuDossier.mockResolvedValue({
      statut: 'erreur',
      message: b.reponse.erreurs.lu,
      champ: 'lu',
    })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.accepter }))
    expect(champsEnvoyes(repondreAuDossier)).toEqual({
      accord: ACCORD,
      empreinte: VUE,
      reponse: 'accepte',
    })
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toBe(b.reponse.erreurs.lu)
    const lu = screen.getByLabelText(b.reponse.lu)
    expect(lu.getAttribute('aria-invalid')).toBe('true')
    expect(lu.getAttribute('aria-describedby')).toBe(alerte.id)
  })

  test('un dossier qui a change se dit au-dessus des reponses, sans accuser la case', async () => {
    repondreAuDossier.mockResolvedValue({ statut: 'erreur', message: b.reponse.erreurs.change })
    const { utilisateur } = rendre(formulaire())
    await utilisateur.click(screen.getByLabelText(b.reponse.lu))
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.accepter }))
    expect((await screen.findByRole('alert')).textContent).toBe(b.reponse.erreurs.change)
    expect(screen.getByLabelText(b.reponse.lu).hasAttribute('aria-invalid')).toBe(false)
    // Les deux reponses restent offertes sur la synthese a jour.
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  test('la page relue apres un changement porte la nouvelle empreinte', async () => {
    repondreAuDossier.mockResolvedValue({ statut: 'inactif' })
    const { utilisateur, rerender } = rendre(formulaire())
    const { FournisseurLangue } = await import('@/components/langue/LangueContexte')
    const nouvelle = 'd'.repeat(64)
    rerender(
      <FournisseurLangue langue="fr">
        <FormulaireReponseBailleur accord={ACCORD} empreinte={nouvelle} discussion={null} />
      </FournisseurLangue>,
    )
    await utilisateur.click(screen.getByRole('button', { name: b.reponse.discuter }))
    expect(champsEnvoyes(repondreAuDossier).empreinte).toBe(nouvelle)
  })

  test('apres une demande d en parler, seul l accord reste, et la demande se relit', () => {
    rendre(formulaire('22 décembre 2026'))
    expect(screen.getByRole('status').textContent).toBe(b.reponse.discussion('22 décembre 2026'))
    expect(screen.getAllByRole('button').map((e) => e.textContent)).toEqual([b.reponse.accepter])
  })

  test('en anglais, les reponses suivent', () => {
    rendre(formulaire(), 'en')
    const e = accordBailleurEn.bailleur.reponse
    expect(screen.getAllByRole('button').map((x) => x.textContent)).toEqual([
      e.accepter,
      e.discuter,
    ])
    expect(screen.getByLabelText(e.lu)).toBeDefined()
  })
})
