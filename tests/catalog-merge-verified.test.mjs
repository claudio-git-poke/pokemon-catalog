import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {PGlite} from '@electric-sql/pglite'
// psql meta-commands are dropped; the transaction is committed explicitly.
const body=(await readFile(new URL('../db/catalog-merge-verified.sql',import.meta.url),'utf8')).split('\n').filter(l=>!l.startsWith('\\')&&!/^(commit|rollback);$/.test(l)).join('\n')

test('verified pairs are merged into the kept card, risky pairs are skipped, nothing counts as a manual edit',async()=>{
 const pg=new PGlite();try{
  await pg.exec(`create table cards(id bigint primary key,source_uid text unique,nome text,sigla text,lingua text,numero integer,variante text,image_url text,image_status text,image_source text,manual_overrides jsonb default '{}');
   create table catalog_search_entries(entry_key text primary key,card_id bigint references cards(id) on delete cascade,manual_overrides jsonb default '{}');
   create table catalog_printing_inventory(record_key text primary key,card_id bigint references cards(id) on delete set null,manual_overrides jsonb default '{}');
   create table catalog_packaging_links(candidate_key text,card_id bigint not null references cards(id),manual_overrides jsonb default '{}',primary key(candidate_key,card_id));
   -- Same rule as db/manual-precedence.sql: a write is manual unless declared automatic.
   create function catalog_write_is_manual() returns boolean language sql stable as $$
    select case coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-catalog-write-mode','') when 'automatic' then false when 'manual' then true else true end $$;
   create table manual_log(tbl text);
   create function log_manual() returns trigger language plpgsql as $$ begin if catalog_write_is_manual() then insert into manual_log values(tg_table_name); end if; return null; end $$;
   create trigger m1 after update or delete on cards for each row execute function log_manual();
   create trigger m2 after update on catalog_search_entries for each row execute function log_manual();
   insert into cards values
    (1,'tcgdex:en:xy7-1','Oddish','XY7@INT','INT',1,'normale','https://t/1.png','found','tcgdex','{}'),
    (2,'limitless:en:AOR:1','Oddish','AOR@EN','INT',1,'da-identificare','https://l/1.png','found','limitless','{}'),
    (3,'tcgdex:en:xy7-2','Gloom','XY7@INT','INT',2,'normale','https://t/2.png','found','tcgdex','{}'),
    (4,'limitless:en:AOR:2','Gloom','AOR@EN','INT',2,'da-identificare',null,'placeholder',null,'{"nome":"x"}'),
    (5,'tcgdex:en:xy7-3','Vileplume','XY7@INT','INT',3,'normale','https://t/3.png','found','tcgdex','{}'),
    (6,'pkmncards:XY:AOR:3.json','Vileplume','AOR@EN','INT',3,'da-identificare',null,'placeholder',null,'{}'),
    (7,'tcgdex:en:xy7-4','Bellossom','XY7@INT','INT',4,'normale',null,'placeholder',null,'{}'),
    (8,'limitless:en:AOR:4','Bellossom','AOR@EN','INT',4,'da-identificare','https://l/4.png','found','limitless','{}'),
    (9,'tcgdex:en:xy7-5','Spinarak','XY7@INT','INT',5,'normale','https://t/5.png','found','tcgdex','{}'),
    (10,'atlas:ja:XY7-5','Spinarak','XY7@INT','INT',5,'da-identificare',null,'placeholder',null,'{}'),
    (11,'limitless:en:AOR:6','Ariados','AOR@EN','INT',6,'da-identificare',null,'placeholder',null,'{}'),
    (12,'tcgdex:en:xy7-7','Ledyba','XY7@INT','INT',7,'normale','https://t/7.png','found','tcgdex','{}'),
    (13,'limitless:en:AOR:7','Ledyba','AOR@EN','INT',7,'normale',null,'placeholder',null,'{}'),
    (14,'tcgdex:en:xy7-8','Ledian','XY7@INT','INT',8,'normale','https://t/8.png','found','tcgdex','{}'),
    (15,'pokumon:888','Ledian','AOR@EN','INT',8,'da-identificare',null,'placeholder',null,'{}');
   insert into catalog_search_entries(entry_key,card_id,manual_overrides) values
    ('card:1',1,'{}'),('tcgdex:en:xy7-1',1,'{}'),('card:2',2,'{}'),('limitless:en:AOR:1',2,'{}'),('twin:2:it',2,'{}'),
    ('card:6',6,'{}'),('pkmncards:XY:AOR:3.json',6,'{"name":"x"}'),('card:15',15,'{}'),('pokumon:888',15,'{}');
   insert into catalog_printing_inventory values('r2',2,'{}'),('r1',1,'{}');
   insert into catalog_packaging_links values('k1',1,'{}'),('k1',2,'{}'),('k2',2,'{}');
   create schema merge_work;
   create table merge_work.pairs(dup bigint primary key,keep bigint not null,dup_uid text not null,keep_uid text);
   insert into merge_work.pairs values
    (2,1,'limitless:en:AOR:1','tcgdex:en:xy7-1'),
    (4,3,'limitless:en:AOR:2','tcgdex:en:xy7-2'),
    (6,5,'pkmncards:XY:AOR:3.json','tcgdex:en:xy7-3'),
    (8,7,'limitless:en:AOR:4','tcgdex:en:xy7-4'),
    (10,9,'atlas:ja:XY7-5','tcgdex:en:xy7-5'),
    (11,99,'limitless:en:AOR:6','tcgdex:en:xy7-6'),
    (13,12,'limitless:en:AOR:7','tcgdex:en:xy7-7'),
    (15,14,'pokumon:888','tcgdex:en:xy7-8-changed');`)
  await pg.exec(body)
  const ids=(await pg.query('select id from cards order by id')).rows.map(r=>Number(r.id))
  assert.deepEqual(ids,[1,3,4,5,6,7,8,9,10,11,12,13,14,15],'only copy 2 merged: manual edits (4, 6), photo move (8), main source (10), missing card (11), identified variant (13), changed card (15) untouched')
  const entries=Object.fromEntries((await pg.query('select entry_key,card_id from catalog_search_entries')).rows.map(r=>[r.entry_key,Number(r.card_id)]))
  assert.deepEqual(entries,{'card:1':1,'tcgdex:en:xy7-1':1,'limitless:en:AOR:1':1,'twin:2:it':1,'card:6':6,'pkmncards:XY:AOR:3.json':6,'card:15':15,'pokumon:888':15},'source and twin entries follow the kept card; the copy\'s own entry goes')
  assert.deepEqual((await pg.query('select record_key,card_id from catalog_printing_inventory order by 1')).rows.map(r=>[r.record_key,Number(r.card_id)]),[['r1',1],['r2',1]])
  assert.deepEqual((await pg.query('select candidate_key,card_id from catalog_packaging_links order by 1')).rows.map(r=>[r.candidate_key,Number(r.card_id)]),[['k1',1],['k2',1]])
  assert.equal((await pg.query("select image_url from cards where id=1")).rows[0].image_url,'https://t/1.png','the kept photo is unchanged')
  assert.equal((await pg.query('select count(*)::int n from manual_log')).rows[0].n,0,'the merge is an automatic write')
  assert.equal((await pg.query("select count(*)::int n from information_schema.schemata where schema_name='merge_work'")).rows[0].n,0,'the work table is removed')
 }finally{await pg.close()}
})

test('the verified list is well formed',async()=>{
 const text=gunzipSync(await readFile(new URL('../data/doppioni-verificati.csv.gz',import.meta.url))).toString('utf8').trim().split('\n')
 assert.equal(text[0],'dup,keep,dup_uid,keep_uid')
 const rows=text.slice(1).map(line=>line.split(',')),dups=new Set(rows.map(r=>r[0])),keeps=new Set(rows.map(r=>r[1]))
 assert.ok(rows.length>80000)
 assert.equal(dups.size,rows.length,'each copy appears once')
 assert.ok([...keeps].every(k=>!dups.has(k)),'no kept card is also a copy')
 assert.ok(rows.every(r=>/^\d+$/.test(r[0])&&/^\d+$/.test(r[1])&&/^(limitless|pkmncards|pokumon|asia-official|bulbapedia):/.test(r[2])),'copies come only from support sources')
})
