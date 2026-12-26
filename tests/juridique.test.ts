import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import PageAccessibiliteEn from '@/app/(marketing-en)/en/accessibilite/page'
import PageAccessibilite from '@/app/(marketing)/accessibilite/page'
import PageConditions from '@/app/(marketing)/conditions/page'
import PageConfidentialite from '@/app/(marketing)/confidentialite/page'
import PageMentionsLegales from '@/app/(marketing)/mentions-legales/page'
import { PageConditions as PageConditionsLangue } from '@/components/pages/PageConditions'
import { PageConfidentialite as PageConfidentialiteEn } from '@/components/pages/PageConfidentialite'
import sitemap from '@/app/sitemap'
import { footerLinks as footerLinksEn } from '@/lib/content/en/site'
import { juridique, versionConditions } from '@/lib/content/juridique'
import { lien } from '@/lib/i18n'
import { editeur, retentionSauvegardes } from '@/lib/juridique/editeur'
import { footerLinks } from '@/lib/site'

const COMPLET = {
  MEDIATEUR_NOM: 'Mediateur Fixture',
  MEDIATEUR_SITE: 'https://mediateur.example.fr',
  SAUVEGARDE_RETENTION_JOURS: '7',
}

function poser(valeurs: Record<string, string | undefined>) {
  for (const [nom, valeur] of Object.entries(valeurs)) vi.stubEnv(nom, valeur ?? '')
}
const rendre = (page: () => React.ReactElement) => renderToStaticMarkup(createElement(page))

afterEach(() => {
  vi.unstubAllEnvs()
})

test('un site de mediateur qui n est pas en https vaut absent', () => {
  poser({ ...COMPLET, MEDIATEUR_SITE: 'http://mediateur.example.fr' })
  expect(editeur().mediateur).toBeNull()
})

test('l identite de l editeur vient du contenu et suit la langue, pas les variables', () => {
  poser({
    ...COMPLET,
    EDITEUR_DENOMINATION: 'Autre Societe',
    EDITEUR_DIRECTEUR_PUBLICATION: 'Quelqu un',
  })
  const francais = editeur('fr')
  expect(francais.denomination).toBe('LM Services')
  expect(francais.siren).toBe('994 493 435')
  expect(francais.directeurPublication).toBe('Le président de LM Services')
  const anglais = editeur('en')
  expect(anglais.denomination).toBe('LM Services')
  expect(anglais.directeurPublication).toBe('The chair (président) of LM Services')
  expect(anglais.forme).toContain('single-shareholder')
})

test.each([
  ['mentions', PageMentionsLegales],
  ['conditions', PageConditions],
])('la page %s ne reclame pas le mediateur', (_nom, page) => {
  poser({ ...COMPLET, MEDIATEUR_NOM: '', MEDIATEUR_SITE: '' })
  const html = rendre(page)
  expect(html).not.toContain('data-editeur-incomplet')
  expect(html).toContain('<h1')
})

test('les mentions affichent l editeur et l hebergeur de l application', () => {
  poser(COMPLET)
  const html = rendre(PageMentionsLegales)
  for (const attendu of [
    'LM Services',
    '994 493 435',
    'Le président de LM Services',
    'Francfort',
    'Vercel Inc.',
    'Covina',
  ])
    expect(html).toContain(attendu)
  // Le meme hebergeur que la page Confidentialite, sans coordonnees inventees.
  expect(html).toContain('hébergées par Supabase, dans l’Union européenne')
  expect(html).not.toContain('communiquées sur demande')
  expect(html).toContain('href="mailto:contact@cloison.immo"')
})

test('la politique dit toujours qu OpenRouter n est pas un hebergement europeen', () => {
  poser({ ...COMPLET, OCR_ACTIVE: '', LECTURE_IA_GARANT: '', SIGNATURE_PARCOURS_ENABLED: '' })
  const coupe = rendre(PageConfidentialite)
  expect(coupe).toContain('OpenRouter, Inc.')
  expect(coupe).toContain('n’est pas un hébergement en Europe')
  expect(coupe).toContain('Aucune pièce n’est envoyée')
  expect(coupe).not.toContain('Docage')
  expect(coupe).not.toContain('Youtrust')

  poser({ OCR_ACTIVE: 'true', SIGNATURE_PARCOURS_ENABLED: 'true' })
  const actif = rendre(PageConfidentialite)
  expect(actif).toContain('ce n’est pas un hébergement européen')
  expect(actif).toContain('imposé en Europe')
  expect(actif).toContain('Docage')
  expect(actif).not.toContain('Youtrust')

  poser({
    OCR_ACTIVE: 'true',
    OPENROUTER_REGION: 'us',
    OPENROUTER_EXTRACTION_FOURNISSEUR: 'openai',
  })
  expect(rendre(PageConfidentialite)).toContain('n’est pas limité à l’Union européenne')

  poser({ SIGNATURE_PARCOURS_ENABLED: 'true', SIGNATURE_PRESTATAIRE: 'youtrust' })
  const secours = rendre(PageConfidentialite)
  expect(secours).toContain('Youtrust')
  expect(secours).not.toContain('Docage')
})

test('la politique annonce l acces durable du garant a son acte avec la signature, pas avant', () => {
  // L'adresse du garant sert a rouvrir un acces a l'acte signe (0108) : la
  // politique le dit des que la signature tourne, et s'en tait tant qu'aucun
  // acte ne peut exister.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const ferme = rendre(PageConfidentialite)
  expect(ferme).not.toContain('Retrouver mon acte')
  expect(ferme).not.toContain('une empreinte de cette adresse')

  poser({ SIGNATURE_PARCOURS_ENABLED: 'true' })
  const ouvert = rendre(PageConfidentialite)
  expect(ouvert).toContain('Retrouver mon acte')
  // Ce qui est garde, pour quoi, pour combien de temps, et sur quelle base.
  expect(ouvert).toContain('une empreinte de cette adresse calculée avec une clé secrète')
  expect(ouvert).toContain('jamais à celle qui vient d’être saisie')
  expect(ouvert).toContain('sept jours au plus')
  expect(ouvert).toContain('intérêt légitime du garant')
  expect(ouvert).toContain('sont effacés avec l’acte')
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('Find my deed')
  expect(anglais).toContain('a fingerprint of that address computed with a secret key')

  // Le cookie de l'acces est annonce avec les autres, signature ouverte ou non.
  for (const page of [ferme, ouvert])
    expect(page).toContain('celui qui porte le lien d’un garant vers son acte signé')
  // La purge des empreintes de debit tient toujours dans l'heure annoncee.
  expect(ouvert).toContain('d’une heure au plus')
})

