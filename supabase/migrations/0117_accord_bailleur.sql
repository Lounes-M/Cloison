-- Accord du bailleur par lien.
--
-- La synthese pour le bailleur (0090) est un PDF que l'agence telecharge et
-- remet par ses propres moyens : la reponse du proprietaire ne laisse aucune
-- trace dans le dossier. Cette migration permet a l'agence d'envoyer au
-- bailleur un lien a duree limitee vers cette meme synthese, et au bailleur
-- d'y repondre en ligne : il accepte le candidat, ou il demande a en parler.
--
--   1. Le lien part par un courriel de Cloison, a l'adresse que le
--      collaborateur saisit. L'agence ne le tient jamais : elle reserve
--      l'envoi (`demander_accord_bailleur`), et c'est le serveur qui tire le
--      jeton, compose le courriel et l'attache a la reservation
--      (`emettre_accord_bailleur`). Un collaborateur qui appellerait la base
--      directement n'obtient qu'une reservation sans lien, qui s'efface seule.
--      La trace d'un accord ne peut donc pas etre fabriquee depuis l'agence
--      avec un lien qu'elle se serait donne ;
--   2. la base ne garde ni le jeton ni l'adresse : une empreinte du jeton, et
--      une forme masquee de l'adresse (`p***@exemple.fr`) pour que l'agence
--      relise ou son lien est parti. L'adresse entiere ne vit que scellee,
--      dans la file des courriels, le temps de partir ;
--   3. la base refuse l'adresse du locataire et celle du garant : le lien
--      montre le ratio, que le locataire ne voit jamais (0001). Elle refuse
--      aussi une adresse de l'agence elle-meme. Elle compare des empreintes,
--      l'adresse saisie ne lui parvient pas ;
--   4. ce que le bailleur lit est exactement ce que la synthese imprime : les
--      deux passent par `synthese_du_dossier`, qui ne lit pas la colonne du
--      revenu. Ni piece, ni montant de revenu ;
--   5. ouvrir le lien n'affiche rien du candidat. Le bailleur demande a voir
--      la synthese par un geste, et c'est ce geste que le journal inscrit :
--      une messagerie qui suit les liens d'un courriel pour les controler ne
--      laisse pas de ligne « ouvert par le bailleur » qui serait fausse. La
--      synthese reste affichee trente minutes, puis le geste est redemande ;
--   6. la reponse porte sur ce que le bailleur a vu. L'accord garde la
--      synthese telle qu'elle etait et son empreinte ; si le dossier a change
--      entre l'affichage et le geste, la reponse est refusee et la page se
--      recharge. L'agence voit ensuite si le dossier a change depuis l'accord ;
--   7. il n'y a ni refus ni texte libre : « en parler » renvoie la
--      conversation a l'agence, et Cloison ne recueille aucun motif.
--
-- Le journal des acces, que le garant lit, recoit deux faits : la synthese
-- envoyee au bailleur, et chaque fois qu'il l'affiche. La reponse du bailleur
-- n'est pas un acces : elle vit dans `accords_bailleur`, figee, et l'agence la
-- lit dans le dossier. Elle est prevenue par la file des notifications (0027).
--
-- Aucun role ne lit la nouvelle table. Tout passe par des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Le journal : un acteur et deux actions de plus
-- ---------------------------------------------------------------------------

-- Les listes s'etendent a partir de la contrainte en place, comme en 0090 :
-- une liste ecrite en dur effacerait ce qu'une migration voisine y a ajoute.
do $$
declare
  definition text;
  valeurs text[];
