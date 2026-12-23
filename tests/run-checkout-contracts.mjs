// Isolated contract publishing tests. No network calls or real credentials.
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const mod=process.env.LYVRA_PGLITE_MODULE;
const {PGlite}=await import(mod?pathToFileURL(resolve(mod)).href:"@electric-sql/pglite");
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const migration=readFileSync(new URL('../supabase/bridges/avera/20261223130729_nezva_checkout_contracts.sql',import.meta.url),'utf8');
const execute=(s)=>db.exec(s);
const value=async s=>(await db.query(s)).rows[0].v;
const runner=()=>execute("select private.sync_nezva_checkout_contracts();");
const count=async v=>assert.equal(await value('select count(*)::int v from net.sent'),v);
const test=async()=>{
 await execute(`
 create role anon; create role authenticated; create role service_role;
 create schema private; create schema vault; create schema net; create schema cron; create schema extensions;
 create table vault.secrets(name text primary key, decrypted_secret text not null);
 create view vault.decrypted_secrets as select * from vault.secrets;
 create function extensions.gen_random_bytes(amount int) returns bytea language sql as $$ select decode(repeat('34',amount),'hex') $$;
 create function vault.create_secret(s text,n text,d text) returns void language sql as $$ insert into vault.secrets values(n,s) $$;
 create table net._http_response (id bigint,created timestamptz default clock_timestamp(),status_code int,error_msg text,timed_out boolean);
 create table net.sent(id bigserial,url text, body jsonb);
 create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$
 begin
 if headers->>'x-nezva-checkout-key' is distinct from (select decrypted_secret from vault.secrets where name='nezva_checkout_key') then raise exception 'bad mock credential'; end if;
 if url <> 'https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-checkout-sync' then raise exception 'unexpected URL'; end if;
 insert into net.sent(url,body) values($1,$2); return currval('net.sent_id_seq');
 end;$$;
 create function cron.schedule(a text,b text,c text) returns bigint language sql as $$select 1::bigint$$;
 create table public.clinics(id int,slug text,clinicorp_id text);
 insert into public.clinics values (1,'casal-odonto-sorocaba','11'),(2,'casal-odonto-salto','22'),(3,'outra','33');
 create table private.nezva_patient_document_statuses(clinic_id integer,patient_id text,signed bool,updated_at timestamptz,document_kind text default 'serviceContract');
 create table private.nezva_clinicorp_code_aliases (clinic_id int,old_code text,current_code text);
 create table private.nezva_native_patients(clinic_id int,id uuid,clinicorp_code text);
 create function private.nezva_file_storage_code(p_clinic_id int, p_patient_id text) returns text language sql stable set search_path='' as $$
  with code as (select coalesce((select n.clinicorp_code from private.nezva_native_patients n
      where n.clinic_id=p_clinic_id and n.id::text=p_patient_id),p_patient_id) key)
  select coalesce(a.current_code,c.key) from code c left join private.nezva_clinicorp_code_aliases a
    on a.clinic_id=p_clinic_id and a.old_code=c.key;
 $$;
 `);
 await execute('begin;'+migration+'commit;');
 await execute('begin;'+migration+'commit;');
 assert.equal(await value('select count(*)::int v from vault.secrets'),1);
 assert.equal(await value("select bool_or(has_function_privilege(r,'private.sync_nezva_checkout_contracts()','execute')) as v from unnest(array['anon','authenticated','service_role']) r"),false);
 await runner(); await count(0);
 await execute(`insert into private.nezva_clinicorp_code_aliases values(1,'102','101');
 insert into private.nezva_patient_document_statuses values
 (1,'101',false,'2026-12-11'),
 (1,'102',true,'2026-12-12'),
 (2,'102',false,'2026-12-12'),
 (3,'102',true,'2026-12-12'),
 (1,'00000000-0000-0000-0000-000000000001',true,'2026-12-13'),
  (1,'103',true,'2026-12-13');update private.nezva_patient_document_statuses set document_kind='promissoryNote' where patient_id='103';`);
 await runner(); await count(1);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=1"),2);
 assert.equal(await value("select bool_and((t-'key'-'signed'-'at')='{}'::jsonb and t->>'key' ~ '^[a-f0-9]{64}$') v from net.sent, lateral jsonb_array_elements(body->'contracts') t"),true);
 assert.equal(await value("select count(*)::int v from private.nezva_checkout_deliveries where subject_key=encode(sha256(convert_to(repeat('34',32)||':11:101','utf8')),'hex') and signed"),1);
 await runner(); await count(1);
 await execute("insert into net._http_response(id,status_code) values (1, 503);update private.nezva_checkout_deliveries set submitted_at=now()-interval '10 minutes';");
 await runner(); await count(2);
 await execute("insert into net._http_response(id,status_code) values (2, 200);");
 await runner(); await count(2);
 assert.equal(await value("select count(*)::int v from private.nezva_checkout_deliveries where delivered_at is not null"),2);
 await execute("insert into private.nezva_native_patients values (1,'00000000-0000-0000-0000-000000000001','104');update private.nezva_patient_document_statuses set signed = false,updated_at='2026-12-14' where clinic_id=1 and patient_id='101'");
 await runner(); await count(3);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=3"),2);
 assert.equal(await value("select count(*)::int v from private.nezva_checkout_deliveries where subject_key=encode(sha256(convert_to(repeat('34',32)||':11:101','utf8')),'hex') and not signed"),1);
 await execute("insert into net._http_response(id,status_code) values (3, 204);insert into private.nezva_patient_document_statuses select 1,x::text,true,'2026-12-15'::timestamptz from generate_series(500,750) x;");
 await runner(); await count(4);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=4"),250);
 await execute("insert into net._http_response(id,status_code) values (4,200);");
 await runner(); await count(5);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=5"),1);
 await execute("update private.nezva_checkout_deliveries set submitted_at=now()-interval '12 minutes' where request_id=5;");
 await runner(); await count(6);
 await execute("insert into net._http_response(id,status_code) values (6,200);");
 await runner(); await count(6);
 await execute("update private.nezva_checkout_deliveries set submitted_at=now()-interval '23 hours 58 minutes' where delivered_at is not null");
 await runner(); await count(6);
 await execute("update private.nezva_checkout_deliveries set submitted_at=now()-interval '24 hours 1 minute' where delivered_at is not null");
 await runner(); await count(7);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=7"),250);
 await execute("insert into net._http_response(id,status_code) values (7, 200);");
 await runner(); await count(8);
 assert.equal(await value("select jsonb_array_length(body->'contracts') v from net.sent where id=8"),4);
 assert.equal(await value("select count(distinct t->>'key')::int v from net.sent, lateral jsonb_array_elements(body->'contracts') t where id in (7,8)"),254);
 await execute("insert into net._http_response(id,status_code) values (8, 200);");
 await runner(); await count(8);
 console.log('OK: daily replay 250 + 4 distinct subjects after 24h and no duplicates before or after, migrations twice, permissions, no contacts, aliases, latest service status, unit separation, delayed link, updates, retries 503 and missing response, 250+1, successful deduplication.');
}
try{await test()}catch(e){console.error(e.message,e.where);process.exitCode=1;}finally{await db.close()}
