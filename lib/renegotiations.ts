import type { contactChannels } from "./collection-followup";

export type RenegotiationStatus = "negotiating" | "waiting" | "paid" | "unpaid" | "review";
export type Title = {
  id: string; // Clinicorp payment ID
  due: string;
  amount: number;
  caseId: number | null;
  blocked: boolean;
  suggested?: boolean;
  paidDay: string | null;
  state: "open" | "paid" | "cancelled" | "unknown";
};
export type AgreementPart = {
  id: string | null; // null while not yet linked to Clinicorp
  number: number;
  due: string;
  amount: number;
  paidDay: string | null;
  received: number;
  manual: boolean;
  overdue: boolean;
  review: boolean;
};
export type Renegotiation = {
  id: string;
  revision: number;
  patient: string;
  patientKey: string;
  unit: string; // nome
  unitCode: string;
  responsible: string | null;
  day: string; // data do acordo ou contato/indício
  promised: string | null;
  original: number;
  count: number;
  offered: number | null;
  received: number;
  status: RenegotiationStatus; // primeiro boleto, independente das demais
  late: number; // parcelas vencidas em aberto, incluindo a primeira
  review: boolean; // possível inconsistência ou parcela sem vínculo
  reason: string | null;
  suggestedPaidDay?: string | null;
  suggestedLate?: number;
  parts: AgreementPart[];
  canEdit: boolean;
};
export type AgreementDetail = {
  row: Renegotiation;
  originals: Title[]; // selecionados
  choices: Title[]; // todos os boletos disponíveis do paciente, inclusive originais
  events: { at: string; author: string | null; note: string }[];
  today: string;
};
export type AgreementChange = (
  | { action: "contact"; channel: keyof typeof contactChannels }
  | { action: "close" | "dismiss" | "link" | "manual" | "undo" }
) & {
  note: string;
  day?: string;
  originals?: string[];
  offered?: number;
  promised?: string;
  parts?: { id: string | null; due: string; amount: number }[];
  number?: number;
};
