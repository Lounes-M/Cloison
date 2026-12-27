import { fixtureActes } from './parcours-actes-navigateur.mjs'
import {
  fixtureReutilisation,
  parcourirReutilisation,
} from './parcours-reutilisation-navigateur.mjs'
import { fixtureCandidature } from './parcours-candidature-navigateur.mjs'
import { fixtureDeparts } from './parcours-departs-navigateur.mjs'
import { fixtureInvitation } from './parcours-invitation-navigateur.mjs'
import { fixtureAilleurs } from './parcours-ailleurs-navigateur.mjs'
import { fixtureBailleur } from './parcours-bailleur-navigateur.mjs'
import { parcourirBrouillon } from './parcours-brouillon-navigateur.mjs'
import { parcourirOcrSelectif } from './parcours-ocr-selectif.mjs'
import { parcourirDepot } from './parcours-depot-navigateur.mjs'
import { parcourirJustificatif } from './parcours-justificatif-navigateur.mjs'
import { parcourirIndices } from './parcours-indices-navigateur.mjs'
import { parcourirCalendrier } from './parcours-calendrier-navigateur.mjs'
import { parcourirPilotage } from './parcours-pilotage-navigateur.mjs'
import { parcourirQr } from './parcours-qr-navigateur.mjs'
import { parcourirChargement } from './parcours-chargement-navigateur.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createHmac, randomUUID, createCipheriv, randomBytes } from 'node:crypto'
import { chromium, firefox, webkit } from 'playwright'
import { ouvrirRelaisLocal } from './https-parcours-local.mjs'
import { parcourirConnecteur } from './parcours-connecteur-navigateur.mjs'
import { parcourirExamen } from './parcours-examen-navigateur.mjs'
import { parcourirResponsable } from './parcours-responsable-navigateur.mjs'
import { parcourirHistoriqueResponsables } from './parcours-historique-responsables.mjs'
import { parcourirPreferences } from './parcours-preferences-navigateur.mjs'
import { parcourirRappels } from './parcours-rappels-navigateur.mjs'
import { parcourirInterface } from './parcours-interface-navigateur.mjs'
import { reponseConsoleExploitation } from './fixture-console-exploitation.mjs'
import { parcourirChoixMfa } from './parcours-choix-mfa.mjs'
import { parcourirApplicationSecours } from './parcours-application-secours.mjs'
import { parcourirCodesRecuperation } from './parcours-codes-recuperation.mjs'
import { temoinDeBlocage, verifierTemoinDeBlocage } from './temoin-blocage-navigateur.mjs'

// Auth et donnees fictives, Next et composant reels. Aucun appel IA : POST intercepte.
const id = '11111111-1111-4111-8111-111111111111',
  maintenant = Math.floor(Date.now() / 1000)
const encoder = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
const corps = `${encoder({ alg: 'HS256' })}.${encoder({ sub: id, role: 'authenticated', aal: 'aal2', iat: maintenant, exp: maintenant + 3600 })}`
const jeton = `${corps}.${createHmac('sha256', 'fixture-sans-valeur').update(corps).digest('base64url')}`
const user = {
  id,
  email: 'essai@example.invalid',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  factors: [],
}
const cleFictive = Buffer.alloc(32, 7)
const nonceFictif = randomBytes(12)
const chiffreurFictif = createCipheriv('aes-256-gcm', cleFictive, nonceFictif)
const dekFictive = Buffer.concat([
  chiffreurFictif.update(Buffer.alloc(32, 8)),
  chiffreurFictif.final(),
])
const enveloppeFictive =
  '\\x' + Buffer.concat([nonceFictif, chiffreurFictif.getAuthTag(), dekFictive]).toString('hex')
let panneInterface = false
// Retard, en millisecondes, de chaque reponse du faux fournisseur.
let lenteur = 0
let brouillon = null
let clesConnecteurs = []
let examensDocumentaires = [],
  examenConflit = false
// Le justificatif France Identite (ADR 0038) : la piece deposee devient une
// piece d'identite, dont l'agence peut attendre la copie, ou que le garant a
// copiee depuis un autre de ses dossiers.
let justificatif = { identite: false, copieDemandee: false, copiee: false },
  demandesDeRemplacement = []
// Les indices sur un bulletin de paie (ADR 0039) : le fichier depose est un
// PDF ou une image, et la base refuse chaque reservation, que l'on consigne.
let indices = { image: false },
  reservationsIndices = []
const collegue = '22222222-2222-4222-8222-222222222222'
let filtreDossiers = new URLSearchParams()
let preference = { mode: 'tous', revision: null },
  conflitPreference = false
let reglagesRappels = { relance_jours: 0, echeance_jours: 0, revision: null },
  conflitRappels = false
