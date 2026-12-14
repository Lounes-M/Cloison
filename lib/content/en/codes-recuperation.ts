import type { Textes } from '@/lib/i18n'
import type { codesRecuperation as Fr } from '../codes-recuperation'

export const codesRecuperation: Textes<typeof Fr> = {
  titre: 'Recovery codes',
  aide: 'Ten single-use codes, to prepare before you lose your phone. Together with the sign-in link received by email, a code lets you remove your lost apps and set up a new one, without waiting for an administrator.',
  aucun: 'No set of codes has been prepared.',
  restant: (n) =>
    n === 0
      ? 'All your codes have been used. Prepare a new set.'
      : `${n} code${n > 1 ? 's' : ''} still available.`,
  creer: 'Create my recovery codes',
  remplacer: 'Replace my recovery codes',
  confirmer: 'I confirm the replacement: my previous codes will stop working.',
  accordRequis: 'Tick the confirmation to replace your current codes.',
  attente: 'Preparing…',
  liste: 'Your single-use codes',
  conserver:
    'These codes will never be shown again. Store them now, away from your phone: a password manager or a sheet of paper kept safe. Do not send them to anyone, not even support.',
  telecharger: 'Download my codes',
  fichier: 'cloison-recovery-codes.txt',
  enteteFichier:
    'Cloison: single-use recovery codes. Keep them away from your phone. Do not share them with anyone.',
  masquer: 'I have stored my codes, hide them',
  masques: 'Codes hidden. Refresh the page to see how many you have left.',
  erreur:
    'Operation not possible. Refresh the page and try again. Your current codes remain valid.',
  indisponible: 'Recovery codes are unavailable for now.',
  connexion: {
    titre: 'Lost your phone? Use a recovery code',
    aide: 'The code removes your authenticator apps and signs out your other devices. You will then set up a new app before reaching your space.',
    code: 'Recovery code',
    aideCode: 'Sixteen characters, with or without dashes.',
    valider: 'Use this code',
    attente: 'Checking…',
    accepte:
      'Code accepted. Your previous apps have been removed: set up a new app now to reach your space, then replace your codes from the settings.',
  },
  invalide: 'Code not recognised or already used. Check it and try again.',
  limite: 'Too many attempts. Wait fifteen minutes before trying again.',
}
