-- Map the approved reminder templates already present in each unit's Meta account.
WITH template_mapping(unit_code, template_name) AS (
  VALUES ('salto_de_pirapora', 'lembrete_boleto'), ('sorocaba', 'lembrete_boleto_vespera')
), template_config AS (
  SELECT unit_code, jsonb_build_object(
    'template_boleto_d1', template_name,
    'template_boleto_d1_status', 'APPROVED',
    'template_language', 'pt_BR'
  ) AS config
  FROM template_mapping
)
UPDATE public.integration_connections AS connection
SET non_secret_config = connection.non_secret_config || template_config.config
FROM public.units AS unit
JOIN template_config ON template_config.unit_code = unit.code
WHERE connection.unit_id = unit.id
  AND connection.provider = 'whatsapp'
  AND NOT connection.non_secret_config @> template_config.config;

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
    'token_iv', credentials.token_iv,
    'template_name', NULLIF(connection.non_secret_config->>'template_boleto_d1', ''),
    'template_language', NULLIF(connection.non_secret_config->>'template_language', '')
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
