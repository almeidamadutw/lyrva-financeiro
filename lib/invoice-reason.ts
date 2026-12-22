// Only describe evidence returned for this row. Unrelated notes and raw payloads
// can contain personal data and are not a reliable explanation of the status.
export function invoiceReason(status: string, metadata: unknown): string | undefined {
  if (status !== "divergence") return;
  const info = metadata && typeof metadata === "object" ? metadata as Record<string, unknown> : {};
  const externalStatus = typeof info.clinicorp_status === "string" ? info.clinicorp_status.trim().toLowerCase() : "";
  if (externalStatus.includes("error") || externalStatus.includes("erro")) {
    return "O Clinicorp retornou um erro ao autorizar a NFS-e. Confira o motivo da rejeição na nota do Clinicorp antes de tentar emitir novamente.";
  }
  const review = info.clinicorp_emission_review;
  if (review && typeof review === "object" && "reason" in review && review.reason === "sem_confirmacao_de_nfse_no_clinicorp") {
    return "A revisão não encontrou confirmação da NFS-e no Clinicorp. Confira a emissão para este paciente e unidade antes de emitir outra nota.";
  }
  return "Não há motivo detalhado registrado para esta divergência. Confira a autorização da NFS-e, o paciente e a unidade no Clinicorp.";
}
