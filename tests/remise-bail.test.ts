import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { baseDEssai, devenir, devenirPorteur, redevenirProprietaire } from './base'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { archiverFichier, type BaseActes } from '@/lib/signature/parcours'
import { empreintePdf, type FichierActe } from '@/lib/signature/archive-format'
import { empreinteBail, TAILLE_MORCEAU_BAIL, type MorceauBail } from '@/lib/signature/bail-format'
import {
  bauxDeLActe,
  confirmerBail,
  deposerMorceau,
  lireBailRemis,
  ouvrirBailEntier,
  reservationBail,
} from '@/lib/signature/bail'

// La remise du bail de bout en bout, sans reseau : la vraie base (0107), le
// vrai chiffrement, et un stockage en memoire qui pose ses objets la ou la
// base les cherche. Ce que le serveur declare remis est ce qu'il a relu.
let db: PGlite, dossier: string, membre: string, id: string, cle: Buffer
let objets: Map<string, Buffer>
let ecritures: number
const projet = Buffer.from('%PDF-1.7\nProjet de recette fictif\n%%EOF')
const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const signal = () => AbortSignal.timeout(15000)

async function rpc(nom: string, args: Record<string, unknown> = {}) {
  if (!/^[a-z_]+$/.test(nom) || Object.keys(args).some((k) => !/^[a-z_]+$/.test(k)))
    throw new Error('RPC invalide')
  const noms = Object.keys(args)
    .map((k, i) => `${k} => $${i + 1}`)
    .join(',')
  return (
    await db.query<{ r: unknown }>(
      `select ${nom}(${noms}) r`,
      Object.values(args).map((v) =>
        typeof v === 'string' && v.startsWith('\\x') ? Buffer.from(v.slice(2), 'hex') : v,
      ),
    )
  ).rows[0]!.r
}

/**
 * Un client PostgREST de poche : il prend le role avant chaque appel, et rend
 * l'erreur au lieu de la lever, sans condamner la transaction du test.
 */
function client(prendreLeRole: () => Promise<void>) {
  return {
    rpc: async (nom: string, args: Record<string, unknown>) => {
      await prendreLeRole()
      await db.exec('savepoint appel')
      try {
        const data = await rpc(nom, args)
        await db.exec('release savepoint appel')
        return { data, error: null }
      } catch (error) {
        await db.exec('rollback to savepoint appel')
        return { data: null, error }
      }
    },
  } as unknown as SupabaseClient
}
const agence = client(() => devenir(db, 'authenticated', membre))
const serveur = client(() => devenir(db, 'serveur'))
const garant = client(() => devenirPorteur(db, dossier, 'garant'))

const chemin = (acte: string, m: MorceauBail) => `${acte}/${m.id}`
/** Le stockage : une ecriture ne remplace jamais un objet, comme `upsert: false`. */
const stockage = async (acte: string, m: MorceauBail) => ({
  deposer: async (chiffre: Buffer) => {
    if (objets.has(chemin(acte, m))) return false
    ecritures++
    objets.set(chemin(acte, m), Buffer.from(chiffre))
    await redevenirProprietaire(db)
    await db.query("insert into storage.objects(bucket_id,name) values('actes',$1)", [
      chemin(acte, m),
    ])
    return true
  },
  lire: async () => {
    const objet = objets.get(chemin(acte, m))
    if (!objet) throw new Error('Archive indisponible')
    return Buffer.from(objet)
  },
})
const stockageActe = async (f: FichierActe) => ({
  deposer: async (b: Buffer) => {
    objets.set(`${f.acte_id}/${f.id}`, Buffer.from(b))
    await redevenirProprietaire(db)
    await db.query(
      "insert into storage.objects(bucket_id,name) values('actes',$1) on conflict do nothing",
      [`${f.acte_id}/${f.id}`],
    )
    await devenir(db, 'serveur')
    return true
  },
  lire: async () => Buffer.from(objets.get(`${f.acte_id}/${f.id}`)!),
})

function pdf(taille: number) {
  const octets = randomBytes(taille)
  octets.write('%PDF-1.7\n')
  return octets
}
const morceauDe = (entier: Buffer, rang: number) =>
  Buffer.from(entier.subarray(rang * TAILLE_MORCEAU_BAIL, (rang + 1) * TAILLE_MORCEAU_BAIL))

