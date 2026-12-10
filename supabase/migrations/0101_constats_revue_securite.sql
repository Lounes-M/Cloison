-- Les deux constats laisses ouverts par la revue de securite du 24 novembre
-- 2026, eprouves dans `tests/constats-revue-securite-sql.test.ts`.
--
-- 1. Le budget des lectures par IA, separe par usage.
--    Les lectures demandees par le garant (0088) et celles de l'agence (0047,
--    0095) consommaient un meme plafond global de 100 pieces par dix minutes.
--    Hors agence, n'importe qui ouvre un dossier : des garants nombreux
--    pouvaient donc priver les agences de la lecture et de la comparaison
--    pendant toute la fenetre. Le garant a desormais son propre plafond
--    global (`ocr:global:garants`, 50 pieces par dix minutes) ; le plafond
--    `ocr:global:partage` ne compte plus que les demandes des agences, et
--    reste a 100. Les plafonds par dossier, par acteur et par agence ne
--    changent pas. Le prestataire recoit au plus 150 pieces par fenetre.
--
-- 2. La colocation dont un dossier est pris ne se defait plus.
--    Supprimer une colocation detachait ses dossiers (`on delete set null`),
--    et le garant commun revenait a un seul colocataire (0094). Pour un
--    dossier deja pris dont l'acte restait a preparer, la redaction changeait
--    derriere le garant : plus de colocation, plus de colocataires nommes.
--    Detacher le dossier seul (`update dossiers set colocation_id = null`)
--    avait le meme effet. Les deux gestes sont refuses des qu'un dossier est
--    transmis ou signe, comme l'est deja le changement de solvabilite (0094).
--    La purge n'est pas concernee : elle supprime les dossiers, qui ne
--    retiennent alors plus rien, et la colocation leur survit.

-- ---------------------------------------------------------------------------
-- 1. Un budget global pour les garants, un autre pour les agences
-- ---------------------------------------------------------------------------

-- Le corps de la 0088, a une cle pres : le compteur global du garant. Le
-- verrou reste commun aux lectures par IA, pour que le menage des fenetres
-- echues ne se croise pas.
create or replace function public.reserver_lecture_ia_garant(la_piece uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare
 dossier uuid; sujet text; limite integer; atteint integer;
 v_fenetre timestamptz := date_bin(interval '10 minutes',clock_timestamp(),timestamptz 'epoch');
begin
 if public.dossier_courant() is null or public.partie_courante() is distinct from 'garant' then
   return false;
 end if;
 select d.id into dossier from public.pieces p
 join public.dossiers d on d.id=p.dossier_id
 where p.id=la_piece and d.id=public.dossier_courant()
 and p.type in ('bulletin_paie','pension_retraite')
 and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
 and d.expire_le>clock_timestamp();
 if dossier is null then return false; end if;
 perform pg_advisory_xact_lock(7047001);
 delete from public.debits where cle like 'ocr:%' and debits.fenetre<v_fenetre;
 -- Le plafond global des garants leur est propre : il ne prend rien aux
 -- agences, dont le compteur (`ocr:global:partage`) n'est plus touche ici.
 for sujet,limite in select * from (values
 ('ocr:garant:'||dossier::text,8),('ocr:global:garants',50)) x(s,l)
 loop
   insert into public.debits(cle,fenetre,compte) values(sujet,v_fenetre,1)
   on conflict(cle,fenetre) do update set compte=public.debits.compte+1 returning compte into atteint;
   if atteint>limite then return false; end if;
 end loop;
 insert into public.journal_acces(dossier_id,acteur,acteur_id,action,piece_id)
 values(dossier,'garant',null,'lecture_ia_garant',la_piece);
 return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. La colocation d'un dossier pris ne se supprime ni ne se quitte
-- ---------------------------------------------------------------------------

-- Les dossiers de la colocation sont verrouilles avant le controle, dans
-- l'ordre de leur identifiant comme partout ailleurs : une prise en cours sur
-- l'un d'eux est attendue puis vue, au lieu de passer entre le controle et le
-- detachement.
create function public.refuser_suppression_colocation_prise() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.dossiers d where d.colocation_id = old.id order by d.id for update;
  if exists(select 1 from public.dossiers d
             where d.colocation_id = old.id and d.statut in ('transmis', 'signe')) then
    raise exception 'La colocation ne se supprime plus : un dossier est deja pris.' using errcode='42501';
  end if;
  return old;
end;
$$;
revoke all on function public.refuser_suppression_colocation_prise()
 from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;
create trigger colocation_prise_conservee before delete on public.colocations
for each row execute function public.refuser_suppression_colocation_prise();

-- Le dossier pris ne quitte pas non plus sa colocation, que l'agence le
-- detache elle-meme ou qu'une suppression de la colocation l'atteigne.
-- Rejoindre une autre colocation est deja refuse a un dossier pris (0092).
create function public.refuser_depart_dossier_pris() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.statut in ('transmis', 'signe') then
    raise exception 'Ce dossier est deja pris : il ne quitte plus sa colocation.' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.refuser_depart_dossier_pris()
 from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;
create trigger dossier_pris_reste_en_colocation
before update of colocation_id on public.dossiers
for each row when (old.colocation_id is not null and new.colocation_id is null)
execute function public.refuser_depart_dossier_pris();
