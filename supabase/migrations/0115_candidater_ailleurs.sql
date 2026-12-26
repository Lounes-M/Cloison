-- Candidater ailleurs sans tout refaire : une autre candidature, le meme garant.
--
-- Le rattachement d'un dossier a une agence est definitif (0022). Apres un
-- refus, ou pour candidater aupres d'une seconde agence, le locataire ouvrait
-- un dossier neuf, et son garant y recopiait ses pieces une par une en collant
-- le lien de l'autre dossier (0056).
--
-- Cette migration :
--
--   1. regroupe les candidatures d'un meme locataire dans une recherche. Elle
--      nait au premier geste « nouvelle candidature », depuis un dossier deja
--      rattache, et rien ne la montre a une agence ;
--   2. fait valoir pour toute la recherche le paiement d'une seule de ses
--      candidatures. C'est la seule regle tarifaire nouvelle, et elle tient
--      dans `dossier_a_regler` ;
--   3. porte au garant une demande nominative : presenter son dossier a telle
--      agence. Il y repond depuis sa candidature d'origine, avec le lien qui
--      ouvre deja ses pieces. Son accord est garde, agence par agence, aussi
--      longtemps que la candidature qu'il concerne ;
--   4. laisse l'application copier ses pieces sous la cle du nouveau dossier,
--      par la capacite de depot de la 0056. Le declencheur de provenance
--      n'inscrit une copie de presentation que sous un accord en cours ;
--   5. previent le locataire d'un refus, donne au garant le lien de la
--      nouvelle candidature avec les mots de son accord, et compte trois
--      faits de plus dans la mesure du parcours (0109), toujours sans donnee
--      de dossier.
--
-- Chaque candidature reste un dossier a part entiere : sa cle, son journal,
-- son agence. Aucun role ne lit les nouvelles tables. Tout passe par des
-- fonctions.

-- ---------------------------------------------------------------------------
-- 1. Les tables
-- ---------------------------------------------------------------------------

-- Une recherche de logement : les candidatures d'un meme locataire. Elle part
-- avec la derniere d'entre elles.
create table public.recherches (
  id uuid primary key default gen_random_uuid(),
  ouverte_le timestamptz not null default clock_timestamp(),
  -- Le paiement d'une candidature vaut pour toutes celles de la recherche.
  reglee_le timestamptz
);

-- Une candidature de la recherche, et le dossier d'ou elle a ete ouverte. Ce
-- dossier d'origine peut disparaitre avant elle.
create table public.candidatures_recherche (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  recherche_id uuid not null references public.recherches(id) on delete cascade,
  origine_id uuid references public.dossiers(id) on delete set null,
  inscrite_le timestamptz not null default clock_timestamp(),
  check (origine_id is distinct from dossier_id)
);
create index candidatures_recherche_recherche on public.candidatures_recherche (recherche_id);
create index candidatures_recherche_origine on public.candidatures_recherche (origine_id)
  where origine_id is not null;

-- La demande faite au garant pour une candidature, et sa reponse. Une ligne
-- par candidature destinataire : elle nomme l'agence a qui le dossier serait
-- presente, et garde l'accord ou le refus tant que cette candidature existe.
create table public.presentations_garant (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  -- La candidature d'ou viennent les pieces. Elle peut disparaitre apres la
  -- copie : l'accord reste.
  source_id uuid references public.dossiers(id) on delete set null,
  agence_id uuid not null references public.agences(id) on delete cascade,
  etat text not null default 'demandee' check (etat in ('demandee', 'acceptee', 'refusee')),
  demandee_le timestamptz not null default clock_timestamp(),
  repondue_le timestamptz,
  consentement_version text check (consentement_version = 'presentation-v1'),
  -- La copie est finie : plus aucune piece n'entre sous cet accord.
  terminee_le timestamptz,
  pieces_copiees smallint check (pieces_copiees between 0 and 20),
  pieces_en_echec smallint check (pieces_en_echec between 0 and 20),
  check (source_id is distinct from dossier_id),
  constraint reponse_et_sa_date check ((etat = 'demandee') = (repondue_le is null)),
  constraint accord_et_sa_version check ((etat = 'acceptee') = (consentement_version is not null)),
  constraint copie_finie_apres_accord check (terminee_le is null or etat = 'acceptee'),
  constraint copie_finie_et_son_bilan check (
    (terminee_le is null) = (pieces_copiees is null)
    and (terminee_le is null) = (pieces_en_echec is null))
);
create index presentations_garant_source on public.presentations_garant (source_id)
  where source_id is not null;
create index presentations_garant_agence on public.presentations_garant (agence_id);

alter table public.recherches enable row level security;
alter table public.candidatures_recherche enable row level security;
alter table public.presentations_garant enable row level security;
revoke all on public.recherches, public.candidatures_recherche, public.presentations_garant
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

comment on table public.recherches is
  'Une recherche de logement : les candidatures d''un meme locataire, et la date du paiement qui vaut pour toutes. Aucun role ne lit la table.';
comment on table public.candidatures_recherche is
  'Les dossiers d''une recherche, chacun avec le dossier d''ou il a ete ouvert. Rien ne le montre a une agence. Aucun role ne lit la table.';
comment on table public.presentations_garant is
  'La demande faite au garant de presenter son dossier a l''agence d''une autre candidature, et sa reponse, gardee tant que cette candidature existe. Aucun role ne lit la table.';

-- La recherche part avec sa derniere candidature.
create function public.fermer_recherche_vide() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.recherches r
   where r.id = old.recherche_id
     and not exists(select 1 from public.candidatures_recherche c
                     where c.recherche_id = r.id);
  return null;
end;$$;
create trigger recherche_videe after delete on public.candidatures_recherche
  for each row execute function public.fermer_recherche_vide();

