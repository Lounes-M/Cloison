'use client'
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react'

import { useLangue } from '@/components/langue/LangueContexte'
import { indicesBulletin as indicesEn } from '@/lib/content/en/indices-bulletin'
import { indicesBulletin as indicesFr } from '@/lib/content/indices-bulletin'
import { choisir as choisirTexte, locale } from '@/lib/i18n'
import { controleEmployeur, indicePdf } from '@/lib/indices/resultat'
import { cleSiretValide, siretSaisi } from '@/lib/indices/siret'

/**
 * Les deux indices qu'une agence peut demander sur un bulletin de paie :
 * l'employeur a l'annuaire public, et les proprietes du fichier.
 *
 * Rien ne part sans un geste de l'agent, et rien ne reste : un resultat
 * s'efface quand le panneau se referme ou que l'onglet passe a l'arriere-plan.
 */
export function IndicesBulletin(props: {
  pieceId: string
  /** Vrai quand la piece est un PDF : une image n'a pas de proprietes a lire. */
  pdf: boolean
  employeur: boolean
  proprietes: boolean
}) {
  // Une autre piece ne reutilise ni saisie, ni requete, ni resultat.
  return <Indices key={props.pieceId} {...props} />
}

function Indices({
  pieceId,
  pdf,
  employeur,
  proprietes,
}: {
  pieceId: string
  pdf: boolean
  employeur: boolean
  proprietes: boolean
}) {
  const texte = choisirTexte(useLangue(), indicesFr, indicesEn)
  // Refermer le panneau repart de zero : saisie, demande en cours et resultat.
  const [ouverture, rouvrir] = useState(0)

  return (
    <details
      className="outlined bg-cream w-full rounded-xl p-4"
      onToggle={(e) => {
        if (!e.currentTarget.open) rouvrir((n) => n + 1)
      }}
    >
      <summary className="cursor-pointer font-bold">{texte.titre}</summary>
      <p className="mt-3 text-sm">{texte.aide}</p>
      {employeur ? <Employeur key={`employeur-${ouverture}`} pieceId={pieceId} /> : null}
      {proprietes ? (
        <section className="border-ink/15 mt-4 border-t pt-4">
          <h3 className="font-bold">{texte.proprietes.titre}</h3>
          {pdf ? (
            <Proprietes key={`proprietes-${ouverture}`} pieceId={pieceId} />
          ) : (
            <p className="mt-2 text-sm">{texte.proprietes.image}</p>
          )}
        </section>
      ) : null}
    </details>
  )
}

/** Corps borne aussi dans le navigateur, puis relu par le meme schema que le serveur. */
async function lireReponse<T>(reponse: Response, relire: (valeur: unknown) => T): Promise<T> {
  if (!reponse.ok || reponse.redirected) throw new Error('Indice indisponible')
  const texte = await reponse.text()
  if (texte.length > 4096) throw new Error('Indice indisponible')
  return relire(JSON.parse(texte))
}

