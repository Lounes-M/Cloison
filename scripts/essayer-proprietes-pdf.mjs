// Essaie la lecture des proprietes d'un PDF sur un fichier local, hors application.
//
// Usage : node scripts/essayer-proprietes-pdf.mjs bulletin.pdf [autre.pdf ...]
//
// Sert a regler `LOGICIELS_DE_PAIE_RECONNUS` sur de vrais bulletins de paie :
// pour chaque fichier, le script affiche ce que le fichier declare de lui-meme,
// la reponse que l'agence lirait avec le reglage en place, et la signature a
// ajouter au reglage pour reconnaitre son logiciel.
//
// Le fichier est lu par le meme moteur que l'application (processus local,
// sans conteneur) et par la meme regle. Rien n'est envoye nulle part. La
// sortie ne contient ni page, ni texte, ni titre, ni auteur du document :
// seulement le logiciel, les dates et le nombre d'enregistrements.
//
// Un bon modele est un bulletin tel que le logiciel de paie l'a remis : ni
// imprime en PDF, ni numerise, ni fusionne, ni annote. Le script le dit quand
// un fichier ne peut pas servir de modele.
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'

import { lireProprietesDocumentaires } from '../lib/coffre/reponse-document.ts'
import { jugerProprietes, lireSignatures } from '../lib/indices/proprietes.ts'

const ou = (valeur) => valeur ?? '(rien)'

/** Un cote de signature : ni « ; » ni « | », qui separent les signatures et leurs cotes. */
const cote = (valeur) =>
  (valeur ?? '')
    .replace(/[;|\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const lisible = (indice) =>
  indice.etat === 'origine'
    ? `PDF d'origine (logiciel reconnu : ${indice.reconnu})`
    : `non verifiable (${indice.constats.join(', ')})`

async function essayer(chemin, reglage) {
  console.log(`\n${basename(chemin)}`)
  if (extname(chemin).toLowerCase() !== '.pdf') {
    console.log("  Ce n'est pas un PDF : une image n'a pas de proprietes a lire.")
    return
  }
  const moteur = spawnSync(process.execPath, ['--max-old-space-size=128', 'workers/document.mjs'], {
    env: { LANG: 'C.UTF-8', TZ: 'UTC', NODE_ENV: 'production', DISABLE_SYSTEM_FONTS_LOAD: '1' },
    input: JSON.stringify({
      operation: 'lire_proprietes',
      type: 'application/pdf',
      filigrane: '',
      contenu: (await readFile(chemin)).toString('base64'),
    }),
    maxBuffer: 64 * 1024,
    timeout: 20000,
  })
  let p
  try {
    p = lireProprietesDocumentaires(moteur.stdout)
  } catch {
    console.log('  Document refuse par le moteur : il le serait aussi au depot.')
    return
  }
  console.log(`  Application d'origine (Creator) : ${ou(p.createur)}`)
  console.log(`  Logiciel d'ecriture (Producer)  : ${ou(p.producteur)}`)
  console.log(`  Creation : ${ou(p.creeLe)}    Modification : ${ou(p.modifieLe)}`)
  console.log(
    `  Paquet XMP : outil ${ou(p.xmpOutil)}, logiciel ${ou(p.xmpProducteur)}, creation ${ou(p.xmpCreeLe)}, modification ${ou(p.xmpModifieLe)}`,
  )
  console.log(
    `  Enregistrements : ${p.enregistrements || 'illisible'}    Signature electronique : ${p.signe ? 'oui' : 'non'}`,
  )
  const actuel = jugerProprietes(p, reglage)
  console.log(`  Reponse avec le reglage en place : ${lisible(actuel)}`)
  if (actuel.etat === 'origine') return

  // La signature de ce fichier : ce qu'il declare des deux cotes, la ou le
  // dictionnaire d'informations se tait, ce que dit son paquet XMP.
  const signature = `${cote(p.createur ?? p.xmpOutil)}|${cote(p.producteur ?? p.xmpProducteur)}`
  const { reconnues } = lireSignatures(signature)
  if (reconnues.length !== 1) {
    console.log(
      '  Aucune signature a proposer : le fichier ne declare aucun logiciel, ou sous un nom trop court ou trop long.',
    )
    return
  }
  const avec = jugerProprietes(p, reconnues)
  if (avec.etat !== 'origine') {
    console.log(
      `  Ce fichier ne peut pas servir de modele : meme son logiciel reconnu, il resterait ${lisible(avec)}.`,
    )
    return
  }
  console.log('  Signature a ajouter a LOGICIELS_DE_PAIE_RECONNUS pour reconnaitre ce logiciel :')
  console.log(`    ${signature}`)
  console.log(
    '  Retirez-en les numeros de version : un cote est reconnu quand ses mots figurent, dans cet ordre, dans ce que le fichier declare.',
  )
}

try {
  const chemins = process.argv.slice(2)
  if (chemins.length === 0) throw new Error('Au moins un fichier PDF attendu')
  const { reconnues, ecartees } = lireSignatures(process.env.LOGICIELS_DE_PAIE_RECONNUS)
  console.log(
    `Reglage en place : ${reconnues.length} signature(s) reconnue(s)${reconnues.length ? ' : ' + reconnues.map((s) => `${s.createur}|${s.producteur}`).join(' ; ') : ''}`,
  )
  // Une signature mal formee est ecartee sans bruit par l'application : la dire ici.
  for (const ecartee of ecartees) console.log(`Signature ecartee, mal formee : ${ecartee}`)
  for (const chemin of chemins) await essayer(chemin, reconnues)
} catch (erreur) {
  console.error(`Essai impossible : ${erreur instanceof Error ? erreur.message : 'erreur'}`)
  process.exitCode = 1
}
