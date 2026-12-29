export function claimsMatch(claims: Record<string,unknown>) {
  return claims.owner_id==="team_VmkAxaV7wnh3QQRCAv0lmQ8m" && claims.owner==="cczone" &&
    claims.project==="lyvra-financeiro" && claims.environment==="production" &&
    typeof claims.project_id==="string" && claims.project_id.startsWith("prj_");
}

const valid = (s: unknown) => typeof s==="string" && /^[a-f0-9]{64}$/.test(s);

export function rpcFor(input: {name?:unknown;args?:Record<string,unknown>} | null) {
  const args=input?.args;
  if (!args || typeof args!=="object" || Array.isArray(args)) return null;
  const count=Object.keys(args).length;
  if ((input?.name==="claim_sorocaba_xlsx" || input?.name==="claim_salto_xlsx") && count===1 && valid(args.p_token)) return input.name;
  if ((input?.name==="finish_sorocaba_xlsx" || input?.name==="finish_salto_xlsx") && count===2 && valid(args.p_ticket) &&
      args.p_result && typeof args.p_result==="object" && !Array.isArray(args.p_result)) return input.name;
  return null;
}
