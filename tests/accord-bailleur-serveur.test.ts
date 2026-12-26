import { createHash, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn(), distribuer: vi.fn() }))
vi.mock('@/lib/courriels/file', () => ({ distribuerCourriels: h.distribuer }))
vi.mock('@/lib/env', () => ({ env: { emailExpediteur: 'Cloison <source@example.invalid>' } }))

import type { SupabaseClient } from '@supabase/supabase-js'

import { empreinteAdresse, masquerAdresse, normaliserAdresseBailleur } from '@/lib/bailleur/adresse'
import {
  CHEMIN_BAILLEUR,
  DUREE_LIEN_BAILLEUR_SECONDES,
  NOM_COOKIE_BAILLEUR,
  cheminAccord,
  cookieBailleur,
  empreinteJeton,
  estJetonBailleur,
  tirerJetonBailleur,
} from '@/lib/bailleur/jeton'
import { ouvrirMaitresse } from '@/lib/coffre/rotation-maitresse'
import { accordBailleur as fr } from '@/lib/content/accord-bailleur'
import { accordBailleur as en } from '@/lib/content/en/accord-bailleur'
import {
  composerCourrielBailleur,
  ecrireAuBailleur,
  identifiantDuCourrielBailleur,
  type LienAEcrire,
} from '@/lib/courriels/accord-bailleur'
import { estUuidCanonique } from '@/lib/validation/uuid'

/**
 * L'accord du bailleur par lien (migration 0117), cote serveur : l'adresse
 * que l'agence saisit, le jeton que le serveur tire, et le seul courriel que
 * Cloison ecrit au bailleur. La base est eprouvee dans
 * `accord-bailleur-sql.test.ts`.
 */

const HEX = /^[0-9a-f]{64}$/
/** La contrainte de la colonne `destinataire`, telle que la migration l'ecrit. */
const MASQUE = /^[^@\s]\*\*\*@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/
const ADRESSE = 'proprietaire@exemple.fr'
const ACCORD = '5a1c9c1e-6f0e-4a57-9d55-0d6f2b7c9a11'
const SITE = 'https://cloison.test'