async function reserver(entier: Buffer, empreinte = empreinteBail(entier)) {
  const r = await agence.rpc('reserver_bail', {
    le_id: id,
    l_empreinte: empreinte,
    la_taille: entier.length,
  })
  expect(r.error).toBeNull()
  return reservationBail.parse(r.data)
}
async function deposerTout(entier: Buffer, empreinte?: string) {
  const bail = await reserver(entier, empreinte)
  for (let rang = 0; rang < bail.morceaux; rang++)
    await deposerMorceau(agence, bail, rang, morceauDe(entier, rang), cle, signal(), stockage)
  return bail
}
async function etatDuBail(bail: string) {
  await redevenirProprietaire(db)
  return (
    await db.query<{ confirme_le: string | null; confirmes: number }>(
      `select b.confirme_le, (select count(*)::int from morceaux_bail m where m.bail_id=b.id and m.confirme) confirmes
         from baux_remis b where b.id=$1`,
      [bail],
    )
  ).rows[0]
}
async function actions() {
  await redevenirProprietaire(db)
  return (
    await db.query<{ action: string }>('select action from journal_signatures order by id')
  ).rows.map((l) => l.action)
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  await db.exec('begin')
  await db.exec(
    readFileSync('supabase/essais/lecture-ocr.sql', 'utf8').split(
      'set local role authenticated;',
    )[0]!,
  )
  const r = (
    await db.query<{ d: string; u: string }>(
      "select current_setting('cloison.ocr_dossier') d,current_setting('cloison.ocr_membre') u",
    )
  ).rows[0]!
  dossier = r.d
  membre = r.u
  id = randomUUID()
  cle = randomBytes(32)
  objets = new Map()
  ecritures = 0
  await db.exec(
    "update agences set siren='123456789',carte_pro='CPI recette'; update agences set statut='verifiee',verifiee_le=now()",
  )
  await db.query(
    "insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le) values($1,'loyer',100000,'2030-01-01',true,'Fictif','Essai',$2,now())",
    [dossier, 'Mention personnelle de recette uniquement, sans engagement reel.'],
  )
  await db.query(
    "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
    [dossier],
  )
  await devenir(db, 'authenticated', membre)
  const contexte = {
    version: 1,
    id,
    dossier,
    prenom: 'Essai',
    nom: 'Fictif',
    email: 'garant@example.invalid',
    telephone: '+33600000000',
    page: 1,
    x: 0,
    y: 0,
  }
  expect(
    await rpc('preparer_acte_signature', {
      le_id: id,
      le_dossier: dossier,
      le_mode: 'production',
      le_modele: 'recette-v1',
      la_version: 1,
      empreinte: empreintePdf(projet),
      cle: hex(scellerMaitresse(cle)),
      contexte: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
      expiration: new Date(Date.now() + 2 * 86400000).toISOString(),
      conservation: new Date(Date.now() + 365 * 86400000).toISOString(),
    }),
  ).toBe(id)
  await devenir(db, 'serveur')
  await archiverFichier(
    {
      rpc: async (n: string, a: Record<string, unknown>) => ({
        data: await rpc(n, a),
        error: null,
      }),
    } as unknown as BaseActes,
    id,
    'projet',
    projet,
    cle,
    signal(),
    stockageActe,
  )
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
  cle.fill(0)
  vi.unstubAllEnvs()
})

test('un bail de trois morceaux se depose, se confirme et se relit a l identique', async () => {
  const entier = pdf(2 * TAILLE_MORCEAU_BAIL + 1234)
  const bail = await deposerTout(entier)
  expect(bail.morceaux).toBe(3)
  // Rien n'est remis tant que le serveur n'a pas relu le fichier entier.
  expect(await bauxDeLActe(agence, id)).toEqual([])
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()

  const confirme = await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)
  expect(confirme.deja).toBe(false)
  expect((await etatDuBail(bail.id))?.confirme_le).not.toBeNull()
  expect(await actions()).toContain('bail_depose')

  // Au stockage, quatre objets chiffres, le projet d'acte et les trois
  // morceaux : aucun ne laisse lire le debut d'un PDF.
  expect(objets.size).toBe(4)
  for (const objet of objets.values()) expect(objet.includes(Buffer.from('%PDF-1.7'))).toBe(false)

  // Le garant le relit, octet pour octet.
  const lu = await lireBailRemis(garant, bail.id)
  expect(lu.bail).toMatchObject({ acte_id: id, empreinte: empreinteBail(entier) })
  const rendu = await ouvrirBailEntier(lu, cle, signal(), stockage)
  expect(rendu.equals(entier)).toBe(true)

  const suivi = await bauxDeLActe(garant, id)
  expect(suivi).toHaveLength(1)
  expect(suivi![0]).toMatchObject({
    id: bail.id,
    empreinte: empreinteBail(entier),
    taille: entier.length,
    ouvert_le: null,
    ouvertures: 0,
  })
  // Une seconde confirmation ne refait rien et ne journalise rien de plus.
  expect((await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)).deja).toBe(
    true,
  )
  expect((await actions()).filter((a) => a === 'bail_depose')).toHaveLength(1)
})