begin
  select pg_get_constraintdef(c.oid) into definition from pg_catalog.pg_constraint c
   where c.conrelid = 'public.journal_acces'::regclass and c.conname = 'journal_acces_acteur_check';
  if definition is null then raise exception 'Contrainte des acteurs introuvable.'; end if;
  select array_agg(m[1]) into valeurs
    from regexp_matches(definition, '''([a-z0-9_]+)''::text', 'g') m;
  if valeurs is null or not ('garant' = any(valeurs)) then
    raise exception 'Contrainte des acteurs illisible.';
  end if;
  if not ('bailleur' = any(valeurs)) then
    valeurs := valeurs || 'bailleur'::text;
    alter table public.journal_acces drop constraint journal_acces_acteur_check;
    execute format('alter table public.journal_acces add constraint %I check (acteur in (%s))',
      'journal_acces_acteur_check',
      (select string_agg(quote_literal(a), ',' order by o)
         from unnest(valeurs) with ordinality x(a, o)));
  end if;

  select pg_get_constraintdef(c.oid) into definition from pg_catalog.pg_constraint c
   where c.conrelid = 'public.journal_acces'::regclass and c.conname = 'journal_acces_action_check';
  if definition is null then raise exception 'Contrainte du journal introuvable.'; end if;
  select array_agg(m[1]) into valeurs
    from regexp_matches(definition, '''([a-z0-9_]+)''::text', 'g') m;
  if valeurs is null or not ('dossier_consulte' = any(valeurs)) then
    raise exception 'Contrainte du journal illisible.';
  end if;
  if not ('accord_bailleur_demande' = any(valeurs)) then
    valeurs := valeurs || array['accord_bailleur_demande', 'accord_bailleur_ouvert'];
    alter table public.journal_acces drop constraint journal_acces_action_check;
    execute format('alter table public.journal_acces add constraint %I check (action in (%s))',
      'journal_acces_action_check',
      (select string_agg(quote_literal(a), ',' order by o)
         from unnest(valeurs) with ordinality x(a, o)));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. La table des liens et de leurs reponses
-- ---------------------------------------------------------------------------

create table public.accords_bailleur (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers (id) on delete cascade,
  -- L'agence qui a demande : si le dossier change de main, ses liens partent.
  agence_id uuid not null references public.agences (id) on delete cascade,
  demande_par uuid references auth.users (id) on delete set null,
  demande_le timestamptz not null default clock_timestamp(),

  -- `reserve` : l'agence a demande, le serveur n'a pas encore emis. `envoye` :
  -- le courriel est en file, le lien existe. `retire` : l'agence l'a ferme.
  etat text not null default 'reserve' check (etat in ('reserve', 'envoye', 'retire')),
  langue text not null check (langue in ('fr', 'en')),
  -- Fixee a la reservation : le courriel l'annonce, elle ne bouge plus.
  expire_le timestamptz not null,

  -- Le jeton ne vit pas ici : seulement son empreinte.
  empreinte_jeton text unique check (empreinte_jeton ~ '^[0-9a-f]{64}$'),
  -- L'adresse non plus : sa premiere lettre et son domaine.
  destinataire text
    check (destinataire ~ '^[^@[:space:]]\*\*\*@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$'),
  courriel_id uuid,
  envoye_le timestamptz,

  -- Le premier geste « afficher la synthese », la fin de l'affichage en cours
  -- et le nombre d'affichages demandes.
  ouvert_le timestamptz,
  consultable_jusqu_au timestamptz,
  ouvertures integer not null default 0 check (ouvertures between 0 and 50),

  discussion_le timestamptz,
  accepte_le timestamptz,
  -- Ce que le bailleur avait sous les yeux en acceptant, et son empreinte.
  vu jsonb,
  empreinte_vue text check (empreinte_vue ~ '^[0-9a-f]{64}$'),

  retire_le timestamptz,
  retire_par uuid references auth.users (id) on delete set null,

  constraint accord_bailleur_emission check (
    (etat = 'reserve' and empreinte_jeton is null and destinataire is null
       and courriel_id is null and envoye_le is null)
    or (etat <> 'reserve' and empreinte_jeton is not null and destinataire is not null
       and courriel_id is not null and envoye_le is not null)),
  constraint accord_bailleur_retrait check ((etat = 'retire') = (retire_le is not null)),
  constraint accord_bailleur_ouverture check (
    (ouvert_le is null) = (consultable_jusqu_au is null)
    and (ouvert_le is null) = (ouvertures = 0)
    and (ouvert_le is not null or (discussion_le is null and accepte_le is null))
    and (ouvert_le is null or etat <> 'reserve')),
  constraint accord_bailleur_reponse check (
    (accepte_le is null) = (vu is null) and (accepte_le is null) = (empreinte_vue is null))
);

comment on table public.accords_bailleur is
  'Les liens envoyes au bailleur vers la synthese d un dossier, et sa reponse. Ni jeton, ni adresse.';

create index accords_bailleur_dossier on public.accords_bailleur (dossier_id, demande_le desc);
create index accords_bailleur_agence on public.accords_bailleur (agence_id, demande_le desc);
create index accords_bailleur_demandeur on public.accords_bailleur (demande_par)
  where demande_par is not null;
create index accords_bailleur_retrait on public.accords_bailleur (retire_par)
  where retire_par is not null;

alter table public.accords_bailleur enable row level security;
revoke all on public.accords_bailleur
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

-- Une reponse ne se reecrit pas, et un lien ne change ni de dossier ni de
-- destinataire. Les fonctions ci-dessous ne le font pas ; ce declencheur
-- l'interdit aussi a celles qui viendront.
create function public.figer_accord_bailleur() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id
     or new.dossier_id is distinct from old.dossier_id
     or new.agence_id is distinct from old.agence_id
     or new.demande_le is distinct from old.demande_le
     or new.langue is distinct from old.langue
     or new.expire_le is distinct from old.expire_le
     or (new.demande_par is distinct from old.demande_par and new.demande_par is not null)
     or (old.etat <> 'reserve' and (
          new.etat = 'reserve'
          or new.empreinte_jeton is distinct from old.empreinte_jeton
          or new.destinataire is distinct from old.destinataire
          or new.courriel_id is distinct from old.courriel_id
          or new.envoye_le is distinct from old.envoye_le))
     or (old.etat = 'retire' and (
          new.etat <> 'retire'
          or new.retire_le is distinct from old.retire_le
          or (new.retire_par is distinct from old.retire_par and new.retire_par is not null)
          or new.ouvert_le is distinct from old.ouvert_le
          or new.consultable_jusqu_au is distinct from old.consultable_jusqu_au
          or new.ouvertures is distinct from old.ouvertures
          or new.discussion_le is distinct from old.discussion_le
          or new.accepte_le is distinct from old.accepte_le))
     or (old.ouvert_le is not null and new.ouvert_le is distinct from old.ouvert_le)
     or new.ouvertures < old.ouvertures
     or (old.discussion_le is not null and new.discussion_le is distinct from old.discussion_le)
     or (old.accepte_le is not null and (
          new.accepte_le is distinct from old.accepte_le
          or new.vu is distinct from old.vu
          or new.empreinte_vue is distinct from old.empreinte_vue
          or new.discussion_le is distinct from old.discussion_le))
  then
    raise exception 'Un accord du bailleur ne se reecrit pas.' using errcode = 'check_violation';
  end if;
  return new;
end;$$;

create trigger accord_bailleur_fige before update on public.accords_bailleur
  for each row execute function public.figer_accord_bailleur();

-- Un lien qui disparait (retrait du dossier a l'agence, cloture, purge) ne
-- laisse pas partir un courriel encore en file : son lien ne menerait nulle part.
create function public.annuler_courriel_accord_bailleur() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.courriel_id is not null then
    update public.courriels_sortants
       set contenu = null, annule_le = clock_timestamp(), a_reconcilier = false
     where id = old.courriel_id and envoye_le is null and annule_le is null;
  end if;
  return old;
end;$$;

create trigger accord_bailleur_efface before delete on public.accords_bailleur
  for each row execute function public.annuler_courriel_accord_bailleur();

-- Le dossier change d'agence : la nouvelle ne lit pas les echanges de la
-- precedente avec son mandant, et les liens de celle-ci ne valent plus.
--
-- Le coffre d'un dossier signe est purge : sa ligne reste, pour son acte
-- (0017), et la cascade de la cle etrangere ne joue donc pas. Ses liens
-- partent quand meme, avec le journal et l'engagement : la synthese qu'un
-- bailleur a acceptee nomme le locataire et le garant, et rien ne la retient
-- au-dela du dossier.
create function public.nettoyer_accords_bailleur() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.accords_bailleur where dossier_id = new.id;
  return null;
end;$$;

-- Une condition plutot qu'une liste de colonnes, comme en 0112 : un
-- declencheur anterieur peut changer l'agence sans que la requete la nomme.
create trigger accords_bailleur_nettoyes after update on public.dossiers
  for each row when (old.agence_id is distinct from new.agence_id
                     or (old.coffre_purge_le is null and new.coffre_purge_le is not null))
  execute function public.nettoyer_accords_bailleur();

-- La reponse du bailleur previent l'agence par la file des notifications
-- (0027), comme un remplacement fourni (0045) : la ligne designe son lien, et
-- part avec lui.
alter table public.notifications_statut
  add column accord_id uuid references public.accords_bailleur (id) on delete cascade;
create index notifications_statut_accord on public.notifications_statut (accord_id)
  where accord_id is not null;

-- ---------------------------------------------------------------------------
-- 3. La synthese : une seule source pour le PDF et pour le lien
-- ---------------------------------------------------------------------------

-- Le groupe de deux garants, vu du dossier lui-meme. `groupe_du_dossier`
-- (0067) repond a l'agence connectee ; le bailleur n'a pas de session, et sa
-- synthese doit pourtant dire la meme chose. Meme calcul, borne a l'agence du
-- dossier, sans rien rendre du revenu : seulement le ratio des deux ensemble.
create function public.groupe_pour_synthese(le_dossier uuid)
returns table(reference text, ratio numeric)
language plpgsql stable security definer set search_path = '' as $$
declare moi public.dossiers; racine uuid; total bigint; n integer;
begin
  select * into moi from public.dossiers d
   where d.id = le_dossier and d.agence_id is not null and d.expire_le > now();
  if not found then return; end if;
  racine := coalesce(moi.dossier_principal, moi.id);
  select sum(e.revenu_net_mensuel_cents), count(e.revenu_net_mensuel_cents) into total, n
    from public.dossiers g join public.engagements e on e.dossier_id = g.id
   where (g.id = racine or g.dossier_principal = racine) and g.expire_le > now();
  return query select o.reference,
    case when n = 2 and moi.loyer_cents is not null
      then least(trunc(total::numeric / moi.loyer_cents::numeric, 2), 999.99) end
    from public.dossiers o
   where (o.id = racine or o.dossier_principal = racine) and o.id <> moi.id
     and o.agence_id = moi.agence_id and o.expire_le > now();
end;
$$;

-- Ce que la synthese dit d'un dossier, sans rien verifier de qui la demande :
-- les deux fonctions qui l'appellent le font. Elle ne lit pas la colonne
-- `revenu_net_mensuel_cents` : ni le PDF ni la page du bailleur ne peuvent
-- donc l'afficher, meme par erreur.
create function public.synthese_du_dossier(le_dossier uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'reference', d.reference,
    'statut', d.statut,
    'demonstration', d.demonstration,
    'locataire', d.locataire_nom,
    'loyer_cents', d.loyer_cents,
    'logement', (select l.libelle from public.logements l
                  where l.id = d.logement_id and l.agence_id = d.agence_id),
    'agence', (select a.nom from public.agences a where a.id = d.agence_id),
    'seuil', (select a.seuil_ratio from public.agences a where a.id = d.agence_id),
    'engagement', (select jsonb_build_object(
        'garant', nullif(btrim(concat_ws(' ', e.prenom, e.nom)), ''),
        'couvre', e.couvre,
        'plafond_cents', e.montant_max_cents,
        'jusqu_au', e.jusqu_au,
        'solidaire', e.solidaire,
        'mention_le', e.mention_saisie_le,
        'ratio', e.ratio,
        'calcule_le', e.calcule_le)
      from public.engagements e where e.dossier_id = d.id),
    'groupe', (select jsonb_build_object('reference', g.reference, 'ratio', g.ratio)
                 from public.groupe_pour_synthese(d.id) g limit 1),
    'pieces', coalesce((select jsonb_agg(jsonb_build_object(
        'type', p.type,
        'documents', p.nombre_documents,
        'depose_le', p.depose_le,
        'examen', x.etat,
        'examine_le', x.cree_le) order by p.depose_le, p.id)
      from public.pieces p
      left join lateral (select e.etat, e.cree_le from public.examens_documentaires e
        where e.piece_id = p.id and e.dossier_id = d.id order by e.id desc limit 1) x on true
      where p.dossier_id = d.id
        and not exists(select 1 from public.complements_documentaires c
          where c.dossier_id = d.id and p.id = any(c.pieces_ecartees))), '[]'::jsonb),
    -- Un acte d'essai ne dit rien au bailleur : seule la production compte.
    -- L'acte archive l'emporte ; sinon le plus recent qui n'a pas ete refuse.
    'acte', (select a.etape from public.actes_signature a
      join public.demandes_signature s on s.id = a.id
      where s.source_dossier = d.id and a.agence_id = d.agence_id
        and s.environnement = 'production' and a.etape <> 'refuse'
      order by (a.etape = 'archive') desc, s.cree_le desc limit 1))
    from public.dossiers d where d.id = le_dossier;
$$;

-- L'empreinte de ce sur quoi un bailleur se decide : qui, pour quel loyer,
-- avec quel garant, quel ratio face a quel seuil, et quel engagement. L'etat
-- d'un examen ou d'un acte peut changer sans que son accord ait a etre redonne.
create function public.empreinte_synthese(la_synthese jsonb) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'reference', la_synthese -> 'reference',
    'locataire', la_synthese -> 'locataire',
    'loyer_cents', la_synthese -> 'loyer_cents',
    'logement', la_synthese -> 'logement',
    'agence', la_synthese -> 'agence',
    'seuil', la_synthese -> 'seuil',
    'garant', la_synthese #> '{engagement,garant}',
    'couvre', la_synthese #> '{engagement,couvre}',
    'plafond_cents', la_synthese #> '{engagement,plafond_cents}',
    'jusqu_au', la_synthese #> '{engagement,jusqu_au}',
    'solidaire', la_synthese #> '{engagement,solidaire}',
    'ratio', la_synthese #> '{engagement,ratio}',
    'groupe', la_synthese -> 'groupe')::text, 'UTF8')), 'hex');