test('la politique annonce la lecture du code de l avis d imposition quand elle tourne', () => {
  // Le depot du garant lit le code 2D-Doc de l'avis (ADR 0031), et l'agence
  // peut en demander la verification (ADR 0021) : les deux suivent la meme
  // activation, et la politique n'en dit rien tant qu'elle est eteinte.
  poser({ ...COMPLET, VERIFICATION_2DDOC_ACTIVE: '' })
  const eteinte = rendre(PageConfidentialite)
  expect(eteinte).not.toContain('2D-Doc')

  poser({ VERIFICATION_2DDOC_ACTIVE: 'true' })
  const active = rendre(PageConfidentialite)
  // Ce qui est lu, pour qui, a la demande de qui, et ce qu'il en reste.
  expect(active).toContain('Cloison lit le code 2D-Doc que l’administration y imprime')
  expect(active).toContain('sur quelle année de revenus porte l’avis')
  expect(active).toContain('À la demande explicite de l’agence')
  expect(active).toContain('cette demande est inscrite au journal du dossier')
  // Ce qui sort : la reference du certificat de l'administration, rien de la personne.
  expect(active).toContain('en ne lui transmettant que la référence de ce certificat')
  expect(active).toContain('rien de la personne ni du contenu de l’avis')
  expect(active).toContain('n’est pas enregistré dans le dossier et ne décide de rien')
  // Jamais le mot que seule la verification demandee par l'agence peut rendre.
  expect(active).not.toMatch(/authentique|certifié/)
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('reads the 2D-Doc code the tax administration prints on it')
  expect(anglais).toContain('sending only that certificate’s reference')
  expect(anglais).toContain('is not saved in the file and decides nothing')
})

test('la politique annonce chaque indice sur un bulletin de paie quand il tourne, pas avant', () => {
  // Les deux indices (ADR 0039) s'activent a part : la politique decrit celui
  // qui tourne, et s'en tait tant qu'il est eteint.
  poser({ ...COMPLET, CONTROLE_EMPLOYEUR_ACTIF: '', LECTURE_PROPRIETES_PDF_ACTIVE: '' })
  const eteinte = rendre(PageConfidentialite)
  expect(eteinte).not.toContain('SIRET')
  expect(eteinte).not.toContain('propriétés du fichier')

  poser({ CONTROLE_EMPLOYEUR_ACTIF: 'true' })
  const employeur = rendre(PageConfidentialite)
  // A la demande de qui, ce qui part, vers qui, et ce qu'il en reste.
  expect(employeur).toContain('À la demande explicite d’une agence')
  expect(employeur).toContain('l’annuaire public des entreprises, un service de l’État')
  expect(employeur).toContain('que l’agent lit sur un bulletin de paie et saisit lui-même')
  expect(employeur).toContain('Seul ce numéro est transmis à l’annuaire')
  expect(employeur).toContain('rien du garant ni de la pièce')
  expect(employeur).toContain('La demande est inscrite au journal du dossier')
  expect(employeur).toContain('Ni le numéro, ni la réponse ne sont enregistrés')
  expect(employeur).not.toContain('propriétés du fichier')

  poser({ CONTROLE_EMPLOYEUR_ACTIF: '', LECTURE_PROPRIETES_PDF_ACTIVE: 'true' })
  const proprietes = rendre(PageConfidentialite)
  expect(proprietes).not.toContain('SIRET')
  expect(proprietes).toContain('les propriétés du fichier d’un bulletin de paie déposé en PDF')
  expect(proprietes).toContain('« PDF d’origine » ou « non vérifiable »')
  expect(proprietes).toContain('Aucune IA n’intervient')
  expect(proprietes).toContain('la pièce n’est envoyée à aucun destinataire de plus')
  expect(proprietes).toContain('Le résultat n’est pas enregistré et ne décide de rien')
  // Deux reponses seulement : la politique n'en promet pas une troisieme.
  expect(proprietes).not.toMatch(/\bfaux\b|falsifi/)

  poser({ CONTROLE_EMPLOYEUR_ACTIF: 'true' })
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('Only that number is sent to the register')
  expect(anglais).toContain('Neither the number nor the answer is saved')
  expect(anglais).toContain('“original PDF” or “cannot be verified”')
  expect(anglais).toContain('the document is sent to no additional recipient')
})

test('la politique annonce le registre des cautionnements avec la signature, pas avant', () => {
  // Ce que l'acte dit du locataire et du logement est garde avec lui, chiffre,
  // pour le registre de l'agence (0111) : la politique le dit des que la
  // signature tourne, et s'en tait tant qu'aucun acte ne peut exister.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const ferme = rendre(PageConfidentialite)
  expect(ferme).not.toContain('registre des cautionnements')

  poser({ SIGNATURE_PARCOURS_ENABLED: 'true' })
  const ouvert = rendre(PageConfidentialite)
  // Ce qui est garde, qui le lit, ce qui en sort, sur quelle base, et jusqu'a quand.
  expect(ouvert).toContain('son registre des cautionnements')
  expect(ouvert).toContain(
    'le nom du locataire, l’adresse du logement, la nature de l’engagement, son plafond et sa date de fin',
  )
  expect(ouvert).toContain('chiffrés avec la même clé')
  expect(ouvert).toContain('Seule cette agence les lit')
  expect(ouvert).toContain('chaque export est inscrit au journal de l’acte')
  // Le depart d'un colocataire (0113) se note au meme registre : la politique le dit.
  expect(ouvert).toContain(
    'pour une colocation, la date d’effet du congé d’un colocataire et celle où son remplaçant figure au bail',
  )
  expect(ouvert).toContain('un courriel qui ne nomme personne')
  expect(ouvert).toContain('intérêt légitime de l’agence à suivre les engagements')
  expect(ouvert).toContain('Ces informations sont effacées avec l’acte')
  // Il suit l'annonce de l'acces durable, dans la meme section.
  expect(ouvert.indexOf('son registre des cautionnements')).toBeGreaterThan(
    ouvert.indexOf('Retrouver mon acte'),
  )
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('its register of guarantees')
  expect(anglais).toContain('Only that agency reads them')
  expect(anglais).toContain(
    'for a flat share, the date a flatmate’s notice takes effect and the date their replacement is named on the lease',
  )
  expect(anglais).toContain('This information is erased with the deed')

  // La liste des donnees ne promet plus que tout reste dans le seul acte.
  for (const page of [ferme, ouvert]) {
    expect(page).toContain('à l’exception du nom du locataire et de l’adresse du logement')
    expect(page).not.toContain('ne figurent que dans l’acte.')
  }
})

