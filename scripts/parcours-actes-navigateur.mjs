import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'
import { parcourirExport } from './parcours-exports-navigateur.mjs'
import { parcourirAccesActe } from './parcours-acces-acte-navigateur.mjs'
import { parcourirRegistre } from './parcours-registre-navigateur.mjs'
import { parcourirFacturation } from './parcours-facturation-navigateur.mjs'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { auditerAccessibilite } from './audit-accessibilite.mjs'

// Meme format que lib/coffre/enveloppe (nonce, marque, chiffre) et que
// lib/signature/archive-format (contexte authentifie de chaque fichier).
function ouvrirCleActe(scellee, cleMaitresse) {
  const octets = Buffer.from(scellee.slice(2), 'hex')
  const dechiffre = createDecipheriv('aes-256-gcm', cleMaitresse, octets.subarray(0, 12))
  dechiffre.setAuthTag(octets.subarray(12, 28))
  return Buffer.concat([dechiffre.update(octets.subarray(28)), dechiffre.final()])
}
function scellerFichier(pdf, cle, f) {
  const chiffre = createCipheriv('aes-256-gcm', cle, Buffer.from(f.nonce.slice(2), 'hex'))
  chiffre.setAAD(
    Buffer.from(
      JSON.stringify(['cloison-acte-v1', f.acte_id, f.id, f.nature, f.empreinte, f.taille]),
    ),
  )
  return Buffer.concat([chiffre.update(pdf), chiffre.final(), chiffre.getAuthTag()])
}

// Le bail remis (0107) part par morceaux de 3 Mio. Meme format que
// lib/signature/bail-format, reecrit ici pour que le harnais ouvre le stockage
// sans le code qu'il verifie : une cle par bail, derivee de celle de l'acte,
// et un contexte authentifie qui nomme la place de chaque morceau.
const TAILLE_MORCEAU = 3 * 1024 * 1024
function ouvrirMorceau(chiffre, cleActe, bail, m) {
  const cle = Buffer.from(hkdfSync('sha256', cleActe, Buffer.from(bail.id), 'cloison-bail-v1', 32))
  try {
    const dechiffre = createDecipheriv('aes-256-gcm', cle, Buffer.from(m.nonce.slice(2), 'hex'))
    dechiffre.setAAD(
      Buffer.from(
        JSON.stringify([
          'cloison-bail-v1',
          bail.acte_id,
          bail.id,
          bail.empreinte,
          bail.taille,
          bail.morceaux,
          m.id,
          m.rang,
          m.empreinte,
          m.taille,
        ]),
      ),
    )
    dechiffre.setAuthTag(chiffre.subarray(-16))
    return Buffer.concat([dechiffre.update(chiffre.subarray(0, -16)), dechiffre.final()])
  } finally {
    cle.fill(0)
  }
}
// Le role Postgres que la requete ferait prendre a la connexion.
function roleDeLaRequete(req) {
  try {
    const corps = (req.headers.authorization ?? '').split('.')[1]
    return JSON.parse(Buffer.from(corps, 'base64url').toString()).role ?? null
  } catch {
    return null
  }
}
// L'empreinte de l'adresse d'un garant (0108). Meme calcul que
// lib/acces/empreinte-garant, reecrit ici pour que le harnais retrouve l'acte
// sans le code qu'il verifie : une cle de marquage derivee de la cle
// maitresse, son identifiant sur seize caracteres, puis le HMAC de l'adresse.
function empreinteGarant(adresse, cleMaitresse) {
  const marquage = createHmac('sha256', cleMaitresse).update('cloison:garant-acte:v1').digest()
  return (
    createHash('sha256').update(marquage).digest('hex').slice(0, 16) +
    ':' +
    createHmac('sha256', marquage).update(adresse).digest('hex')
  )
}

