import type { SupabaseClient } from "npm:@supabase/supabase-js@2.113.0";
import { retryAfterSeconds } from "../clinicorp-financial-sync/source-rate.mjs";
import { uploadReminderImage } from "../whatsapp-reminder-internal-test/media.ts";
import {
  confirmApprovedTemplate, openReminderToken, submitReminder, type ReminderCredentials,
} from "../whatsapp-reminder-internal-test/provider.ts";
import { verifyClinicorpCandidates } from "./clinicorp.mjs";
import { reminderDate, type ReminderCandidate, type ReminderUnit } from "./workflow.ts";

const CLINICORP_CREDENTIALS = {
  sorocaba: ["CLINICORP_SOROCABA_USERNAME", "CLINICORP_SOROCABA_TOKEN"],
  salto_de_pirapora: ["CLINICORP_SALTO_USERNAME", "CLINICORP_SALTO_TOKEN"],
} as const;

export type ReminderRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type RecipientVerification = {
  task_id: number;
  patient_document: string | null;
  payer_phone_source?: "clinicorp_patient" | "clinicorp_boleto";
  payer_phone?: string;
  approval_id?: string | null;
  approved_payer?: Record<string, string | null> | null;
};

export function reminderRpc(admin: SupabaseClient): ReminderRpc {
  return async (name, args) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw new Error(name);
    return data;
  };
}

function pacedClinicorpRequest(rpc: ReminderRpc, unit: ReminderUnit): typeof fetch {
  return async (address, init) => {
    const scope = { p_unit_code: unit };
    if (await rpc("reserve_payment_reminder_source_read", scope) !== true) {
      return new Response(null, { status: 429 });
    }
    let response: Response;
    try {
      response = await fetch(address, init);
    } catch (cause) {
      await rpc("record_payment_reminder_source_result", { ...scope, p_status: 0, p_retry_after_seconds: null });
      throw cause;
    }
    const recorded = await rpc("record_payment_reminder_source_result", {
      ...scope, p_status: response.status,
      p_retry_after_seconds: retryAfterSeconds(response.headers.get("retry-after")),
    });
    if (recorded !== true) throw new Error("source_read_unconfirmed");
    return response;
  };
}

export function liveReminderBackends(
  admin: SupabaseClient, rpc: ReminderRpc, unit: ReminderUnit, unitId: number, mode: "pilot" | "daily",
) {
  return {
    verify: async (candidates: ReminderCandidate[]) => {
      if (!candidates.length) return new Map();
      const [{ data: connection, error }, documents] = await Promise.all([
        admin.from("integration_connections").select("status,non_secret_config")
          .eq("unit_id", unitId).eq("provider", "clinicorp").maybeSingle(),
        rpc(mode === "daily" ? "get_payment_reminder_target_verification" : "get_payment_reminder_patient_documents", {
          p_unit_code: unit,
          p_day: reminderDate(),
          p_task_ids: candidates.map(candidate => candidate.task_id),
        }),
      ]);
      const subscriberId = connection?.non_secret_config?.subscriber_id;
      const [usernameVar, tokenVar] = CLINICORP_CREDENTIALS[unit];
      const username = Deno.env.get(usernameVar)?.trim();
      const token = Deno.env.get(tokenVar)?.trim();
      if (error || !Array.isArray(documents) || connection?.status !== "connected" || typeof subscriberId !== "string" ||
        !subscriberId.trim() || !username || !token) {
        return new Map(candidates.map(candidate => [candidate.task_id, { reason: "source_unavailable" }]));
      }
      const rowsByTask = new Map<number, RecipientVerification>(
        documents.map(row => [Number(row.task_id), row]),
      );
      const patientDocuments = new Map<number, string | null>();
      const verifiedCandidates = candidates.map(candidate => {
        const row = rowsByTask.get(candidate.task_id);
        if (!row) return candidate;
        if (mode === "pilot") {
          patientDocuments.set(candidate.task_id, row.patient_document);
          return candidate;
        }
        if (row.payer_phone !== candidate.payer_phone
          || (row.payer_phone_source !== "clinicorp_patient" && row.payer_phone_source !== "clinicorp_boleto")) {
          return candidate;
        }
        patientDocuments.set(candidate.task_id, row.patient_document);
        return {
          ...candidate, payer_phone_source: row.payer_phone_source,
          approval_id: row.approval_id, approved_payer: row.approved_payer,
        };
      });
      return await verifyClinicorpCandidates({
        subscriberId: subscriberId.trim(), username, token, candidates: verifiedCandidates, patientDocuments,
        request: pacedClinicorpRequest(rpc, unit),
      });
    },
    prepareChannel: async () => {
      const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
      if (!encryptionKey || !Deno.env.get("META_APP_SECRET")) throw new Error("channel_unavailable");
      const credentials = await rpc("get_whatsapp_reminder_template_credentials", { p_unit_code: unit }) as ReminderCredentials | null;
      if (!credentials || !/^\d{6,30}$/.test(credentials.waba_id) ||
        !/^\d{6,30}$/.test(credentials.phone_number_id) || !credentials.template_name ||
        !credentials.template_language) throw new Error("channel_unavailable");
      const token = await openReminderToken(encryptionKey, credentials);
      if (!await confirmApprovedTemplate(credentials, token)) throw new Error("template_not_approved");
      const { data: image } = await admin.storage.from("whatsapp-reminder-media").download("lembrete-vencimento.png");
      if (!image) throw new Error("media_unavailable");
      const mediaId = await uploadReminderImage(image, credentials.phone_number_id, token);
      return {
        wabaId: credentials.waba_id, phoneNumberId: credentials.phone_number_id,
        send: async (recipient: { firstName: string; phone: string }, requestId: string) => {
          const result = await submitReminder(credentials, token, recipient.phone, requestId, mediaId, recipient.firstName);
          return result.status === "failed" ? { ...result, status: "rejected" as const } : {
            ...result, status: result.status,
          };
        },
      };
    },
    save: async (requestId: string, attempt: { status: "accepted" | "rejected" | "unconfirmed"; messageId?: string; errorCode?: string }) => {
      const status = await rpc("advance_payment_reminder_dispatch", {
        p_request_id: requestId, p_status: attempt.status, p_external_message_id: attempt.messageId ?? null,
        p_error_code: attempt.errorCode ?? null,
      });
      return typeof status === "string" ? status : null;
    },
  };
}