test('la politique decrit le journal des etapes : ce qu il porte, pourquoi, et vingt-quatre mois', () => {
  // La mesure du parcours (0109) s'ecrit pour tout dossier reel, signature
  // ouverte ou non : la politique le dit sans condition.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const page = rendre(PageConfidentialite)
  expect(page).toContain('un journal des étapes franchies par chaque dossier')
  expect(page).toContain('un identifiant tiré au hasard, l’agence et l’heure, sans les minutes')
  expect(page).toContain('ni nom, ni adresse, ni montant, ni identifiant du dossier')
  expect(page).toContain('pour améliorer le service : intérêt légitime de Cloison')
  expect(page).toContain('elles ne servent à aucune décision sur une personne')
  expect(page).toContain('détaché du dossier quand celui-ci est effacé')
  expect(page).toContain('effacées au bout de vingt-quatre mois')
  // La duree promise est celle que la purge applique (migration 0109).
  const migration = readFileSync('supabase/migrations/0109_mesure_du_parcours.sql', 'utf8')
  expect(migration).toContain("where heure < now()-interval '24 months'")
  // Le seul detail qu'une ligne porte, et la politique le nomme en entier : qui
  // a ouvert le dossier, et par ou il a rejoint l'agence, QR code compris (0110).
  expect(migration).toContain("when 'cree' then coalesce(detail in ('agence', 'locataire'), false)")
  expect(migration).toContain(
    "when 'rattache' then coalesce(detail in ('candidature', 'fiche', 'domaine'), false)",
  )
  expect(migration).toContain('else detail is null end)')
  // L'invitation d'une agence (0114) ajoute une origine et deux etapes, que la
  // politique nomme aussi : rien d'autre n'entre dans le journal.
  const invitation = readFileSync('supabase/migrations/0114_inviter_mon_agence.sql', 'utf8')
  expect(invitation).toContain(
    "coalesce(detail in ('candidature', 'fiche', 'domaine', 'invitation'), false)",
  )
  expect(invitation).toContain("'agence_invitee', 'bailleur_particulier'")
  expect(invitation).toContain('else detail is null end)')
  expect(page).toContain(
    'qui a ouvert le dossier, l’agence ou le locataire, et par où il a rejoint l’agence : son domaine, le lien de candidature d’un logement, le QR code de ce lien ou une invitation',
  )
  expect(page).toContain('création, agence invitée, garant désigné')
  expect(page).toContain(
    'Quand la personne qui ouvre un lien d’invitation indique qu’elle loue sans agence, ce journal le compte une fois pour le dossier, sans rien enregistrer sur elle',
  )
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('a log of the steps each file goes through')
  expect(anglais).toContain('no name, no address, no amount and no file identifier')
  expect(anglais).toContain(
    'its domain, the application link of a property, the QR code of that link or an invitation',
  )
  expect(anglais).toContain('creation, agency invited, guarantor named')
  expect(anglais).toContain('this log counts it once for the file, and records nothing about them')
  expect(anglais).toContain('legitimate interest of Cloison')
  expect(anglais).toContain('deleted after twenty-four months')
})

test('la politique decrit le lien DossierFacile et la garantie declaree, sans condition', () => {
  // La candidature complete (0112) est ouverte a tout dossier reel suivi par
  // une agence : la politique la decrit quel que soit l'environnement.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const page = rendre(PageConfidentialite)
  // Le lien : ce qui est garde, qui l'ouvre, ce que le locataire en voit, et jusqu'a quand.
  expect(page).toContain('le lien de partage de son DossierFacile')
  expect(page).toContain('Cloison ne garde que ce lien, chiffré avant d’être enregistré')
  expect(page).toContain('aucune pièce du locataire n’est copiée ni stockée ici')
  expect(page).toContain('Seule l’agence rattachée au dossier peut l’ouvrir')
  expect(page).toContain('auquel Cloison ne transmet rien')
  expect(page).toContain('Chaque ouverture est comptée, et le locataire voit ce compte')
  expect(page).toContain(
    'effacé dès que le dossier est signé, refusé, clos ou confié à une autre agence',
  )
  // La declaration : un nom et une date, que personne ne verifie ici.
  expect(page).toContain('le nom de l’organisme et la date, sans pièce ni numéro')
  expect(page).toContain('C’est une déclaration, que Cloison ne vérifie pas')
  expect(page).toContain('dès qu’un garant est désigné ou que le dossier n’est plus en cours')
  expect(page).toContain('Ce lien et cette déclaration sont facultatifs')
  // Ce que la politique promet, la migration le fait : aucun role ne lit les
  // tables, le lien n'y est qu'un scelle, et le dossier qui finit ou change
  // d'agence efface les deux dans sa propre transaction.
  const migration = readFileSync('supabase/migrations/0112_candidature_complete.sql', 'utf8')
  expect(migration).toContain(
    'revoke all on public.liens_dossierfacile, public.garanties_declarees',
  )
  expect(migration).toContain(
    "new.statut not in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis')",
  )
  expect(migration).toContain('new.agence_id is distinct from old.agence_id')
  expect(migration).toContain("new.email_garant is not null or new.statut <> 'ouvert'")
  expect(migration.match(/references public\.dossiers\(id\) on delete cascade/g)).toHaveLength(2)
  // Les deux etapes de plus au journal sont nommees avec les autres.
  expect(migration).toContain("'garantie_declaree', 'dossier_locataire_partage'")
  expect(page).toContain(
    'garant désigné ou garantie d’organisme déclarée, dossier du locataire partagé',
  )
  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('the sharing link of their DossierFacile')
  expect(anglais).toContain('no tenant document is copied or stored here')
  expect(anglais).toContain('Each opening is counted, and the tenant sees that count')
  expect(anglais).toContain('It is a declaration, which Cloison does not verify')
  expect(anglais).toContain('This link and this declaration are optional')
  expect(anglais).toContain(
    'guarantor named or organisation guarantee declared, tenant file shared',
  )
})