-- La purge du coffre garde la ligne d'un dossier signe, pour son acte (0017).
-- Elle ne garde ni sa place dans la recherche, ni la demande faite a son
-- garant : tout se passe comme si le dossier etait parti, pour lui et pour
-- les candidatures qui le nomment.
create function public.oublier_candidature_purgee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.presentations_garant p where p.dossier_id = new.id;
  update public.presentations_garant p set source_id = null where p.source_id = new.id;
  update public.candidatures_recherche c set origine_id = null where c.origine_id = new.id;
  delete from public.candidatures_recherche c where c.dossier_id = new.id;
  return null;
end;$$;
create trigger candidature_purgee after update of coffre_purge_le on public.dossiers
  for each row when (old.coffre_purge_le is null and new.coffre_purge_le is not null)
  execute function public.oublier_candidature_purgee();

-- ---------------------------------------------------------------------------
-- 2. Le tarif : un paiement vaut pour toute la recherche
-- ---------------------------------------------------------------------------

-- Le paiement d'une candidature se lit sur la recherche : il doit survivre au
-- dossier qui l'a porte.
create function public.regler_la_recherche() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.paye_le is null and new.paye_le is not null then
    update public.recherches r set reglee_le = new.paye_le
      from public.candidatures_recherche c
     where c.dossier_id = new.id and r.id = c.recherche_id and r.reglee_le is null;
  end if;
  return null;
end;$$;
create trigger paiement_vaut_pour_la_recherche after update of paye_le on public.dossiers
  for each row execute function public.regler_la_recherche();

-- Meme regle qu'en 0085, une dispense de plus : une candidature dont la
-- recherche est deja reglee n'attend aucun paiement. Retirer cette dispense
-- suffit a faire payer chaque candidature que le locataire ouvre lui-meme.
create or replace function public.dossier_a_regler(le_dossier uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
  select not r.demonstration and r.paye_le is null and (r.agence_id is null or r.rattache_par_locataire)
   and not exists(select 1 from public.candidatures_recherche c
    join public.recherches s on s.id=c.recherche_id
    where c.dossier_id=r.id and s.reglee_le is not null)
  from public.dossiers x join public.dossiers r on r.id=coalesce(x.dossier_principal,x.id)
  where x.id=le_dossier),false);
$$;

-- ---------------------------------------------------------------------------
-- 3. Le locataire ouvre une autre candidature
-- ---------------------------------------------------------------------------

-- Depuis un dossier reel, deja rattache, que rien n'a encore signe. Cinq
-- candidatures en cours au plus par recherche : chacune ecrit au garant.
create function public.candidature_ouvrable(le_dossier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select not d.demonstration and d.dossier_principal is null
       and d.agence_id is not null and d.coffre_purge_le is null
       and d.expire_le > now()
       and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant',
                        'transmis', 'refuse')
       and (select count(*)
              from public.candidatures_recherche c
              join public.candidatures_recherche v on v.recherche_id = c.recherche_id
              join public.dossiers x on x.id = v.dossier_id
             where c.dossier_id = d.id and x.expire_le > now()
               and x.statut in ('ouvert', 'depot_en_cours', 'complet',
                                'garant_insuffisant', 'transmis')) < 5
      from public.dossiers d
     where d.id = le_dossier), false);
$$;

-- La demande au garant est possible quand la candidature d'origine a un garant
-- qui y a commence son dossier, et que la nouvelle, rattachee et reglee,
-- n'a encore rien recu de lui. Un refus deja donne ne se redemande pas.
create function public.presentation_possible(le_dossier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select o.email_garant is not null and o.garant_verrouille
       and not o.demonstration and o.coffre_purge_le is null
       and o.expire_le > now() and o.statut <> 'expire'
       and not b.demonstration and b.agence_id is not null and not b.garant_verrouille
       and b.expire_le > now()
       and b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
       and lower(o.email_garant) <> lower(b.email_locataire)
       and not public.dossier_a_regler(b.id) and not public.dossier_a_regler(o.id)
       and not exists(select 1 from public.presentations_garant p
                       where p.dossier_id = b.id and p.etat <> 'demandee')
      from public.candidatures_recherche c
      join public.dossiers b on b.id = c.dossier_id
      join public.dossiers o on o.id = c.origine_id
     where c.dossier_id = le_dossier), false);
$$;

