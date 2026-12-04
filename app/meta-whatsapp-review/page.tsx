import { redirect } from "next/navigation";
import { hubSupportUrl } from "@/lib/hub-support";

export default function MetaWhatsappReviewPage() {
  redirect(hubSupportUrl("integrations"));
}
