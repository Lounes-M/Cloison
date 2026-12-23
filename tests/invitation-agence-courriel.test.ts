import { createHash, createHmac, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn(), distribuer: vi.fn(), support: { valeur: '' } }))
vi.mock('@/lib/courriels/file', () => ({ distribuerCourriels: h.distribuer }))
vi.mock('@/lib/env', () => ({
  env: {
    emailExpediteur: 'Cloison <source@example.invalid>',
    get emailSupport() {
      return h.support.valeur || null
    },
  },
}))

import { ouvrirMaitresse } from '@/lib/coffre/rotation-maitresse'
import { courrielInvitation } from '@/lib/content/invitation'
import { composerCourriel } from '@/lib/courriels/gabarit'
import { composerInvitation, ecrireALAgenceInvitee } from '@/lib/courriels/invitation-agence'
import {
  empreinteAdresseInvitee,
  empreinteDomaineInvite,
  empreinteOpposition,
  jetonOpposition,
  lireJetonOpposition,
} from '@/lib/invitations/empreintes'
import { adresseDeLInvitation } from '@/lib/invitations/lecture'

import { empreinteRefus, requeteRefus } from '../scripts/empreinte-refus-invitation.mjs'

/**
 * Inviter mon agence (migration 0114), cote serveur : ce que la base garde de
 * l'adresse d'une agence invitee, le lien de refus, et le seul courriel que
 * Cloison lui ecrit. La base elle-meme est eprouvee dans
 * `invitation-agence-sql.test.ts`.
 */

const historique = randomBytes(32),
  nouvelle = randomBytes(32),
  suivante = randomBytes(32)
const ADRESSE = 'contact@agence-exemple.test'
const HEX = /^[0-9a-f]{64}$/

