import type { Textes } from '@/lib/i18n'
import type { candidatureComplete as Fr } from '../candidature-complete'

/**
 * La candidature complete, en anglais. DossierFacile et Visale gardent leur
 * nom : ce sont des services francais, et leurs pages sont en francais.
 */
export const candidatureComplete: Textes<typeof Fr> = {
  nouvelOnglet: 'new tab',
  locataire: {
    dossierfacile: {
      titre: 'Your tenant file',
      sommaire: 'Tenant file',
      aide: 'If you have a DossierFacile, the French State’s free service for putting a rental file together, paste its sharing link here: your agency finds it next to your guarantor’s file.',
      garde:
        'Cloison receives none of your documents. It only keeps this link, encrypted, never opens it itself, and erases it when your file ends.',
      champ: 'Your DossierFacile sharing link',
      exemple: 'https://locataire.dossierfacile.logement.gouv.fr/file/…',
      champAide:
        'You copy it from your DossierFacile space, where you share your file. Both forms work: the full file, or its summary without the documents.',
      bouton: 'Share this link',
      remplacer: 'Replace this link',
      boutonRemplacer: 'Replace',
      envoi: 'Saving…',
      succes: 'Your link is shared with your agency.',
      partage: {
        complet: (date) => `You shared your full file on ${date}.`,
        synthese: (date) => `You shared the summary of your file on ${date}.`,
      },
      ouvertures: {
        aucune: 'Your agency has not opened it yet.',
        une: (date) => `Your agency opened it once, on ${date}.`,
        plusieurs: (nombre, date) =>
          `Your agency opened it ${nombre} times, most recently on ${date}.`,
      },
      retirer: 'Remove this link',
      retrait: 'Removing…',
      retire: 'Your link has been removed. Your agency can no longer open it from Cloison.',
      retraitAide:
        'Removing the link here stops your agency from opening it from Cloison, but does not deactivate it: a DossierFacile link is managed at DossierFacile.',
      ferme: 'This file can no longer take a new link.',
      creer: {
        libelle: 'Create or find my DossierFacile',
        href: 'https://www.dossierfacile.logement.gouv.fr/',
      },
      erreurs: {
        lien: 'This is not a DossierFacile sharing link. It starts with https://locataire.dossierfacile.logement.gouv.fr/file/ or with https://locataire.dossierfacile.logement.gouv.fr/public-file/.',
        refus: 'This file cannot take a link for now.',
        retrait: 'The removal did not go through. Try again in a moment.',
        expire: 'Your access to this file has expired. Ask for a new Cloison link.',
      },
    },
    garantie: {
      ouvrir: 'Is your guarantee from an organisation, not a person?',
      aide: 'If an organisation stands as your guarantor, Visale for example, say so here instead of naming a guarantor. Your agency sees it in its tracking, and your file appears among the applications for the property.',
      limite:
        'This is a declaration, not a check: Cloison does not verify this guarantee and prepares no deed for it. Your agency will ask you for its proof.',
      legende: 'The organisation',
      organismes: {
        visale: 'Visale (Action Logement)',
        autre: 'Another organisation',
      },
      nom: 'The organisation’s name',
      nomAide: 'As it appears on the proof of your guarantee.',
      bouton: 'Declare this guarantee',
      envoi: 'Saving…',
      succes: 'Your guarantee is declared. Your agency sees it in its tracking.',
      declaree: {
        visale: (date) => `You declared a Visale guarantee on ${date}.`,
        autre: (nom, date) => `You declared a guarantee from ${nom} on ${date}.`,
      },
      suite:
        'Your agency sees this declaration and will ask you for the proof of your guarantee. Cloison does not receive it and does not verify it.',
      visale: {
        texte: 'For Visale, that proof is the visa you download from your space on visale.fr.',
        libelle: 'The Visale procedure on service-public.gouv.fr (in French)',
        href: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
      },
      retirer: 'Remove this declaration',
      retrait: 'Removing…',
      retire: 'Your declaration has been removed. You can name a guarantor.',
      retraitAide:
        'Is a person standing as guarantor after all? Remove this declaration first, then name them here.',
      erreurs: {
        organisme: 'Choose Visale or another organisation.',
        nom: 'Enter the organisation’s name, in 2 to 60 characters, without special symbols.',
        refus:
          'This file cannot take a declaration: it already has a guarantor, or it is past this step.',
        retrait: 'The removal did not go through. Try again in a moment.',
        expire: 'Your access to this file has expired. Ask for a new Cloison link.',
      },
    },
  },
  agence: {
    titre: 'Tenant’s application',
    sommaire: 'Application',
    garantie: {
      titre: 'Declared guarantee',
      declaree: {
        visale: (date) => `The tenant declared a Visale guarantee on ${date}.`,
        autre: (nom, date) => `The tenant declared a guarantee from ${nom} on ${date}.`,
      },
      limite:
        'This is the tenant’s declaration. Cloison does not verify it, receives neither documents nor a commitment for it, and prepares no deed: ask the tenant for its proof.',
      visale: {
        texte:
          'For Visale, according to service-public.gouv.fr, the tenant hands their visa to the landlord, who enters its number in their space on visale.fr and validates the proposed guarantee deed before the lease is signed.',
        libelle: 'The Visale procedure on service-public.gouv.fr (in French)',
        href: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
      },
      suite:
        'If the tenant later names a guarantor, this declaration is erased and the usual journey resumes. Otherwise this file stays open until its deadline: you can close it once the property is allocated.',
      carte: {
        visale: 'Declared guarantee: Visale',
        autre: (nom) => `Declared guarantee: ${nom}`,
        solvabilite: 'No ratio: Cloison computes nothing for a declared guarantee.',
      },
    },
    dossierfacile: {
      titre: 'Tenant’s file',
      partage: {
        complet: (date) => `The tenant shared their full DossierFacile on ${date}.`,
        synthese: (date) => `The tenant shared the summary of their DossierFacile on ${date}.`,
      },
      aide: 'The link opens at DossierFacile, in a new tab. Cloison receives none of the tenant’s documents. Each opening is counted, and the tenant sees that count. If DossierFacile says the link is no longer valid, ask the tenant to share a new one.',
      ouvrir: 'Open the DossierFacile',
      ouvertures: {
        aucune: 'Not opened by your agency yet.',
        une: (date) => `Opened once by your agency, on ${date}.`,
        plusieurs: (nombre, date) =>
          `Opened ${nombre} times by your agency, most recently on ${date}.`,
      },
      indisponible:
        'This link could not be opened. The tenant may have removed or replaced it: reload the page, then try again.',
    },
    logement: {
      garantie: 'Guarantee',
      dossierLocataire: 'Tenant’s file',
      garant: 'Guarantor',
      garantADesigner: 'Guarantor to name',
      declaree: {
        visale: 'Visale, declared',
        autre: (nom) => `${nom}, declared`,
      },
      partage: {
        complet: 'DossierFacile shared',
        synthese: 'DossierFacile summary shared',
      },
      aucun: 'None',
      sansRatio: 'No ratio',
      note: 'A guarantee declared by the tenant is not verified by Cloison and leads to no deed.',
    },
    tableau: {
      signal: (nombre) =>
        nombre > 1
          ? `${nombre} tenants have declared a guarantee from an organisation instead of a guarantor.`
          : 'One tenant has declared a guarantee from an organisation instead of a guarantor.',
      lien: (nombre) => (nombre > 1 ? 'See these files' : 'See this file'),
      filtre: 'Only open files where the tenant has declared a guarantee from an organisation',
      sansRatio: 'no ratio',
    },
  },
}
