-- Preserve reconciled zero-valued rows for review. Empty or all-zero
-- snapshots still fail. No financial amounts, counts or grants are changed.
CREATE OR REPLACE FUNCTION private.valid_sorocaba_xlsx(p jsonb, first_day date)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  fields text[]:=array['items','openCents','paidCents','totalCents','paidCount','missingSuppliers'];
  line_fields text[]:=array['account','supplier','category','due','cents','kind'];
  e jsonb; k text; d date; amount bigint; total_open bigint:=0; missing integer:=0;
  paid bigint; paid_count integer;
begin
  if jsonb_typeof(p) is distinct from 'object' or not (p ?& fields) or p-fields<>'{}'::jsonb
    or jsonb_typeof(p->'items')<>'array' or jsonb_array_length(p->'items') not between 1 and 1000
    then return false; end if;
  foreach k in array fields[2:6] loop
    if jsonb_typeof(p->k)<>'number' or (p->>k)!~'^[0-9]{1,14}$' then return false; end if;
  end loop;
  paid:=(p->>'paidCents')::bigint;
  paid_count:=(p->>'paidCount')::integer;
  if paid_count+jsonb_array_length(p->'items')>1000 or paid>paid_count::bigint*99999999999
    then return false; end if;
  for e in select value from jsonb_array_elements(p->'items') loop
    if jsonb_typeof(e)<>'object' or not (e ?& line_fields) or e-line_fields<>'{}'::jsonb
      or jsonb_typeof(e->'kind')<>'string' or e->>'kind' not in ('fixed','variable','unknown')
      or jsonb_typeof(e->'due')<>'string' or (e->>'due')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(e->'cents')<>'number' or (e->>'cents')!~'^(0|[1-9][0-9]{0,10})$'
      then return false; end if;
    d:=(e->>'due')::date;
    if d<first_day or d>=first_day+interval '1 month' then return false; end if;
    foreach k in array array['account','supplier','category'] loop
      if k='supplier' and e->k='null'::jsonb then missing:=missing+1;
      elsif jsonb_typeof(e->k)<>'string' or length(e->>k) not between 1 and 120
        or (e->>k)~'[[:cntrl:]]|^[[:space:]]*$' then return false;
      end if;
    end loop;
    amount:=(e->>'cents')::bigint;
    total_open:=total_open+amount;
  end loop;
  return total_open>0 and total_open=(p->>'openCents')::bigint and total_open+paid=(p->>'totalCents')::bigint
    and missing=(p->>'missingSuppliers')::integer;
exception when data_exception then return false;
end;
$function$;