-- Inscrit la demande, et fait repartir vers le garant le lien de sa
-- candidature d'origine : c'est ce courriel qui la lui porte. Verrous dans
-- l'ordre de toute la migration : l'origine, la destination, la demande.
create function public.preparer_presentation(le_dossier uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare l_origine uuid; o public.dossiers; b public.dossiers;
begin
  select c.origine_id into l_origine
    from public.candidatures_recherche c where c.dossier_id = le_dossier;
  if l_origine is null then return false; end if;
  select * into o from public.dossiers where id = l_origine for update;
  select * into b from public.dossiers where id = le_dossier for update;
  if o.id is null or b.id is null or not public.presentation_possible(b.id) then
    return false;
  end if;
  -- Aucun autre lien de garant ne doit ouvrir cette candidature.
  delete from public.jetons_actifs where dossier_id = b.id and partie = 'garant';
  if b.email_garant is distinct from o.email_garant then
    update public.dossiers set email_garant = o.email_garant where id = b.id;
  end if;
  insert into public.presentations_garant(dossier_id, source_id, agence_id)
  values (b.id, o.id, b.agence_id)
  on conflict (dossier_id) do update
    set source_id = excluded.source_id, agence_id = excluded.agence_id,
        demandee_le = clock_timestamp();
  perform public.emettre_jeton(o.id, 'garant', interval '7 days');
  return true;
end;$$;

-- La nouvelle candidature : un dossier neuf au nom du meme locataire, inscrit
-- dans la recherche, rattache dans la meme transaction a l'agence designee
-- (comme `rattacher_mon_dossier`, 0106) ou au logement dont il colle le lien
-- (comme `candidater_au_logement`, 0070). La base tire le `jti` du lien du
-- locataire ; l'application le signe.
create function public.ouvrir_autre_candidature(
  l_agence text default null, le_code text default null, l_origine text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.dossiers; la_recherche uuid; la_cle text; cible public.agences;
  nouveau uuid; la_reference text; le_nom text; j record; demandee boolean;
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  if (l_agence is null) = (le_code is null) then
    raise exception 'Candidature indisponible.' using errcode = '42501';
  end if;
  select * into a from public.dossiers where id = public.dossier_courant() for update;
  if not found or not public.candidature_ouvrable(a.id) then
    raise exception 'Candidature indisponible.' using errcode = '42501';
  end if;

  -- La recherche du dossier, ouverte au besoin. Son verrou met en file les
  -- ouvertures venues de deux candidatures de la meme recherche.
  select c.recherche_id into la_recherche
    from public.candidatures_recherche c where c.dossier_id = a.id;
  if la_recherche is null then
    insert into public.recherches(reglee_le) values (a.paye_le) returning id into la_recherche;
    insert into public.candidatures_recherche(dossier_id, recherche_id)
    values (a.id, la_recherche);
  end if;
  perform 1 from public.recherches r where r.id = la_recherche for update;
  if not public.candidature_ouvrable(a.id) then
    raise exception 'Candidature indisponible.' using errcode = '42501';
  end if;

  if le_code is null then
    la_cle := public.cle_d_invitation(l_agence);
    select ag.* into cible from public.agences ag
     where ag.id = public.agence_de_la_cle(la_cle) and ag.statut = 'verifiee';
    if la_cle is null or cible.id is null then
      raise exception 'Agence verifiee introuvable.' using errcode = '42501';
    end if;
  elsif exists(
    select 1 from public.candidatures_recherche v
      join public.dossiers x on x.id = v.dossier_id
      join public.logements l on l.id = x.logement_id
     where v.recherche_id = la_recherche and l.code_candidature = le_code
       and x.expire_le > now()
       and x.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant',
                        'transmis')) then
    raise exception 'Candidature deja en cours pour ce logement.' using errcode = '42501';
  end if;

  insert into public.dossiers(email_locataire, locataire_nom)
  values (a.email_locataire, a.locataire_nom)
  returning id, reference into nouveau, la_reference;
  insert into public.candidatures_recherche(dossier_id, recherche_id, origine_id)
  values (nouveau, la_recherche, a.id);
  insert into public.langues_dossiers(dossier_id, partie, langue)
  select nouveau, l.partie, l.langue from public.langues_dossiers l where l.dossier_id = a.id;

  if le_code is null then
    update public.dossiers set agence_id = cible.id, rattache_par_locataire = true
     where id = nouveau;
    perform public.recalculer_dossier(nouveau);
    le_nom := cible.nom;
  else
    -- La mesure du parcours lit d'ou vient ce rattachement (0109, 0110).
    perform set_config('cloison.origine_candidature',
      case when l_origine = 'fiche' then 'fiche' else '' end, true);
    le_nom := public.rattacher_au_logement_par_code(nouveau, le_code);
    perform set_config('cloison.origine_candidature', '', true);
  end if;
  perform public.inscrire_etape_parcours(nouveau, 'candidature_ailleurs');

  select e.jti, e.expire_le into j
    from public.emettre_jeton(nouveau, 'locataire', interval '7 days') e;
  demandee := public.preparer_presentation(nouveau);
  return jsonb_build_object('dossier', nouveau, 'reference', la_reference,
    'jti', j.jti, 'expire_le', j.expire_le, 'agence', le_nom, 'demande', demandee);
end;$$;

-- Passer d'une candidature a l'autre sans repasser par le courriel : le lien
-- en cours de l'autre candidature, ou un lien neuf s'il n'en reste pas.
-- Rien n'est revoque tant qu'un lien vit encore.
create function public.entrer_dans_candidature(le_dossier uuid)
returns table(jti uuid, expire_le timestamptz)
language plpgsql security definer set search_path = '' as $$
declare moi uuid := public.dossier_courant();
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  if le_dossier is null or le_dossier = moi or not exists(
    select 1 from public.candidatures_recherche c
      join public.candidatures_recherche v on v.recherche_id = c.recherche_id
      join public.dossiers x on x.id = v.dossier_id
     where c.dossier_id = moi and v.dossier_id = le_dossier
       and x.expire_le > now() and x.statut <> 'expire' and x.coffre_purge_le is null) then
    raise exception 'Candidature indisponible.' using errcode = '42501';
  end if;
  return query
    select t.jti, t.expire_le from public.jetons_actifs t
     where t.dossier_id = le_dossier and t.partie = 'locataire'
       and t.expire_le > now() + interval '1 hour';
  if not found then
    return query
      select e.jti, e.expire_le
        from public.emettre_jeton(le_dossier, 'locataire', interval '7 days') e;
  end if;
end;$$;

-- Le locataire demande, ou redemande, a son garant de presenter son dossier.
-- Rend la candidature d'origine : c'est son lien qui repart vers le garant,
-- et l'application en reprend aussitot la livraison.
create function public.demander_presentation() returns uuid
language plpgsql security definer set search_path = '' as $$
declare moi uuid := public.dossier_courant();
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  if not public.preparer_presentation(moi) then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  return (select c.origine_id from public.candidatures_recherche c where c.dossier_id = moi);
end;$$;

-- Il y renonce tant que le garant n'a pas repondu, pour en designer un autre.
create function public.retirer_demande_presentation() returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.dossiers; retirees integer;
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select * into b from public.dossiers where id = public.dossier_courant() for update;
  delete from public.presentations_garant p
   where p.dossier_id = b.id and p.etat = 'demandee';
  get diagnostics retirees = row_count;
  if retirees = 0 then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  if b.email_garant is not null and not b.garant_verrouille
     and b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant') then
    update public.dossiers set email_garant = null where id = b.id;
  end if;
  return true;
end;$$;

-- Ce que le locataire voit de sa recherche : ses candidatures, ce que la base
-- dit du paiement de celle-ci, et ou en est la demande faite a son garant.
-- Jamais rien des pieces, ni de la candidature d'origine au-dela de l'adresse
-- du garant, qu'il a lui-meme designe.
create function public.mes_candidatures() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  moi uuid := public.dossier_courant(); la_recherche uuid; l_origine uuid;
  p public.presentations_garant; vivante boolean; proposable boolean;
begin
  if moi is null or public.partie_courante() is distinct from 'locataire' then
    return null;
  end if;
  select c.recherche_id, c.origine_id into la_recherche, l_origine
    from public.candidatures_recherche c where c.dossier_id = moi;
  select * into p from public.presentations_garant where dossier_id = moi;
  -- Une demande dont la candidature d'origine n'existe plus ne dit plus rien.
  vivante := p.dossier_id is not null and (p.etat <> 'demandee' or exists(
    select 1 from public.dossiers o
     where o.id = p.source_id and o.expire_le > now() and o.statut <> 'expire'));
  proposable := not vivante and public.presentation_possible(moi);
  return jsonb_build_object(
    'a_regler', public.dossier_a_regler(moi),
    -- Une candidature de plus serait-elle deja couverte ? Oui si la recherche
    -- est reglee, ou si ce dossier l'est : la recherche naitrait reglee.
    'reglee', exists(select 1 from public.recherches s
                      where s.id = la_recherche and s.reglee_le is not null)
              or exists(select 1 from public.dossiers d
                         where d.id = moi and d.paye_le is not null),
    'ouvrable', public.candidature_ouvrable(moi),
    'candidatures', coalesce((
      select jsonb_agg(jsonb_build_object(
          'dossier', x.id, 'reference', x.reference, 'agence', ag.nom,
          'logement', l.libelle, 'statut', x.statut, 'ouverte_le', x.cree_le,
          'courante', x.id = moi) order by x.cree_le, x.id)
        from public.candidatures_recherche v
        join public.dossiers x on x.id = v.dossier_id
        left join public.agences ag on ag.id = x.agence_id
        left join public.logements l on l.id = x.logement_id
       where v.recherche_id = la_recherche and x.expire_le > now()
         and x.statut <> 'expire' and x.coffre_purge_le is null), '[]'::jsonb),
    'presentation', case when vivante then jsonb_build_object(
      'etat', p.etat, 'demandee_le', p.demandee_le, 'repondue_le', p.repondue_le,
      'agence', (select ag.nom from public.agences ag where ag.id = p.agence_id),
      'garant', (select o.email_garant from public.dossiers o where o.id = p.source_id)) end,
    'proposable', proposable,
    'garant_origine', case when proposable then
      (select o.email_garant from public.dossiers o where o.id = l_origine) end);
end;$$;

-- ---------------------------------------------------------------------------
-- 4. Le garant repond, depuis sa candidature d'origine
-- ---------------------------------------------------------------------------
--
-- Les quatre fonctions du garant lisent la demande par le dossier de son lien :
-- il ne repond qu'a une demande dont sa candidature est la source. Elles
-- verrouillent dans le meme ordre que le locataire.

-- Son accord. Il fige le garant de la nouvelle candidature : entre l'accord
-- et la premiere piece copiee, le locataire ne peut plus en designer un autre.
create function public.accepter_presentation(le_dossier uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.dossiers; b public.dossiers; p public.presentations_garant;
begin
  if public.partie_courante() is distinct from 'garant' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select * into a from public.dossiers where id = public.dossier_courant() for update;
  select * into b from public.dossiers where id = le_dossier for update;
  select * into p from public.presentations_garant
   where dossier_id = le_dossier and source_id = a.id for update;
  if p.dossier_id is null or b.id is null or p.etat <> 'demandee'
     or b.demonstration or b.expire_le <= now()
     or b.statut not in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
     or b.agence_id is distinct from p.agence_id
     or b.email_garant is null or a.email_garant is null
     or lower(b.email_garant) <> lower(a.email_garant)
     or public.dossier_a_regler(b.id) then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  update public.presentations_garant
     set etat = 'acceptee', repondue_le = clock_timestamp(),
         consentement_version = 'presentation-v1'
   where dossier_id = b.id;
  update public.dossiers set garant_verrouille = true where id = b.id and not garant_verrouille;
  perform public.inscrire_etape_parcours(b.id, 'dossier_presente');
  return true;
end;$$;

-- Son refus. Le locataire en est prevenu et peut designer quelqu'un d'autre.
create function public.refuser_presentation(le_dossier uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.dossiers; b public.dossiers; p public.presentations_garant;
begin
  if public.partie_courante() is distinct from 'garant' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select * into a from public.dossiers where id = public.dossier_courant() for update;
  select * into b from public.dossiers where id = le_dossier for update;
  select * into p from public.presentations_garant
   where dossier_id = le_dossier and source_id = a.id for update;
  if p.dossier_id is null or b.id is null or p.etat <> 'demandee' then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  update public.presentations_garant
     set etat = 'refusee', repondue_le = clock_timestamp()
   where dossier_id = b.id;
  perform public.inscrire_etape_parcours(b.id, 'presentation_refusee');
  if not b.garant_verrouille and b.expire_le > now()
     and b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant') then
    delete from public.jetons_actifs where dossier_id = b.id and partie = 'garant';
    update public.dossiers set email_garant = null where id = b.id;
    if not b.demonstration then
      insert into public.notifications_statut(dossier_id, statut)
      values (b.id, 'presentation_refusee');
    end if;
  end if;
  return true;
end;$$;

-- Le lien du garant vers la nouvelle candidature, le temps de la copie :
-- l'application le signe pour y deposer ses pieces. La base tire le `jti`,
-- ou rend celui qui vit encore. Apres la fin de la copie, plus rien ne passe
-- d'une candidature a l'autre par ici.
create function public.ouvrir_presentation(le_dossier uuid)
returns table(jti uuid, expire_le timestamptz)
language plpgsql security definer set search_path = '' as $$
declare a public.dossiers; b public.dossiers; p public.presentations_garant;
begin
  if public.partie_courante() is distinct from 'garant' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select * into a from public.dossiers where id = public.dossier_courant() for update;
  select * into b from public.dossiers where id = le_dossier for update;
  select * into p from public.presentations_garant
   where dossier_id = le_dossier and source_id = a.id for update;
  if p.dossier_id is null or b.id is null or p.etat <> 'acceptee'
     or p.terminee_le is not null or b.expire_le <= now()
     or b.statut not in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant') then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  return query
    select t.jti, t.expire_le from public.jetons_actifs t
     where t.dossier_id = b.id and t.partie = 'garant'
       and t.expire_le > now() + interval '1 hour';
  if not found then
    return query
      select e.jti, e.expire_le
        from public.emettre_jeton(b.id, 'garant', interval '7 days') e;
  end if;
end;$$;

-- La copie est finie. Son bilan se compte ici, sur les provenances inscrites ;
-- seul le nombre de pieces restees en echec vient de l'application. Rend une
-- derniere fois le lien de la nouvelle candidature : le garant y continue.
create function public.terminer_presentation(le_dossier uuid, les_echecs integer)
returns table(jti uuid, expire_le timestamptz)
language plpgsql security definer set search_path = '' as $$
declare a public.dossiers; b public.dossiers; p public.presentations_garant;
begin
  if public.partie_courante() is distinct from 'garant' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select * into a from public.dossiers where id = public.dossier_courant() for update;
  select * into b from public.dossiers where id = le_dossier for update;
  select * into p from public.presentations_garant
   where dossier_id = le_dossier and source_id = a.id for update;
  if p.dossier_id is null or b.id is null or p.etat <> 'acceptee'
     or p.terminee_le is not null or b.expire_le <= now()
     or les_echecs is null or les_echecs not between 0 and 20 then
    raise exception 'Presentation indisponible.' using errcode = '42501';
  end if;
  update public.presentations_garant
     set terminee_le = clock_timestamp(), pieces_en_echec = les_echecs,
         pieces_copiees = (select count(*) from public.provenances_pieces v
                            where v.dossier_id = b.id
                              and v.consentement_version = 'presentation-v1')
   where dossier_id = b.id;
  return query
    select t.jti, t.expire_le from public.jetons_actifs t
     where t.dossier_id = b.id and t.partie = 'garant'
       and t.expire_le > now() + interval '1 hour';
  if not found then
    return query
      select e.jti, e.expire_le
        from public.emettre_jeton(b.id, 'garant', interval '7 days') e;
  end if;
end;$$;

-- Ce que le garant voit : les demandes dont sa candidature est la source, avec
-- leur reponse, et, dans une candidature nee d'une presentation, d'ou viennent
-- ses pieces. Une demande dont la candidature n'attend plus rien ne s'affiche
-- plus. `attendue` sert au garant arrive dans la nouvelle candidature par un
-- autre chemin (« Retrouver mon dossier ») : la demande l'attend ailleurs, et
-- son espace le lui dit plutot que de le laisser tout redeposer.
create function public.mes_presentations() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare moi uuid := public.dossier_courant(); g public.dossiers;
begin
  if moi is null or public.partie_courante() is distinct from 'garant' then
    return null;
  end if;
  select * into g from public.dossiers where id = moi;
  return jsonb_build_object(
    'demandes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'dossier', b.id, 'agence', ag.nom, 'logement', l.libelle,
          'locataire', b.email_locataire, 'etat', p.etat,
          'demandee_le', p.demandee_le, 'repondue_le', p.repondue_le,
          'terminee_le', p.terminee_le,
          'copiees', coalesce(p.pieces_copiees, (
            select count(*) from public.provenances_pieces v
             where v.dossier_id = b.id and v.consentement_version = 'presentation-v1')),
          'echecs', p.pieces_en_echec,
          'a_copier', case when p.etat = 'refusee' or p.terminee_le is not null then 0 else (
            select count(*) from public.pieces s
             where s.dossier_id = moi and not exists(
               select 1 from public.provenances_pieces v
                where v.dossier_id = b.id and v.source_piece_id = s.id)) end
        ) order by p.demandee_le, b.id)
        from public.presentations_garant p
        join public.dossiers b on b.id = p.dossier_id
        join public.agences ag on ag.id = p.agence_id
        left join public.logements l on l.id = b.logement_id
       where p.source_id = moi and b.expire_le > now() and b.coffre_purge_le is null
         and case p.etat
               when 'demandee' then
                 b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
                 and b.agence_id = p.agence_id and not b.demonstration
                 and lower(b.email_garant) = lower(g.email_garant)
                 and not public.dossier_a_regler(b.id)
               when 'acceptee' then
                 p.terminee_le is not null
                 or b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
               else true end), '[]'::jsonb),
    'recue', (
      select jsonb_build_object('agence', ag.nom, 'acceptee_le', p.repondue_le,
          'terminee_le', p.terminee_le, 'copiees', p.pieces_copiees,
          'echecs', p.pieces_en_echec, 'origine', o.reference)
        from public.presentations_garant p
        join public.agences ag on ag.id = p.agence_id
        left join public.dossiers o on o.id = p.source_id
       where p.dossier_id = moi and p.etat = 'acceptee'),
    'attendue', (
      select ag.nom
        from public.presentations_garant p
        join public.agences ag on ag.id = p.agence_id
        join public.dossiers o on o.id = p.source_id
       where p.dossier_id = moi and p.etat = 'demandee'
         and o.expire_le > now() and o.statut <> 'expire' and o.coffre_purge_le is null
         and g.expire_le > now()
         and g.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')));
end;$$;

-- Designer un garant par le formulaire habituel, ou changer celui de la
-- candidature d'origine, c'est renoncer a la demande en cours.
create function public.retirer_presentation_caduque() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_garant is distinct from old.email_garant then
    delete from public.presentations_garant p
     where p.etat = 'demandee' and (p.dossier_id = new.id or p.source_id = new.id);
  end if;
  return null;
end;$$;
create trigger presentation_suit_le_garant after update of email_garant on public.dossiers
  for each row execute function public.retirer_presentation_caduque();

-- ---------------------------------------------------------------------------
-- 5. La copie : une provenance sous un accord en cours
-- ---------------------------------------------------------------------------

alter table public.provenances_pieces
  drop constraint provenances_pieces_consentement_version_check;
alter table public.provenances_pieces
  add constraint provenances_pieces_consentement_version_check
  check (consentement_version in ('copie-v1', 'presentation-v1'));

-- Corps de la 0056, un consentement de plus. Une copie de presentation n'entre
-- que sous un accord du garant pour ces deux candidatures, tant que la copie
-- n'est pas declaree finie. La copie volontaire, piece par piece, ne change pas.
create or replace function public.inscrire_provenance_piece() returns trigger
language plpgsql security definer set search_path='' as $$
declare c jsonb; p public.pieces; source uuid;
begin
 c:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 if not coalesce(c ? 'copie_version',false) then return new;end if;
 if current_setting('role',true)<>'depot_piece'
 or coalesce(c->>'copie_version' not in ('copie-v1','presentation-v1'),true)
 or c->>'copie_empreinte' is null or c->>'copie_empreinte' !~ '^[a-f0-9]{64}$' then
  raise exception 'Copie non autorisee';end if;
 source:=(c->>'copie_dossier')::uuid;
 if source is null or source=new.dossier_id then raise exception 'Copie non autorisee';end if;
 perform 1 from public.dossiers where id=source and expire_le>clock_timestamp() and coffre_purge_le is null for share;
 if not found then raise exception 'Copie non autorisee';end if;
 perform 1 from public.jetons_actifs where dossier_id=source and partie='garant'
 and jti=(c->>'copie_jti')::uuid and expire_le>clock_timestamp() for share;
 if not found then raise exception 'Copie non autorisee';end if;
 select * into p from public.pieces where id=(c->>'copie_piece')::uuid and dossier_id=source for share;
 if not found or p.type is distinct from new.type or p.type_reel is distinct from new.type_reel or p.taille_octets is distinct from new.taille_octets
 or p.nombre_documents is distinct from new.nombre_documents then raise exception 'Copie non autorisee';end if;
 if not exists(select 1 from public.dossiers d join public.jetons_actifs j on j.dossier_id=d.id
 where d.id=source and d.expire_le>clock_timestamp() and d.coffre_purge_le is null
 and j.partie='garant' and j.jti=(c->>'copie_jti')::uuid and j.expire_le>clock_timestamp()) then raise exception 'Copie non autorisee';end if;
 if c->>'copie_version'='presentation-v1' then
  perform 1 from public.presentations_garant g where g.dossier_id=new.dossier_id and g.source_id=source
  and g.etat='acceptee' and g.terminee_le is null for share;
  if not found then raise exception 'Copie non autorisee';end if;
 end if;
 insert into public.provenances_pieces(piece_id,dossier_id,source_piece_id,source_deposee_le,empreinte_original,consentement_version)
 values(new.id,new.dossier_id,p.id,p.depose_le,c->>'copie_empreinte',c->>'copie_version');
 return new;
exception when invalid_text_representation then raise exception 'Copie non autorisee';
end;$$;

-- ---------------------------------------------------------------------------
-- 6. Les courriels : la demande, son rappel, le lien de la suite, le refus
-- ---------------------------------------------------------------------------

-- L'agence de la demande la plus recente qui attend le garant, lue du cote
-- que l'appelant nomme. Du cote de la source, le lien qui repart vers le
-- garant porte alors la demande. Du cote de la destination, la relance de
-- depot la lui rappelle au lieu de lui parler de pieces a deposer.
create function public.demande_de_presentation(le_dossier uuid, a_la_source boolean)
returns text language sql stable security definer set search_path = '' as $$
  select ag.nom
    from public.presentations_garant p
    join public.dossiers b on b.id = p.dossier_id
    join public.dossiers o on o.id = p.source_id
    join public.agences ag on ag.id = p.agence_id
   where p.etat = 'demandee' and a_la_source is not null
     and case when a_la_source then p.source_id else p.dossier_id end = le_dossier
     and b.expire_le > now() and o.expire_le > now() and o.statut <> 'expire'
     and b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
   order by p.demandee_le desc, p.dossier_id
   limit 1;
$$;

-- L'agence a qui le garant de ce dossier a accepte de presenter le sien. Le
-- lien de cette candidature, que la copie fait partir vers lui, ne l'invite
-- alors plus a deposer des pieces : elles viennent d'y etre copiees. Tant
-- que la candidature est ouverte, et que son garant est bien celui que
-- l'accord a fige.
create function public.presentation_recue(le_dossier uuid)
returns text language sql stable security definer set search_path = '' as $$
  select ag.nom
    from public.presentations_garant p
    join public.dossiers b on b.id = p.dossier_id
    join public.agences ag on ag.id = p.agence_id
   where p.dossier_id = le_dossier and p.etat = 'acceptee'
     and b.garant_verrouille and b.expire_le > now()
     and b.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant');
$$;

-- Meme fonction qu'en 0114, un evenement de plus : `presentation_refusee`, que
-- `refuser_presentation` programme. Il reste valable tant que le refus tient
-- et que le locataire n'a designe personne d'autre. Seul le locataire a un
-- courriel pour lui.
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
      'secondaire',d.dossier_principal is not null),
    array(select u.email from public.membres_agence m
      join auth.users u on u.id=m.utilisateur_id
      join public.agences a on a.id=m.agence_id
      left join public.preferences_notifications p on p.utilisateur_id=m.utilisateur_id
      where a.id=d.agence_id and a.statut='verifiee'
      and u.email_confirmed_at is not null
      and split_part(lower(u.email),'@',2)=lower(a.domaine)
      and (coalesce(p.mode,'tous')='tous' or (p.mode='mes' and exists(
        select 1 from public.affectations_dossiers f where f.dossier_id=d.id and f.membre_id=m.utilisateur_id))))
  from public.notifications_statut n join public.dossiers d on d.id=n.dossier_id
  where d.expire_le > now() and (le_dossier is null or n.dossier_id=le_dossier)
  order by n.cree_le,n.id limit 20;
