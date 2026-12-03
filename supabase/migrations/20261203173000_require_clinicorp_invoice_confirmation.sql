create or replace function private.require_clinicorp_invoice_confirmation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.status = 'ready' then
    new.status := 'open';
  end if;
  if new.status is distinct from 'issued' then
    return new;
  end if;
  if coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception using errcode = '42501',
      message = 'A nota fiscal aguarda confirmação de emissão do Clinicorp.';
  end if;
  if new.rule_code = 'clinicorp_invoice' and exists (
    select 1
    from private.clinicorp_inbox i
    join public.patient_units pu on pu.id = new.patient_unit_id and pu.unit_id = i.unit_id
    where i.unit_id = new.unit_id and i.entity_type = 'invoice'
      and i.external_id = new.metadata->>'clinicorp_invoice_id'
      and i.external_id = new.invoice_number
      and i.external_id = nullif(btrim(i.payload->>'InvoiceId'), '')
      and pu.clinicorp_patient_id = nullif(btrim(i.payload->>'PatientId'), '')
      and private.normalize_match_text(i.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado')
  ) then
    return new;
  end if;
  new.status := 'divergence';
  new.invoice_issued_at := null;
  new.issued_amount := 0;
  new.completed_at := null;
  return new;
end;
$function$;

revoke all on function private.require_clinicorp_invoice_confirmation() from public, anon, authenticated;
drop trigger if exists require_clinicorp_invoice_confirmation on public.invoice_obligations;
create trigger require_clinicorp_invoice_confirmation
before insert or update of status, invoice_number, invoice_issued_at, issued_amount,
  completed_at, unit_id, patient_unit_id, rule_code, metadata on public.invoice_obligations
for each row execute function private.require_clinicorp_invoice_confirmation();

update public.invoice_obligations set status = 'open' where status = 'ready';