test('l ouverture par le garant se lit dans le suivi, celle de l agence non', async () => {
  const bail = await deposerTout(pdf(4096))
  await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)
  expect((await agence.rpc('journaliser_ouverture_bail', { le_bail: bail.id })).data).toBe(true)
  expect((await bauxDeLActe(agence, id))![0]).toMatchObject({ ouvert_le: null, ouvertures: 0 })
  expect((await garant.rpc('journaliser_ouverture_bail', { le_bail: bail.id })).data).toBe(true)
  expect((await garant.rpc('journaliser_ouverture_bail', { le_bail: bail.id })).data).toBe(true)
  const suivi = (await bauxDeLActe(agence, id))![0]!
  expect(suivi.ouvertures).toBe(2)
  expect(suivi.ouvert_le).not.toBeNull()
})

test('un depot interrompu reprend la ou il s est arrete, sans reecrire', async () => {
  const entier = pdf(TAILLE_MORCEAU_BAIL + 500)
  const bail = await reserver(entier)
  await deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), stockage)
  expect(ecritures).toBe(1)

  // La page est rechargee : la meme reservation dit ce qui est deja la.
  const reprise = await reserver(entier)
  expect(reprise.id).toBe(bail.id)
  expect(reprise.confirmes).toEqual([0])
  // Renvoyer un morceau confirme ne touche plus au stockage.
  const deja = await deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), stockage)
  expect(deja.confirme).toBe(true)
  expect(ecritures).toBe(1)

  await deposerMorceau(agence, bail, 1, morceauDe(entier, 1), cle, signal(), stockage)
  await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)
  const rendu = await ouvrirBailEntier(
    await lireBailRemis(agence, bail.id),
    cle,
    signal(),
    stockage,
  )
  expect(rendu.equals(entier)).toBe(true)
})

test('une reponse d ecriture perdue ne perd pas le morceau', async () => {
  const entier = pdf(2048)
  const bail = await reserver(entier)
  // L'objet est ecrit, mais la reponse du stockage n'arrive jamais.
  const perdu: typeof stockage = async (acte, m) => {
    const acces = await stockage(acte, m)
    return {
      ...acces,
      deposer: async (chiffre: Buffer) => {
        await acces.deposer(chiffre)
        throw new Error('Reponse perdue')
      },
    }
  }
  await expect(
    deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), perdu),
  ).rejects.toThrow('Reponse perdue')
  expect((await etatDuBail(bail.id))?.confirmes).toBe(0)
  const avant = Buffer.from([...objets.values()].at(-1)!)

  // Le nouvel essai retrouve la reservation, relit l'objet deja ecrit et le confirme.
  await deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), stockage)
  expect(ecritures).toBe(1)
  expect([...objets.values()].at(-1)!.equals(avant)).toBe(true)
  expect((await etatDuBail(bail.id))?.confirmes).toBe(1)
})

test('un morceau altere au stockage n est jamais confirme', async () => {
  const entier = pdf(2048)
  const bail = await reserver(entier)
  const altere: typeof stockage = async (acte, m) => {
    const acces = await stockage(acte, m)
    return {
      ...acces,
      lire: async () => {
        const objet = await acces.lire()
        objet[100] = objet[100]! ^ 1
        return objet
      },
    }
  }
  await expect(
    deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), altere),
  ).rejects.toThrow('Bail invalide')
  expect((await etatDuBail(bail.id))?.confirmes).toBe(0)
})

test('le contenu d un morceau reserve ne change plus', async () => {
  const entier = pdf(2048)
  const bail = await reserver(entier)
  await deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), stockage)
  const autre = pdf(2048)
  await expect(deposerMorceau(agence, bail, 0, autre, cle, signal(), stockage)).rejects.toThrow(
    'Bail indisponible',
  )
  // Une taille qui n'est pas celle du decoupage est refusee avant tout appel.
  await expect(
    deposerMorceau(agence, bail, 0, autre.subarray(1), cle, signal(), stockage),
  ).rejects.toThrow('Bail invalide')
  expect(ecritures).toBe(1)
})

test('le serveur ne confirme pas un fichier qui ne porte pas l empreinte annoncee', async () => {
  // L'agence annonce l'empreinte d'un fichier et en envoie un autre, de meme
  // taille : chaque morceau est coherent, le fichier entier ne l'est pas.
  const annonce = pdf(TAILLE_MORCEAU_BAIL + 77)
  const envoye = pdf(TAILLE_MORCEAU_BAIL + 77)
  const bail = await deposerTout(envoye, empreinteBail(annonce))
  expect((await etatDuBail(bail.id))?.confirmes).toBe(2)
  await expect(
    confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage),
  ).rejects.toThrow('Bail invalide')
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
  expect(await actions()).not.toContain('bail_depose')
  expect(await bauxDeLActe(garant, id)).toEqual([])
})