$$;
revoke all on function public.notifications_a_livrer(uuid) from public,anon,authenticated,porteur_lien,depot_piece;
grant execute on function public.notifications_a_livrer(uuid) to serveur;

-- ---------------------------------------------------------------------------
-- 7. La mesure du parcours
-- ---------------------------------------------------------------------------

-- Trois etapes de plus au journal de la 0109 : une candidature ouverte depuis
-- une autre, un dossier que son garant a accepte de presenter, une demande
-- qu'il a refusee. Toujours sans detail : rien ne relie deux parcours entre
-- eux, et la recherche n'y figure pas.
alter table public.journal_parcours drop constraint journal_parcours_etape_check;
alter table public.journal_parcours add constraint journal_parcours_etape_check
  check (etape in (
    'cree', 'rattache', 'garant_designe', 'paye', 'premier_depot', 'complet',
    'garant_insuffisant', 'complement_demande', 'pris', 'refuse', 'clos',
    'acte_prepare', 'acte_refuse', 'acte_valide', 'acte_signe', 'acte_regle', 'purge',
    'garantie_declaree', 'dossier_locataire_partage',
    'agence_invitee', 'bailleur_particulier',
    'candidature_ailleurs', 'dossier_presente', 'presentation_refusee'
  ));

-- Memes regroupements qu'en 0114, trois compteurs de plus, a la suite des
-- compteurs existants. Le type rendu change : la fonction est recreee. Les
-- deux lectures de l'exploitant la lisent par nom de colonne et n'ont pas a
-- changer ; le code deja deploye ignore les colonnes qu'il ne connait pas.
drop function public.pilote_regroupements(integer);
create function public.pilote_regroupements(les_semaines integer)
returns table (
  regroupement text, semaine date, agence_id uuid, agence text,
  crees integer, origine_agence integer, origine_candidature integer, origine_fiche integer,
  origine_domaine integer,
  garants_designes integer, payes integer, premiers_depots integer, complets integer,
  garants_insuffisants integer, complements integer, pris integer, refuses integer,
  clos integer, actes_prepares integer, actes_refuses integer, actes_valides integer,
  actes_signes integer, actes_regles integer, purges_sans_issue integer, en_cours integer,
  garanties_declarees integer, dossiers_locataire_partages integer,
  origine_invitation integer, agences_invitees integer, bailleurs_particuliers integer,
  candidatures_ailleurs integer, dossiers_presentes integer, presentations_refusees integer,
  h_garant numeric, h_depot numeric, h_complet numeric, h_creation_complet numeric,
  h_decision numeric, h_acte numeric, h_validation numeric, h_signature numeric,
  h_reglement numeric, h_total numeric
)
language sql stable security definer set search_path = '' as $$
  with cohortes as (
    select j.parcours, j.heure as cree, j.detail as ouverture
      from public.journal_parcours j
     where j.etape = 'cree'
       and j.heure >= (date_trunc('week', now() at time zone 'Europe/Paris')
                       - make_interval(weeks => les_semaines - 1)) at time zone 'Europe/Paris'
  ), p as (
    select c.parcours, c.cree, c.ouverture,
      date_trunc('week', c.cree at time zone 'Europe/Paris')::date as semaine,
      (array_agg(j.agence_id order by j.id) filter (where j.agence_id is not null))[1] as agence_id,
      min(j.detail) filter (where j.etape = 'rattache') as rattachement,
      min(j.heure) filter (where j.etape = 'garant_designe') as garant_designe,
      min(j.heure) filter (where j.etape = 'paye') as paye,
      min(j.heure) filter (where j.etape = 'premier_depot') as premier_depot,
      min(j.heure) filter (where j.etape = 'complet') as complet,
      min(j.heure) filter (where j.etape = 'garant_insuffisant') as garant_insuffisant,
      count(*) filter (where j.etape = 'complement_demande') as complements,
      min(j.heure) filter (where j.etape = 'pris') as pris,
      min(j.heure) filter (where j.etape = 'refuse') as refuse,
      min(j.heure) filter (where j.etape = 'clos') as clos,
      min(j.heure) filter (where j.etape = 'acte_prepare') as acte_prepare,
      min(j.heure) filter (where j.etape = 'acte_refuse') as acte_refuse,
      min(j.heure) filter (where j.etape = 'acte_valide') as acte_valide,
      min(j.heure) filter (where j.etape = 'acte_signe') as acte_signe,
      min(j.heure) filter (where j.etape = 'acte_regle') as acte_regle,
      min(j.heure) filter (where j.etape = 'purge') as purge,
      min(j.heure) filter (where j.etape = 'garantie_declaree') as garantie_declaree,
      min(j.heure) filter (where j.etape = 'dossier_locataire_partage') as dossier_locataire_partage,
      min(j.heure) filter (where j.etape = 'agence_invitee') as agence_invitee,
      min(j.heure) filter (where j.etape = 'bailleur_particulier') as bailleur_particulier,
      min(j.heure) filter (where j.etape = 'candidature_ailleurs') as candidature_ailleurs,
      min(j.heure) filter (where j.etape = 'dossier_presente') as dossier_presente,
      min(j.heure) filter (where j.etape = 'presentation_refusee') as presentation_refusee
      from cohortes c
      join public.journal_parcours j on j.parcours = c.parcours
     group by c.parcours, c.cree, c.ouverture
  ), d as (
    select p.*,
      public.heures_entre(p.cree, p.garant_designe) as d_garant,
      public.heures_entre(p.garant_designe, p.premier_depot) as d_depot,
      public.heures_entre(p.premier_depot, p.complet) as d_complet,
      public.heures_entre(p.cree, p.complet) as d_creation_complet,
      public.heures_entre(p.complet, least(p.pris, p.refuse)) as d_decision,
      public.heures_entre(p.pris, p.acte_prepare) as d_acte,
      public.heures_entre(p.acte_prepare, p.acte_valide) as d_validation,
      public.heures_entre(p.acte_valide, p.acte_signe) as d_signature,
      public.heures_entre(p.acte_signe, p.acte_regle) as d_reglement,
      public.heures_entre(p.cree, p.acte_signe) as d_total
      from p
  )
  select
    case when grouping(d.semaine) = 0 and grouping(d.agence_id) = 0 then 'semaine_agence'
         when grouping(d.semaine) = 0 then 'semaine'
         when grouping(d.agence_id) = 0 then 'agence'
         else 'total' end,
    d.semaine,
    d.agence_id,
    case when grouping(d.agence_id) = 0 then max(a.nom) end,
    count(*)::integer,
    (count(*) filter (where d.ouverture = 'agence'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'candidature'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'fiche'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'domaine'))::integer,
    count(d.garant_designe)::integer,
    count(d.paye)::integer,
    count(d.premier_depot)::integer,
    count(d.complet)::integer,
    count(d.garant_insuffisant)::integer,
    coalesce(sum(d.complements), 0)::integer,
    count(d.pris)::integer,
    count(d.refuse)::integer,
    count(d.clos)::integer,
    count(d.acte_prepare)::integer,
    count(d.acte_refuse)::integer,
    count(d.acte_valide)::integer,
    count(d.acte_signe)::integer,
    count(d.acte_regle)::integer,
    (count(*) filter (where d.purge is not null and d.refuse is null and d.clos is null
                        and d.acte_signe is null))::integer,
    (count(*) filter (where d.purge is null and d.refuse is null and d.clos is null
                        and d.acte_signe is null))::integer,
    count(d.garantie_declaree)::integer,
    count(d.dossier_locataire_partage)::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'invitation'))::integer,
    count(d.agence_invitee)::integer,
    count(d.bailleur_particulier)::integer,
    count(d.candidature_ailleurs)::integer,
    count(d.dossier_presente)::integer,
    count(d.presentation_refusee)::integer,
    round((percentile_cont(0.5) within group (order by d.d_garant))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_depot))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_complet))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_creation_complet))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_decision))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_acte))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_validation))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_signature))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_reglement))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_total))::numeric, 1)
    from d
    left join public.agences a on a.id = d.agence_id
   group by grouping sets ((d.semaine, d.agence_id), (d.semaine), (d.agence_id), ());