// Le registre des cautionnements (0111) compare des jours de Paris, pas des
// instants : aujourd'hui a Paris, et un jour decale de `n` jours.
const jourDeParis = (instant = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(instant)
const jourPlus = (jour, n) =>
  new Date(Date.parse(`${jour}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
// La facturation mensuelle (0116). Le premier mois releve est celui que le
// harnais donne a l'application (FACTURATION_MENSUELLE_DEPUIS) : les actes de
// septembre 2026 que ce parcours liste restent donc au reglement a l'acte.
const PREMIER_MOIS_RELEVE = '2026-10-01'
const SIREN_AGENCE = '552100554'
// Deux factures emises : celle de novembre, dont le prelevement a ete refuse,
// et celle d'octobre, reglee par prelevement.
const FACTURES = [
  {
    id: '6f1d2c3b-4a59-4e68-9f70-8a1b2c3d4e02',
    numero: 'F2026-000002',
    mois: '2026-11-01',
    rang: 1,
    emis_le: '2026-12-02T08:00:00+00:00',
    actes: 3,
    total_ttc_cents: 8700,
    deja_regle_cents: 2900,
    net_cents: 5800,
    echeance_le: '2027-01-01',
    prelevement_prevu_le: '2026-12-07',
    paye_le: null,
    document: true,
    moyen: null,
    reglement: null,
    anomalie: false,
    dernier_echec: 'provision',
    prelevements: 1,
  },
  {
    id: '6f1d2c3b-4a59-4e68-9f70-8a1b2c3d4e01',
    numero: 'F2026-000001',
    mois: '2026-10-01',
    rang: 1,
    emis_le: '2026-11-02T08:00:00+00:00',
    actes: 1,
    total_ttc_cents: 2900,
    deja_regle_cents: 0,
    net_cents: 2900,
    echeance_le: '2026-12-02',
    prelevement_prevu_le: '2026-11-07',
    paye_le: '2026-11-16T09:00:00+00:00',
    document: true,
    moyen: 'prelevement',
    reglement: 'paye',
    anomalie: false,
    dernier_echec: null,
    prelevements: 1,
  },
]
// Ce que l'agence saisit du locataire et du logement en deposant son PDF.
const LOCATAIRE = 'Léa Fictive'
const LOGEMENT = '3 rue de la Recette, 75011 Paris'

// `secretJwt` est le secret du harnais : celui que recoit l'application sous
// SUPABASE_JWT_SECRET, et avec lequel PostgREST verifierait chaque jeton.
export function fixtureActes(dossier, cleMaitresse, secretJwt = 'fixture') {
  let active = false,
    listesRemplies = false,
    acte = null,
    demande = null,
    fichiers = [],
    objets = new Map(),
    reglements = [],
    baux = [],
    morceaux = [],
    courriels = [],
    // L'acces durable du garant (0108) : l'empreinte de son adresse, les acces
    // ouverts, et ce que la base a recu ou journalise a leur sujet.
    indexGarant = null,
    acces = [],
    demandesAcces = [],
    debits = [],
    lectures = [],
    jetonsRefuses = 0,
    // Le registre des cautionnements (0111) : l'echeance de l'engagement du
    // dossier, ce que l'agence note sur l'acte, le journal de l'acte, et le
    // dossier ouvert pour le renouveler.
    echeance = null,
    evenements = [],
    journal = [],
    renouvellement = null,
    // Ce que le tableau de bord lirait des echeances proches, hors de ce parcours.
    echeancesProches = null,
    // La facturation mensuelle (0116), telle que la base la tiendrait : ce que
    // l'agence a saisi, son mandat, et ce qu'elle a demande.
    mensuel = null
  const morceauxDe = (bail) =>
    morceaux.filter((m) => m.bail_id === bail.id).sort((a, b) => a.rang - b.rang)
  // Un courriel mis en file, ouvert avec la cle maitresse.
  const ouvrirCourriel = (p) => {
    const octets = Buffer.from(p.chiffre, 'base64')
    const dechiffre = createDecipheriv('aes-256-gcm', cleMaitresse, octets.subarray(0, 12))
    dechiffre.setAuthTag(octets.subarray(12, 28))
    return {
      identifiant: p.identifiant,
      ...JSON.parse(
        Buffer.concat([dechiffre.update(octets.subarray(28)), dechiffre.final()]).toString(),
      ),
    }
  }
  // L'acces durable que porte la requete, s'il vaut encore. Comme PostgREST,
  // un jeton que le secret n'a pas signe, ou perime, ne prend aucun role.
  const accesDeLaRequete = (req) => {
    const [entete, corps, signature] = (req.headers.authorization ?? '')
      .replace(/^Bearer /, '')
      .split('.')
    if (!signature) return null
    let contenu
    try {
      contenu = JSON.parse(Buffer.from(corps, 'base64url').toString())
    } catch {
      return null
    }
    if (contenu.role !== 'porteur_acte') return null
    if (
      signature !==
        createHmac('sha256', secretJwt).update(`${entete}.${corps}`).digest('base64url') ||
      !(contenu.exp * 1000 > Date.now())
    ) {
      jetonsRefuses++
      return null
    }
    return (
      acces.find(
        (a) => a.id === contenu.acces_acte && !a.ferme && Date.parse(a.expire_le) > Date.now(),
      ) ?? null
    )
  }
  // Comme la 0108 : sous un acces durable, la base n'ouvre que l'acte archive
  // que cet acces couvre. Les autres roles gardent leurs regles d'avant.
  const lisible = (req, id = acte?.id) =>
    roleDeLaRequete(req) !== 'porteur_acte' ||
    (acte?.etape === 'archive' && accesDeLaRequete(req)?.acte_id === id)
  // Un fait du journal de l'acte, tel que `journal_de_l_acte` (0111) le rend :
  // qui l'a produit, sans le nommer. Sans requete, le fait vient du serveur.
  const fait = (action, req) => ({
    action,
    quand: new Date().toISOString(),
    agence: req ? roleDeLaRequete(req) === 'authenticated' : false,
    acces: req ? Boolean(accesDeLaRequete(req)) : false,
  })
  // Comme la 0111 : la ligne du registre nait avec l'archivage et ne se lit
  // que par l'agence. Sa duree est celle de l'engagement du dossier ; sa fin,
  // la plus proche entre cette echeance et ce que l'agence a note ; son etat se
  // compare au jour de Paris. `null` quand le filtre ne la retient pas.
  const ligneRegistre = (req, filtre, avecContexte) => {
    assert.equal(roleDeLaRequete(req), 'authenticated', 'Seule l agence lit son registre')
    if (acte?.etape !== 'archive') return null
    const enVigueur = evenements.filter((e) => !e.annule)
    const [fin] = [
      { le: echeance, motif: 'echeance', rang: 2 },
      ...enVigueur.map((e) => ({
        le: e.effet_le,
        motif: e.nature,
        rang: e.nature === 'fin_bail' ? 0 : 1,
      })),
    ].sort((a, b) => a.le.localeCompare(b.le) || a.rang - b.rang)
    const jour = jourDeParis()
    const etat =
      fin.le < jour ? 'termine' : fin.le <= jourPlus(jour, 90) ? 'fin_proche' : 'en_cours'
    const retenue = {
      tous: true,
      en_cours: etat !== 'termine',
      fin_proche: etat === 'fin_proche',
      termines: etat === 'termine',
    }
    if (!retenue[filtre]) return null
    return {
      id: acte.id,
      modele: acte.modele,
      archive_le: acte.archive_le,
      conserver_jusqu_au: acte.conserver_jusqu_au,
      environnement: demande.environnement,
      // La page d'un acte lit deja sa cle : seule la liste la porte.
      cle_scellee: avecContexte ? acte.cle_scellee : null,
      contexte_chiffre: avecContexte ? acte.contexte_chiffre : null,
      duree: 'determinee',
      jusqu_au: echeance,
      fin_le: fin.le,
      motif: fin.motif,
      etat,
      logement_id: null,
      logement: null,
      colocation_id: null,
      renouvelle: null,
      renouvele_par: null,
      dossier_renouvellement: renouvellement,
      evenements: enVigueur.map((e) => ({
        id: e.id,
        nature: e.nature,
        effet_le: e.effet_le,
        recu_le: e.recu_le,
        saisi_le: e.saisi_le,
      })),
    }
  }
  return {
    activer() {
      active = true
      listesRemplies = false
      acte = null
      demande = null
      fichiers = []
      objets = new Map()
      reglements = []
      baux = []
      morceaux = []
      courriels = []
      indexGarant = null
      acces = []
      demandesAcces = []
      debits = []
      lectures = []
      jetonsRefuses = 0
      // L'engagement du dossier prend fin dans soixante jours.
      echeance = jourPlus(jourDeParis(), 60)
      evenements = []
      journal = []
      renouvellement = null
      mensuel = {
        admin: true,
        coordonnees: null,
        mandat: null,
        document: null,
        demandesMandat: 0,
        retraits: 0,
        essais: [],
      }
    },
    desactiver() {
      active = false
    },
    lire: () => acte,
    reglements: () => reglements,
    /** Les baux reserves ou remis, tels que la base les tiendrait. */
    baux: () => baux,
    /** Les courriels mis en file, ouverts avec la cle maitresse. */
    courriels: () => courriels,
    /** Les acces durables ouverts (0108), tels que la base les tiendrait. */
    acces: () => acces,
    /** Ce que la base a recu a chaque demande d'acces : des empreintes, jamais une adresse. */
    demandesAcces: () => demandesAcces,
    /** Les plafonds consultes, dans l'ordre. */
    debits: () => debits,
    /** Les lectures journalisees : l'acte, puis les baux, avec le role et l'acces du lecteur. */
    lectures: () => lectures,
    /** Les jetons d'acces que la base aurait refuses : aucun ne doit lui parvenir. */
    jetonsRefuses: () => jetonsRefuses,
    /** L'echeance de l'engagement du dossier, que le registre (0111) reprend. */
    echeance: () => echeance,
    /** Ce que l'agence a note sur le cautionnement, annulations comprises. */
    evenements: () => evenements,
    /** Le journal de l'acte, tel que le dossier de mise en jeu le rapporte. */
    journal: () => journal,
    /** L'acte passe pour signe en production, ou redevient un acte de test. */
    environnement(valeur) {
      demande.environnement = valeur
    },
    /** Un dossier ouvert pour renouveler l'acte, ou plus aucun (`null`). */
    renouveler(dossierOuvert) {
      renouvellement = dossierOuvert
    },
    /**
     * Ce que le tableau de bord lit des echeances proches quand ce parcours ne
     * tourne pas ; `null` : la base ne repond pas, et rien ne s'affiche.
     */
    annoncerEcheances(nombre) {
      echeancesProches = nombre
    },
    /** Ce que le stockage garde d'un bail : ses morceaux chiffres, dans l'ordre. */
    objetsDuBail(id) {
      const bail = baux.find((b) => b.id === id)
      return morceauxDe(bail).map((m) => objets.get(`${bail.acte_id}/${m.id}`))
    },
    /** Le bail relu au stockage et ouvert avec la cle de l'acte, sans le code de l'application. */
    bailEnClair(id) {
      const bail = baux.find((b) => b.id === id)
      const cle = ouvrirCleActe(acte.cle_scellee, cleMaitresse)
      try {
        return Buffer.concat(
          morceauxDe(bail).map((m) =>
            ouvrirMorceau(objets.get(`${bail.acte_id}/${m.id}`), cle, bail, m),
          ),
        )
      } finally {
        cle.fill(0)
      }
    },
    remplirListes() {
      listesRemplies = true
    },
    /** La facturation mensuelle (0116), telle que la base la tiendrait. */
    facturation: () => mensuel,
    /** Les factures emises existent, avec ce document pour chacune. */
    facturer(document) {
      mensuel.document = document
    },
    /** L'agence a signe un mandat chez le prestataire. */
    mandater() {
      mensuel.mandat = {
        reference: 'CLOISON-RECETTE1',
        iban_fin: '2606',
        pays: 'FR',
        actif_le: '2026-10-12T09:00:00+00:00',
      }
    },
    /** La page est lue par un administrateur, ou par un autre membre de l'agence. */
    administrer(admin) {
      mensuel.admin = admin
    },
    /** Etat final du fournisseur : PDF signe et preuve chiffres avec la cle de l'acte. */
    async archiver() {
      const cle = ouvrirCleActe(acte.cle_scellee, cleMaitresse)
      const originaux = {}
      try {
        for (const nature of ['acte', 'preuve']) {
          const pdf = await pdfRecette(`Recette ${nature} signe sans engagement`)
          const f = {
            id: randomUUID(),
            acte_id: acte.id,
            nature,
            empreinte: createHash('sha256').update(pdf).digest('hex'),
            taille: pdf.length,
            nonce: '\\x' + randomBytes(12).toString('hex'),
            confirme: true,
          }
          objets.set(`${acte.id}/${f.id}`, scellerFichier(pdf, cle, f))
          fichiers.push(f)
          originaux[nature] = pdf
        }
      } finally {
        cle.fill(0)
      }
      acte.etape = 'archive'
      acte.archive_le = new Date().toISOString()
      demande.etat = 'done'
      journal.push(fait('archive'))
      // Comme le traitement des actes apres l'archivage (0108) : l'adresse du
      // garant est indexee par son empreinte, calculee ici sans l'application.
      indexGarant = empreinteGarant('garant@example.invalid', cleMaitresse)
      return originaux
    },
    traiter(req, res, brut) {
      const chemin = new URL(req.url, 'http://fixture.invalid').pathname
      if (!active) {
        if (chemin.endsWith('/rpc/actes_du_dossier')) {
          res.setHeader('Content-Type', 'application/json')
          res.end('[]')
          return true
        }
        // Le rappel du tableau de bord (0111), quand le parcours l'annonce.
        if (echeancesProches !== null && chemin.endsWith('/rpc/cautionnements_a_surveiller')) {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(echeancesProches))
          return true
        }
        return false
      }
      let resultat
      if (chemin.includes('/storage/v1/object/')) {
        const cle = chemin.split('/actes/')[1]
        if (!cle) return false
        if (req.method === 'POST') {
          objets.set(cle, Buffer.from(brut))
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ Key: `actes/${cle}` }))
          return true
        }
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/octet-stream')
          res.end(objets.get(cle))
          return true
        }
        return false
      }
      const p = brut.length ? JSON.parse(brut.toString()) : {}
      if (chemin.endsWith('/dossiers'))
        resultat = [
          {
            id: dossier,
            statut: 'transmis',
            email_garant: 'garant@example.invalid',
            expire_le: new Date(Date.now() + 7 * 86400000).toISOString(),
            demonstration: false,
          },
        ]
      else if (chemin.endsWith('/rpc/consommer_debit')) {
        debits.push({ sujet: p.le_sujet, empreinte: p.l_empreinte })
        resultat = true
      } else if (chemin.endsWith('/engagements'))
        resultat = [
          {
            nom: 'Fictif',
            prenom: 'Essai',
            mention: 'Mention personnelle fictive de recette',
            mention_saisie_le: new Date().toISOString(),
            version_conditions: 1,
            // Ce que le registre (0111) reprend de l'engagement pour un PDF de l'agence.
            solidaire: true,
            couvre: 'loyer_charges',
            montant_max_cents: 3600000,
            jusqu_au: echeance,
          },
        ]
      else if (chemin.endsWith('/rpc/preparer_acte_signature')) {
        acte = {
          id: p.le_id,
          agence_id: dossier,
          modele: p.le_modele,
          version_conditions: p.la_version,
          cle_scellee: p.cle,
          contexte_chiffre: p.contexte,
          expire_signature: p.expiration,
          conserver_jusqu_au: p.conservation,
          etape: 'preparation',
          document_fournisseur: null,
          signataire_fournisseur: null,
          operation: null,
          bail_attendu: false,
          valide_le: null,
          archive_le: null,
        }
        demande = {
          id: p.le_id,
          environnement: p.le_mode,
          etat: 'draft',
          empreinte_acte: p.empreinte,
        }
        journal.push(fait('prepare', req))
        resultat = p.le_id
      } else if (chemin.endsWith('/rpc/reserver_fichier_signature')) {
        resultat = {
          id: randomUUID(),
          acte_id: p.le_id,
          nature: p.la_nature,
          empreinte: p.empreinte,
          taille: p.taille,
          nonce: p.nonce,
          confirme: false,
        }
        fichiers.push(resultat)
      } else if (chemin.endsWith('/rpc/confirmer_fichier_signature')) {
        fichiers.find((f) => f.id === p.le_fichier).confirme = true
        acte.etape = 'a_valider'
        resultat = true
      } else if (chemin.endsWith('/rpc/lire_acte_signature'))
        resultat = acte && lisible(req, p.le_id) ? { acte, demande, fichiers } : null
      else if (chemin.endsWith('/rpc/charger_acte_signature')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur charge un acte entier')
        resultat = acte?.id === p.le_id ? { acte, demande, fichiers } : null
      } else if (chemin.endsWith('/rpc/journaliser_lecture_acte')) {
        resultat = lisible(req, p.le_id)
        if (resultat)
          lectures.push({
            quoi: 'acte',
            role: roleDeLaRequete(req),
            acces: accesDeLaRequete(req)?.id ?? null,
          })
      } else if (chemin.endsWith('/rpc/ouvrir_acces_acte')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur ouvre un acces')
        demandesAcces.push(p)
        // Comme la 0108 : un acces ne s'ouvre que sur un acte archive dont
        // l'empreinte est connue, et son intention d'envoi nait avec lui.
        if (acte?.etape === 'archive' && p.les_empreintes.includes(indexGarant)) {
          const ouvert = {
            id: randomUUID(),
            acte_id: acte.id,
            langue: p.la_langue,
            expire_le: new Date(Date.now() + 7 * 86400000).toISOString(),
            a_livrer: true,
            ferme: false,
          }
          acces.push(ouvert)
          resultat = ouvert.id
        } else resultat = null
      } else if (chemin.endsWith('/rpc/acces_actes_a_livrer')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur lit les liens a envoyer')
        resultat = acces
          .filter((a) => a.a_livrer && !a.ferme && (!p.le_id || a.id === p.le_id))
          .map((a) => ({ id: a.id, langue: a.langue, expire_le: a.expire_le, acte_id: a.acte_id }))
      } else if (chemin.endsWith('/rpc/mettre_acces_acte_en_file')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur met un lien en file')
        // Le courriel entre en file et l'intention s'efface, d'un seul geste.
        const attendu = acces.find((a) => a.id === p.identifiant && a.a_livrer && !a.ferme)
        resultat = Boolean(attendu)
        if (attendu) {
          attendu.a_livrer = false
          courriels.push(ouvrirCourriel(p))
        }
      } else if (chemin.endsWith('/rpc/actes_de_mon_acces')) {
        const ouvert = accesDeLaRequete(req)
        resultat =
          ouvert && acte?.etape === 'archive'
            ? [
                {
                  id: acte.id,
                  modele: acte.modele,
                  agence: 'Agence fictive',
                  archive_le: acte.archive_le,
                  conserver_jusqu_au: acte.conserver_jusqu_au,
                  environnement: demande.environnement,
                  expire_le: ouvert.expire_le,
                },
              ]
            : []
      } else if (chemin.endsWith('/rpc/fermer_mon_acces_acte')) {
        const ouvert = accesDeLaRequete(req)
        resultat = Boolean(ouvert)
        if (ouvert) ouvert.ferme = true
      } else if (chemin.endsWith('/rpc/annoncer_bail_acte')) {
        // Comme la 0107 : l'annonce ne se change plus une fois l'acte valide.
        resultat = ['preparation', 'a_valider'].includes(acte.etape) && p.attendu !== null
        if (resultat) acte.bail_attendu = p.attendu
      } else if (chemin.endsWith('/rpc/reserver_bail')) {
        // Le meme fichier retrouve sa reservation ; un bail deja remis est refuse.
        let bail = baux.find((b) => b.empreinte === p.l_empreinte)
        if (bail ? bail.confirme_le || bail.taille !== p.la_taille : baux.length >= 3)
          resultat = null
        else {
          if (!bail) {
            bail = {
              id: randomUUID(),
              acte_id: p.le_id,
              empreinte: p.l_empreinte,
              taille: p.la_taille,
              morceaux: Math.ceil(p.la_taille / TAILLE_MORCEAU),
              confirme_le: null,
              ouvert_le: null,
              ouvertures: 0,
              consultations: 0,
            }
            baux.push(bail)
          }
          resultat = {
            id: bail.id,
            acte_id: bail.acte_id,
            empreinte: bail.empreinte,
            taille: bail.taille,
            morceaux: bail.morceaux,
            confirmes: morceauxDe(bail)
              .filter((m) => m.confirme)
              .map((m) => m.rang),
          }
        }
      } else if (chemin.endsWith('/rpc/reserver_morceau_bail')) {
        const bail = baux.find((b) => b.id === p.le_bail && !b.confirme_le)
        let m = bail && morceauxDe(bail).find((m) => m.rang === p.le_rang)
        const attendue =
          bail &&
          (p.le_rang < bail.morceaux - 1
            ? TAILLE_MORCEAU
            : bail.taille - TAILLE_MORCEAU * (bail.morceaux - 1))
        if (!bail || p.le_rang < 0 || p.le_rang >= bail.morceaux || p.la_taille !== attendue)
          resultat = null
        else if (m) resultat = m.empreinte === p.l_empreinte ? m : null
        else {
          m = {
            id: randomUUID(),
            bail_id: bail.id,
            rang: p.le_rang,
            empreinte: p.l_empreinte,
            taille: p.la_taille,
            nonce: p.le_nonce,
            confirme: false,
          }
          morceaux.push(m)
          resultat = m
        }
      } else if (chemin.endsWith('/rpc/confirmer_morceau_bail')) {
        const m = morceaux.find((m) => m.id === p.le_morceau)
        const bail = m && baux.find((b) => b.id === m.bail_id && !b.confirme_le)
        // Rien n'est confirme qui ne soit deja au stockage.
        resultat = Boolean(bail && objets.has(`${bail.acte_id}/${m.id}`))
        if (resultat) m.confirme = true
      } else if (chemin.endsWith('/rpc/confirmer_bail')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur confirme un bail')
        const bail = baux.find((b) => b.id === p.le_bail)
        const presents = bail ? morceauxDe(bail).filter((m) => m.confirme) : []
        resultat = Boolean(
          bail &&
          presents.length === bail.morceaux &&
          presents.reduce((somme, m) => somme + m.taille, 0) === bail.taille,
        )
        if (resultat) bail.confirme_le ??= new Date().toISOString()
      } else if (chemin.endsWith('/rpc/lire_bail_remis')) {
        const bail = baux.find((b) => b.id === p.le_bail)
        // Le garant ne lit qu'un bail confirme, sous son lien comme sous un acces
        // durable ; l'agence lit aussi son depot en cours.
        resultat =
          bail &&
          lisible(req, bail.acte_id) &&
          (bail.confirme_le || !['porteur_lien', 'porteur_acte'].includes(roleDeLaRequete(req)))
            ? {
                bail: {
                  id: bail.id,
                  acte_id: bail.acte_id,
                  empreinte: bail.empreinte,
                  taille: bail.taille,
                  morceaux: bail.morceaux,
                  confirme_le: bail.confirme_le,
                },
                morceaux: morceauxDe(bail),
              }
            : null
      } else if (chemin.endsWith('/rpc/baux_de_l_acte'))
        resultat = baux
          .filter((b) => b.confirme_le && lisible(req, b.acte_id))
          .map((b) => ({
            id: b.id,
            empreinte: b.empreinte,
            taille: b.taille,
            confirme_le: b.confirme_le,
            ouvert_le: b.ouvert_le,
            ouvertures: b.ouvertures,
          }))
      else if (chemin.endsWith('/rpc/journaliser_ouverture_bail')) {
        const role = roleDeLaRequete(req)
        const bail = baux.find(
          (b) => b.id === p.le_bail && b.confirme_le && lisible(req, b.acte_id),
        )
        resultat = Boolean(bail)
        // Seule l'ouverture par le garant vaut remise, sous son lien ou sous un
        // acces durable ; l'agence ne fait que consulter.
        if (bail && ['porteur_lien', 'porteur_acte'].includes(role)) {
          bail.ouvert_le ??= new Date().toISOString()
          bail.ouvertures += 1
        } else if (bail) bail.consultations += 1
        if (bail) lectures.push({ quoi: 'bail', role, acces: accesDeLaRequete(req)?.id ?? null })
      } else if (chemin.endsWith('/rpc/langues_courriels')) resultat = []
      else if (chemin.endsWith('/rpc/mettre_courriel_en_file')) {
        assert.equal(roleDeLaRequete(req), 'serveur', 'Seul le serveur met un courriel en file')
        courriels.push(ouvrirCourriel(p))
        resultat = true
      } else if (chemin.endsWith('/rpc/valider_acte_signature')) {
        assert.equal(p.empreinte, demande.empreinte_acte)
        const remis = baux.filter((b) => b.confirme_le)
        // Comme la 0107 : accepter attend le bail annonce, et l'ouverture de tout bail remis.
        resultat = !(
          p.accepter &&
          ((acte.bail_attendu && remis.length === 0) || remis.some((b) => !b.ouvert_le))
        )
        if (resultat) {
          acte.etape = p.accepter ? 'valide' : 'refuse'
          if (p.accepter) acte.valide_le = new Date().toISOString()
          journal.push(fait(p.accepter ? 'valide' : 'refuse', req))
        }
      } else if (chemin.endsWith('/rpc/reserver_reglement_acte')) {
        resultat = {
          id: randomUUID(),
          facture: p.la_facture,
          montant: 2900,
          tarif: 'recette',
          session: null,
          cree_le: new Date().toISOString(),
        }
        reglements.push(resultat)
      } else if (chemin.endsWith('/rpc/actes_du_dossier'))
        resultat = acte
          ? [
              {
                id: acte.id,
                modele: acte.modele,
                etape: acte.etape,
                environnement: 'sandbox',
                etat: 'draft',
              },
            ]
          : []
      else if (chemin.endsWith('/rpc/archives_de_mon_agence'))
        resultat = listesRemplies
          ? [
              {
                id: acte.id,
                modele: 'Modèle de recette avec une référence longue pour la vérification mobile',
                archive_le: '2026-09-23T12:00:00Z',
                conserver_jusqu_au: '2031-09-23T12:00:00Z',
                environnement: 'sandbox',
              },
            ]
          : []
      else if (chemin.endsWith('/rpc/factures_de_mon_agence'))
        resultat = listesRemplies
          ? [
              {
                id: acte.id,
                montant_cents: 2900,
                rembourse_cents: null,
                cree_le: '2026-09-23T12:00:00Z',
                paye_le: null,
                tarif_version: 'recette',
                etat: 'a_regler',
                anomalie: false,
              },
              {
                id: dossier,
                montant_cents: 5800,
                rembourse_cents: 0,
                cree_le: '2026-09-22T12:00:00Z',
                paye_le: null,
                tarif_version: 'recette',
                etat: 'litige',
                anomalie: true,
              },
              // Un acte porte sur une facture mensuelle (0116) nomme sa facture.
              ...(mensuel.document
                ? [
                    {
                      id: FACTURES[0].id,
                      montant_cents: 2900,
                      rembourse_cents: null,
                      cree_le: '2026-11-12T10:00:00Z',
                      paye_le: null,
                      tarif_version: 'recette',
                      etat: 'a_regler',
                      anomalie: false,
                      releve: FACTURES[0].numero,
                    },
                  ]
                : []),
            ]
          : []
      // La facturation mensuelle (0116), reduite a ce que la page en lit et en demande.
      else if (chemin.endsWith('/rpc/ma_facturation')) {
        assert.equal(roleDeLaRequete(req), 'authenticated')
        assert.equal(p.depuis, PREMIER_MOIS_RELEVE, 'La page lit depuis le premier mois releve')
        resultat = {
          admin: mensuel.admin,
          siren: SIREN_AGENCE,
          coordonnees: mensuel.coordonnees,
          mandat: mensuel.mandat,
          mandat_en_cours: false,
          mois: {
            mois: `${jourDeParis().slice(0, 7)}-01`,
            actes: mensuel.document ? 2 : 0,
            total_cents: mensuel.document ? 5800 : 0,
            regle_cents: 0,
          },
          attente: { actes: 0, total_cents: 0 },
        }
      } else if (chemin.endsWith('/rpc/releves_de_mon_agence')) {
        assert.equal(p.avant, null, 'Deux factures tiennent sur la premiere page')
        resultat = mensuel.document ? FACTURES : []
      } else if (chemin.endsWith('/rpc/enregistrer_facturation')) {
        // Comme la 0116 : les espaces resserres, un code postal a cinq chiffres,
        // et un numero de TVA qui finit par le SIREN de l'agence.
        const net = (v) =>
          String(v ?? '')
            .replace(/\s+/g, ' ')
            .trim()
        const tva =
          String(p.la_tva ?? '')
            .replace(/\s+/g, '')
            .toUpperCase() || null
        const saisie = {
          raison_sociale: net(p.la_raison),
          adresse: net(p.l_adresse),
          code_postal: net(p.le_code),
          ville: net(p.la_ville),
          tva,
        }
        if (!mensuel.admin) resultat = 'refuse'
        else if (
          saisie.raison_sociale.length < 2 ||
          saisie.adresse.length < 3 ||
          !/^[0-9]{5}$/.test(saisie.code_postal) ||
          !saisie.ville
        )
          resultat = 'invalide'
        else if (tva && !(/^FR[0-9A-HJ-NP-Z]{2}[0-9]{9}$/.test(tva) && tva.endsWith(SIREN_AGENCE)))
          resultat = 'tva'
        else {
          mensuel.coordonnees = saisie
          resultat = 'enregistre'
        }
      } else if (chemin.endsWith('/rpc/preparer_mandat')) {
        // La demande est reservee ; sans prestataire dans le harnais, elle n'ira pas plus loin.
        const possible = mensuel.admin && mensuel.coordonnees
        if (possible) mensuel.demandesMandat++
        resultat = possible
          ? {
              id: randomUUID(),
              agence: dossier,
              client: null,
              raison_sociale: mensuel.coordonnees.raison_sociale,
              session: null,
              cree_le: new Date().toISOString(),
            }
          : null
      } else if (chemin.endsWith('/rpc/retirer_mandat')) {
        resultat = mensuel.admin && Boolean(mensuel.mandat)
        if (resultat) {
          mensuel.mandat = null
          mensuel.retraits++
        }
      } else if (chemin.endsWith('/rpc/reserver_reglement_releve')) {
        const f = FACTURES.find((x) => x.id === p.le_releve && !x.paye_le)
        const possible = mensuel.admin && f && (p.le_moyen === 'carte' || mensuel.mandat)
        if (possible) mensuel.essais.push({ releve: f.id, moyen: p.le_moyen })
        resultat = possible
          ? {
              id: randomUUID(),
              releve: f.id,
              numero: f.numero,
              montant: f.net_cents,
              moyen: p.le_moyen,
              session: null,
              paiement: null,
              client: 'cus_recette',
              moyen_ref: p.le_moyen === 'prelevement' ? 'pm_recette' : null,
              mandat_ref: p.le_moyen === 'prelevement' ? 'mandate_recette' : null,
              cree_le: new Date().toISOString(),
            }
          : null
      } else if (chemin.endsWith('/rpc/document_de_mon_releve')) {
        const f = mensuel.document && FACTURES.find((x) => x.id === p.le_releve)
        resultat = f
          ? {
              numero: f.numero,
              document: mensuel.document.toString('base64'),
              empreinte: createHash('sha256').update(mensuel.document).digest('hex'),
            }
          : null
      }
      // Le registre des cautionnements (0111), tenu sur l'acte de ce parcours.
      else if (chemin.endsWith('/rpc/cautionnements_de_mon_agence')) {
        // Un seul acte : rien ne le precede dans la pagination.
        const ligne = p.avant ? null : ligneRegistre(req, p.le_filtre, true)
        resultat = ligne ? [ligne] : []
      } else if (chemin.endsWith('/rpc/cautionnement_de_l_acte'))
        resultat = p.le_id === acte?.id ? ligneRegistre(req, 'tous', false) : null
      else if (chemin.endsWith('/rpc/cautionnements_a_surveiller'))
        resultat = ligneRegistre(req, 'fin_proche', false) ? 1 : 0
      else if (chemin.endsWith('/rpc/exporter_cautionnements')) {
        // Chaque acte exporte est note a son journal avant que sa ligne ne sorte.
        const ligne = p.avant ? null : ligneRegistre(req, p.le_filtre, true)
        if (ligne) journal.push(fait('registre_exporte', req))
        resultat = ligne ? [ligne] : []
      } else if (chemin.endsWith('/rpc/journal_de_l_acte'))
        resultat = p.le_id === acte?.id && ligneRegistre(req, 'tous', false) ? journal : null
      else if (chemin.endsWith('/rpc/journaliser_mise_en_jeu')) {
        resultat = p.le_id === acte?.id && Boolean(ligneRegistre(req, 'tous', false))
        if (resultat) journal.push(fait('mise_en_jeu', req))
      } else if (chemin.endsWith('/rpc/noter_evenement_cautionnement')) {
        // Comme la 0111 : un engagement a duree determinee ne se resilie pas,
        // rien ne prend effet avant la signature, et un seul evenement en
        // vigueur par nature. Refuse, la base ne rend rien.
        const note =
          p.le_id === acte?.id &&
          ligneRegistre(req, 'tous', false) &&
          p.la_nature === 'fin_bail' &&
          p.la_reception === null &&
          p.l_effet >= jourDeParis(new Date(acte.archive_le)) &&
          !evenements.some((e) => e.nature === p.la_nature && !e.annule)
        resultat = note ? randomUUID() : null
        if (note)
          evenements.push({
            id: resultat,
            nature: p.la_nature,
            effet_le: p.l_effet,
            recu_le: null,
            saisi_le: new Date().toISOString(),
            annule: false,
          })
      } else if (chemin.endsWith('/rpc/annuler_evenement_cautionnement')) {
        // L'annulation reste : la saisie n'est plus en vigueur, elle n'est pas effacee.
        const note =
          ligneRegistre(req, 'tous', false) &&
          evenements.find((e) => e.id === p.l_evenement && !e.annule)
        resultat = Boolean(note)
        if (note) note.annule = true
      } else return false
      res.setHeader('Content-Type', 'application/json')
      if (req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(resultat))
        resultat = resultat[0] ?? null
      res.end(JSON.stringify(resultat))
      return true
    },
  }
}
export async function parcourirActes(page, site, dossier, moteur, largeur, fixture, visiter) {
  fixture.activer()
  try {
    await visiter(`/espace/dossiers/${dossier}/acte`, 'modele-acte')
    await page
      .getByRole('heading', { name: 'Modèle d’acte de cautionnement', exact: true })
      .waitFor()
    await page.getByRole('button', { name: 'Télécharger le projet PDF', exact: true }).waitFor()
    // Le modele pose les memes questions de validite avant la soumission au garant.
    await page.getByRole('group', { name: 'Validité du cautionnement', exact: true }).waitFor()
    assert.equal(await page.locator('input[type="radio"][name^="validite_"]').count(), 9)
    // Et la meme question sur le bail.
    assert.equal(await page.locator('input[type="radio"][name="bail"]').count(), 2)
    await visiter(`/espace/dossiers/${dossier}/signature`, 'preparation-acte')
    await page.getByRole('heading', { name: 'Préparer l’acte', exact: true }).waitFor()
    await page.locator('input[name="pdf"]').setInputFiles({
      name: 'acte-recette.pdf',
      mimeType: 'application/pdf',
      buffer: await pdfRecette(),
    })
    await page.locator('input[name="telephone"]').fill('+33600000000')
    // Ce que le registre montrera de l'acte (0111) : Cloison ne lit pas le PDF
    // de l'agence, le locataire et le logement viennent donc de cette saisie.
    for (const [nom, valeur] of [
      ['registre_locataire', LOCATAIRE],
      ['registre_logement', LOGEMENT],
    ]) {
      const champ = page.locator(`input[name="${nom}"]`)
      assert(await champ.evaluate((e) => e.validity.valueMissing), `${nom} est obligatoire`)
      await champ.fill(valeur)
    }
    await page.getByRole('button', { name: 'Afficher la page', exact: true }).click()
    const apercu = page.getByRole('button', {
      name: 'Page de l’acte : placement du champ de signature',
      exact: true,
    })
    await apercu.waitFor()
    await apercu.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    assert.equal(await page.locator('input[name="x"]').inputValue(), '41')
    assert.equal(await page.locator('input[name="y"]').inputValue(), '50')
    const boite = await apercu.boundingBox()
    assert(boite)
    await apercu.click({ position: { x: boite.width - 5, y: boite.height - 5 } })
    assert.equal(await page.locator('input[name="x"]').inputValue(), '510')
    assert.equal(await page.locator('input[name="y"]').inputValue(), '805')
    await page.locator('input[name="page"]').fill('2')
    assert.equal(await apercu.count(), 0, 'Une autre page ne conserve pas l ancien apercu')
    await page.locator('input[name="page"]').fill('1')
    await page.getByRole('button', { name: 'Afficher la page', exact: true }).click()
    await apercu.waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.CLOISON_CAPTURE_INTERFACE_DIR) {
      await mkdir(process.env.CLOISON_CAPTURE_INTERFACE_DIR, { recursive: true })
      await page.screenshot({
        path: join(process.env.CLOISON_CAPTURE_INTERFACE_DIR, `placement-acte-${largeur}.png`),
        fullPage: true,
      })
    }
    await page.locator('input[name="accord"]').check()
    const soumettre = page.getByRole('button', { name: 'Soumettre au garant', exact: true })
    // Sans les trois declarations de validite, rien ne part.
    await soumettre.focus()
    await page.keyboard.press('Enter')
    assert.equal(fixture.lire(), null, 'Un acte sans declarations ne se prepare pas')
    const declaration = (question, reponse) =>
      page.locator(`input[name="validite_${question}"][value="${reponse}"]`)
    const refus = page.getByRole('alert').filter({ hasText: 'L’acte serait nul' })
    // Une combinaison que la loi interdit se dit tout de suite et bloque l'envoi.
    await declaration('bailleur', 'morale').check()
    await declaration('couverture', 'aucune').check()
    await declaration('locataire', 'autre').check()
    await refus.waitFor()
    assert.match(await refus.innerText(), /^Un bailleur personne morale/)
    assert.match(
      await declaration('bailleur', 'physique').evaluate((e) => e.validationMessage),
      /^Un bailleur personne morale/,
    )
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await auditerAccessibilite(page, `declarations-refusees ${moteur.name()} ${largeur}`)
    if (process.env.CLOISON_CAPTURE_INTERFACE_DIR)
      await refus.screenshot({
        path: join(process.env.CLOISON_CAPTURE_INTERFACE_DIR, `declarations-refus-${largeur}.png`),
      })
    await soumettre.focus()
    await page.keyboard.press('Enter')
    assert.equal(fixture.lire(), null, 'Une combinaison interdite ne prepare aucun acte')
    // Au clavier : la fleche remonte d'une reponse, et l'interdiction tombe.
    await declaration('bailleur', 'morale').focus()
    await page.keyboard.press('ArrowUp')
    assert(await declaration('bailleur', 'societe_familiale').isChecked())
    await refus.waitFor({ state: 'detached' })
    assert.equal(await declaration('bailleur', 'physique').evaluate((e) => e.validationMessage), '')
    // Reste le bail : sans dire s'il est joint maintenant ou plus tard, rien ne part.
    const choixBail = (reponse) => page.locator(`input[name="bail"][value="${reponse}"]`)
    const formulaireValide = () => soumettre.evaluate((bouton) => bouton.form.checkValidity())
    assert.equal(await formulaireValide(), false, 'La question du bail est obligatoire')
    assert.notEqual(await choixBail('maintenant').evaluate((e) => e.validationMessage), '')
    await soumettre.focus()
    await page.keyboard.press('Enter')
    assert.equal(fixture.lire(), null, 'Un acte sans reponse sur le bail ne se prepare pas')
    // Au clavier, comme pour les declarations. Le navigateur vient de refuser
    // l'envoi et pose son message sous la premiere reponse : dans Firefox, il
    // recouvre la seconde, et un clic a cet endroit tombe sur le message, pas
    // sur la case. Les fleches, elles, repondent dans les trois moteurs.
    await choixBail('maintenant').focus()
    await page.keyboard.press('ArrowDown')
    assert(await choixBail('plus_tard').isChecked(), 'La fleche descend a « plus tard »')
    await page.keyboard.press('ArrowUp')
    assert(await choixBail('maintenant').isChecked())
    assert.equal(await formulaireValide(), true)
    if (process.env.CLOISON_CAPTURE_INTERFACE_DIR)
      await page.getByRole('group', { name: 'Le bail', exact: true }).screenshot({
        path: join(process.env.CLOISON_CAPTURE_INTERFACE_DIR, `choix-bail-${largeur}.png`),
      })
    await soumettre.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('link', { name: 'Ouvrir le suivi de l’acte' }).waitFor()
    await page
      .getByRole('status')
      .filter({ hasText: 'Joignez maintenant le bail depuis le suivi de l’acte' })
      .waitFor()
    // La reponse du serveur remet le formulaire a zero : les declarations, elles, restent.
    assert.deepEqual(
      await page
        .locator('input[type="radio"][name^="validite_"]:checked')
        .evaluateAll((radios) => radios.map((r) => r.value)),
      ['societe_familiale', 'aucune', 'autre'],
    )
    assert(await choixBail('maintenant').isChecked(), 'La reponse sur le bail reste aussi')
    assert.equal(
      await page.locator('input[name="registre_locataire"]').inputValue(),
      LOCATAIRE,
      'Le locataire saisi pour le registre reste aussi',
    )
    const id = fixture.lire().id
    assert.equal(fixture.lire().bail_attendu, true, 'Le bail annonce est note avec l acte')
    // Bail annonce : le garant n'est prevenu qu'a la remise, pas avant.
    assert.deepEqual(fixture.courriels(), [])
    await visiter(`/espace/actes/${id}`, 'suivi-acte')
    await page.getByRole('heading', { name: 'Signature de l’acte', exact: true }).waitFor()
    await verifierDeclarations(page)
    const lien = page.getByRole('link', { name: 'Consulter le projet PDF', exact: true })
    const [telechargement] = await Promise.all([page.waitForEvent('download'), lien.click()])
    assert.equal(telechargement.suggestedFilename(), 'cloison-projet.pdf')
    const remise = sectionTitree(page, 'Remise du bail au garant')
    await remise
      .getByText('Bail annoncé : le garant ne peut pas valider', { exact: false })
      .waitFor()
    // Tant que le bail annonce n'est pas la, le garant lit pourquoi il ne peut pas valider.
    await visiter(`/garant/actes/${id}`, 'validation-acte-bail-attendu')
    const sonBail = sectionTitree(page, 'Le bail')
    await sonBail.getByText('Votre agence a annoncé le bail.', { exact: false }).waitFor()
    const valider = page.getByRole('button', { name: 'Valider pour signature', exact: true })
    await page.locator('input[name="accord"]').check()
    await valider.click()
    await page
      .getByRole('status')
      .filter({ hasText: 'Vous pourrez valider l’acte après l’avoir ouvert ici.' })
      .waitFor()
    assert.equal(fixture.lire().etape, 'a_valider', 'Pas de validation sans le bail annonce')
    // L'agence depose le bail : refus immediat de ce qui n'est pas un PDF, puis
    // envoi en deux morceaux, chiffres avant d'atteindre le stockage.
    await visiter(`/espace/actes/${id}`, 'suivi-acte-bail-attendu')
    const fichierBail = remise.locator('input[type="file"]')
    const deposer = remise.getByRole('button', { name: 'Déposer le bail', exact: true })
    await fichierBail.setInputFiles({
      name: 'bail.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('Ceci est un texte, pas un PDF.'),
    })
    await deposer.click()
    await remise.getByRole('alert').filter({ hasText: 'Ce fichier n’est pas un PDF.' }).waitFor()
    assert.deepEqual(fixture.baux(), [], 'Un fichier refuse ne reserve rien')
    const bail = await pdfBailRecette()
    const empreinte = createHash('sha256').update(bail).digest('hex')
    await fichierBail.setInputFiles({ name: 'bail.pdf', mimeType: 'application/pdf', buffer: bail })
    await deposer.focus()
    await page.keyboard.press('Enter')
    await remise
      .getByRole('status')
      .filter({ hasText: 'Bail déposé. Le garant est prévenu par courriel.' })
      .waitFor({ timeout: 30000 })
    const remis = remise.getByRole('list', { name: 'Baux remis', exact: true })
    const telechargerBail = remis.getByRole('link', { name: 'Télécharger le bail', exact: true })
    await telechargerBail.waitFor()
    assert((await remis.innerText()).includes(empreinte), 'L empreinte affichee est celle du bail')
    await remis.getByText('Pas encore ouvert par le garant', { exact: true }).waitFor()
    await remise
      .getByRole('link', { name: 'Télécharger l’attestation de remise', exact: true })
      .waitFor()
    assert.equal(await fichierBail.inputValue(), '', 'Le champ se vide apres le depot')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await auditerAccessibilite(page, `bail-depose ${moteur.name()} ${largeur}`)
    if (process.env.CLOISON_CAPTURE_INTERFACE_DIR)
      await remise.screenshot({
        path: join(process.env.CLOISON_CAPTURE_INTERFACE_DIR, `bail-depose-${largeur}.png`),
      })
    const [depose] = fixture.baux()
    assert.equal(fixture.baux().length, 1)
    assert.equal(depose.empreinte, empreinte)
    assert.equal(depose.morceaux, 2, 'Un bail de plus de 3 Mio part en deux morceaux')
    // Le stockage ne tient que du chiffre, qui s'ouvre sur le fichier depose.
    const objets = fixture.objetsDuBail(depose.id)
    assert.deepEqual(
      objets.map((o) => o.length),
      [TAILLE_MORCEAU + 16, bail.length - TAILLE_MORCEAU + 16],
    )
    for (const debut of [0, 1024, TAILLE_MORCEAU, bail.length - 64])
      assert(
        objets.every((o) => !o.includes(bail.subarray(debut, debut + 32))),
        'Aucun extrait du bail en clair au stockage',
      )
    assert(fixture.bailEnClair(depose.id).equals(bail), 'Le stockage rend le bail depose')
    // Le garant est prevenu une fois, sans lien : il revient par celui qu'il tient.
    assert.deepEqual(
      fixture.courriels().map((c) => [c.to.join(), c.subject]),
      [['garant@example.invalid', 'Votre agence vous remet le bail']],
    )
    for (const version of [fixture.courriels()[0].text, fixture.courriels()[0].html]) {
      assert(version.includes('ouvrez le bail'), 'L avis dit quoi faire du bail')
      assert(!version.includes('/lien/') && !version.includes(id), 'Aucun lien vers un espace')
    }
    // Le meme fichier ne se remet pas deux fois.
    await fichierBail.setInputFiles({ name: 'bail.pdf', mimeType: 'application/pdf', buffer: bail })
    await deposer.click()
    await remise.getByRole('alert').filter({ hasText: 'ce fichier a déjà été remis' }).waitFor()
    assert.equal(fixture.baux().length, 1)
    // Bail remis mais pas ouvert : le garant ne valide pas encore.
    await visiter(`/garant/actes/${id}`, 'validation-acte-bail-remis')
    await sonBail.getByText('Vous ne l’avez pas encore ouvert', { exact: true }).waitFor()
    await page
      .getByText('Ouvrez d’abord le bail remis par votre agence', { exact: false })
      .waitFor()
    await page.locator('input[name="accord"]').check()
    await valider.click()
    await page
      .getByRole('status')
      .filter({ hasText: 'Ouvrez d’abord le bail remis par votre agence, puis validez l’acte.' })
      .waitFor()
    assert.equal(
      fixture.lire().etape,
      'a_valider',
      'Pas de validation avant d avoir ouvert le bail',
    )
    // Il l'ouvre : il recoit le fichier depose, octet pour octet, et l'ouverture se note.
    assert(
      (await telecharger(page, sonBail.getByRole('link', { name: 'Télécharger le bail' }))).equals(
        bail,
      ),
      'Le garant recoit le bail depose',
    )
    assert.equal(depose.ouvertures, 1, 'L ouverture par le garant est journalisee')
    // Le telechargement ne quitte pas la page : elle se relit d'elle-meme, et
    // le garant y lit que son ouverture est notee.
    await sonBail.getByText('Vous l’avez ouvert le', { exact: false }).waitFor()
    assert.equal(
      await sonBail.getByText('Ouvrez d’abord le bail remis par votre agence').count(),
      0,
      'Une fois le bail ouvert, la consigne disparait',
    )
    await visiter(`/garant/actes/${id}`, 'validation-acte')
    await sonBail.getByText('Vous l’avez ouvert le', { exact: false }).waitFor()
    assert.equal(
      await page.getByText('Ouvrez d’abord le bail remis par votre agence').count(),
      0,
      'La consigne ne revient pas',
    )
    // Le garant lit, avant de valider, ce que l'agence a declare.
    await verifierDeclarations(page)
    await valider.click()
    await page.getByRole('status').filter({ hasText: 'Opération non confirmée' }).waitFor()
    assert.equal(fixture.lire().etape, 'a_valider')
    await page.locator('input[name="accord"]').check()
    await valider.focus()
    await page.keyboard.press('Enter')
    await page.getByText('Envoi à préparer', { exact: false }).waitFor()
    assert.equal(fixture.lire().etape, 'valide')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await auditerAccessibilite(page, `validation-acte-confirmee ${moteur.name()} ${largeur}`)
    const originaux = await fixture.archiver()
    for (const [chemin, nom] of [
      [`/espace/actes/${id}`, 'acte-archive'],
      [`/garant/actes/${id}`, 'acte-archive-garant'],
    ]) {
      await visiter(chemin, nom)
      await page.getByText('Signature terminée', { exact: false }).waitFor()
      const documents = page.getByRole('list', { name: 'Documents disponibles', exact: true })
      for (const [nature, libelle] of [
        ['acte', 'Télécharger l’acte signé'],
        ['preuve', 'Télécharger la preuve de signature'],
      ]) {
        const lien = documents.getByRole('link', { name: libelle, exact: true })
        await lien.focus()
        const [telechargement] = await Promise.all([
          page.waitForEvent('download'),
          page.keyboard.press('Enter'),
        ])
        assert.equal(telechargement.suggestedFilename(), `cloison-${nature}.pdf`)
        // Restitution sans transformation : un filigrane invaliderait la signature.
        assert(
          (await readFile(await telechargement.path())).equals(originaux[nature]),
          `Original ${nature} modifie ${nom}`,
        )
      }
    }
    // Apres la signature, l'agence relit le bail et tient la preuve de sa remise.
    await visiter(`/espace/actes/${id}`, 'acte-archive-retour')
    await remis.getByText('Ouvert par le garant le', { exact: false }).waitFor()
    assert((await telecharger(page, telechargerBail)).equals(bail), 'L agence relit le bail depose')
    assert.equal(depose.ouvertures, 1, 'La consultation par l agence ne vaut pas ouverture')
    assert.equal(depose.consultations, 1)
    const attestation = await PDFDocument.load(
      await telecharger(
        page,
        remise.getByRole('link', { name: 'Télécharger l’attestation de remise', exact: true }),
        'cloison-attestation-bail.pdf',
      ),
    )
    assert.equal(attestation.getTitle(), 'Attestation de remise du bail à la caution')
    assert(attestation.getPageCount() >= 1)
    // L'acte valide, l'annonce ne se change plus : il ne reste que le depot d'un autre bail.
    assert.equal(await remise.getByRole('button', { name: /^(Remettre|Annoncer)/ }).count(), 0)
    await deposer.waitFor()
    // Le garant retrouve son acte par son adresse, sans le lien de son dossier (0108).
    await parcourirAccesActe(page, site, id, moteur, largeur, fixture, visiter, {
      originaux,
      bail,
      depose,
      telecharger,
      sectionTitree,
    })
    // Le registre des cautionnements (0111) : l'acte archive y a sa ligne.
    await parcourirRegistre(page, site, id, moteur, largeur, fixture, visiter, {
      originaux,
      locataire: LOCATAIRE,
      logement: LOGEMENT,
      telecharger,
      sectionTitree,
    })
    for (const chemin of ['/espace/archives', '/espace/facturation']) {
      await visiter(chemin, chemin.endsWith('archives') ? 'archives' : 'facturation')
      await page.locator('h1').waitFor()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    fixture.remplirListes()
    await visiter('/espace/archives', 'archives-remplies')
    const archive = page.getByRole('link', { name: /Modèle de recette avec une référence longue/ })
    assert.equal(await archive.getAttribute('href'), `/espace/actes/${id}`)
    await parcourirExport(page, 'archives', id)
    await archive.focus()
    assert(await archive.evaluate((e) => document.activeElement === e))
    await visiter('/espace/facturation', 'facturation-remplie')
    const anomalie = page.getByRole('listitem').filter({ hasText: 'Rapprochement à examiner' })
    await anomalie.waitFor()
    assert.equal(
      await anomalie.getByRole('button', { name: 'Régler par carte', exact: true }).count(),
      0,
      'Un reglement a rapprocher ne doit pas etre propose au paiement',
    )
    await parcourirExport(page, 'reglements', id)
    const regler = page
      .getByRole('listitem')
      .filter({ hasText: 'À régler' })
      .getByRole('button', { name: 'Régler par carte', exact: true })
    await regler.focus()
    await page.keyboard.press('Enter')
    // Sans Stripe dans le harnais, la reservation aboutit au refus prudent et explique.
    await page.waitForURL((u) => u.searchParams.get('paiement') === 'indisponible')
    assert.equal(new URL(page.url()).origin, new URL(site).origin, 'Aucune sortie vers Checkout')
    await page
      .getByRole('status')
      .filter({ hasText: 'Le paiement n’a pas pu être confirmé.' })
      .waitFor()
    assert.deepEqual(
      fixture.reglements().map((r) => r.facture),
      [id],
      'Une seule reservation pour la facture choisie',
    )
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await auditerAccessibilite(page, `paiement-indisponible ${moteur.name()} ${largeur}`)
    // La facturation mensuelle (0116) : les coordonnees, le mandat, les factures.
    await parcourirFacturation(page, site, moteur, largeur, fixture, visiter, {
      factures: FACTURES,
      telecharger,
      sectionTitree,
    })
    console.log(
      `OK : acte ${moteur.name()} ${largeur}, depot chiffre, original, bail remis en deux morceaux et ouvert avant validation, consentement explicite, archive signee intacte, attestation de remise, reglement clavier et espaces archives/reglements`,
    )
  } finally {
    fixture.desactiver()
  }
}

/** La section du suivi que designe son titre. */
function sectionTitree(page, titre) {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: titre, exact: true }) })
}

/** Suit un lien de telechargement au clavier et rend les octets recus. */
async function telecharger(page, lien, nom = 'cloison-bail.pdf') {
  await lien.focus()
  const [telechargement] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('Enter'),
  ])
  assert.equal(telechargement.suggestedFilename(), nom)
  return readFile(await telechargement.path())
}

/** Les declarations scellees avec l'acte, relues par l'espace qui l'affiche. */
async function verifierDeclarations(page) {
  const declarations = sectionTitree(page, 'Déclarations de l’agence')
  await declarations.waitFor()
  const texte = (await declarations.innerText()).replace(/\s+/g, ' ')
  for (const attendu of [
    'Bailleur : une société civile constituée entre parents et alliés jusqu’au quatrième degré',
    'Assurance ou autre garantie du bailleur : Non',
    'Locataire : ni étudiant ni apprenti',
    'Déclaré le ',
  ])
    assert(texte.includes(attendu), `Declaration absente du suivi : ${attendu}`)
}

async function pdfRecette(texte = 'Recette sans engagement') {
  const pdf = await PDFDocument.create()
  pdf.addPage([595, 842]).drawText(texte, { x: 40, y: 740 })
  return Buffer.from(await pdf.save())
}

/**
 * Un bail de recette d'un peu plus de 3 Mio : il part donc en deux morceaux.
 * Son annexe d'octets aleatoires ne se compresse pas et lui donne sa taille.
 */
let bailRecette
async function pdfBailRecette() {
  if (!bailRecette) {
    const pdf = await PDFDocument.create()
    pdf.addPage([595, 842]).drawText('Bail de recette sans engagement', { x: 40, y: 740 })
    await pdf.attach(randomBytes(TAILLE_MORCEAU + 65536), 'annexe.bin', {
      mimeType: 'application/octet-stream',
    })
    bailRecette = Buffer.from(await pdf.save())
    assert(bailRecette.length > TAILLE_MORCEAU && bailRecette.length < 2 * TAILLE_MORCEAU)
  }
  return bailRecette
}