test('un fichier qui n est pas un PDF n est pas declare remis', async () => {
  const image = randomBytes(4096)
  image.write('\x89PNG\r\n\x1a\n', 'latin1')
  const bail = await deposerTout(image)
  await expect(
    confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage),
  ).rejects.toThrow('Bail invalide')
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
})

test('deux morceaux echanges au stockage empechent la confirmation', async () => {
  const entier = pdf(2 * TAILLE_MORCEAU_BAIL + 10)
  const bail = await deposerTout(entier)
  const lu = await lireBailRemis(agence, bail.id)
  const [a, b] = [chemin(id, lu.morceaux[0]!), chemin(id, lu.morceaux[1]!)]
  const [oa, ob] = [objets.get(a)!, objets.get(b)!]
  objets.set(a, ob)
  objets.set(b, oa)
  await expect(
    confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage),
  ).rejects.toThrow('Bail invalide')
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
})

test('un bail incomplet ne se confirme pas', async () => {
  const entier = pdf(TAILLE_MORCEAU_BAIL + 10)
  const bail = await reserver(entier)
  await deposerMorceau(agence, bail, 0, morceauDe(entier, 0), cle, signal(), stockage)
  await expect(
    confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage),
  ).rejects.toThrow('Bail incomplet')
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
})

test('la cle d un autre acte n ouvre pas le bail, et l acte nomme doit etre le sien', async () => {
  const entier = pdf(4096)
  const bail = await deposerTout(entier)
  await expect(
    confirmerBail(agence, serveur, id, bail.id, randomBytes(32), signal(), stockage),
  ).rejects.toThrow('Bail invalide')
  await expect(
    confirmerBail(agence, serveur, randomUUID(), bail.id, cle, signal(), stockage),
  ).rejects.toThrow('Bail indisponible')
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
})

test('le garant ne lit pas un depot en cours, et seul le serveur confirme', async () => {
  const bail = await deposerTout(pdf(4096))
  await expect(lireBailRemis(garant, bail.id)).rejects.toThrow('Bail indisponible')
  // Un membre ne peut pas se substituer au serveur pour declarer le bail remis.
  await expect(confirmerBail(agence, agence, id, bail.id, cle, signal(), stockage)).rejects.toThrow(
    'Bail non confirme',
  )
  await expect(confirmerBail(agence, garant, id, bail.id, cle, signal(), stockage)).rejects.toThrow(
    'Bail non confirme',
  )
  expect((await etatDuBail(bail.id))?.confirme_le).toBeNull()
  // Le locataire du meme dossier ne lit rien, ni avant ni apres.
  await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)
  const locataire = client(() => devenirPorteur(db, dossier, 'locataire'))
  await expect(lireBailRemis(locataire, bail.id)).rejects.toThrow('Bail indisponible')
  expect(await bauxDeLActe(locataire, id)).toEqual([])
})

test('une base qui ne connait pas la remise du bail rend null, pas une erreur', async () => {
  const muette = {
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  } as unknown as SupabaseClient
  expect(await bauxDeLActe(muette, id)).toBeNull()
  // Une reponse qui n'a pas la forme attendue vaut la meme prudence.
  const bavarde = {
    rpc: async () => ({ data: [{ id: 'pas-un-uuid' }], error: null }),
  } as unknown as SupabaseClient
  expect(await bauxDeLActe(bavarde, id)).toBeNull()
})

test('une lecture qui ne designe pas le bail demande, ou dont les morceaux sont en desordre, est rejetee', async () => {
  const bail = await deposerTout(pdf(TAILLE_MORCEAU_BAIL + 50))
  await confirmerBail(agence, serveur, id, bail.id, cle, signal(), stockage)
  const vrai = await lireBailRemis(agence, bail.id)
  const repondre = (data: unknown) =>
    ({ rpc: async () => ({ data, error: null }) }) as unknown as SupabaseClient
  // Un autre bail que celui demande.
  await expect(
    lireBailRemis(repondre({ ...vrai, bail: { ...vrai.bail, id: randomUUID() } }), bail.id),
  ).rejects.toThrow('Bail indisponible')
  // Les morceaux d'un autre bail, ou rendus dans le desordre.
  await expect(
    lireBailRemis(
      repondre({ ...vrai, morceaux: vrai.morceaux.map((m) => ({ ...m, bail_id: randomUUID() })) }),
      bail.id,
    ),
  ).rejects.toThrow('Bail indisponible')
  await expect(
    lireBailRemis(repondre({ ...vrai, morceaux: [...vrai.morceaux].reverse() }), bail.id),
  ).rejects.toThrow('Bail indisponible')
  // La meme reponse, intacte, se lit.
  expect((await lireBailRemis(repondre(vrai), bail.id)).bail.id).toBe(bail.id)
})
