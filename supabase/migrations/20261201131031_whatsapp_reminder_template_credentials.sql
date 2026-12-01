-- Resolve the encrypted credentials for the unit's current Embedded Signup link.
CREATE OR REPLACE FUNCTION public.get_whatsapp_reminder_template_credentials(p_unit_code text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $fn$
  SELECT jsonb_build_object(
    'waba_id', credentials.waba_id,
    'phone_number_id', credentials.phone_number_id,
    'token_cipher', credentials.token_cipher,
    'token_iv', credentials.token_iv
  )
  FROM public.units AS unit
  JOIN public.integration_connections AS connection
    ON connection.unit_id = unit.id AND connection.provider = 'whatsapp'
  JOIN private.whatsapp_embedded_credentials AS credentials
    ON credentials.unit_id = unit.id
    AND connection.secret_reference = 'private.whatsapp_embedded_credentials:' || unit.id
    AND connection.non_secret_config->>'waba_id' = credentials.waba_id
    AND connection.non_secret_config->>'phone_number_id' = credentials.phone_number_id
  WHERE unit.code = p_unit_code
    AND unit.is_active
    AND credentials.token_cipher <> ''
    AND credentials.token_iv <> '';
$fn$;

REVOKE ALL ON FUNCTION public.get_whatsapp_reminder_template_credentials(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_reminder_template_credentials(text) TO service_role;