test('la politique decrit l invitation d une agence : la designation, le courriel unique et le refus', () => {
  // L'invitation (0114) est ouverte a tout dossier reel sans agence : la
  // politique la decrit quel que soit l'environnement.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const page = rendre(PageConfidentialite)
  // La designation : ce qui est garde, jusqu'a quand, et ce que l'agence voit avant.
  expect(page).toContain('en la désignant par son domaine professionnel ou par son adresse e-mail')
  expect(page).toContain(
    'Cloison garde cette désignation avec le dossier, le temps de l’invitation',
  )
  expect(page).toContain(
    'Rien du dossier n’est visible de cette agence tant que Cloison ne l’a pas vérifiée',
  )
  // Le courriel : un seul, ce qu'il montre, et ce qui reste de l'adresse.
  expect(page).toContain('Cloison écrit une fois à l’agence invitée, sans relance')
  expect(page).toContain(
    'lui donne l’adresse e-mail du locataire, pour qu’elle sache qui l’invite, et rien de son dossier',
  )
  expect(page).toContain('n’est conservée chez Cloison que chiffrée, le temps de l’envoi')
  expect(page).toContain(
    'des empreintes de l’adresse et de son domaine, calculées avec une clé secrète',
  )
  // Le refus, sa base et les durees.
  expect(page).toContain(
    'Le destinataire peut refuser toute nouvelle invitation depuis ce courriel',
  )
  expect(page).toContain('intérêt légitime du locataire et de Cloison')
  expect(page).toContain('Ce courriel s’adresse à un professionnel, au sujet de son activité')
  expect(page).toContain(
    'effacée dès que le dossier rejoint une agence, que le locataire la retire ou que le dossier n’est plus en cours',
  )
  expect(page).toContain(
    'Les empreintes gardées après un courriel d’invitation sont effacées au bout de trente jours',
  )
  expect(page).toContain('est conservée sans limite de durée')
  // Qui voit quoi : rien pour l'agence avant sa verification, une adresse masquee pour l'equipe.
  expect(page).toContain(
    'Une agence invitée par un locataire ne voit rien du dossier avant d’être vérifiée',
  )
  expect(page).toContain('l’adresse d’une agence qui n’a pas encore de compte lui est masquée')

  // Ce que la politique promet, la migration le fait.
  const migration = readFileSync('supabase/migrations/0114_inviter_mon_agence.sql', 'utf8')
  // Aucun role ne lit les trois tables, et la base ne recoit que des empreintes.
  expect(migration).toContain(
    'revoke all on public.invitations_agence, public.courriels_invitation,\n  public.oppositions_invitation',
  )
  expect(migration).toContain("adresse text not null check (adresse ~ '^[0-9a-f]{64}$')")
  expect(migration).toContain("empreinte text primary key check (empreinte ~ '^[0-9a-f]{64}$')")
  // Un seul courriel par invitation, et trente jours pour ses empreintes : a
  // chaque envoi, puis a la purge quotidienne.
  expect(migration).toContain("if v.courriel_le is not null then return 'deja'; end if;")
  expect(migration).toContain("where envoye_le <= clock_timestamp() - interval '30 days'")
  expect(migration).toContain("where envoye_le < now()-interval '30 days'")
  // Le refus n'a pas d'echeance : rien n'efface une ligne de la liste.
  expect(migration).not.toMatch(/delete\s+from\s+public\.oppositions_invitation/)
  // L'invitation part avec le dossier, et l'adresse d'une independante est masquee.
  expect(migration).toContain(
    'dossier_id uuid primary key references public.dossiers(id) on delete cascade',
  )
  expect(migration).toContain('create trigger invitation_nettoyee')

  // Le courriel porte l'adresse du locataire et rien du dossier (son essai le
  // verifie), et il part sans suivi d'ouverture, comme tous les autres.
  expect(page).toContain('ne contiennent ni image distante ni pixel de suivi')

  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain('naming it by its work domain or by its email address')
  expect(anglais).toContain('Cloison writes once to the invited agency, with no reminder')
  expect(anglais).toContain('is only kept by Cloison encrypted, for the time it takes to send it')
  expect(anglais).toContain('The recipient can refuse any further invitation from this email')
  expect(anglais).toContain('legitimate interest of the tenant and of Cloison')
  expect(anglais).toContain('are erased after thirty days')
  expect(anglais).toContain('is kept with no time limit')
  expect(anglais).toContain('the address of an agency that has no account yet is masked from it')
})

