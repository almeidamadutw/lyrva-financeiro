type ImageErrorCode = "invalid_image" | "media_credentials_unavailable" | "media_upload_failed";

export class ReminderImageError extends Error {
  readonly code: ImageErrorCode;

  constructor(code: ImageErrorCode) {
    super(code);
    this.name = "ReminderImageError";
    this.code = code;
  }
}

export async function uploadReminderImage(
  image: Blob, phoneNumberId: string, token: string, request: typeof fetch = fetch,
): Promise<string> {
  const imageType = image.type;
  if (image.size > 5 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(imageType)) {
    throw new ReminderImageError("invalid_image");
  }
  const head = new Uint8Array(await image.slice(0, 8).arrayBuffer());
  const png = imageType === "image/png" && image.size >= 33 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => head[i] === value);
  const tail = new Uint8Array(await image.slice(-2).arrayBuffer());
  const jpeg = imageType === "image/jpeg" && image.size >= 5 &&
    head[0] === 255 && head[1] === 216 && head[2] === 255 && tail[0] === 255 && tail[1] === 217;
  if (!png && !jpeg) throw new ReminderImageError("invalid_image");
  if (!/^\d{6,30}$/.test(phoneNumberId) || !token.trim()) throw new ReminderImageError("media_credentials_unavailable");

  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("file", image, png ? "lembrete.png" : "lembrete.jpeg");
  try {
    const response = await request(`https://graph.facebook.com/v25.0/${phoneNumberId}/media`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` },
      body: form, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (response.ok && typeof result?.id === "string" && /^\d{6,30}$/.test(result.id)) return result.id;
  } catch {
    // Preserve only the sanitized failure code.
  }
  throw new ReminderImageError("media_upload_failed");
}
