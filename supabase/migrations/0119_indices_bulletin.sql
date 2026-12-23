-- Deux indices sur un bulletin de paie, a la demande de l'agence (ADR 0039).
--
-- Le 2D-Doc (0091) ne couvre pas les bulletins de paie. Deux controles sans IA
-- donnent pourtant des indices a l'agent qui examine un dossier :
--
--   - l'employeur : l'agent saisit le numero SIRET qu'il lit sur le bulletin,
--     et Cloison lui montre ce que l'annuaire public des entreprises en dit ;
--   - le fichier : Cloison lit ce que le PDF declare de lui-meme (logiciel,
--     dates, nombre d'enregistrements) et repond « PDF d'origine » ou « non
--     verifiable », jamais « faux ».
--
-- Comme pour le 2D-Doc, tout part d'une demande explicite, piece par piece, et
-- la reservation precede tout le reste : elle verifie l'agence, l'etat du
-- dossier et la nature de la piece, consomme un quota et inscrit la demande au
-- journal que le garant lit. Aucun resultat n'est enregistre : ni le numero
-- saisi, ni la reponse de l'annuaire, ni les proprietes du fichier.

-- ---------------------------------------------------------------------------
-- 1. Le journal : deux actions de plus
-- ---------------------------------------------------------------------------

-- La liste s'etend a partir de la contrainte en place, comme en 0090 et en
-- 0117 : une liste ecrite en dur effacerait ce qu'une migration voisine y a
-- ajoute.
do $$
declare
  definition text;
  valeurs text[];
begin
  select pg_get_constraintdef(c.oid) into definition from pg_catalog.pg_constraint c
   where c.conrelid = 'public.journal_acces'::regclass and c.conname = 'journal_acces_action_check';
  if definition is null then raise exception 'Contrainte du journal introuvable.'; end if;
  select array_agg(m[1]) into valeurs
    from regexp_matches(definition, '''([a-z0-9_]+)''::text', 'g') m;
  if valeurs is null or not ('dossier_consulte' = any(valeurs)) then
    raise exception 'Contrainte du journal illisible.';
  end if;
  if not ('employeur_controle' = any(valeurs)) then
    valeurs := valeurs || array['employeur_controle', 'proprietes_pdf_lues'];
    alter table public.journal_acces drop constraint journal_acces_action_check;
    execute format('alter table public.journal_acces add constraint %I check (action in (%s))',
      'journal_acces_action_check',
      (select string_agg(quote_literal(a), ',' order by o)
         from unnest(valeurs) with ordinality x(a, o)));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. La reservation d'un indice
-- ---------------------------------------------------------------------------

-- Une seule fonction pour les deux indices : memes droits, meme dossier, meme
-- journal. Ce qui les separe tient en deux lignes : la lecture des proprietes
-- n'existe que pour un PDF, et chaque indice a ses propres compteurs.
create function public.reserver_indice_bulletin(la_piece uuid, l_indice text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  dossier uuid;
  agence uuid;
  sujet text;
  limite integer;
  atteint integer;
  v_fenetre timestamptz := date_bin(interval '10 minutes', clock_timestamp(), timestamptz 'epoch');
begin
  if l_indice is null or l_indice not in ('employeur', 'proprietes') then return false; end if;

  select d.id, d.agence_id into dossier, agence
    from public.pieces p
    join public.dossiers d on d.id = p.dossier_id
   where p.id = la_piece
     and d.agence_id = public.agence_courante()
     -- Le bulletin de paie seulement : toute autre nature est refusee ici,
     -- avant tout appel a l'annuaire et avant tout dechiffrement.
     and p.type = 'bulletin_paie'
     -- Une image n'a pas de proprietes a lire : elle n'est jamais dechiffree
     -- pour cela.
     and (l_indice <> 'proprietes' or p.type_reel = 'application/pdf')
     -- Avant un premier dossier complet, l'agence ne lit aucune piece (0087).
     and (d.complet_le is not null or d.demonstration)
     and d.expire_le > clock_timestamp() and d.statut <> 'expire';
  if dossier is null or auth.uid() is null then return false; end if;

  -- Compteurs propres a chaque indice : ni l'un ni l'autre n'appelle un
  -- fournisseur d'IA, et aucun ne doit consommer ou subir le budget de la
  -- transcription (0047), de la verification du 2D-Doc (0091) ou de l'autre
  -- indice. Le plafond global protege aussi l'annuaire public, qui est ouvert
  -- a tous et limite ses appelants.
  perform pg_advisory_xact_lock(7119001);
  delete from public.debits where cle like 'indice:%' and debits.fenetre < v_fenetre;
  for sujet, limite in select * from (values
    ('indice:' || l_indice || ':acteur:' || auth.uid()::text, 10),
    ('indice:' || l_indice || ':agence:' || agence::text, 60),
    ('indice:' || l_indice || ':global:partage', 200)) x(s, l)
  loop
    insert into public.debits(cle, fenetre, compte) values (sujet, v_fenetre, 1)
    on conflict (cle, fenetre) do update set compte = public.debits.compte + 1
    returning compte into atteint;
    if atteint > limite then return false; end if;
  end loop;

  -- Le garant lit cette ligne : il sait qu'un controle a ete demande, sur
  -- quelle piece et quand. Le numero saisi par l'agent n'y figure pas.
  insert into public.journal_acces(dossier_id, acteur, acteur_id, action, piece_id)
  values (dossier, 'agence', auth.uid(),
    case l_indice when 'employeur' then 'employeur_controle' else 'proprietes_pdf_lues' end,
    la_piece);
  return true;
end;
$$;

revoke all on function public.reserver_indice_bulletin(uuid, text)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;
grant execute on function public.reserver_indice_bulletin(uuid, text) to authenticated;

notify pgrst, 'reload schema';