test('la politique decrit la candidature ailleurs : la recherche, la demande au garant, sa reponse et les durees', () => {
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const page = rendre(PageConfidentialite)
  // La recherche : ce que Cloison garde, a quoi cela sert, et qui ne le voit pas.
  expect(page).toContain(
    'une nouvelle candidature pour une autre agence ou un autre logement. Cloison garde alors le lien entre ses candidatures',
  )
  expect(page).toContain('lesquelles vont ensemble, quand chacune a été ouverte et depuis laquelle')
  expect(page).toContain(
    'Aucune agence ne voit les autres candidatures : chacune ne connaît que le dossier qui lui est adressé',
  )
  // La demande : l'adresse du garant y figure des la demande, et il repond lui-meme.
  expect(page).toContain(
    'l’adresse e-mail du garant y figure dès cette demande, comme lorsqu’un locataire désigne son garant',
  )
  expect(page).toContain('une demande qui nomme cette agence et y répond lui-même')
  expect(page).toContain('chiffrées à nouveau, sous la clé de celle-ci')
  expect(page).toContain(
    'Seules les pièces sont copiées : le garant déclare ses revenus et écrit sa mention pour chaque bail',
  )
  expect(page).toContain(
    'S’il refuse, rien n’est copié, son adresse est retirée de la nouvelle candidature et le locataire en est prévenu, sans motif',
  )
  // Ce qui est garde de sa reponse, et la trace dans la candidature d'origine.
  expect(page).toContain(
    'son accord ou son refus, sa date, la version du texte qu’il a approuvé et le bilan de la copie',
  )
  expect(page).toContain(
    'la pièce dont elle vient, la date de son dépôt et une empreinte de son contenu : seul le garant les lit',
  )
  expect(page).toContain(
    'inscrite au journal de la candidature d’où elle vient, comme une ouverture par le garant',
  )
  // La base, qui voit quoi, et les durees.
  expect(page).toContain(
    'La copie n’a lieu qu’avec l’accord du garant, donné pour cette agence et enregistré',
  )
  expect(page).toContain('Son refus ne change rien à ses autres dossiers')
  expect(page).toContain(
    'chacune ne voit que son propre dossier : ni les autres candidatures, ni les autres agences',
  )
  expect(page).toContain('que s’il l’accepte ou les y dépose lui-même, agence par agence')
  expect(page).toContain(
    'Le lien entre les candidatures d’un locataire est effacé avec chacune d’elles et disparaît avec la dernière',
  )
  expect(page).toContain('est effacée si le locataire la retire ou change de garant')
  expect(page).toContain(
    'Ni ce lien ni cette réponse ne survivent au dossier, même quand un acte signé est conservé plus longtemps',
  )

  // Ce que la politique promet, la migration le fait.
  const migration = readFileSync('supabase/migrations/0115_candidater_ailleurs.sql', 'utf8')
  // Aucun role ne lit les trois tables : rien ne montre la recherche a une agence.
  expect(migration).toContain(
    'revoke all on public.recherches, public.candidatures_recherche, public.presentations_garant\n  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,\n       archive_signature, porteur_acte;',
  )
  expect(migration).not.toMatch(
    /grant\s+(select|insert|update|delete|all)[^;]*public\.(recherches|candidatures_recherche|presentations_garant)/,
  )
  // Le lien et la reponse partent avec le dossier, et avec le coffre d'un dossier signe.
  expect(migration).toContain(
    'dossier_id uuid primary key references public.dossiers(id) on delete cascade,\n  recherche_id uuid not null references public.recherches(id) on delete cascade,',
  )
  expect(migration).toContain('create trigger recherche_videe after delete')
  expect(migration).toContain(
    'create trigger candidature_purgee after update of coffre_purge_le on public.dossiers',
  )
  expect(migration).toContain(
    'delete from public.presentations_garant p where p.dossier_id = new.id;',
  )
  expect(migration).toContain(
    'delete from public.candidatures_recherche c where c.dossier_id = new.id;',
  )
  // Une demande sans reponse suit le garant ; l'accord porte sa version.
  expect(migration).toContain(
    'create trigger presentation_suit_le_garant after update of email_garant on public.dossiers',
  )
  expect(migration).toContain(
    "consentement_version text check (consentement_version = 'presentation-v1')",
  )
  expect(migration).toContain(
    "constraint accord_et_sa_version check ((etat = 'acceptee') = (consentement_version is not null))",
  )

  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain(
    'a new application for another agency or another home. Cloison then keeps the link between their applications',
  )
  expect(anglais).toContain(
    'No agency sees the other applications: each one knows only the file addressed to it',
  )
  expect(anglais).toContain(
    'the guarantor’s email address appears in it from that request on, as when a tenant names their guarantor',
  )
  expect(anglais).toContain('encrypted again, under its own key')
  expect(anglais).toContain(
    'Only the documents are copied: the guarantor declares their income and writes their statement for each lease',
  )
  expect(anglais).toContain(
    'their address is removed from the new application and the tenant is told, with no reason given',
  )
  expect(anglais).toContain(
    'agreement or refusal, its date, the version of the text they approved and the outcome of the copy',
  )
  expect(anglais).toContain(
    'The copy only takes place with the guarantor’s agreement, given for that agency and recorded',
  )
  expect(anglais).toContain(
    'each one sees only its own file: neither the other applications nor the other agencies',
  )
  expect(anglais).toContain(
    'Neither this link nor this answer outlives the file, even when a signed deed is kept longer',
  )
})