$$;

-- ---------------------------------------------------------------------------
-- 8. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.fermer_recherche_vide(),
  public.oublier_candidature_purgee(),
  public.regler_la_recherche(),
  public.dossier_a_regler(uuid),
  public.candidature_ouvrable(uuid),
  public.presentation_possible(uuid),
  public.preparer_presentation(uuid),
  public.ouvrir_autre_candidature(text, text, text),
  public.entrer_dans_candidature(uuid),
  public.demander_presentation(),
  public.retirer_demande_presentation(),
  public.mes_candidatures(),
  public.accepter_presentation(uuid),
  public.refuser_presentation(uuid),
  public.ouvrir_presentation(uuid),
  public.terminer_presentation(uuid, integer),
  public.mes_presentations(),
  public.retirer_presentation_caduque(),
  public.inscrire_provenance_piece(),
  public.demande_de_presentation(uuid, boolean),
  public.presentation_recue(uuid),
  public.pilote_regroupements(integer)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.ouvrir_autre_candidature(text, text, text),
  public.entrer_dans_candidature(uuid),
  public.demander_presentation(),
  public.retirer_demande_presentation(),
  public.mes_candidatures(),
  public.accepter_presentation(uuid),
  public.refuser_presentation(uuid),
  public.ouvrir_presentation(uuid),
  public.terminer_presentation(uuid, integer),
  public.mes_presentations()
  to porteur_lien;

grant execute on function
  public.demande_de_presentation(uuid, boolean),
  public.presentation_recue(uuid)
  to serveur;

notify pgrst, 'reload schema';