let responsable = null,
  revisionResponsable = null,
  conflitResponsable = false,
  roleCourant = 'admin'
let historiqueResponsables = [],
  panneHistorique = false
let demandesMfa = [],
  erreurMfa = true
// null : la base sans codes de recuperation, la section des reglages se retire.
let jeuCodes = null,
  empreintesCodes = [],
  verdictCode = 'refuse',
  essaisCodes = []
const reutilisation = await fixtureReutilisation(id)
const actes = fixtureActes(id, cleFictive)
const candidature = fixtureCandidature(id)
const departs = fixtureDeparts(id)
const invitation = fixtureInvitation(id, cleFictive)
const ailleurs = await fixtureAilleurs(id, cleFictive)
const bailleur = fixtureBailleur(id, cleFictive)
const api = createServer(async (req, res) => {
  if (lenteur) await new Promise((r) => setTimeout(r, lenteur))
  const blocs = []
  for await (const bloc of req) blocs.push(bloc)
  const brut = Buffer.concat(blocs)
  if (actes.traiter(req, res, brut)) return
  if (reutilisation.traiter(req, res, brut)) return
  if (candidature.traiter(req, res, brut)) return
  if (departs.traiter(req, res, brut)) return
  if (invitation.traiter(req, res, brut)) return
  if (ailleurs.traiter(req, res, brut)) return
  if (bailleur.traiter(req, res, brut)) return
  const entree = blocs.length ? JSON.parse(brut.toString('utf8')) : {}
  res.setHeader('Content-Type', 'application/json')
  const url = new URL(req.url, 'http://127.0.0.1'),
    path = url.pathname
  if (panneInterface && path.endsWith('/rpc/mes_preferences_notifications')) {
    res.writeHead(503)
    res.end(JSON.stringify({ message: 'Panne fictive' }))
    return
  }
  let valeur = []
  if (path.endsWith('/cles_dossier')) valeur = [{ cle_scellee: enveloppeFictive }]
  else if (path.endsWith('/rpc/mon_brouillon_engagement')) valeur = brouillon ? [brouillon] : []
  else if (path.endsWith('/rpc/sauver_brouillon_engagement')) {
    assert.equal(entree.la_version, 0)
    if (entree.revision_attendue !== (brouillon?.revision ?? null)) valeur = null
    else {
      brouillon = {
        revision: randomUUID(),
        version_conditions: 0,
        chiffre: entree.le_chiffre,
        expire_le: new Date(Date.now() + 86400000).toISOString(),
      }
      valeur = brouillon.revision
    }
  } else if (path === '/auth/v1/user') valeur = user
  else if (path === '/auth/v1/factors' && req.method === 'POST') {
    assert.equal(entree.factor_type, 'totp')
    assert.equal(entree.friendly_name, 'Cloison secours')
    const facteur = {
      id: randomUUID(),
      factor_type: 'totp',
      status: 'unverified',
      friendly_name: entree.friendly_name,
    }
    user.factors.push(facteur)
    valeur = {
      id: facteur.id,
      type: 'totp',
      totp: {
        secret: 'CLE_FICTIVE_SECOURS',
        qr_code:
          '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="white"/><text x="20" y="120">QR fictif de test</text></svg>',
        uri: 'otpauth://totp/fixture',
      },
    }
  } else if (/^\/auth\/v1\/factors\/[^/]+$/.test(path) && req.method === 'DELETE') {
    const facteur = user.factors.find((f) => f.id === path.split('/')[4])
    assert.equal(facteur?.status, 'unverified', 'Aucun facteur verifie ne doit etre supprime')
    user.factors = user.factors.filter((f) => f !== facteur)
    valeur = { id: facteur.id }
  } else if (/^\/auth\/v1\/factors\/[^/]+\/challenge$/.test(path)) {
    demandesMfa.push(path.split('/')[4])
    valeur = { id, type: 'totp', expires_at: maintenant + 300 }
  } else if (/^\/auth\/v1\/factors\/[^/]+\/verify$/.test(path)) {
    assert.equal(path.split('/')[4], demandesMfa.at(-1))
    assert.equal(entree.code, '123456')
    if (erreurMfa) {
      res
        .writeHead(422)
        .end(JSON.stringify({ error_code: 'mfa_verification_failed', msg: 'Code fictif refuse' }))
      return
    }
    const confirme = user.factors.find((f) => f.id === path.split('/')[4])
    if (confirme) confirme.status = 'verified'
    valeur = {
      access_token: jeton,
      refresh_token: 'fictif',
      expires_in: 3600,
      expires_at: maintenant + 3600,
      token_type: 'bearer',
      user,
    }
  } else if (path.endsWith('/rpc/rejoindre_ou_creer_agence')) valeur = id
  else if (path.endsWith('/agences'))
    valeur = [
      { id, nom: 'Agence fictive', domaine: 'example.invalid', statut: 'verifiee', seuil_ratio: 3 },
    ]
  else if (path.endsWith('/membres_agence')) valeur = [{ role: roleCourant }]
  else if (path.endsWith('/rpc/reglages_rappels_agence'))
    valeur = roleCourant === 'admin' ? [reglagesRappels] : []
  else if (path.endsWith('/rpc/regler_rappels')) {
    assert([0, 3, 7, 14].includes(entree.relance))
    assert([0, 3, 7].includes(entree.echeance))
    if (
      roleCourant !== 'admin' ||
      conflitRappels ||
      entree.revision_attendue !== reglagesRappels.revision
    )
      valeur = null
    else {
      reglagesRappels = {
        relance_jours: entree.relance,
        echeance_jours: entree.echeance,
        revision: randomUUID(),
      }
      valeur = reglagesRappels.revision
    }
  } else if (path.endsWith('/rpc/mes_preferences_notifications')) valeur = [preference]
  else if (path.endsWith('/rpc/regler_notifications')) {
    assert(['tous', 'mes', 'aucun'].includes(entree.le_mode))
    if (conflitPreference || entree.revision_attendue !== preference.revision) valeur = null
    else {
      preference = { mode: entree.le_mode, revision: randomUUID() }
      valeur = preference.revision
    }
  } else if (path.endsWith('/rpc/jeton_est_actif')) valeur = true
  else if (path.endsWith('/rpc/regler_ma_langue') || path.endsWith('/rpc/regler_langue_dossier'))
    valeur = true
  else if (path.endsWith('/rpc/ma_langue') || path.endsWith('/rpc/langue_dossier')) valeur = null
  // Ni recherche ni presentation hors de leur parcours (0115) : `null`, ce que la
  // base rend a qui n'en a pas. L'ecran garde alors sa propre regle de paiement.
  else if (path.endsWith('/rpc/mes_candidatures') || path.endsWith('/rpc/mes_presentations'))
    valeur = null
  // Connecteur Apimo ouvert sur le serveur, agence sans identifiants : rien ne part chez Apimo.
  else if (path.endsWith('/rpc/acces_apimo')) valeur = null
  // Aucun lien envoye au bailleur hors de son parcours (0117) : la fiche propose l'envoi.
  else if (path.endsWith('/rpc/accords_bailleur_du_dossier'))
    valeur = { envoi: 'ouvert', liens: [] }
  else if (path.endsWith('/rpc/etat_codes_recuperation')) valeur = jeuCodes
  else if (path.endsWith('/rpc/remplacer_codes_recuperation')) {
    assert.equal(entree.empreintes.length, 10)
    for (const empreinte of entree.empreintes) assert.match(empreinte, /^[a-f0-9]{64}$/)
    empreintesCodes = entree.empreintes
    jeuCodes = { total: 10, restant: 10, cree_le: new Date().toISOString() }
    valeur = true
  } else if (path.endsWith('/rpc/utiliser_code_recuperation')) {
    assert.match(entree.empreinte, /^[a-f0-9]{64}$/)
    essaisCodes.push(entree.empreinte)
    // Comme la base : un code accepte retire les applications de la personne.
    if (verdictCode === 'ok') user.factors = []
    valeur = verdictCode
  } else if (path.endsWith('/dossiers'))
    valeur = [
      {
        id,
        reference: 'OCRFICTIF',
        statut: 'complet',
        email_locataire: 'locataire@example.invalid',
        email_garant: 'garant@example.invalid',
        loyer_cents: 100000,
        cree_le: new Date().toISOString(),
        expire_le: new Date(Date.now() + 86400000).toISOString(),
      },
    ]
  else if (path.endsWith('/pieces'))
    valeur = [
      {
        id,
        type: justificatif.identite ? 'piece_identite' : 'bulletin_paie',
        type_reel: indices.image ? 'image/jpeg' : 'application/pdf',
        taille_octets: 100,
        nombre_documents: 1,
        depose_le: new Date().toISOString(),
      },
    ]
  else if (path.endsWith('/rpc/demander_complement')) {
    demandesDeRemplacement.push(entree)
    valeur = true
  } else if (path === '/rest/v1/provenances_pieces')
    valeur = justificatif.copiee ? [{ piece_id: id }] : []
  else if (path === '/rest/v1/complements_documentaires' && justificatif.copieDemandee)
    valeur = [
      {
        id: collegue,
        dossier_id: id,
        nature: 'piece_identite',
        motif: 'copie_titre',
        etat: 'demande',
        piece_initiale: id,
        piece_fournie: null,
        cree_le: new Date().toISOString(),
        attendu_depuis: new Date().toISOString(),
      },
    ]
  else if (path.endsWith('/rpc/journaliser')) valeur = id
  else if (path.endsWith('/rpc/reserver_lecture_ocr')) valeur = false
  else if (path.endsWith('/rpc/reserver_indice_bulletin')) {
    // Refusee : la vraie route s'arrete la, sans appel a l'annuaire ni dechiffrement.
    reservationsIndices.push(entree)
    valeur = false
  } else if (path.endsWith('/rpc/responsables_des_dossiers'))
    valeur = [
      {
        dossier_id: id,
        revision: revisionResponsable,
        responsable_id: responsable,
        responsable_email:
          responsable === id ? user.email : responsable ? 'collegue@example.invalid' : null,
        modifie_le: revisionResponsable ? new Date().toISOString() : null,
      },
    ]
  else if (path.endsWith('/rpc/historique_responsables_du_dossier')) {
    assert.equal(entree.le_dossier, id)
    if (panneHistorique) {
      res.statusCode = 503
      valeur = { message: 'panne interne fictive' }
    } else {
      const depart = entree.avant_id
        ? historiqueResponsables.findIndex(
            (l) => l.id === entree.avant_id && l.quand === entree.avant_quand,
          ) + 1
        : 0
      valeur = historiqueResponsables.slice(depart, depart + 51)
    }
  } else if (path.endsWith('/rpc/collaborateurs_agence')) {
    assert.equal(roleCourant, 'admin')
    valeur = [
      { utilisateur_id: id, email: user.email, etat: 'admin', admissible: true },
      {
        utilisateur_id: collegue,
        email: 'collegue@example.invalid',
        etat: 'membre',
        admissible: true,
      },
    ]
  } else if (path.endsWith('/rpc/affecter_dossier')) {
    assert.equal(entree.le_dossier, id)
    assert([null, id, collegue].includes(entree.le_membre))
    if (conflitResponsable || entree.revision_attendue !== revisionResponsable) valeur = null
    else {
      if (responsable !== entree.le_membre)
        historiqueResponsables.unshift({
          id: randomUUID(),
          quand: new Date().toISOString(),
          precedent: responsable,
          precedent_email:
            responsable === id ? user.email : responsable ? 'collegue@example.invalid' : null,
          suivant: entree.le_membre,
          suivant_email:
            entree.le_membre === id
              ? user.email
              : entree.le_membre
                ? 'collegue@example.invalid'
                : null,
          auteur: id,
          auteur_email: user.email,
        })
      responsable = entree.le_membre
      revisionResponsable = randomUUID()
      valeur = revisionResponsable
    }
  } else if (path.endsWith('/rpc/logements_de_mon_agence'))
    valeur = [
      {
        id,
        libelle: 'T2 fictif, 3e étage',
        loyer_cents: 85000,
        archive: false,
        cree_le: '2026-01-01T00:00:00Z',
        candidats: 1,
        complets: 1,
        pris: 0,
        candidature_ouverte: true,
      },
    ]
  else if (path.endsWith('/logements'))
    valeur = [
      {
        id,
        libelle: 'T2 fictif, 3e étage',
        loyer_cents: 85000,
        archive: false,
        code_candidature: 'c'.repeat(32),
      },
    ]
  else if (path.endsWith('/colocations'))
    valeur = [
      {
        id,
        loyer_total_cents: 200000,
        etendue: 'part',
        logement_id: id,
        logements: { id, libelle: 'T2 fictif, 3e étage' },
      },
    ]
  else if (path.endsWith('/rpc/agence_de_mon_dossier'))
    valeur = [{ agence: 'Agence fictive', logement: 'T2 fictif, 3e étage', ville: 'Lyon 7e' }]
  else if (path.endsWith('/rpc/logement_par_code'))
    valeur =
      entree.le_code === 'c'.repeat(32)
        ? [
            {
              libelle: 'T2 fictif, 3e étage',
              loyer_cents: 85000,
              agence: 'Agence fictive',
              ville: 'Lyon 7e',
              surface_m2: 42,
              pieces: 2,
              meuble: false,
              disponible_le: '2026-12-01',
            },
          ]
        : []
  else if (path.endsWith('/rpc/activite_de_mon_agence'))
    valeur = Array.from({ length: 12 }, (_, i) => ({
      mois: `2026-${String(12 - i).padStart(2, '0')}-01`,
      ouverts: i === 0 ? 3 : 0,
      pris: i === 0 ? 1 : 0,
      refuses: 0,
      signes: 0,
      clos: 0,
      delai_prise_moyen_jours: i === 0 ? '2.5' : null,
    }))
  else if (path.endsWith('/rpc/pilotage_de_mon_agence'))
    valeur = {
      genere_le: '2026-11-24T14:00:00+00:00',
      etapes: {
        ouvert: 2,
        depot_en_cours: 4,
        complet: 1,
        garant_insuffisant: 0,
        transmis: 1,
        signe: 3,
        refuse: 0,
      },
      en_cours: 8,
      echeances_proches: 1,
      bloques: 2,
      blocages: {
        remplacement_a_examiner: 0,
        decision_attendue: 1,
        paiement: 0,
        garant_non_designe: 0,
        loyer_non_declare: 0,
        relances_epuisees: 1,
        complement_attendu: 0,
        depot_inacheve: 0,
        signature_attendue: 0,
      },
      attendus: { agence: 1, locataire: 0, garant: 1, signataires: 0 },
      seuils: { agence: 2, locataire: 3, garant: 7, signataires: 7 },
    }
  else if (path.endsWith('/rpc/dossiers_bloques_de_mon_agence'))
    valeur = [
      {
        id,
        reference: 'OCRFICTIF',
        statut: 'depot_en_cours',
        motif: 'relances_epuisees',
        attend: 'garant',
        depuis: '2026-11-10T09:00:00+00:00',
        echeance_proche: true,
      },
    ]
  else if (path.endsWith('/rpc/pilotage_mensuel_de_mon_agence'))
    valeur = Array.from({ length: 12 }, (_, i) => ({
      mois: `2026-${String(12 - i).padStart(2, '0')}-01`,
      ouverts: i === 0 ? 3 : 0,
      complets: i === 0 ? 2 : 0,
      delai_complet_moyen_jours: i === 0 ? '4.5' : null,
      signes: i === 0 ? 1 : 0,
      signatures_mesurees: i === 0 ? 1 : 0,
      delai_signature_moyen_jours: i === 0 ? 9 : null,
      relances_garant: i === 0 ? 5 : 0,
      relances_locataire: i === 0 ? 1 : 0,
    }))
  else if (path.endsWith('/rpc/examens_du_dossier')) valeur = examensDocumentaires
  else if (path.endsWith('/rpc/enregistrer_examen_documentaire')) {
    assert.equal(entree.le_dossier, id)
    assert.equal(entree.la_piece, id)
    if (examenConflit || entree.revision_attendue !== (examensDocumentaires[0]?.revision ?? null))
      valeur = null
    else {
      valeur = randomUUID()
      examensDocumentaires = [
        {
          piece_id: id,
          revision: valeur,
          etat: entree.le_statut,
          cree_le: new Date().toISOString(),
          acteur: user.email,
        },
      ]
    }
  } else if (path.endsWith('/connecteurs_agence')) valeur = clesConnecteurs
  else if (path.endsWith('/rpc/creer_connecteur')) {
    assert.match(entree.l_empreinte, /^[a-f0-9]{64}$/)
    clesConnecteurs.push({
      id,
      nom: entree.le_nom,
      cree_le: new Date().toISOString(),
      expire_le: new Date(Date.now() + 86400000).toISOString(),
      revoque_le: null,
      utilise_le: null,
    })
    valeur = id
  } else if (path.endsWith('/rpc/revoquer_connecteur')) {
    assert.equal(entree.le_connecteur, id)
    clesConnecteurs = clesConnecteurs.map((c) => ({ ...c, revoque_le: new Date().toISOString() }))
    valeur = true
  } else if (path.includes('/rpc/exploita')) {
    valeur = reponseConsoleExploitation(path, id)
    if (valeur === undefined) {
      res.writeHead(404).end('{}')
      return
    }
  } else if (
    ![
      '/rest/v1/engagements',
      '/rest/v1/complements_documentaires',
      '/rest/v1/rpc/journal_du_dossier',
      '/rest/v1/rpc/groupe_du_dossier',
      '/rest/v1/rpc/relances_du_dossier',
      '/rest/v1/rpc/notes_du_dossier',
      '/rest/v1/rpc/prochaine_relance_garant',
      '/rest/v1/rpc/dossiers_relances_epuisees',
      '/rest/v1/rpc/journal_de_mon_agence',
      '/rest/v1/rpc/mon_tarif_paiement',
      // Aucune candidature hors de son parcours : ni garantie declaree, ni lien (0112).
      '/rest/v1/rpc/candidatures_des_dossiers',
      '/rest/v1/rpc/dossiers_a_garantie_declaree',
      // Agence sans connexion Apimo ni dossier relie : les deux lectures rendent vide.
      '/rest/v1/connexions_apimo',
      '/rest/v1/liens_apimo',
    ].includes(path)
  ) {
    res.writeHead(404).end('{}')
    return
  }
  if (path.endsWith('/dossiers')) {
    if (req.method === 'HEAD') {
      const statut = url.searchParams.get('statut')
      assert.equal(url.searchParams.get('agence_id'), `eq.${id}`)
      assert.match(url.searchParams.getAll('expire_le').join(','), /gt\./)
      const remplacement = url.searchParams.get('complements_documentaires.etat')
      if (remplacement) assert.equal(remplacement, 'eq.fourni')
      if (statut?.startsWith('in.')) {
        assert.equal(statut, 'in.(ouvert,depot_en_cours)')
        if (url.searchParams.get('email_garant') !== 'is.null')
          assert.match(url.searchParams.get('activite_rappel_le') ?? '', /^lt\./)
      }
      res.setHeader(
        'content-range',
        `*/${!remplacement && (!statut || statut === 'eq.complet') ? 1 : 0}`,
      )
      res.end()
      return
    }
    filtreDossiers = url.searchParams
    if (url.searchParams.get('affecte') === 'not.is.null') {
      assert.equal(url.searchParams.get('affecte.membre_id'), `eq.${id}`)
      if (responsable !== id) valeur = []
    }
    if (url.searchParams.get('affecte') === 'is.null') {
      assert.equal(url.searchParams.get('affecte.membre_id'), 'not.is.null')
      if (responsable !== null) valeur = []
    }
    if (url.searchParams.has('statut')) {
      assert.equal(url.searchParams.get('statut'), 'eq.complet')
    }
  }
  if (req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(valeur))
    valeur = valeur[0] ?? null
  res.end(JSON.stringify(valeur))
})
api.listen(0, '127.0.0.1')
await once(api, 'listening')
const reservation = createServer()
reservation.listen(0, '127.0.0.1')
await once(reservation, 'listening')
const port = reservation.address().port
await new Promise((r) => reservation.close(r))
const site = `http://127.0.0.1:${port}`
const next = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      NEXT_PUBLIC_SITE_URL: site,
      SUPABASE_URL: `http://127.0.0.1:${api.address().port}`,
      SUPABASE_PUBLISHABLE_KEY: 'fixture',
      SUPABASE_JWT_SECRET: 'fixture',
      CLE_MAITRESSE: cleFictive.toString('base64'),
      OCR_ACTIVE: 'true',
      // Les deux indices sur un bulletin de paie (ADR 0039), ouverts pour leur parcours.
      CONTROLE_EMPLOYEUR_ACTIF: 'true',
      LECTURE_PROPRIETES_PDF_ACTIVE: 'true',
      CONNECTEUR_APIMO: 'true',
      SIGNATURE_PARCOURS_ENABLED: 'true',
      // Reglement ouvert sans cle Stripe : la reservation aboutit au refus prudent.
      FACTURATION_ACTES_ENABLED: 'true',
      // La facturation mensuelle (0116), ouverte de meme, depuis octobre 2026.
      FACTURATION_MENSUELLE_ENABLED: 'true',
      FACTURATION_MENSUELLE_DEPUIS: '2026-10',
      SIGNATURE_ENVIRONMENT: 'sandbox',
      SIGNATURE_REGISTRE_ENABLED: 'true',
      ACTE_MODELE_VERSION: 'recette-v1',
      ACTE_CONSERVATION_JOURS: '30',
      OPENROUTER_API_KEY: 'cle-fictive-sans-valeur',
      EMAIL_SUPPORT: 'support@example.invalid',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