test('la politique decrit le lien envoye au bailleur : ce qu il lit, ce qui est garde de lui, et les durees', () => {
  // L'accord du bailleur par lien (migration 0117) n'a pas d'interrupteur : la
  // politique le decrit sans condition, signature ouverte ou non.
  poser({ ...COMPLET, SIGNATURE_PARCOURS_ENABLED: '' })
  const page = rendre(PageConfidentialite)
  // Ce que le bailleur lit, et ce qu'il ne lit pas.
  expect(page).toContain(
    'L’agence peut envoyer au bailleur du logement un lien vers la synthèse d’un dossier complet',
  )
  expect(page).toContain(
    'le nom du locataire et celui du garant, le loyer, l’étendue de l’engagement du garant, sa solvabilité sous la forme d’un ratio rapporté au loyer',
  )
  expect(page).toContain('Elle ne contient aucun justificatif ni aucun montant de revenu')
  // Le geste, et sa trace que le garant lit.
  expect(page).toContain(
    'Le bailleur ne la lit qu’après l’avoir demandée sur la page de son lien, et chaque affichage est inscrit au journal du dossier, que le garant peut lire',
  )
  // Ce qui est garde du bailleur : pas son adresse.
  expect(page).toContain(
    'Bailleur : l’adresse e-mail que l’agence indique pour lui écrire, la date de chaque affichage de la synthèse et sa réponse',
  )
  expect(page).toContain(
    'Cloison ne conserve pas son adresse : elle n’est gardée que chiffrée, le temps que le courriel parte',
  )
  expect(page).toContain('une forme masquée, sa première lettre et son domaine')
  expect(page).toContain('Cloison garde la synthèse telle que le bailleur l’a acceptée')
  expect(page).toContain(
    'Cette réponse est donnée depuis un lien envoyé à une adresse : ce n’est pas une signature',
  )
  // La base legale, pour le dossier presente et pour le bailleur lui-meme.
  expect(page).toContain(
    'Présenter au bailleur la synthèse d’un dossier et recueillir sa réponse : intérêt légitime de l’agence, qui loue pour son compte, et du bailleur, avec qui le bail se conclut et envers qui le garant s’engage',
  )
  expect(page).toContain('La synthèse se limite à ce qu’il faut pour cette décision')
  // Qui voit quoi : le lien ne passe pas par l'agence, la reponse ne va qu'a elle.
  expect(page).toContain(
    'ne voit que la synthèse du dossier : ni les pièces, ni le revenu du garant, ni le journal',
  )
  expect(page).toContain('l’agence ne le détient pas, et elle peut le retirer')
  expect(page).toContain(
    'La réponse du bailleur n’est transmise qu’à l’agence : ni le locataire ni le garant ne la voient ici',
  )
  expect(page).toContain(
    'Le garant lit dans son historique qu’un lien a été envoyé au bailleur, et quand la synthèse a été affichée',
  )
  // Les durees, celles de la base : sept jours, trente minutes, et rien apres le dossier.
  expect(page).toContain(
    'Un lien envoyé au bailleur vaut sept jours au plus, dans la limite de la durée du dossier, et l’agence peut le retirer avant',
  )
  expect(page).toContain('La synthèse reste affichée trente minutes après chaque demande')
  expect(page).toContain(
    'Le lien, le décompte de ses affichages et la réponse du bailleur sont conservés avec le dossier et effacés avec lui, même quand un acte signé est conservé plus longtemps',
  )
  expect(page).toContain(
    'Ils sont effacés aussi quand le dossier est confié à une autre agence : seules restent alors, dans l’historique du dossier, la mention de l’envoi et celle de chaque affichage',
  )
  // Le cookie du lien est annonce avec les autres, et sa duree avec les leurs.
  expect(page).toContain('celui qui porte le lien envoyé à un bailleur')
  expect(page).toContain(
    'Les cookies d’accès au dossier, à l’acte signé et au lien d’un bailleur durent sept jours au plus',
  )

  const anglais = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(anglais).toContain(
    'The agency can send the landlord of the property a link to the summary of a complete file',
  )
  expect(anglais).toContain('It contains no supporting document and no income amount')
  expect(anglais).toContain(
    'each display is recorded in the file log, which the guarantor can read',
  )
  expect(anglais).toContain(
    'Cloison does not keep their address: it is only held encrypted, for as long as it takes the email to leave',
  )
  expect(anglais).toContain(
    'This answer is given from a link sent to an address: it is not a signature',
  )
  expect(anglais).toContain('with whom the lease is concluded and to whom the guarantor commits')
  expect(anglais).toContain('the agency does not hold it, and it can withdraw it')
  expect(anglais).toContain(
    'The landlord’s answer is passed on to the agency only: neither the tenant nor the guarantor sees it here',
  )
  expect(anglais).toContain('A link sent to the landlord is valid for seven days at most')
  expect(anglais).toContain('The summary stays displayed for thirty minutes after each request')
  expect(anglais).toContain(
    'are kept with the file and erased with it, even when a signed deed is kept longer',
  )
  expect(anglais).toContain(
    'They are also erased when the file is handed to another agency: only the record that a link was sent, and of each display, then remains in the file history',
  )
  expect(anglais).toContain('the one that carries the link sent to a landlord')
  expect(anglais).toContain(
    'The access cookies for the file, for the signed deed and for a landlord’s link last seven days at most',
  )

  // Ce que la politique promet, la migration le fait.
  const migration = readFileSync('supabase/migrations/0117_accord_bailleur.sql', 'utf8')
  // Aucun role ne lit la table des liens : la reponse ne se lit que par l'agence, dans sa fiche.
  expect(migration).toContain(
    'alter table public.accords_bailleur enable row level security;\nrevoke all on public.accords_bailleur\n  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,\n       archive_signature, porteur_acte;',
  )
  expect(migration).not.toMatch(
    /grant\s+(select|insert|update|delete|all)[^;]*public\.accords_bailleur\b/,
  )
  expect(migration).not.toMatch(/create policy[^;]*accords_bailleur/)
  // Sept jours bornes par le dossier, trente minutes d'affichage.
  expect(migration).toContain("least(clock_timestamp() + interval '7 days', d.expire_le))")
  expect(migration).toContain("consultable_jusqu_au = clock_timestamp() + interval '30 minutes',")
  // Le lien et la reponse partent avec le dossier, avec le coffre d'un dossier
  // signe, et quand le dossier change d'agence.
  expect(migration).toContain(
    'dossier_id uuid not null references public.dossiers (id) on delete cascade,',
  )
  expect(migration).toContain(
    'create trigger accords_bailleur_nettoyes after update on public.dossiers\n  for each row when (old.agence_id is distinct from new.agence_id\n                     or (old.coffre_purge_le is null and new.coffre_purge_le is not null))\n  execute function public.nettoyer_accords_bailleur();',
  )
  expect(migration).toContain('delete from public.accords_bailleur where dossier_id = new.id;')
  // L'historique, lui, ne perd rien au changement d'agence : aucune ligne du
  // journal n'est retiree par cette migration.
  expect(migration).not.toMatch(/delete\s+from\s+public\.journal_acces/)
})

test('les conditions disent qu un paiement vaut pour toute la recherche, comme la base le decide', () => {
  poser(COMPLET)
  const html = rendre(PageConditions)
  expect(html).toContain(
    'Ce paiement vaut pour toute votre recherche : les candidatures que vous ouvrez ensuite depuis votre dossier, pour une autre agence ou un autre logement, ne vous coûtent rien de plus',
  )
  expect(html).toContain(
    'Chaque candidature reste un dossier à part, valable trois mois à compter de sa propre ouverture',
  )
  const anglais = rendre(() => PageConditionsLangue({ langue: 'en' }))
  expect(anglais).toContain(
    'This payment covers your whole search: the applications you then open from your file, for another agency or another home, cost you nothing more',
  )
  expect(anglais).toContain(
    'Each application remains a separate file, valid for three months from the day it is opened',
  )
  // La regle tient dans la base : une candidature d'une recherche reglee n'est plus a regler.
  const migration = readFileSync('supabase/migrations/0115_candidater_ailleurs.sql', 'utf8')
  expect(migration).toContain('create trigger paiement_vaut_pour_la_recherche')
  expect(migration).toMatch(
    /create or replace function public\.dossier_a_regler\(le_dossier uuid\)[\s\S]*?s\.reglee_le is not null/,
  )
  // Le texte accepte au paiement a change : sa version aussi.
  expect(versionConditions).toBe('conditions-2026-12-23')
})