/** Une demande a la fois, annulee et effacee des que l'agent ne regarde plus. */
function useDemande<T>(relire: (valeur: unknown) => T, delai: number) {
  const [attente, patienter] = useState(false)
  const [erreur, echouer] = useState(false)
  const [resultat, afficher] = useState<T | null>(null)
  const requete = useRef<AbortController | null>(null)

  function effacer() {
    requete.current?.abort()
    requete.current = null
    patienter(false)
    afficher(null)
    echouer(false)
  }
  useEffect(() => {
    const masquer = () => {
      if (document.hidden) effacer()
    }
    document.addEventListener('visibilitychange', masquer)
    window.addEventListener('pagehide', effacer)
    return () => {
      effacer()
      document.removeEventListener('visibilitychange', masquer)
      window.removeEventListener('pagehide', effacer)
    }
  }, [])

  async function demander(adresse: string, corps?: string) {
    if (requete.current) return
    const controleur = new AbortController()
    requete.current = controleur
    patienter(true)
    echouer(false)
    afficher(null)
    try {
      const reponse = await fetch(adresse, {
        method: 'POST',
        headers: {
          'X-Cloison-Indice': 'demande-explicite',
          ...(corps === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: corps,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([controleur.signal, AbortSignal.timeout(delai)]),
      })
      const donnees = await lireReponse(reponse, relire)
      if (requete.current === controleur && !controleur.signal.aborted && !document.hidden)
        afficher(donnees)
    } catch {
      if (requete.current === controleur && !controleur.signal.aborted) echouer(true)
    } finally {
      // Une reponse tardive ne doit ni liberer ni modifier une nouvelle demande.
      if (requete.current === controleur) {
        requete.current = null
        patienter(false)
      }
    }
  }

  return { attente, erreur, resultat, effacer, demander }
}

type Ligne = [string, string | null | undefined | false]

function Lignes({ lignes }: { lignes: Ligne[] }) {
  const pleines = lignes.filter((ligne): ligne is [string, string] => !!ligne[1])
  if (pleines.length === 0) return null
  return (
    <dl className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
      {pleines.map(([nom, valeur]) => (
        <div key={nom} className="contents">
          <dt className="font-bold">{nom}</dt>
          <dd>{valeur}</dd>
        </div>
      ))}
    </dl>
  )
}

function Employeur({ pieceId }: { pieceId: string }) {
  const langue = useLangue()
  const tous = choisirTexte(langue, indicesFr, indicesEn)
  const texte = tous.employeur
  const format = useId()
  const faute = useId()
  const [saisie, saisir] = useState('')
  const [defaut, signaler] = useState<'forme' | 'cle' | null>(null)
  const { attente, erreur, resultat, effacer, demander } = useDemande(
    (valeur) => controleEmployeur.parse(valeur),
    20000,
  )

  function controler(e: SyntheticEvent) {
    e.preventDefault()
    // La forme et la cle se verifient ici d'abord : une faute de frappe ne
    // doit couter ni demande, ni ligne au journal du garant.
    const siret = siretSaisi(saisie)
    if (!siret) return signaler('forme')
    if (!cleSiretValide(siret)) return signaler('cle')
    signaler(null)
    void demander(`/espace/pieces/${pieceId}/employeur`, JSON.stringify({ siret }))
  }

  const jour = (valeur: string) =>
    new Date(`${valeur}T00:00:00Z`).toLocaleDateString(locale(langue), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  const trouve = resultat?.etat === 'trouve' ? resultat : null
  const lieu = trouve?.etablissement
  const lignes: Ligne[] = trouve
    ? [
        [texte.denomination, trouve.denomination],
        [
          texte.etat,
          // Une date de cessation l'emporte sur un etat que l'annuaire tairait.
          trouve.enActivite === true
            ? texte.enActivite
            : trouve.cesseeLe
              ? texte.cesseeLe(jour(trouve.cesseeLe))
              : trouve.enActivite === false && texte.cessee,
        ],
        [texte.creeeLe, trouve.creeeLe && jour(trouve.creeeLe)],
        [texte.activite, trouve.activite],
        ...(lieu
          ? ([
              [
                texte.etablissement,
                lieu.enActivite === true
                  ? texte.etablissementOuvert
                  : lieu.fermeLe
                    ? texte.etablissementFermeLe(jour(lieu.fermeLe))
                    : lieu.enActivite === false && texte.etablissementFerme,
              ],
              [texte.etablissementCreeLe, lieu.creeLe && jour(lieu.creeLe)],
              [texte.commune, [lieu.codePostal, lieu.commune].filter(Boolean).join(' ')],
              [texte.siege, lieu.siege ? tous.oui : tous.non],
              [texte.etablissementActivite, lieu.activite],
            ] satisfies Ligne[])
          : []),
      ]
    : []

  return (
    <section className="border-ink/15 mt-4 border-t pt-4">
      <h3 className="font-bold">{texte.titre}</h3>
      <p className="mt-2 text-sm">{texte.aide}</p>
      <form noValidate onSubmit={controler}>
        <label className="mt-3 block text-sm font-bold">
          {texte.champ}
          <input
            type="text"
            inputMode="numeric"
            value={saisie}
            maxLength={24}
            disabled={attente}
            aria-invalid={defaut !== null}
            aria-describedby={defaut ? `${format} ${faute}` : format}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              effacer()
              signaler(null)
              saisir(e.target.value)
            }}
            className="outlined bg-paper mt-1 block w-full rounded-lg px-3 py-2 font-normal"
          />
        </label>
        <p id={format} className="mt-2 text-xs">
          {texte.format}
        </p>
        {defaut ? (
          <p id={faute} role="alert" className="mt-2 text-sm">
            {texte[defaut]}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="submit" disabled={attente} className="btn btn-principal">
            {attente ? texte.attente : texte.lancer}
          </button>
        </div>
      </form>
      <div role="status" aria-live="polite" className="mt-3 text-sm break-words">
        {erreur ? <p>{tous.erreur}</p> : null}
        {resultat?.etat === 'indisponible' ? (
          <>
            <p className="font-bold">{texte.indisponible}</p>
            <p className="mt-1">{texte.indisponibleAide}</p>
          </>
        ) : null}
        {resultat?.etat === 'introuvable' ? (
          <>
            <p className="font-bold">{texte.introuvable}</p>
            <p className="mt-1">{texte.introuvableAide}</p>
          </>
        ) : null}
        {trouve ? (
          <>
            <p className="font-bold">{texte.trouve}</p>
            <Lignes lignes={lignes} />
            {lieu ? null : <p className="mt-2">{texte.sansEtablissement}</p>}
            <p className="mt-3">{texte.comparer}</p>
            <p className="mt-1">{texte.limite}</p>
          </>
        ) : null}
        {resultat ? (
          <>
            <p className="mt-3 text-xs">{tous.temporaire}</p>
            <button type="button" className="mt-2 underline" onClick={effacer}>
              {tous.effacer}
            </button>
          </>
        ) : null}
      </div>
    </section>
  )
}

function Proprietes({ pieceId }: { pieceId: string }) {
  const langue = useLangue()
  const tous = choisirTexte(langue, indicesFr, indicesEn)
  const texte = tous.proprietes
  const { attente, erreur, resultat, effacer, demander } = useDemande(
    (valeur) => indicePdf.parse(valeur),
    65000,
  )

  // Le moteur rend des instants en temps universel : les afficher tels quels
  // evite de preter au fichier un fuseau qu'il n'a pas declare.
  const instant = (valeur: string) =>
    `${new Date(valeur).toLocaleString(locale(langue), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })} (${texte.fuseau})`

  return (
    <>
      <p className="mt-2 text-sm">{texte.aide}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={attente}
          onClick={() => void demander(`/espace/pieces/${pieceId}/proprietes`)}
          className="btn btn-principal"
        >
          {attente ? texte.attente : texte.lancer}
        </button>
      </div>
      <div role="status" aria-live="polite" className="mt-3 text-sm break-words">
        {erreur ? <p>{tous.erreur}</p> : null}
        {resultat?.etat === 'origine' ? (
          <>
            <p className="font-bold">{texte.origine}</p>
            <p className="mt-1">{texte.origineAide}</p>
            <Lignes
              lignes={[
                [texte.reconnu, resultat.reconnu],
                [texte.logiciel, resultat.logiciel],
                [texte.creeLe, instant(resultat.creeLe)],
              ]}
            />
          </>
        ) : null}
        {resultat?.etat === 'non_verifiable' ? (
          <>
            <p className="font-bold">{texte.nonVerifiable}</p>
            <p className="mt-1">{texte.nonVerifiableAide}</p>
            <p className="mt-3 font-bold">{texte.constatsTitre}</p>
            <ul className="mt-1 list-disc pl-5">
              {resultat.constats.map((constat) => (
                <li key={constat}>{texte.constats[constat]}</li>
              ))}
            </ul>
            <Lignes
              lignes={[
                [texte.logiciel, resultat.logiciel],
                [texte.creeLe, resultat.creeLe && instant(resultat.creeLe)],
                [texte.modifieLe, resultat.modifieLe && instant(resultat.modifieLe)],
                [
                  texte.enregistrements,
                  resultat.enregistrements > 0 && String(resultat.enregistrements),
                ],
              ]}
            />
          </>
        ) : null}
        {resultat ? (
          <>
            <p className="mt-3 text-xs">{tous.temporaire}</p>
            <button type="button" className="mt-2 underline" onClick={effacer}>
              {tous.effacer}
            </button>
          </>
        ) : null}
      </div>
    </>
  )
}
