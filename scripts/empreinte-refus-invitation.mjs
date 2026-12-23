#!/usr/bin/env node
// Inscrire a la main le refus d'une adresse qui ne veut plus d'invitation
// (migration 0114, guide d'exploitation « Inviter mon agence »).
//
// Le destinataire d'une invitation refuse d'ordinaire par le lien de son
// courriel. Quand ce lien n'est plus valide, la page lui dit d'ecrire a
// l'adresse de contact : l'exploitant inscrit alors le refus lui-meme. Ce
// script calcule l'empreinte que la base attend, sans cle, sans reseau et sans
// rien ecrire, puis affiche la ligne SQL a executer en proprietaire.
//
// L'adresse se lit sur l'entree standard, pas en argument : elle ne reste ni
// dans l'historique du terminal ni dans la liste des processus.
//
//   printf '%s' 'agence@exemple.fr' | node scripts/empreinte-refus-invitation.mjs
import { scryptSync } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Les constantes de `lib/invitations/empreintes.ts`, fixees pour toujours : un
// essai compare les deux calculs.
const SEL = 'cloison:invitation-opposition:v1'
const COUT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const FORME = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/

/** L'empreinte de refus d'une adresse : soixante-quatre chiffres hexadecimaux. */
export function empreinteRefus(adresse) {
  const normalisee = typeof adresse === 'string' ? adresse.trim().toLowerCase() : ''
  if (normalisee.length > 180 || !FORME.test(normalisee))
    throw new Error('Adresse e-mail attendue.')
  return scryptSync(normalisee, SEL, 32, COUT).toString('hex')
}

/** La ligne a executer dans l'editeur SQL, en proprietaire. Elle ne porte pas l'adresse. */
export function requeteRefus(adresse) {
  return `insert into public.oppositions_invitation(empreinte) values ('${empreinteRefus(adresse)}') on conflict (empreinte) do nothing;`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let saisie = ''
  process.stdin.setEncoding('utf8')
  for await (const morceau of process.stdin) {
    saisie += morceau
    if (saisie.length > 1024) break
  }
  try {
    console.log(requeteRefus(saisie))
  } catch {
    console.error('Adresse e-mail attendue sur l’entree standard.')
    process.exitCode = 1
  }
}