test('les conditions annoncent la retractation au prorata, le tarif agence et le mediateur', () => {
  poser(COMPLET)
  const html = rendre(PageConditions)
  expect(html).toContain('Chaque acte signé et archivé coûte')
  expect(html).toContain('29')
  expect(html).toContain('quatorze jours')
  expect(html).toContain('déduction faite de la part')
  expect(html).toContain('Mediateur Fixture')
  expect(html).toContain('href="https://mediateur.example.fr/"')
})

test('les conditions de la facturation mensuelle sont permanentes, avec les delais de la base', () => {
  // Des conditions de reglement ne dependent pas d'un drapeau : la version que
  // le locataire accepte au paiement designe un seul texte, ouvert ou ferme.
  const rendus = [
    { FACTURATION_MENSUELLE_ENABLED: '', FACTURATION_MENSUELLE_DEPUIS: '' },
    { FACTURATION_MENSUELLE_ENABLED: 'true', FACTURATION_MENSUELLE_DEPUIS: '2027-01' },
  ].map((drapeau) => {
    poser({ ...COMPLET, ...drapeau })
    return [rendre(PageConditions), rendre(() => PageConditionsLangue({ langue: 'en' }))]
  })
  expect(rendus[0]).toEqual(rendus[1])
  const [conditions, anglais] = rendus[0] as [string, string]
  // Quand la facture sort, comment elle se regle, et ce que le mandat change.
  expect(conditions).toContain(
    'Lorsque la facturation mensuelle est en service, les actes signés au cours d’un mois sont regroupés sur une facture émise au début du mois suivant, payable dans les trente jours de son émission, par prélèvement SEPA ou par carte',
  )
  expect(conditions).toContain('Un acte déjà réglé par carte y figure comme réglé')
  expect(conditions).toContain('au plus tôt cinq jours après son émission')
  expect(conditions).toContain('au moins deux jours avant de la présenter')
  expect(conditions).toContain('L’agence peut retirer son mandat à tout moment depuis son espace')
  // Les penalites de retard figurent aux conditions comme sur la facture.
  expect(conditions).toContain(
    'au taux directeur de la Banque centrale européenne majoré de dix points',
  )
  expect(conditions).toContain('une indemnité forfaitaire de 40 € pour frais de recouvrement')
  expect(conditions).toContain('Aucun escompte n’est accordé pour un paiement anticipé')
  // Elles suivent le tarif de l'agence, dans sa section.
  expect(conditions.indexOf('regroupés sur une facture')).toBeGreaterThan(
    conditions.indexOf('Chaque acte signé et archivé coûte'),
  )
  expect(conditions.indexOf('regroupés sur une facture')).toBeLessThan(
    conditions.indexOf('Le service peut être interrompu pour maintenance'),
  )
  expect(anglais).toContain(
    'When monthly invoicing is in service, the deeds signed during a month are grouped on one invoice issued at the start of the following month, payable within thirty days of its issue',
  )
  expect(anglais).toContain('no earlier than five days after its issue')
  expect(anglais).toContain('at least two days before submitting it')
  expect(anglais).toContain('the European Central Bank’s key rate plus ten points')
  expect(anglais).toContain('a fixed indemnity of €40 for recovery costs')

  // Les delais annonces sont ceux que la base applique, et les penalites celles de la facture.
  const migration = readFileSync('supabase/migrations/0116_facturation_mensuelle.sql', 'utf8')
  expect(migration).toContain('delai_prelevement constant integer := 5;')
  expect(migration).toContain('delai_echeance constant integer := 30;')
  expect(migration).toContain("x.annonce_le <= clock_timestamp() - interval '2 days'")
  const facture = readFileSync('lib/paiement/modele-facture.ts', 'utf8')
  expect(facture).toContain(
    'pénalités au taux directeur de la Banque centrale européenne majoré de dix points, exigibles sans rappel, et indemnité forfaitaire pour frais de recouvrement de 40 €',
  )
  expect(facture).toContain('Pas d’escompte pour paiement anticipé.')
  // Le texte accepte au paiement change avec cette version, deja portee par la meme livraison.
  expect(versionConditions).toBe('conditions-2026-12-23')
})

test('la politique annonce la facturation mensuelle des agences quand elle est ouverte, pas avant', () => {
  // La politique decrit ce qui tourne : drapeau ferme, ou premier mois
  // illisible, elle ne parle ni de coordonnees de facturation ni de mandat.
  for (const ferme of [
    { FACTURATION_MENSUELLE_ENABLED: '', FACTURATION_MENSUELLE_DEPUIS: '2027-01' },
    { FACTURATION_MENSUELLE_ENABLED: 'true', FACTURATION_MENSUELLE_DEPUIS: '' },
    { FACTURATION_MENSUELLE_ENABLED: 'true', FACTURATION_MENSUELLE_DEPUIS: '2027-13' },
  ]) {
    poser({ ...COMPLET, ...ferme })
    const page = rendre(PageConfidentialite)
    expect(page).not.toContain('prélèvement SEPA')
    expect(page).not.toContain('coordonnées de facturation')
    expect(rendre(() => PageConfidentialiteEn({ langue: 'en' }))).not.toContain('direct debit')
  }

  poser({ FACTURATION_MENSUELLE_ENABLED: 'true', FACTURATION_MENSUELLE_DEPUIS: '2027-01' })
  const politique = rendre(PageConfidentialite)
  // Ce qui est garde, ce que la facture dit d'un acte, a qui elle est annoncee, et dix ans.
  expect(politique).toContain(
    'Cloison enregistre les coordonnées de facturation de l’agence (raison sociale, adresse, numéro de TVA)',
  )
  expect(politique).toContain('sans nommer le locataire ni le garant')
  expect(politique).toContain('quels que soient leurs réglages de notification')
  expect(politique).toContain('la facture elle-même se télécharge depuis l’espace de l’agence')
  expect(politique).toContain('conservés dix ans')
  // Ce que Stripe recoit du mandat, et ce que Cloison en garde.
  expect(politique).toContain(
    'qui reçoit l’IBAN de l’agence, le nom du titulaire du compte et l’adresse e-mail de l’administrateur qui signe',
  )
  expect(politique).toContain(
    'Cloison ne reçoit jamais l’IBAN : il n’en garde que les quatre derniers caractères, le pays du compte, la référence du mandat et sa date',
  )
  expect(politique).toContain('Cloison demande à Stripe de détacher le compte correspondant')
  const policy = rendre(() => PageConfidentialiteEn({ langue: 'en' }))
  expect(policy).toContain('without naming the tenant or the guarantor')
  expect(policy).toContain(
    'Cloison never receives the IBAN: it only keeps its last four characters',
  )
  expect(policy).toContain('kept for ten years')
  expect(policy).toContain('the invoice itself is downloaded from the agency’s space')
})