beforeEach(() => {
  vi.stubEnv('CLE_MAITRESSE', historique.toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://cloison.test')
  h.support.valeur = ''
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('le registre des envois', () => {
  test('une empreinte a la forme que la base exige, et ne contient pas l adresse', () => {
    const empreinte = empreinteAdresseInvitee(ADRESSE)
    expect(empreinte).toMatch(HEX)
    expect(empreinte).not.toContain(Buffer.from(ADRESSE).toString('hex'))
    expect(empreinteDomaineInvite('agence-exemple.test')).toMatch(HEX)
  })

  test('la meme boite donne la meme empreinte, quelle que soit sa saisie', () => {
    const reference = empreinteAdresseInvitee(ADRESSE)
    for (const saisie of ['Contact@Agence-Exemple.test', `  ${ADRESSE}\n`, ADRESSE.toUpperCase()])
      expect(empreinteAdresseInvitee(saisie)).toBe(reference)
    expect(empreinteAdresseInvitee('autre@agence-exemple.test')).not.toBe(reference)
    expect(empreinteAdresseInvitee(`${ADRESSE}.fr`)).not.toBe(reference)
  })

  test('une adresse et un domaine ne se confondent pas, meme a texte egal', () => {
    expect(empreinteAdresseInvitee('agence-exemple.test')).not.toBe(
      empreinteDomaineInvite('agence-exemple.test'),
    )
  })

  test('sans la cle, une adresse devinee ne se verifie pas', () => {
    const empreinte = empreinteAdresseInvitee(ADRESSE)
    expect(empreinte).not.toBe(createHash('sha256').update(ADRESSE).digest('hex'))
    // Ni la cle maitresse elle-meme, ni la cle des empreintes de debit.
    expect(empreinte).not.toBe(
      createHmac('sha256', historique).update(`adresse:${ADRESSE}`).digest('hex'),
    )
    const debit = createHmac('sha256', historique).update('cloison:debit:v1').digest()
    expect(empreinte).not.toBe(createHmac('sha256', debit).update(ADRESSE).digest('hex'))
    vi.stubEnv('CLE_MAITRESSE', nouvelle.toString('base64'))
    expect(empreinteAdresseInvitee(ADRESSE)).not.toBe(empreinte)
  })
})

describe('le refus d un destinataire', () => {
  test('son empreinte ne depend d aucune cle : une rotation ne fait pas oublier un refus', async () => {
    const avant = await empreinteOpposition(ADRESSE)
    expect(avant).toMatch(HEX)
    vi.stubEnv('CLE_MAITRESSE', nouvelle.toString('base64'))
    vi.stubEnv('CLE_MAITRESSE_ACTIVE', suivante.toString('base64'))
    expect(await empreinteOpposition(ADRESSE)).toBe(avant)
    // La valeur est fixee pour toujours : changer le sel ou le cout rendrait
    // introuvables les refus deja inscrits en base.
    expect(avant).toBe('c7c1761ec6a6fdba75e89933f2abb74017eb0cec7e5ee1ea365b038e3bd55a01')
  })

  test('la meme boite donne le meme refus, quelle que soit sa saisie, et ce n est pas un simple condensat', async () => {
    const reference = await empreinteOpposition(ADRESSE)
    expect(await empreinteOpposition(` ${ADRESSE.toUpperCase()} `)).toBe(reference)
    expect(await empreinteOpposition('autre@agence-exemple.test')).not.toBe(reference)
    expect(reference).not.toBe(createHash('sha256').update(ADRESSE).digest('hex'))
    expect(reference).not.toBe(empreinteAdresseInvitee(ADRESSE))
  })

  test('le script de l exploitant calcule le meme refus que l application, sans rien garder de l adresse', async () => {
    // Un refus recu par courriel s'inscrit a la main : la ligne que le script
    // affiche doit porter l'empreinte que le lien du courriel aurait inscrite.
    const reference = await empreinteOpposition(ADRESSE)
    expect(empreinteRefus(` ${ADRESSE.toUpperCase()}\n`)).toBe(reference)
    const requete = requeteRefus(ADRESSE)
    expect(requete).toBe(
      `insert into public.oppositions_invitation(empreinte) values ('${reference}') on conflict (empreinte) do nothing;`,
    )
    expect(requete).not.toContain('agence-exemple')
    // Ce qui n'est pas une adresse ne donne ni empreinte ni requete.
    for (const saisie of [
      '',
      'agence-exemple.test',
      'contact@agence',
      "x'); drop table agences; --@agence-exemple.test",
      `${'a'.repeat(180)}@agence-exemple.test`,
      42,
      null,
    ]) {
      expect(() => empreinteRefus(saisie), String(saisie)).toThrow('Adresse e-mail attendue.')
      expect(() => requeteRefus(saisie), String(saisie)).toThrow('Adresse e-mail attendue.')
    }
  })

  test('le jeton du lien porte l empreinte et le code qui la scelle', async () => {
    const empreinte = await empreinteOpposition(ADRESSE)
    const jeton = jetonOpposition(empreinte)
    expect(jeton).toMatch(/^[A-Za-z0-9_-]{64}$/)
    expect(jeton).not.toContain('agence')
    expect(lireJetonOpposition(jeton)).toBe(empreinte)
    expect(() => jetonOpposition('pas-une-empreinte')).toThrow('invalide')
  })

  test('un jeton fabrique sans la cle, modifie ou mal forme ne dit rien', async () => {
    const empreinte = await empreinteOpposition(ADRESSE)
    const jeton = jetonOpposition(empreinte)
    // L'empreinte d'une autre adresse, avec le code de la premiere.
    const autre = Buffer.from(await empreinteOpposition('autre@agence-exemple.test'), 'hex')
    const greffe = Buffer.concat([autre, Buffer.from(jeton, 'base64url').subarray(32)])
    expect(lireJetonOpposition(greffe.toString('base64url'))).toBeNull()
    // Un code tire au hasard, ou calcule sans la derivation.
    const octets = Buffer.from(empreinte, 'hex')
    for (const code of [
      randomBytes(16),
      createHmac('sha256', historique).update(octets).digest().subarray(0, 16),
    ])
      expect(lireJetonOpposition(Buffer.concat([octets, code]).toString('base64url'))).toBeNull()
    const dernier = jeton.endsWith('A') ? 'B' : 'A'
    for (const abime of [
      jeton.slice(0, -1) + dernier,
      jeton.slice(1),
      `${jeton}A`,
      jeton.replace(/.$/, '='),
      '',
      'a'.repeat(64),
      null,
      undefined,
      42,
      [jeton],
    ])
      expect(lireJetonOpposition(abime), String(abime)).toBeNull()
  })

  test('un courriel scelle avant une rotation reste valable tant que son ancienne cle est lue', async () => {
    const empreinte = await empreinteOpposition(ADRESSE)
    const ancien = jetonOpposition(empreinte)
    vi.stubEnv('CLE_MAITRESSE_ACTIVE', nouvelle.toString('base64'))
    // La cle active scelle les nouveaux jetons, l'historique lit encore les anciens.
    const recent = jetonOpposition(empreinte)
    expect(recent).not.toBe(ancien)
    expect(lireJetonOpposition(ancien)).toBe(empreinte)
    expect(lireJetonOpposition(recent)).toBe(empreinte)
    // La rotation est terminee, l'ancienne cle a quitte le trousseau.
    vi.stubEnv('CLE_MAITRESSE', nouvelle.toString('base64'))
    vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
    expect(lireJetonOpposition(recent)).toBe(empreinte)
    expect(lireJetonOpposition(ancien)).toBeNull()
  })
})

describe('l adresse a laquelle Cloison peut ecrire', () => {
  test('une agence a domaine propre recoit le courriel a une adresse de ce domaine exact', () => {
    expect(adresseDeLInvitation('agence-exemple.test', ' Contact@Agence-Exemple.TEST ')).toBe(
      ADRESSE,
    )
    for (const saisie of [
      'contact@autre-agence.test',
      'contact@paris.agence-exemple.test',
      'contact@agence-exemple.test.fr',
      'contact@xagence-exemple.test',
      'agence-exemple.test',
      'pas une adresse',
      'a@b@agence-exemple.test',
      '',
      null,
      undefined,
      42,
    ])
      expect(adresseDeLInvitation('agence-exemple.test', saisie), String(saisie)).toBeNull()
  })

  test('une agence independante est designee par son adresse : la saisie ne compte pas', () => {
    expect(adresseDeLInvitation('agence.dupont@gmail.com', 'ailleurs@exemple.test')).toBe(
      'agence.dupont@gmail.com',
    )
    expect(adresseDeLInvitation('agence.dupont@gmail.com', null)).toBe('agence.dupont@gmail.com')
  })

  test('une cle qui n en est pas une ne designe personne', () => {
    for (const cle of ['', 'Agence-Exemple.test', 'a***@gmail.com', 'pas une cle'])
      expect(adresseDeLInvitation(cle, ADRESSE), cle).toBeNull()
  })
})

describe('le gabarit', () => {
  const base = {
    langue: 'fr' as const,
    espace: 'agence' as const,
    sujet: 'Sujet',
    paragraphes: ['Un paragraphe.'],
  }

  test('sans raison ni refus, le courriel est celui d avant', () => {
    const corps = composerCourriel(base, 'https://cloison.test')
    expect(corps.html).toContain('Ce message concerne un dossier Cloison lié à cette adresse.')
    expect(corps.text.endsWith('Cloison\nLe coffre à trois clés.')).toBe(true)
  })

  test('la raison remplace la phrase commune, et le refus se lit dans les deux versions', () => {
    const corps = composerCourriel(
      {
        ...base,
        pourquoi: 'Parce que <vous> êtes désigné.',
        opposition: { url: 'https://cloison.test/refus?a=1&b=2', libelle: 'Ne plus "recevoir"' },
      },
      'https://cloison.test',
    )
    expect(corps.html).not.toContain('Ce message concerne un dossier Cloison')
    expect(corps.html).toContain('Parce que &lt;vous&gt; êtes désigné.')
    expect(corps.html).toContain(
      '<a href="https://cloison.test/refus?a=1&amp;b=2" style="color:#ffffff;text-decoration:underline;">Ne plus &quot;recevoir&quot;</a>',
    )
    expect(corps.text).toContain('\n\nParce que <vous> êtes désigné.\n\n')
    expect(corps.text.endsWith('Ne plus "recevoir" : https://cloison.test/refus?a=1&b=2')).toBe(
      true,
    )
  })

  test('un lien de refus qui n est pas en http ne devient pas un lien', () => {
    const corps = composerCourriel(
      { ...base, opposition: { url: 'javascript:alert(1)', libelle: 'Refuser' } },
      'https://cloison.test',
    )
    expect(corps.html).not.toContain('javascript:')
  })
})

describe('le courriel a l agence invitee', () => {
  const CODE = '0f0e0d0c-0b0a-4908-8706-050403020100'
  const invitation = { cle: 'agence-exemple.test', code: CODE, locataire: 'candidat@exemple.test' }

  test('il dit qui invite, ne montre rien du dossier, et porte ses deux liens', () => {
    const jeton = 'J'.repeat(64)
    const { sujet, corps, opposition, unClic } = composerInvitation(
      invitation,
      'https://cloison.test',
      jeton,
    )
    expect(sujet).toBe(courrielInvitation.sujet)
    expect(opposition).toBe(`https://cloison.test/invitation/opposition/${jeton}`)
    expect(unClic).toBe(`https://cloison.test/api/invitations/opposition/${jeton}`)
    for (const version of [corps.text, corps.html]) {
      expect(version).toContain('candidat@exemple.test')
      expect(version).toContain('@agence-exemple.test')
      expect(version).toContain(`https://cloison.test/invitation/${CODE}`)
      expect(version).toContain(opposition)
      expect(version).toContain('C’est le seul message que vous recevrez pour cette invitation.')
      expect(version).toContain('ne vous relancera pas')
      // Le lien d'un clic vit dans les en-tetes, pas dans le corps.
      expect(version).not.toContain('/api/invitations/')
      // Rien qui designe le dossier : ni reference, ni identifiant.
      expect(version).not.toMatch(/R[ée]f[ée]rence/)
    }
    expect(corps.html).toContain('Voir l’invitation')
    // Deux liens vers une page, chacun repete : l'invitation et le refus.
    const liens = new Set([...corps.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))
    expect([...liens].sort()).toEqual(
      [
        `https://cloison.test/invitation/${CODE}`,
        opposition,
        'https://cloison.test/mentions-legales',
        'https://cloison.test/confidentialite',
      ].sort(),
    )
  })

  test('une agence independante lit son adresse, pas un domaine', () => {
    const { corps } = composerInvitation(
      { ...invitation, cle: 'agence.dupont@gmail.com' },
      'https://cloison.test',
      'J'.repeat(64),
    )
    expect(corps.text).toContain('inscrite avec cette adresse')
    expect(corps.text).not.toContain('@agence.dupont@gmail.com')
  })

  test('une adresse de locataire malveillante reste du texte', () => {
    const { corps } = composerInvitation(
      { ...invitation, locataire: '"><img src=x onerror=alert(1)>@exemple.test' },
      'https://cloison.test',
      'J'.repeat(64),
    )
    expect(corps.html).not.toContain('<img')
    expect(corps.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  const DOSSIER = '11111111-1111-4111-8111-111111111111'
  const db = { rpc: h.rpc } as never
  const ecrire = (cle = 'agence-exemple.test', adresse = ADRESSE) =>
    ecrireALAgenceInvitee(db, { dossierId: DOSSIER, ...invitation, cle, adresse })

  test('la base recoit le courriel scelle et trois empreintes, jamais l adresse', async () => {
    h.rpc.mockResolvedValue({ data: 'envoye', error: null })
    h.support.valeur = 'support@cloison.test'
    expect(await ecrire()).toBe('envoye')
    expect(h.rpc).toHaveBeenCalledTimes(1)
    const [fonction, arguments_] = h.rpc.mock.calls[0]!
    expect(fonction).toBe('mettre_invitation_en_file')
    expect(Object.keys(arguments_).sort()).toEqual([
      'chiffre',
      'identifiant',
      'l_adresse',
      'l_opposition',
      'la_cle',
      'le_domaine',
      'le_dossier',
    ])
    expect(arguments_).toMatchObject({
      le_dossier: DOSSIER,
      la_cle: 'agence-exemple.test',
      l_adresse: empreinteAdresseInvitee(ADRESSE),
      le_domaine: empreinteDomaineInvite('agence-exemple.test'),
      l_opposition: await empreinteOpposition(ADRESSE),
    })
    expect(arguments_.identifiant).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    // Hors du contenu scelle, rien ne porte l'adresse.
    const { chiffre, ...clair } = arguments_
    expect(JSON.stringify(clair)).not.toContain('contact')
    expect(chiffre).not.toContain(Buffer.from(ADRESSE).toString('base64').slice(0, 12))

    const contenu = JSON.parse(ouvrirMaitresse(Buffer.from(chiffre, 'base64')).toString('utf8'))
    expect(contenu.to).toEqual([ADRESSE])
    expect(contenu.from).toBe('Cloison <source@example.invalid>')
    expect(contenu.replyTo).toBe('support@cloison.test')
    expect(contenu.subject).toBe(courrielInvitation.sujet)
    expect(contenu.text).toContain('candidat@exemple.test')
    // Les en-tetes que les messageries lisent pour afficher leur bouton (RFC 8058).
    const jeton = jetonOpposition(arguments_.l_opposition)
    expect(contenu.headers).toEqual({
      'List-Unsubscribe': `<https://cloison.test/api/invitations/opposition/${jeton}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
    expect(contenu.text).toContain(`https://cloison.test/invitation/opposition/${jeton}`)
    // Accepte en file, le courriel part tout de suite.
    expect(h.distribuer).toHaveBeenCalledExactlyOnceWith(db, arguments_.identifiant)
  })

  test('le meme identifiant pour la meme invitation, un autre pour une autre', async () => {
    h.rpc.mockResolvedValue({ data: 'deja', error: null })
    await ecrire()
    await ecrire()
    await ecrireALAgenceInvitee(db, {
      dossierId: DOSSIER,
      ...invitation,
      code: '0f0e0d0c-0b0a-4908-8706-0504030201ff',
      adresse: ADRESSE,
    })
    const [a, b, c] = h.rpc.mock.calls.map(([, v]) => v.identifiant)
    expect(a).toBe(b)
    expect(c).not.toBe(a)
  })

  test('une agence independante n a pas d empreinte de domaine : le sien est celui de milliers d autres', async () => {
    h.rpc.mockResolvedValue({ data: 'envoye', error: null })
    await ecrire('agence.dupont@gmail.com', 'agence.dupont@gmail.com')
    expect(h.rpc.mock.calls[0]![1]).toMatchObject({
      la_cle: 'agence.dupont@gmail.com',
      le_domaine: null,
      l_adresse: empreinteAdresseInvitee('agence.dupont@gmail.com'),
    })
  })

  test('sans adresse de support, le courriel part sans adresse de reponse', async () => {
    h.rpc.mockResolvedValue({ data: 'envoye', error: null })
    await ecrire()
    const contenu = JSON.parse(
      ouvrirMaitresse(Buffer.from(h.rpc.mock.calls[0]![1].chiffre, 'base64')).toString('utf8'),
    )
    expect(contenu).not.toHaveProperty('replyTo')
  })

  test.each(['absente', 'deja', 'opposition', 'plafond'] as const)(
    'un refus de la base (%s) se rend tel quel, et rien ne part',
    async (issue) => {
      h.rpc.mockResolvedValue({ data: issue, error: null })
      expect(await ecrire()).toBe(issue)
      expect(h.distribuer).not.toHaveBeenCalled()
    },
  )

  test('une panne, une reponse inattendue ou une cle absente rendent un echec, sans lever', async () => {
    const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const reponse of [
      { data: null, error: { message: 'indisponible' } },
      { data: true, error: null },
      { data: 'autre', error: null },
      { data: null, error: null },
    ]) {
      h.rpc.mockResolvedValue(reponse)
      expect(await ecrire()).toBe('echec')
    }
    h.rpc.mockRejectedValue(new Error('reseau'))
    expect(await ecrire()).toBe('echec')
    vi.stubEnv('CLE_MAITRESSE', '')
    expect(await ecrire()).toBe('echec')
    expect(h.distribuer).not.toHaveBeenCalled()
    // Des libelles constants : ni adresse, ni cle, ni message d'erreur.
    for (const [message, ...reste] of erreurs.mock.calls) {
      expect(message).toMatch(/^\[invitation\] [a-z ]+$/)
      expect(reste).toEqual([])
    }
    erreurs.mockRestore()
  })

  test('une distribution qui echoue ne defait pas l envoi : la maintenance le reprendra', async () => {
    const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.rpc.mockResolvedValue({ data: 'envoye', error: null })
    h.distribuer.mockRejectedValue(new Error('fournisseur'))
    expect(await ecrire()).toBe('envoye')
    expect(erreurs).toHaveBeenCalledExactlyOnceWith('[invitation] reprise necessaire')
    erreurs.mockRestore()
  })
})