$$;

-- Meme fonction qu'en 0090, memes conditions, meme trace : seul l'assemblage
-- passe par `synthese_du_dossier`, pour que le PDF et le lien disent la meme chose.
create or replace function public.preparer_synthese_bailleur(le_dossier uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 d public.dossiers;
 qui uuid := auth.uid();
begin
 if le_dossier is null or qui is null or public.agence_courante() is null then return null; end if;
 select * into d from public.dossiers x
  where x.id=le_dossier and x.agence_id=public.agence_courante()
  and x.expire_le>clock_timestamp()
  and (x.complet_le is not null or x.demonstration)
  and x.statut in ('complet','garant_insuffisant','transmis','signe');
 if not found then return null; end if;

 -- Le verrou serialise le comptage : deux demandes simultanees ne passent pas
 -- toutes les deux sous le plafond.
 perform pg_advisory_xact_lock(7089001, hashtext(qui::text || d.id::text));
 if (select count(*) from public.journal_acces j
     where j.dossier_id=d.id and j.action='synthese_bailleur' and j.acteur_id=qui
     and j.quand>clock_timestamp()-interval '1 hour')>=10 then
   return null;
 end if;

 insert into public.journal_acces(dossier_id,acteur,acteur_id,action)
 values(d.id,'agence',qui,'synthese_bailleur');

 return public.synthese_du_dossier(d.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. L'agence : reserver un envoi, relire ses liens, en retirer un
-- ---------------------------------------------------------------------------

-- Le dossier d'un lien : celui d'une agence verifiee, reel, complet au moins
-- une fois, non echu, a un stade ou l'avis du bailleur se demande encore.
create function public.dossier_presentable_au_bailleur(le_dossier uuid, l_agence uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.dossiers d join public.agences a on a.id = d.agence_id
     where d.id = le_dossier and d.agence_id = l_agence and a.statut = 'verifiee'
       and not d.demonstration and d.complet_le is not null
       and d.expire_le > now()
       and d.statut in ('complet', 'garant_insuffisant', 'transmis'));
$$;

-- Ce qui reste permis sur un dossier : `ouvert`, ou le plafond atteint. Trois
-- liens ouverts a la fois (des coindivisaires), dix par dossier, quarante par
-- agence et par jour. Une reservation recente compte comme un lien : elle va
-- en devenir un.
create function public.plafond_accord_bailleur(le_dossier uuid, l_agence uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when (select count(*) from public.accords_bailleur b
           where b.dossier_id = le_dossier
             and ((b.etat = 'envoye' and b.expire_le > now())
               or (b.etat = 'reserve'
                   and b.demande_le > now() - interval '10 minutes'))) >= 3
      then 'ouverts'
    when (select count(*) from public.accords_bailleur b
           where b.dossier_id = le_dossier
             and (b.etat <> 'reserve'
               or b.demande_le > now() - interval '10 minutes')) >= 10
      then 'dossier'
    when (select count(*) from public.accords_bailleur b
           where b.agence_id = l_agence
             and b.demande_le > now() - interval '1 day') >= 40
      then 'agence'
  end;
$$;

-- L'agence reserve un envoi. Rien ne part ici, et aucun lien n'existe encore :
-- la fonction rend au serveur ce qu'il lui faut pour ecrire le courriel.
create function public.demander_accord_bailleur(le_dossier uuid, la_langue text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  qui uuid := auth.uid();
  mienne uuid := public.agence_courante();
  d public.dossiers;
  b public.accords_bailleur;
  motif text;
begin
  if le_dossier is null or qui is null or mienne is null
     or la_langue is null or la_langue not in ('fr', 'en') then
    return jsonb_build_object('issue', 'refus');
  end if;
  -- Un seul envoi se decide a la fois pour un dossier, et pour une agence :
  -- aucun plafond ne se contourne par la course.
  perform pg_advisory_xact_lock(7117001, hashtext(mienne::text));
  select * into d from public.dossiers x where x.id = le_dossier for share;
  if not found or not public.dossier_presentable_au_bailleur(le_dossier, mienne) then
    return jsonb_build_object('issue', 'refus');
  end if;
  -- Une reservation restee sans envoi ne sert plus : son appel a echoue.
  delete from public.accords_bailleur x
   where x.dossier_id = d.id and x.etat = 'reserve'
     and x.demande_le <= clock_timestamp() - interval '10 minutes';
  motif := public.plafond_accord_bailleur(d.id, mienne);
  if motif is not null then
    return jsonb_build_object('issue', 'plafond', 'motif', motif);
  end if;
  insert into public.accords_bailleur(dossier_id, agence_id, demande_par, langue, expire_le)
  values (d.id, mienne, qui, la_langue,
          least(clock_timestamp() + interval '7 days', d.expire_le))
  returning * into b;
  return jsonb_build_object(
    'issue', 'reserve',
    'id', b.id,
    'expire_le', b.expire_le,
    'reference', d.reference,
    'agence', (select a.nom from public.agences a where a.id = mienne),
    'logement', (select l.libelle from public.logements l
                  where l.id = d.logement_id and l.agence_id = d.agence_id));
end;$$;

-- Les liens d'un dossier, du plus recent au plus ancien, et ce que l'agence
-- peut encore faire. Un lien `ouvert` fonctionne ; `expire` a passe sa date ;
-- `ferme` : le dossier n'attend plus l'avis du bailleur ; `retire` : l'agence
-- l'a ferme. `a_jour` dit si le dossier est reste tel que le bailleur l'a accepte.
create function public.accords_bailleur_du_dossier(le_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  mienne uuid := public.agence_courante();
  d public.dossiers;
  presentable boolean;
  actuelle text;
begin
  if le_dossier is null or auth.uid() is null or mienne is null then return null; end if;
  select * into d from public.dossiers x
   where x.id = le_dossier and x.agence_id = mienne and x.expire_le > now();
  if not found then return null; end if;
  presentable := public.dossier_presentable_au_bailleur(d.id, mienne);
  actuelle := public.empreinte_synthese(public.synthese_du_dossier(d.id));
  return jsonb_build_object(
    'envoi', case
      when not presentable then 'ferme'
      when public.plafond_accord_bailleur(d.id, mienne) is not null then 'plafond'
      else 'ouvert' end,
    'liens', coalesce((select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'destinataire', b.destinataire,
        'langue', b.langue,
        -- Meme regle que le journal (0041) : l'adresse professionnelle d'un
        -- membre de l'agence, et rien pour qui l'a quittee.
        'par', (select u.email::text from public.membres_agence m
                  join auth.users u on u.id = m.utilisateur_id
                  join public.agences a on a.id = m.agence_id
                 where m.utilisateur_id = b.demande_par and m.agence_id = b.agence_id
                   and u.email_confirmed_at is not null
                   and lower(split_part(u.email, '@', 2)) = a.domaine),
        'envoye_le', b.envoye_le,
        'expire_le', b.expire_le,
        'etat', case
          when b.etat = 'retire' then 'retire'
          when b.expire_le <= now() then 'expire'
          when not presentable then 'ferme'
          else 'ouvert' end,
        'ouvert_le', b.ouvert_le,
        'ouvertures', b.ouvertures,
        'discussion_le', b.discussion_le,
        'accepte_le', b.accepte_le,
        'a_jour', case when b.accepte_le is not null then b.empreinte_vue = actuelle end,
        'retire_le', b.retire_le) order by b.envoye_le desc, b.id)
      from public.accords_bailleur b
     where b.dossier_id = d.id and b.agence_id = mienne and b.etat <> 'reserve'), '[]'::jsonb));
end;$$;

-- L'agence ferme un lien : il ne s'ouvre plus. Une reponse deja donnee reste.
create function public.retirer_accord_bailleur(l_accord uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  qui uuid := auth.uid();
  mienne uuid := public.agence_courante();
  b public.accords_bailleur;
begin
  if l_accord is null or qui is null or mienne is null then return false; end if;
  select x.* into b from public.accords_bailleur x
    join public.dossiers d on d.id = x.dossier_id
   where x.id = l_accord and x.agence_id = mienne and d.agence_id = mienne
     and d.expire_le > clock_timestamp()
   for update of x;
  if not found or b.etat <> 'envoye' then return false; end if;
  update public.accords_bailleur
     set etat = 'retire', retire_le = clock_timestamp(), retire_par = qui
   where id = b.id;
  -- Le courriel n'est peut-etre pas encore parti : il ne partira pas.
  update public.courriels_sortants
     set contenu = null, annule_le = clock_timestamp(), a_reconcilier = false
   where id = b.courriel_id and envoye_le is null and annule_le is null;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. Le serveur : emettre le lien, puis servir le bailleur
-- ---------------------------------------------------------------------------

-- L'empreinte d'une adresse, comme en 0052 : ce que le serveur calcule de son
-- cote sur l'adresse saisie, pour que la base compare sans la recevoir.
create function public.empreinte_adresse(l_adresse text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(lower(btrim(l_adresse)), 'UTF8')), 'hex');
$$;

-- Le serveur attache le lien a la reservation et met le courriel en file, dans
-- une seule transaction : pas de lien sans courriel, pas de courriel sans lien,
-- et la ligne du journal avec eux.
--
-- La base ne recoit ni le jeton ni l'adresse : une empreinte de chacun, et la
-- forme masquee de l'adresse. Elle refuse le domaine de l'agence, l'adresse
-- d'une agence independante, et celles du locataire et du garant, y compris
-- ceux du dossier lie quand deux garants s'engagent.
create function public.emettre_accord_bailleur(
  l_accord uuid, l_empreinte text, le_destinataire text, l_adresse text,
  identifiant uuid, chiffre text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  b public.accords_bailleur;
  d public.dossiers;
  a public.agences;
  racine uuid;
begin
  if l_accord is null or identifiant is null or chiffre is null or length(chiffre) = 0
     or length(chiffre) > 1048576 then
    raise exception 'Contenu chiffre requis' using errcode = 'check_violation';
  end if;
  if l_empreinte is null or l_empreinte !~ '^[0-9a-f]{64}$'
     or l_adresse is null or l_adresse !~ '^[0-9a-f]{64}$' then
    raise exception 'Empreintes attendues en sha256 hexadecimal.' using errcode = 'check_violation';
  end if;
  if le_destinataire is null
     or le_destinataire !~ '^[^@[:space:]]\*\*\*@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$' then
    raise exception 'Destinataire masque attendu.' using errcode = 'check_violation';
  end if;
  select * into b from public.accords_bailleur x where x.id = l_accord for update;
  if not found or b.etat <> 'reserve'
     or b.demande_le <= clock_timestamp() - interval '10 minutes' then
    return 'absente';
  end if;
  select * into d from public.dossiers x where x.id = b.dossier_id for share;
  if not found or not public.dossier_presentable_au_bailleur(b.dossier_id, b.agence_id) then
    return 'absente';
  end if;
  select * into a from public.agences x where x.id = b.agence_id;
  racine := coalesce(d.dossier_principal, d.id);
  if (a.adresse_independante is null and split_part(le_destinataire, '@', 2) = a.domaine)
     or (a.adresse_independante is not null
         and l_adresse = public.empreinte_adresse(a.adresse_independante))
     or exists(select 1 from public.dossiers g
                where (g.id = racine or g.dossier_principal = racine)
                  and (l_adresse = public.empreinte_adresse(g.email_locataire)
                    or (g.email_garant is not null
                        and l_adresse = public.empreinte_adresse(g.email_garant)))) then
    -- La reservation ne servira pas : elle ne doit pas compter dans un plafond.
    delete from public.accords_bailleur where id = b.id;
    return 'adresse';
  end if;
  insert into public.courriels_sortants(id, contenu, expire_le)
  values (identifiant, chiffre, b.expire_le)
  on conflict (id) do nothing;
  update public.accords_bailleur
     set etat = 'envoye', empreinte_jeton = l_empreinte, destinataire = le_destinataire,
         courriel_id = identifiant, envoye_le = clock_timestamp()
   where id = b.id;
  insert into public.journal_acces(dossier_id, acteur, acteur_id, action)
  values (d.id, 'agence', b.demande_par, 'accord_bailleur_demande');
  return 'envoye';
end;$$;

-- Le lien que porte un jeton, s'il vaut encore : envoye, non retire, non echu,
-- pour un dossier que son agence peut toujours presenter. Rien sinon, sans
-- dire pourquoi.
create function public.accord_bailleur_vivant(l_empreinte text) returns uuid
language sql stable security definer set search_path = '' as $$
  select b.id from public.accords_bailleur b
   where l_empreinte ~ '^[0-9a-f]{64}$' and b.empreinte_jeton = l_empreinte
     and b.etat = 'envoye' and b.expire_le > now()
     and public.dossier_presentable_au_bailleur(b.dossier_id, b.agence_id);
$$;

-- Ce que la page du bailleur affiche. Tant qu'il n'a pas demande a voir la
-- synthese, ou une fois les trente minutes passees : qui lui ecrit, pour quel
-- logement, et ce qu'il a deja repondu. Rien du candidat. Apres son geste : la
-- synthese, et l'empreinte de ce sur quoi il se decide. Un accord donne
-- reaffiche la synthese telle qu'il l'a acceptee.
create function public.lire_accord_bailleur(l_empreinte text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  b public.accords_bailleur;
  d public.dossiers;
  consultable boolean;
  s jsonb;
begin
  select * into b from public.accords_bailleur x
   where x.id = public.accord_bailleur_vivant(l_empreinte);
  if not found then return null; end if;
  select * into d from public.dossiers x where x.id = b.dossier_id;
  consultable := b.consultable_jusqu_au is not null
    and b.consultable_jusqu_au > now();
  if consultable then
    s := coalesce(b.vu, public.synthese_du_dossier(b.dossier_id));
  end if;
  return jsonb_build_object(
    'id', b.id,
    'langue', b.langue,
    'expire_le', b.expire_le,
    'reference', d.reference,
    'agence', (select a.nom from public.agences a where a.id = b.agence_id),
    'logement', (select l.libelle from public.logements l
                  where l.id = d.logement_id and l.agence_id = d.agence_id),
    'consultable', consultable,
    'epuise', b.ouvertures >= 50 and not consultable,
    'discussion_le', b.discussion_le,
    'accepte_le', b.accepte_le,
    'synthese', s,
    'empreinte', case when s is not null then public.empreinte_synthese(s) end);
end;$$;

-- Le geste « afficher la synthese ». C'est lui que le journal inscrit, une
-- fois par affichage : la synthese reste visible trente minutes, et un second
-- geste dans ce delai n'ajoute rien. Cinquante affichages au plus par lien.
create function public.ouvrir_accord_bailleur(l_empreinte text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.accords_bailleur;
begin
  select * into b from public.accords_bailleur x
   where x.id = public.accord_bailleur_vivant(l_empreinte) for update;
  if not found then return false; end if;
  -- Le verrou a pu attendre un retrait : l'etat se relit apres lui.
  if b.etat <> 'envoye' or b.expire_le <= clock_timestamp() then return false; end if;
  if b.consultable_jusqu_au is not null and b.consultable_jusqu_au > clock_timestamp() then
    return true;
  end if;
  if b.ouvertures >= 50 then return false; end if;
  update public.accords_bailleur
     set ouvert_le = coalesce(ouvert_le, clock_timestamp()),
         consultable_jusqu_au = clock_timestamp() + interval '30 minutes',
         ouvertures = ouvertures + 1
   where id = b.id;
  insert into public.journal_acces(dossier_id, acteur, action)
  values (b.dossier_id, 'bailleur', 'accord_bailleur_ouvert');
  return true;
end;$$;

-- La reponse du bailleur. Elle n'est recue que pendant l'affichage, et sur ce
-- qu'il affiche : l'empreinte que la page portait doit etre celle du dossier
-- tel qu'il est. `accepte` est definitif. `discussion` previent l'agence une
-- fois et laisse l'accord possible ensuite.
create function public.repondre_accord_bailleur(
  l_empreinte text, la_reponse text, l_empreinte_vue text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  b public.accords_bailleur;
  s jsonb;
begin
  if la_reponse is null or la_reponse not in ('accepte', 'discussion')
     or l_empreinte_vue is null or l_empreinte_vue !~ '^[0-9a-f]{64}$' then
    return 'refus';
  end if;
  select * into b from public.accords_bailleur x
   where x.id = public.accord_bailleur_vivant(l_empreinte) for update;
  if not found or b.etat <> 'envoye' or b.expire_le <= clock_timestamp() then
    return 'absent';
  end if;
  if b.accepte_le is not null then return 'deja'; end if;
  if b.consultable_jusqu_au is null or b.consultable_jusqu_au <= clock_timestamp() then
    return 'relire';
  end if;
  s := public.synthese_du_dossier(b.dossier_id);
  if public.empreinte_synthese(s) <> l_empreinte_vue then return 'change'; end if;
  if la_reponse = 'accepte' then
    update public.accords_bailleur
       set accepte_le = clock_timestamp(), vu = s, empreinte_vue = l_empreinte_vue
     where id = b.id;
    insert into public.notifications_statut(dossier_id, statut, accord_id)
    values (b.dossier_id, 'bailleur_accepte', b.id);
    return 'accepte';
  end if;
  if b.discussion_le is not null then return 'deja'; end if;
  update public.accords_bailleur set discussion_le = clock_timestamp() where id = b.id;
  insert into public.notifications_statut(dossier_id, statut, accord_id)
  values (b.dossier_id, 'bailleur_discussion', b.id);
  return 'discussion';
end;$$;

-- ---------------------------------------------------------------------------
-- 6. L'agence est prevenue de la reponse
-- ---------------------------------------------------------------------------

-- Meme fonction qu'en 0115, deux evenements de plus : `bailleur_accepte` et
-- `bailleur_discussion`, que `repondre_accord_bailleur` programme. Ils valent
-- tant que le lien existe et que le dossier est encore celui de l'agence qui
-- l'a envoye ; une demande d'en parler ne part plus si l'accord l'a suivie.
-- Seule l'agence a un courriel pour eux, y compris pour le dossier d'un second
-- garant : aucun evenement du dossier principal ne les annoncerait. Qui a
-- demande le lien est prevenu comme s'il suivait le dossier.
create or replace function public.notifications_a_livrer(le_dossier uuid default null)
returns table(id uuid,dossier jsonb,contacts text[])
language sql security definer set search_path='' as $$
  with perimees as (
    delete from public.notifications_statut n using public.dossiers d
    where n.dossier_id=d.id and d.expire_le <= now() returning n.id
  )
  select n.id,
    jsonb_build_object('id',d.id,'reference',d.reference,'statut',
      case
       when n.accord_id is not null then case when exists(
        select 1 from public.accords_bailleur b where b.id=n.accord_id and b.dossier_id=d.id
        and b.agence_id=d.agence_id and d.statut in ('complet','garant_insuffisant','transmis','signe')
        and ((n.statut='bailleur_accepte' and b.accepte_le is not null)
         or (n.statut='bailleur_discussion' and b.discussion_le is not null and b.accepte_le is null))
       ) then n.statut else 'obsolete' end
       when n.statut in ('rattache','agence_rejointe') then case when d.agence_id is not null
        and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
        then n.statut else 'obsolete' end
       when n.statut='presentation_refusee' then case when d.email_garant is null
        and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
        and exists(select 1 from public.presentations_garant g where g.dossier_id=d.id and g.etat='refusee')
        then n.statut else 'obsolete' end
       when n.complement_id is not null then case when exists(
        select 1 from public.complements_documentaires c where c.id=n.complement_id and c.dossier_id=d.id and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
        and ((n.statut='complement_demande' and c.etat='demande' and n.cree_le>=c.attendu_depuis)
         or (n.statut='complement_fourni' and c.etat='fourni' and n.cree_le>=c.fourni_le))
       ) then n.statut else 'obsolete' end
       when d.statut=n.statut then n.statut else 'obsolete' end,
      'email_locataire',d.email_locataire,'email_garant',d.email_garant,
      'demonstration',d.demonstration,
      'secondaire',d.dossier_principal is not null and n.accord_id is null),
    array(select u.email from public.membres_agence m
      join auth.users u on u.id=m.utilisateur_id
      join public.agences a on a.id=m.agence_id
      left join public.preferences_notifications p on p.utilisateur_id=m.utilisateur_id
      where a.id=d.agence_id and a.statut='verifiee'
      and u.email_confirmed_at is not null
      and split_part(lower(u.email),'@',2)=lower(a.domaine)
      and (coalesce(p.mode,'tous')='tous' or (p.mode='mes' and (exists(
        select 1 from public.affectations_dossiers f where f.dossier_id=d.id and f.membre_id=m.utilisateur_id)
       or exists(select 1 from public.accords_bailleur b
        where b.id=n.accord_id and b.demande_par=m.utilisateur_id)))))
  from public.notifications_statut n join public.dossiers d on d.id=n.dossier_id
  where d.expire_le > now() and (le_dossier is null or n.dossier_id=le_dossier)
  order by n.cree_le,n.id limit 20;
$$;
-- Ses droits restent ceux de 0115, a l'identique.
revoke all on function public.notifications_a_livrer(uuid) from public,anon,authenticated,porteur_lien,depot_piece;
grant execute on function public.notifications_a_livrer(uuid) to serveur;

-- ---------------------------------------------------------------------------
-- 7. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.figer_accord_bailleur(),
  public.annuler_courriel_accord_bailleur(),
  public.nettoyer_accords_bailleur(),
  public.groupe_pour_synthese(uuid),
  public.synthese_du_dossier(uuid),
  public.empreinte_synthese(jsonb),
  public.preparer_synthese_bailleur(uuid),
  public.dossier_presentable_au_bailleur(uuid, uuid),
  public.plafond_accord_bailleur(uuid, uuid),
  public.demander_accord_bailleur(uuid, text),
  public.accords_bailleur_du_dossier(uuid),
  public.retirer_accord_bailleur(uuid),
  public.empreinte_adresse(text),
  public.emettre_accord_bailleur(uuid, text, text, text, uuid, text),
  public.accord_bailleur_vivant(text),
  public.lire_accord_bailleur(text),
  public.ouvrir_accord_bailleur(text),
  public.repondre_accord_bailleur(text, text, text)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.preparer_synthese_bailleur(uuid),
  public.demander_accord_bailleur(uuid, text),
  public.accords_bailleur_du_dossier(uuid),
  public.retirer_accord_bailleur(uuid)
  to authenticated;

grant execute on function
  public.emettre_accord_bailleur(uuid, text, text, text, uuid, text),
  public.lire_accord_bailleur(text),
  public.ouvrir_accord_bailleur(text),
  public.repondre_accord_bailleur(text, text, text)
  to serveur;

notify pgrst, 'reload schema';