test('la politique dit la duree des sauvegardes, ou se tait et reste incomplete', () => {
  poser({ ...COMPLET, SAUVEGARDE_RETENTION_JOURS: '' })
  const muette = rendre(PageConfidentialite)
  expect(muette).toContain('data-editeur-incomplet')
  // Aucune duree par defaut : rien n'est affirme sans valeur declaree.
  expect(muette).not.toContain('sauvegardes techniques')
  expect(rendre(() => PageConfidentialiteEn({ langue: 'en' }))).not.toContain('Technical backups')
  for (const invalide of ['0', '400', '7j']) {
    poser({ SAUVEGARDE_RETENTION_JOURS: invalide })
    expect(retentionSauvegardes()).toBeNull()
  }

  poser({ ...COMPLET, SAUVEGARDE_RETENTION_JOURS: '7' })
  const html = rendre(PageConfidentialite)
  expect(html).not.toContain('data-editeur-incomplet')
  expect(html).toContain('conservées 7 jours au plus')
})

test('la politique cite l hebergeur du moteur documentaire seulement s il est branche', () => {
  poser({ ...COMPLET, DOCUMENTAIRE_DISTANT_URL: '', DOCUMENTAIRE_DISTANT_HEBERGEUR: 'Scaleway' })
  const local = rendre(PageConfidentialite)
  expect(local).not.toContain('serveur dédié')
  expect(local).not.toContain('Scaleway')
  expect(local).not.toContain('data-editeur-incomplet')

  poser({ DOCUMENTAIRE_DISTANT_URL: 'https://documentaire.example.fr' })
  const nomme = rendre(PageConfidentialite)
  expect(nomme).toContain('serveur dédié à ce seul traitement, hébergé par Scaleway.')
  expect(nomme).not.toContain('data-editeur-incomplet')
  expect(rendre(() => PageConfidentialiteEn({ langue: 'en' }))).toContain('hosted by Scaleway.')

  // Branche sans hebergeur declare : la page le dit sans nom et reste a completer.
  poser({ DOCUMENTAIRE_DISTANT_HEBERGEUR: '' })
  const anonyme = rendre(PageConfidentialite)
  expect(anonyme).toContain('chez un hébergeur distinct de ceux cités plus haut')
  expect(anonyme).toContain('data-editeur-incomplet')
})

test('le prix porte la mention fiscale de l editeur', () => {
  poser({ ...COMPLET, EDITEUR_TVA: '' })
  expect(rendre(PageConditions)).toContain('article 293 B du CGI')
  poser({ EDITEUR_TVA: 'FR12345678901' })
  const html = rendre(PageConditions)
  expect(html).toContain('toutes taxes comprises')
  expect(html).not.toContain('293 B')
})

test('sans variable posee, les pages nomment la societe qui exploite la marque', () => {
  poser({ MEDIATEUR_NOM: '', MEDIATEUR_SITE: '', SAUVEGARDE_RETENTION_JOURS: '', EDITEUR_TVA: '' })
  const mentions = rendre(PageMentionsLegales)
  // Cloison est une marque : l'editeur nomme est la societe immatriculee qui l'exploite.
  for (const attendu of [
    'LM Services',
    'SASU, société par actions simplifiée unipersonnelle',
    '1 000 €',
    '994 493 435',
    '994 493 435 R.C.S. Paris',
    '231 rue Saint-Honoré, 75001 Paris',
    'contact@cloison.immo',
  ])
    expect(mentions).toContain(attendu)
  expect(mentions).not.toContain('En cours d’immatriculation')
  expect(mentions).not.toContain('À compléter')
  expect(mentions).not.toContain('data-editeur-incomplet')

  const confidentialite = rendre(PageConfidentialite)
  expect(confidentialite).toContain(
    'Le responsable du traitement est LM Services, éditeur de Cloison',
  )
  expect(confidentialite).not.toContain('jours au plus, puis écrasées')
  expect(confidentialite).toContain('Cookies et courriels')
  expect(confidentialite).not.toContain('À compléter')

  const conditions = rendre(PageConditions)
  expect(conditions).toContain('article L. 612-1 du code de la consommation')
  expect(conditions).toContain('article 293 B du CGI')
})

test('la declaration d accessibilite dit ce qui est controle, sa limite et un contact', () => {
  poser(COMPLET)
  const html = rendre(PageAccessibilite)
  expect(html).not.toContain('data-editeur-incomplet')
  for (const attendu of [
    'axe-core',
    'WCAG 2.2',
    'niveaux A et AA',
    'n’affirme donc pas une conformité totale',
    'Déclaration établie le 9 décembre 2026.',
    'href="mailto:contact@cloison.immo"',
  ])
    expect(html).toContain(attendu)
  // La date est celle de la declaration, pas celle des autres textes juridiques.
  expect(html).not.toContain('Dernière mise à jour')

  const anglais = rendre(PageAccessibiliteEn)
  for (const attendu of ['axe-core', 'WCAG 2.2', 'does not claim full conformance', 'mailto:'])
    expect(anglais).toContain(attendu)
})

test('le pied de page et le plan du site menent a la declaration dans les deux langues', () => {
  expect(footerLinks.some((l) => l.href === '/accessibilite')).toBe(true)
  expect(footerLinksEn.some((l) => l.href === '/accessibilite')).toBe(true)
  expect(juridique.liens.accessibilite.href).toBe('/accessibilite')
  expect(lien('en', '/accessibilite')).toBe('/en/accessibilite')
  const adresses = sitemap().map((e) => e.url)
  expect(adresses.some((u) => u.endsWith('/accessibilite'))).toBe(true)
  expect(adresses.some((u) => u.endsWith('/en/accessibilite'))).toBe(true)
})
