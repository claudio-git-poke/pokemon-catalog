-- Merges the cross-source duplicates verified on 4 December 2026.
-- The pairs (copy, kept card) come from data/doppioni-verificati.csv.gz,
-- loaded into merge_work.pairs before this script. They were grouped with
-- strict rules: same language, same set (also when the sources use different
-- codes, e.g. AOR and XY7), same number, same Pokémon or name, one card per
-- source, no variant marks, same name form (ex, Mega, V...), same total.
-- Run with psql -v apply=true|false: false rolls back.
--
-- Every pair is checked again on the live rows. A pair is skipped when a card
-- is missing or changed, when the copy is not from a support source or has an
-- identified variant, when anything of the copy was edited by hand, or when
-- the copy has a photo and the kept card has none (photo moves are left for
-- a later, separate check). Same operations as catalog-merge-duplicates.sql:
-- the kept card receives the copy's search entries (so the source sync does
-- not recreate the copy), inventory rows and packaging links; then the copy
-- is removed.
\set ON_ERROR_STOP on
begin;
-- An automatic write, like the workers: no manual history, no overrides.
select set_config('request.headers','{"x-catalog-write-mode":"automatic"}',true) is not null modo_automatico;

create temp table m_pairs on commit drop as select dup,keep,dup_uid,keep_uid from merge_work.pairs;
create temp table m_check on commit drop as
 select p.dup,p.keep,
  case
   when d.id is null then 'copia assente'
   when k.id is null then 'carta tenuta assente'
   when d.source_uid is distinct from p.dup_uid then 'copia cambiata'
   when k.source_uid is distinct from p.keep_uid then 'carta tenuta cambiata'
   when split_part(coalesce(d.source_uid,''),':',1) not in ('limitless','asia-official','pkmncards','bulbapedia','pokumon') then 'copia non di una fonte di supporto'
   when d.variante is distinct from 'da-identificare' then 'variante della copia identificata'
   when d.lingua is distinct from k.lingua then 'lingue diverse'
   when p.keep in (select dup from m_pairs) then 'carta tenuta a sua volta copia'
   when coalesce(d.manual_overrides::text,'{}') not in ('{}','null') then 'copia modificata a mano'
   when exists(select 1 from public.catalog_search_entries e where e.card_id=d.id and coalesce(e.manual_overrides::text,'{}') not in ('{}','null')) then 'voce della copia modificata a mano'
   when exists(select 1 from public.catalog_printing_inventory i where i.card_id=d.id and coalesce(i.manual_overrides::text,'{}') not in ('{}','null')) then 'inventario della copia modificato a mano'
   when exists(select 1 from public.catalog_packaging_links l where l.card_id=d.id and coalesce(l.manual_overrides::text,'{}') not in ('{}','null')) then 'confezione della copia modificata a mano'
   when d.image_status='found' and k.image_status is distinct from 'found' then 'foto da spostare (rimandata)'
  end motivo
 from m_pairs p left join public.cards d on d.id=p.dup left join public.cards k on k.id=p.keep;
create temp table m_map on commit drop as select dup,keep from m_check where motivo is null;
create unique index on m_map(dup);

select (select count(*) from public.cards) carte_prima,(select count(*) from m_pairs) coppie_nel_file,(select count(*) from m_map) copie_da_unire;
select coalesce(motivo,'da unire') esito,count(*) coppie from m_check group by 1 order by 2 desc;
select split_part(c.source_uid,':',1) fonte,count(*) copie from m_map join public.cards c on c.id=m_map.dup group by 1 order by 2 desc;

-- Any other table pointing at a copy must be handled explicitly.
do $$
declare r record; n bigint;
begin
 for r in select c.conrelid::regclass tbl,a.attname col from pg_constraint c
  join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
  where c.contype='f' and c.confrelid='public.cards'::regclass
 loop
  if r.tbl::text in ('catalog_search_entries','public.catalog_search_entries','catalog_printing_inventory','public.catalog_printing_inventory','catalog_packaging_links','public.catalog_packaging_links') then continue; end if;
  execute format('select count(*) from %s where %I in (select dup from m_map)',r.tbl,r.col) into n;
  if n>0 then raise exception 'Tabella non prevista % (%) punta a % copie: unione annullata',r.tbl,r.col,n; end if;
 end loop;
end $$;

-- The copy's own catalog entry (card:<id>) goes with the copy; its source
-- entries, inventory and packaging links move to the kept card.
update public.catalog_search_entries e set card_id=m.keep from m_map m where e.card_id=m.dup and e.entry_key<>'card:'||m.dup;
update public.catalog_printing_inventory i set card_id=m.keep from m_map m where i.card_id=m.dup;
delete from public.catalog_packaging_links l using m_map m where l.card_id=m.dup
 and exists(select 1 from public.catalog_packaging_links x where x.card_id=m.keep and x.candidate_key=l.candidate_key);
update public.catalog_packaging_links l set card_id=m.keep from m_map m where l.card_id=m.dup;

-- Nothing may still point at a copy before it is removed (a protected field
-- would have kept its old value silently).
do $$
declare n bigint;
begin
 select count(*) into n from public.catalog_search_entries e join m_map m on m.dup=e.card_id where e.entry_key<>'card:'||m.dup; if n>0 then raise exception 'Righe di ricerca ancora sulle copie: %',n; end if;
 select count(*) into n from public.catalog_printing_inventory i where i.card_id in (select dup from m_map); if n>0 then raise exception 'Inventario ancora sulle copie: %',n; end if;
 select count(*) into n from public.catalog_packaging_links l where l.card_id in (select dup from m_map); if n>0 then raise exception 'Confezioni ancora sulle copie: %',n; end if;
end $$;

delete from public.cards where id in (select dup from m_map);

-- Checks: copies gone, kept cards still there, no orphan rows.
do $$
declare n bigint;
begin
 select count(*) into n from public.cards where id in (select dup from m_map); if n>0 then raise exception 'Copie non eliminate: %',n; end if;
 select count(*) into n from m_map where keep not in (select id from public.cards); if n>0 then raise exception 'Carte tenute mancanti: %',n; end if;
 select count(*) into n from public.catalog_search_entries e left join public.cards c on c.id=e.card_id where e.card_id is not null and c.id is null; if n>0 then raise exception 'Righe di ricerca orfane: %',n; end if;
end $$;
select (select count(*) from public.cards) carte_dopo,(select count(*) from public.cards where image_status='found') carte_con_foto;

drop schema merge_work cascade;

\if :apply
commit;
\echo 'Unione APPLICATA'
\else
rollback;
\echo 'Prova a vuoto: nessuna modifica salvata'
\endif
