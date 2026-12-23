-- Le justificatif d'identite a usage unique (ADR 0038).
--
-- Le garant peut deposer, a la place de la copie de sa carte, un justificatif
-- d'identite a usage unique cree dans l'application France Identite. Rien ne
-- change dans le coffre : c'est une piece d'identite comme une autre, deposee,
-- chiffree et montree a l'agence de la meme facon, et que Cloison ne lit pas.
--
-- Une seule chose manquait, pour l'agence qui lui prefere la copie d'un titre :
-- de quoi le dire. Les trois motifs d'une demande de remplacement (0045)
-- disent qu'un document est illisible, incomplet ou incorrect, et un
-- justificatif en regle n'est rien de cela. Le garant qui lirait « Document
-- incorrect » en creerait un second, et le dossier ferait un aller-retour de
-- plus.
--
-- Cette migration ajoute un quatrieme motif, `copie_titre`, reserve a la piece
-- d'identite :
--
--   1. la liste des motifs s'etend a partir de la contrainte en place ;
--   2. une seconde contrainte attache ce motif a la piece d'identite ;
--   3. `demander_complement` (0084) l'accepte pour elle seule.
--
-- La suite du parcours d'un complement ne lit pas le motif : fournir, valider,
-- refuser, notifier et relancer restent ceux de la 0045 et de ses suites.

-- ---------------------------------------------------------------------------
-- 1. Un motif de plus, a partir de la liste en place
-- ---------------------------------------------------------------------------

-- Comme en 0090 et en 0117 : une liste ecrite en dur effacerait ce qu'une
-- migration voisine y aurait ajoute.
do $$
declare
  definition text;
  valeurs text[];
begin
  select pg_get_constraintdef(c.oid) into definition from pg_catalog.pg_constraint c
   where c.conrelid = 'public.complements_documentaires'::regclass
     and c.conname = 'complements_documentaires_motif_check';
  if definition is null then raise exception 'Contrainte des motifs introuvable.'; end if;
  select array_agg(m[1]) into valeurs
    from regexp_matches(definition, '''([a-z0-9_]+)''::text', 'g') m;
  if valeurs is null or not ('illisible' = any(valeurs)) then
    raise exception 'Contrainte des motifs illisible.';
  end if;
  if not ('copie_titre' = any(valeurs)) then
    valeurs := valeurs || 'copie_titre'::text;
    alter table public.complements_documentaires
      drop constraint complements_documentaires_motif_check;
    execute format(
      'alter table public.complements_documentaires add constraint %I check (motif in (%s))',
      'complements_documentaires_motif_check',
      (select string_agg(quote_literal(a), ',' order by o)
         from unnest(valeurs) with ordinality x(a, o)));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Ce motif ne vaut que pour la piece d'identite
-- ---------------------------------------------------------------------------

-- Dans la table et non dans la seule fonction : une ecriture qui ne passerait
-- pas par `demander_complement` ne poserait pas non plus ce motif ailleurs.
alter table public.complements_documentaires
  add constraint complements_copie_titre_identite
  check (motif <> 'copie_titre' or nature = 'piece_identite');

-- ---------------------------------------------------------------------------
-- 3. La demande de l'agence l'accepte, pour cette piece seulement
-- ---------------------------------------------------------------------------

-- La fonction remplacee doit etre celle de la 0084 : son corps est repris ici
-- en entier, et le reprendre par-dessus une version que ce depot ne connait
-- pas l'effacerait sans bruit.
do $$
begin
  if position('le_motif not in (''illisible'',''incomplet'',''incorrect'')'
       in pg_get_functiondef('public.demander_complement(uuid,text)'::regprocedure)) = 0 then
    raise exception 'demander_complement n''est plus celle de la 0084 : interrompre et examiner.';
  end if;
end;
$$;

-- Le corps de la 0084, a deux lignes pres : la liste des motifs, et le refus
-- de `copie_titre` pour une piece qui n'est pas la piece d'identite. Un motif
-- refuse rend `false`, comme un motif inconnu, sans rien ecrire.
create or replace function public.demander_complement(la_piece uuid,le_motif text)
returns boolean language plpgsql security definer set search_path='' as $$
declare d uuid;p public.pieces;racine uuid;
begin
 select dossier_id into d from public.pieces where id=la_piece;
 perform 1 from public.dossiers where id=d and agence_id=public.agence_courante()
  and expire_le>now() and statut in ('depot_en_cours','complet','garant_insuffisant','transmis') for update;
 if not found then return false;end if;
 select * into p from public.pieces where id=la_piece and dossier_id=d;
 if not found or le_motif is null
  or le_motif not in ('illisible','incomplet','incorrect','copie_titre')
  or (le_motif='copie_titre' and p.type<>'piece_identite') then return false;end if;
 if exists(select 1 from public.complements_documentaires where piece_initiale=la_piece) then return false;end if;
 insert into public.complements_documentaires(dossier_id,piece_initiale,pieces_ecartees,nature,motif,demande_par)
 values(d,la_piece,array[la_piece],p.type,le_motif,auth.uid());
 update public.dossiers set statut='depot_en_cours' where id=d;
 select coalesce(g.dossier_principal,g.id) into racine from public.dossiers g where g.id=d;
 update public.dossiers set statut='depot_en_cours'
  where (id=racine or dossier_principal=racine) and id<>d and statut='transmis';
 perform public.journaliser(d,'complement_demande',la_piece);
 insert into public.notifications_statut(dossier_id,statut,complement_id,cree_le)
 select d,'complement_demande',c.id,clock_timestamp() from public.complements_documentaires c
 join public.dossiers dossier on dossier.id=c.dossier_id where c.piece_initiale=la_piece and not dossier.demonstration;
 return true;
end $$;

notify pgrst, 'reload schema';