beforeEach(() => {
  vi.stubEnv('CLE_MAITRESSE', randomBytes(32).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

describe("l'adresse du bailleur", () => {
  test('une adresse se lit en minuscules, sans les espaces autour', () => {
    expect(normaliserAdresseBailleur(`  ${ADRESSE.toUpperCase()}\n`)).toBe(ADRESSE)
    expect(normaliserAdresseBailleur('Jean.Dupont+bail@Mail.Exemple.FR')).toBe(
      'jean.dupont+bail@mail.exemple.fr',
    )
  })

  test.each([
    ['rien', ''],
    ['pas une chaine', 42],
    ['absente', null],
    ['sans arobase', 'proprietaire.exemple.fr'],
    ['sans domaine', 'proprietaire@'],
    ['deux adresses', `${ADRESSE}, autre@exemple.fr`],
    ['un nom devant', `Jean <${ADRESSE}>`],
    ['une espace dedans', 'jean dupont@exemple.fr'],
    ['un retour a la ligne dedans', 'jean@exemple.fr\nbcc:autre@exemple.fr'],
    ['trop longue', `${'a'.repeat(64)}@${'b'.repeat(60)}.${'c'.repeat(60)}.fr`],
  ])('ce qui n en est pas une ne passe pas : %s', (_cas, saisie) => {
    expect(normaliserAdresseBailleur(saisie)).toBeNull()
  })

  test('la limite de longueur est celle que le formulaire annonce', () => {
    const local = 'a'.repeat(64)
    const juste = `${local}@${'b'.repeat(55)}.${'c'.repeat(56)}.fr`
    expect(juste).toHaveLength(180)
    expect(normaliserAdresseBailleur(juste)).toBe(juste)
    expect(normaliserAdresseBailleur(`${local}@${'b'.repeat(56)}.${'c'.repeat(56)}.fr`)).toBeNull()
  })

  test('la forme masquee garde la premiere lettre et le domaine, et rien du reste', () => {
    expect(masquerAdresse(ADRESSE)).toBe('p***@exemple.fr')
    expect(masquerAdresse('a@b.fr')).toBe('a***@b.fr')
    // La longueur du nom ne se lit pas dans le masque.
    expect(masquerAdresse('proprietaire.tres.long@exemple.fr')).toBe('p***@exemple.fr')
    expect(masquerAdresse(ADRESSE)).not.toContain('roprietaire')
  })

  test('toute adresse acceptee donne un masque que la base accepte', () => {
    for (const saisie of [
      ADRESSE,
      'a@b.fr',
      'jean.dupont+bail@mail.exemple.fr',
      '1@1.fr',
      'x@sous-domaine.exemple-immo.co.uk',
      `${'a'.repeat(64)}@${'b'.repeat(55)}.${'c'.repeat(56)}.fr`,
    ]) {
      const adresse = normaliserAdresseBailleur(saisie)
      expect(adresse, saisie).not.toBeNull()
      expect(masquerAdresse(adresse!), saisie).toMatch(MASQUE)
    }
  })

  test('un domaine que la base refuserait est refuse avant elle', () => {
    for (const saisie of ['jean@exemple_immo.fr', 'jean@-exemple.fr', 'jean@exemple.fr-'])
      expect(normaliserAdresseBailleur(saisie), saisie).toBeNull()
  })

  test('l empreinte est celle que la base sait recalculer : un sha256 de l adresse normalisee', () => {
    const attendue = createHash('sha256').update(ADRESSE).digest('hex')
    expect(empreinteAdresse(ADRESSE)).toBe(attendue)
    expect(empreinteAdresse(ADRESSE)).toMatch(HEX)
    // La base compare a `lower(btrim(...))` : la meme boite, la meme empreinte.
    expect(empreinteAdresse(` ${ADRESSE.toUpperCase()} `)).toBe(attendue)
    expect(empreinteAdresse('autre@exemple.fr')).not.toBe(attendue)
  })
})

describe('le jeton du lien', () => {
  test('trente-deux octets au hasard, ecrits pour une adresse', () => {
    const jeton = tirerJetonBailleur()
    expect(jeton).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(jeton, 'base64url')).toHaveLength(32)
    const tires = new Set(Array.from({ length: 200 }, tirerJetonBailleur))
    expect(tires.size).toBe(200)
  })

  test('seule cette forme est reconnue', () => {
    const jeton = tirerJetonBailleur()
    expect(estJetonBailleur(jeton)).toBe(true)
    for (const faux of [
      jeton.slice(1),
      `${jeton}A`,
      `${jeton.slice(0, 42)}=`,
      `${jeton.slice(0, 42)}/`,
      `${jeton.slice(0, 42)}+`,
      ` ${jeton.slice(1)}`,
      '',
      undefined,
      null,
      42,
      [jeton],
    ])
      expect(estJetonBailleur(faux), String(faux)).toBe(false)
  })

  test('la base ne connait que son empreinte', () => {
    const jeton = tirerJetonBailleur()
    expect(empreinteJeton(jeton)).toBe(createHash('sha256').update(jeton).digest('hex'))
    expect(empreinteJeton(jeton)).toMatch(HEX)
    expect(empreinteJeton(jeton)).not.toContain(jeton)
    expect(empreinteJeton(tirerJetonBailleur())).not.toBe(empreinteJeton(jeton))
  })

  test('chaque lien a sa page, et son cookie ne voyage que la', () => {
    expect(CHEMIN_BAILLEUR).toBe('/bailleur')
    expect(cheminAccord(ACCORD)).toBe(`/bailleur/${ACCORD}`)
    const jeton = tirerJetonBailleur()
    expect(cookieBailleur(ACCORD, jeton, true, 3600)).toEqual({
      name: 'cloison_bailleur',
      value: jeton,
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: `/bailleur/${ACCORD}`,
      maxAge: 3600,
    })
    expect(NOM_COOKIE_BAILLEUR).toBe('cloison_bailleur')
    // En local, sans https, le cookie doit quand meme revenir.
    expect(cookieBailleur(ACCORD, jeton, false, 3600).secure).toBe(false)
    // Deux liens, deux chemins : aucun cookie ne se presente sur la page de l'autre.
    const autre = '6b2d0d2f-7a1f-4b68-8e66-1e7a3c8d0b22'
    expect(cookieBailleur(autre, jeton, true, 3600).path).not.toBe(
      cookieBailleur(ACCORD, jeton, true, 3600).path,
    )
  })

  test('le cookie ne vit ni plus longtemps que le lien, ni moins d une seconde', () => {
    const jeton = tirerJetonBailleur()
    const duree = (s: number) => cookieBailleur(ACCORD, jeton, true, s).maxAge
    expect(DUREE_LIEN_BAILLEUR_SECONDES).toBe(7 * 24 * 60 * 60)
    expect(duree(DUREE_LIEN_BAILLEUR_SECONDES + 1)).toBe(DUREE_LIEN_BAILLEUR_SECONDES)
    expect(duree(10 * 24 * 60 * 60)).toBe(DUREE_LIEN_BAILLEUR_SECONDES)
    expect(duree(90.9)).toBe(90)
    expect(duree(0.4)).toBe(1)
    expect(duree(-30)).toBe(1)
  })
})

describe('le courriel au bailleur', () => {
  const lien: LienAEcrire = {
    accord: ACCORD,
    adresse: ADRESSE,
    langue: 'fr',
    agence: 'Agence des Lilas',
    logement: 'T2 rue des Lilas',
    reference: 'CL-7K2M',
    expireLe: '2026-12-30T11:30:00+00:00',
    repondreA: 'agent@agence-lilas.fr',
  }
  const jeton = 'J'.repeat(43)

  test('il nomme l agence, le logement et la reference, et porte le lien une fois', () => {
    const { sujet, corps } = composerCourrielBailleur(lien, SITE, jeton)
    expect(sujet).toBe(fr.courriel.sujet('Agence des Lilas'))
    expect(corps.text).toContain(fr.courriel.titre)
    expect(corps.text).toContain('pour le logement « T2 rue des Lilas »')
    expect(corps.text).toContain('CL-7K2M')
    const adresse = `${SITE}/bailleur/lien/${jeton}`
    expect(corps.text.split(adresse)).toHaveLength(2)
    expect(corps.html).toContain(`href="${adresse}"`)
    expect(corps.text).toContain(fr.courriel.pourquoi('Agence des Lilas'))
  })

  test('l echeance est dite a l heure de Paris, pas a celle du serveur', () => {
    // 11 h 30 UTC, en decembre : 12 h 30 a Paris.
    const { corps } = composerCourrielBailleur(lien, SITE, jeton)
    expect(corps.text).toContain('30 décembre 2026 à 12:30 (heure de Paris)')
    // En ete, l'ecart est de deux heures.
    const ete = composerCourrielBailleur({ ...lien, expireLe: '2026-07-01T22:30:00Z' }, SITE, jeton)
    expect(ete.corps.text).toContain('2 juillet 2026 à 00:30 (heure de Paris)')
  })

  test('sans logement designe, le courriel parle de « votre logement »', () => {
    const { corps } = composerCourrielBailleur({ ...lien, logement: null }, SITE, jeton)
    expect(corps.text).toContain('une candidature pour votre logement.')
    expect(corps.text).not.toContain('«')
  })

  test('en anglais, tout le message suit', () => {
    const { sujet, corps } = composerCourrielBailleur({ ...lien, langue: 'en' }, SITE, jeton)
    expect(sujet).toBe(en.courriel.sujet('Agence des Lilas'))
    expect(corps.text).toContain(en.courriel.titre)
    expect(corps.text).toContain('(Paris time)')
    expect(corps.text).toContain(`${SITE}/bailleur/lien/${jeton}`)
    expect(corps.text).not.toContain(fr.courriel.titre)
    expect(corps.html).toContain('lang="en"')
  })

  test('un nom d agence ou de logement ne s interprete pas dans le HTML', () => {
    const { corps } = composerCourrielBailleur(
      { ...lien, agence: 'Immo <b>&</b> Co', logement: '<script>alert(1)</script>' },
      SITE,
      jeton,
    )
    expect(corps.html).not.toContain('<b>&</b>')
    expect(corps.html).not.toContain('<script>')
    expect(corps.html).toContain('&lt;script&gt;')
    // Le texte brut, lui, dit le nom tel qu'il est.
    expect(corps.text).toContain('Immo <b>&</b> Co')
  })

  test('il ne recoit rien du candidat : sa composition n a ni nom ni montant a ecrire', () => {
    // La fonction ne prend que ces cinq valeurs : ce test echoue a la
    // compilation le jour ou un champ du dossier s'y ajoute.
    const entree: Parameters<typeof composerCourrielBailleur>[0] = {
      langue: 'fr',
      agence: 'A',
      logement: null,
      reference: 'R',
      expireLe: lien.expireLe,
    }
    expect(Object.keys(entree).sort()).toEqual([
      'agence',
      'expireLe',
      'langue',
      'logement',
      'reference',
    ])
    const { corps } = composerCourrielBailleur(lien, SITE, jeton)
    expect(corps.text).not.toMatch(/€|ratio/i)
  })

  test('son identifiant est stable par lien, et a la forme que la file attend', () => {
    const id = identifiantDuCourrielBailleur(ACCORD)
    expect(estUuidCanonique(id)).toBe(true)
    expect(id[14]).toBe('4')
    expect(id[19]).toBe('8')
    expect(identifiantDuCourrielBailleur(ACCORD)).toBe(id)
    expect(identifiantDuCourrielBailleur('6b2d0d2f-7a1f-4b68-8e66-1e7a3c8d0b22')).not.toBe(id)
    // Il ne se confond avec aucun autre courriel calcule sur le meme identifiant.
    expect(id).not.toBe(ACCORD)
    const brut = createHash('sha256').update(ACCORD).digest('hex')
    expect(id.replaceAll('-', '').slice(0, 8)).not.toBe(brut.slice(0, 8))
  })

  describe('son emission', () => {
    const db = { rpc: h.rpc } as unknown as SupabaseClient
    const ecrire = (v: Partial<LienAEcrire> = {}) => ecrireAuBailleur(db, { ...lien, ...v })
    const appel = () => {
      expect(h.rpc).toHaveBeenCalledTimes(1)
      const [nom, args] = h.rpc.mock.calls[0]!
      expect(nom).toBe('emettre_accord_bailleur')
      return args as Record<string, string>
    }
    const ouvrir = (chiffre: string) =>
      JSON.parse(ouvrirMaitresse(Buffer.from(chiffre, 'base64')).toString('utf8')) as {
        from: string
        replyTo: string
        to: string[]
        subject: string
        text: string
        html: string
      }

    beforeEach(() => {
      h.rpc.mockResolvedValue({ data: 'envoye', error: null })
      h.distribuer.mockResolvedValue(undefined)
    })

    test('la base recoit l empreinte du jeton, le masque et l empreinte de l adresse, rien d autre', async () => {
      expect(await ecrire()).toBe('envoye')
      const args = appel()
      expect(Object.keys(args).sort()).toEqual([
        'chiffre',
        'identifiant',
        'l_accord',
        'l_adresse',
        'l_empreinte',
        'le_destinataire',
      ])
      expect(args.l_accord).toBe(ACCORD)
      expect(args.l_empreinte).toMatch(HEX)
      expect(args.le_destinataire).toBe('p***@exemple.fr')
      expect(args.l_adresse).toBe(createHash('sha256').update(ADRESSE).digest('hex'))
      expect(args.identifiant).toBe(identifiantDuCourrielBailleur(ACCORD))
    })

    test('ni l adresse ni le lien ne voyagent en clair vers la base', async () => {
      await ecrire()
      const args = appel()
      const contenu = ouvrir(args.chiffre!)
      const jetonEmis = /\/bailleur\/lien\/([A-Za-z0-9_-]{43})/.exec(contenu.text)?.[1]
      expect(jetonEmis).toBeDefined()
      const clair = JSON.stringify(args)
      expect(clair).not.toContain(ADRESSE)
      expect(clair).not.toContain('proprietaire')
      expect(clair).not.toContain(jetonEmis)
      expect(clair).not.toContain('/bailleur/lien/')
      // Le scelle n'est pas un simple encodage du courriel.
      expect(Buffer.from(args.chiffre!, 'base64').toString('latin1')).not.toContain(ADRESSE)
    })

    test('le jeton du courriel est celui dont la base garde l empreinte', async () => {
      await ecrire()
      const args = appel()
      const contenu = ouvrir(args.chiffre!)
      const jetonEmis = /\/bailleur\/lien\/([A-Za-z0-9_-]{43})/.exec(contenu.text)![1]!
      expect(empreinteJeton(jetonEmis)).toBe(args.l_empreinte)
      expect(contenu.html).toContain(`${SITE}/bailleur/lien/${jetonEmis}`)
    })

    test('le courriel part au bailleur, et ses reponses reviennent au collaborateur', async () => {
      await ecrire()
      const contenu = ouvrir(appel().chiffre!)
      expect(contenu.to).toEqual([ADRESSE])
      expect(contenu.from).toBe('Cloison <source@example.invalid>')
      expect(contenu.replyTo).toBe('agent@agence-lilas.fr')
      expect(contenu.subject).toBe(fr.courriel.sujet('Agence des Lilas'))
      expect(Object.keys(contenu).sort()).toEqual([
        'from',
        'html',
        'replyTo',
        'subject',
        'text',
        'to',
      ])
    })

    test('chaque envoi tire un jeton neuf', async () => {
      await ecrire()
      await ecrire()
      const [premier, second] = h.rpc.mock.calls.map(
        (c) => (c[1] as Record<string, string>).l_empreinte,
      )
      expect(premier).not.toBe(second)
    })

    test('une fois en file, le courriel part tout de suite', async () => {
      expect(await ecrire()).toBe('envoye')
      expect(h.distribuer).toHaveBeenCalledTimes(1)
      expect(h.distribuer).toHaveBeenCalledWith(db, identifiantDuCourrielBailleur(ACCORD))
    })

    test.each(['absente', 'adresse'] as const)(
      'un refus de la base (%s) se rend tel quel, et rien ne part',
      async (issue) => {
        h.rpc.mockResolvedValue({ data: issue, error: null })
        expect(await ecrire()).toBe(issue)
        expect(h.distribuer).not.toHaveBeenCalled()
      },
    )

    test('une erreur de la base, ou une reponse inconnue, vaut echec sans rien dire du lien', async () => {
      const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
      h.rpc.mockResolvedValue({ data: null, error: { message: 'secret du lien' } })
      expect(await ecrire()).toBe('echec')
      for (const inconnue of ['echec', 'ok', true, null, { issue: 'envoye' }]) {
        h.rpc.mockResolvedValue({ data: inconnue, error: null })
        expect(await ecrire(), String(inconnue)).toBe('echec')
      }
      expect(h.distribuer).not.toHaveBeenCalled()
      expect(erreur.mock.calls.every((c) => c.length === 1)).toBe(true)
      expect(erreur).toHaveBeenCalledWith('[bailleur] emission impossible')
    })

    test('un envoi qui tarde ne defait rien : le lien existe, la maintenance fera partir le courriel', async () => {
      const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
      h.distribuer.mockRejectedValue(new Error('fournisseur injoignable'))
      expect(await ecrire()).toBe('envoye')
      expect(erreur).toHaveBeenCalledWith('[bailleur] reprise necessaire')
    })

    test('elle ne leve jamais : une panne avant la base vaut echec, et rien n est ecrit', async () => {
      const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
      // Sans cle maitresse, rien ne se scelle.
      vi.stubEnv('CLE_MAITRESSE', '')
      expect(await ecrire()).toBe('echec')
      expect(h.rpc).not.toHaveBeenCalled()
      vi.stubEnv('CLE_MAITRESSE', randomBytes(32).toString('base64'))
      h.rpc.mockRejectedValue(new Error('reseau'))
      expect(await ecrire()).toBe('echec')
      expect(erreur).toHaveBeenCalledWith('[bailleur] envoi impossible')
      expect(h.distribuer).not.toHaveBeenCalled()
    })
  })
})