// Drainer les flux sans conserver les avertissements SDK ni les donnees de test.
next.stdout.on('data', () => {})
next.stderr.on('data', () => {})
let relais
try {
  let pret = false
  const demarrageAvant = Date.now() + 30000
  for (let i = 0; i < 300 && Date.now() < demarrageAvant; i++) {
    try {
      if ((await fetch(site, { signal: AbortSignal.timeout(500) })).ok) {
        pret = true
        break
      }
    } catch {
      /* demarrage */
    }
    if (next.exitCode !== null) break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert(pret, 'Build OCR indisponible')
  relais = await ouvrirRelaisLocal(site)
  if (
    process.env.PARCOURS_MOTEUR &&
    !['chromium', 'firefox', 'webkit'].includes(process.env.PARCOURS_MOTEUR)
  )
    throw new Error('Moteur de recette inconnu')
  for (const moteur of [chromium, firefox, webkit]) {
    if (process.env.PARCOURS_MOTEUR && moteur.name() !== process.env.PARCOURS_MOTEUR) continue
    if (process.env.PARCOURS_OCR_SEUL === 'chromium' && moteur !== chromium) continue
    const navigateur = await moteur.launch()
    try {
      await verifierTemoinDeBlocage(navigateur, relais)
      for (const largeur of moteur.name() === 'chromium' ? [320, 390, 1280] : [390, 1280]) {
        clesConnecteurs = []
        examensDocumentaires = []
        examenConflit = false
        responsable = null
        historiqueResponsables = []
        panneHistorique = false
        preference = { mode: 'tous', revision: null }
        conflitPreference = false
        reglagesRappels = { relance_jours: 0, echeance_jours: 0, revision: null }
        conflitRappels = false
        revisionResponsable = null
        conflitResponsable = false
        roleCourant = 'admin'
        const contexte = await navigateur.newContext({
          viewport: { width: largeur, height: 900 },
          ignoreHTTPSErrors: true,
          serviceWorkers: 'block',
        })
        const temoin = temoinDeBlocage(contexte, relais)
        try {
          let demandes = 0,
            panne = false
          await contexte.route('**/*', (route) =>
            new URL(route.request().url()).origin === new URL(relais.site).origin
              ? route.continue()
              : route.abort(),
          )
          await contexte.route(`**/espace/pieces/${id}`, (route) => {
            assert.equal(route.request().method(), 'POST')
            demandes++
            assert.equal(route.request().headers()['x-cloison-ocr'], 'lecture-explicite')
            return route.fulfill({
              status: panne ? 503 : 200,
              contentType: 'application/json',
              body: JSON.stringify({
                pages: [
                  { page: 1, texte: 'Texte OCR fictif <script>window.ocrInjecte=true</script>' },
                ],
                modele: 'fictif/modele',
                empreinte: 'a'.repeat(64),
                observeLe: new Date().toISOString(),
              }),
            })
          })
          const session = {
            access_token: jeton,
            refresh_token: 'fictif',
            expires_in: 3600,
            expires_at: maintenant + 3600,
            token_type: 'bearer',
            user,
          }
          const poserSession = (valeur) =>
            contexte.addCookies([
              {
                name: 'sb-127-auth-token',
                value: `base64-${encoder(valeur)}`,
                url: relais.site,
                httpOnly: true,
                sameSite: 'Lax',
              },
            ])
          await poserSession(session)
          const page = await contexte.newPage()
          await page.addInitScript(() => {
            window.__cloisonEvalInterdit = []
            document.addEventListener('securitypolicyviolation', (e) => {
              if (e.blockedURI === 'eval') window.__cloisonEvalInterdit.push(e.violatedDirective)
            })
          })
          page.setDefaultTimeout(10000)
          await page.goto(`${relais.site}/espace/dossiers/${id}`)
          await page.getByText('Aide à la lecture', { exact: true }).click()
          const bouton = page.getByRole('button', { name: 'Extraire le texte', exact: true })
          assert(await bouton.isDisabled(), 'Accord OCR absent')
          assert.equal(demandes, 0)
          await page.getByRole('checkbox', { name: 'Envoyer cette copie à', exact: false }).check()
          await bouton.focus()
          await page.keyboard.press('Enter')
          await page.getByText('Texte OCR fictif', { exact: false }).waitFor()
          assert.equal(demandes, 1)
          assert.equal(await page.evaluate(() => window.ocrInjecte), undefined, 'HTML OCR execute')
          assert(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            'Debordement OCR mobile',
          )
          assert.equal(
            await page.evaluate(() => localStorage.length),
            0,
            'OCR conserve en stockage local',
          )
          await page.getByRole('button', { name: 'Effacer la transcription' }).click()
          assert.equal(await page.getByText('Texte OCR fictif', { exact: false }).count(), 0)
          panne = true
          await page.getByRole('checkbox', { name: 'Envoyer cette copie à', exact: false }).check()
          await bouton.click()
          await page.getByText('Lecture indisponible :', { exact: false }).waitFor()
          await page.getByText('Aide à la lecture', { exact: true }).click()
          await page.getByText('Aide à la lecture', { exact: true }).click()
          assert(await bouton.isDisabled(), 'Accord conserve apres fermeture')
          console.log(
            `OK : OCR ${moteur.name()} ${largeur}, accord, clavier, texte inerte, effacement et panne`,
          )
          await parcourirOcrSelectif(page, contexte, id, moteur, largeur)
          if (['true', 'chromium'].includes(process.env.PARCOURS_OCR_SEUL)) continue
          await parcourirCalendrier(page, relais.site, id, moteur, largeur)
          await parcourirQr(page, relais.site, id, moteur, largeur)
          await parcourirConnecteur(page, relais.site, moteur, largeur)
          await parcourirExamen(page, relais.site, id, moteur, largeur, (v) => {
            examenConflit = v
          })
          await parcourirResponsable(page, relais.site, id, collegue, moteur, largeur, {
            filtre: () => filtreDossiers,
            conflit: (v) => {
              conflitResponsable = v
            },
            role: (v) => {
              roleCourant = v
            },
          })
          roleCourant = 'admin'
          await parcourirHistoriqueResponsables(page, relais.site, id, moteur, largeur, {
            donnees: (v) => {
              historiqueResponsables = v
            },
            panne: (v) => {
              panneHistorique = v
            },
          })
          await parcourirPilotage(page, relais.site, id, moteur, largeur, {
            conflit: (v) => {
              conflitResponsable = v
            },
          })
          await parcourirChargement(page, relais.site, moteur, largeur, {
            lenteur: (v) => {
              lenteur = v
            },
          })
          await parcourirPreferences(page, relais.site, moteur, largeur, (v) => {
            conflitPreference = v
          })
          await parcourirRappels(page, relais.site, moteur, largeur, {
            conflit: (v) => {
              conflitRappels = v
            },
            role: (v) => {
              roleCourant = v
            },
          })
          await parcourirInterface(
            page,
            relais.site,
            id,
            moteur,
            largeur,
            session,
            (valeur) => {
              panneInterface = valeur
            },
            actes,
            candidature,
            departs,
            invitation,
            ailleurs,
            bailleur,
          )
          await parcourirBrouillon(page, relais.site, moteur, largeur, {
            reinitialiser: () => {
              brouillon = null
            },
            lire: () => brouillon,
          })
          await parcourirDepot(page, relais.site, moteur, largeur)
          // Le parcours d'interface finit sur une session abaissee au premier
          // facteur, et les parcours du second facteur, plus bas, la reprennent
          // telle quelle. Les deux qui suivent ouvrent la fiche du dossier cote
          // agence, que cette session renvoie a `/connexion/securite` : ils
          // jouent sous la session complete, puis rendent la session abaissee.
          const abaissee = (await contexte.cookies(relais.site)).find(
            (c) => c.name === 'sb-127-auth-token',
          )
          assert(abaissee, 'Session absente avant le parcours du justificatif')
          await poserSession(session)
          await parcourirJustificatif(page, relais.site, id, moteur, largeur, {
            regler: (valeur) => {
              justificatif = valeur
            },
            demandes: () => demandesDeRemplacement,
          })
          await parcourirIndices(page, relais.site, id, moteur, largeur, {
            regler: (valeur) => {
              indices = valeur
            },
            reservations: () => reservationsIndices,
            amont: site,
          })
          await contexte.addCookies([abaissee])
          await parcourirReutilisation(page, relais.site, moteur, largeur, reutilisation)
          await parcourirChoixMfa(page, relais.site, moteur, largeur, {
            preparer: (facteurs) => {
              user.factors = facteurs
              demandesMfa = []
              erreurMfa = true
            },
            demandes: () => demandesMfa,
            accepter: () => {
              erreurMfa = false
            },
          })
          await parcourirApplicationSecours(page, relais.site, moteur, largeur, {
            preparer: (facteurs) => {
              user.factors = facteurs
              erreurMfa = true
            },
            accepter: () => {
              erreurMfa = false
            },
            facteurs: () => user.factors,
          })
          await parcourirCodesRecuperation(page, relais.site, moteur, largeur, {
            preparer: (facteurs, jeu) => {
              user.factors = facteurs
              jeuCodes = jeu
              empreintesCodes = []
              essaisCodes = []
              verdictCode = 'refuse'
            },
            empreintes: () => empreintesCodes,
            repondre: (verdict) => {
              verdictCode = verdict
            },
            essais: () => essaisCodes,
            // La recuperation part d'une session aal1 : meme jeton, niveau abaisse.
            niveau: (aal) => {
              const debut = `${encoder({ alg: 'HS256' })}.${encoder({ sub: id, role: 'authenticated', aal, iat: maintenant, exp: maintenant + 3600 })}`
              return poserSession({
                ...session,
                access_token: `${debut}.${createHmac('sha256', 'fixture-sans-valeur').update(debut).digest('base64url')}`,
              })
            },
          })
        } catch (erreur) {
          // Un delai depasse ne dit pas ce qui manquait. Le releve l'ecrit au
          // journal, puis l'echec suit son cours.
          const releve = temoin.relever(erreur)
          if (releve.length) console.error(['Au delai depasse :', ...releve].join('\n  '))
          throw erreur
        } finally {
          await contexte.close()
        }
      }
    } finally {
      await navigateur.close()
    }
  }
} finally {
  await relais?.fermer()
  if (next.exitCode === null) {
    const termine = once(next, 'exit')
    next.kill()
    await termine.catch(() => {})
  }
  api.closeAllConnections()
  await new Promise((r) => api.close(r))
}
