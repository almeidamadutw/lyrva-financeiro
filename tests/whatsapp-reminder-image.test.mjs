import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ReminderImageError,
  uploadReminderImage,
} from "../supabase/functions/whatsapp-reminder-internal-test/media.ts";

const PHONE_NUMBER_ID = "123456789012345";
const TOKEN = "test-token-only";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=", "base64");

test("faz upload no número remetente como multipart com o MIME da imagem", async () => {
  const formats = [
    [new Blob([PNG], { type: "image/png" }), "lembrete.png"],
    [new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9)], { type: "image/jpeg" }), "lembrete.jpeg"],
  ];
  for (const [image, filename] of formats) {
    const id = await uploadReminderImage(image, PHONE_NUMBER_ID, TOKEN, async (url, options) => {
      assert.equal(url, `https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}/media`);
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(options.headers, { Authorization: `Bearer ${TOKEN}` });
      assert.equal(options.body.get("messaging_product"), "whatsapp");
      const file = options.body.get("file");
      assert.equal(file.name, filename);
      assert.equal(file.type, image.type);
      assert.deepEqual(await file.arrayBuffer(), await image.arrayBuffer());
      return Response.json({ id: "437777608930412" });
    });
    assert.equal(id, "437777608930412");
  }
});

test("bloqueia conteúdo incompatível, MIME inválido e arquivos acima do limite antes do upload", async () => {
  const invalid = [
    new Blob([PNG], { type: "image/jpeg" }),
    new Blob([PNG], { type: "application/octet-stream" }),
    new Blob([PNG.subarray(0, 8)], { type: "image/png" }),
    new Blob([PNG, new Uint8Array(5 * 1024 * 1024)], { type: "image/png" }),
  ];
  let requests = 0;
  const send = async () => { requests++; return Response.json({ id: "123456" }); };
  for (const image of invalid) {
    await assert.rejects(uploadReminderImage(image, PHONE_NUMBER_ID, TOKEN, send), {
      name: "ReminderImageError",
      code: "invalid_image",
    });
  }
  assert.equal(requests, 0);
});

test("retorna um código sanitizado diante de falha da Meta ou retorno inválido", async () => {
  const image = new Blob([PNG], { type: "image/png" });
  const responses = [
    async () => Response.json({ error: { message: "detalhe privado do provedor" } }, { status: 500 }),
    async () => Response.json({ id: "unexpected-id" }),
    async () => Response.json({ id: 123456 }),
    async () => { throw new Error("detalhe privado da conexão"); },
  ];
  for (const send of responses) {
    await assert.rejects(uploadReminderImage(image, PHONE_NUMBER_ID, TOKEN, send), error =>
      error instanceof ReminderImageError && error.code === "media_upload_failed" && error.message === "media_upload_failed"
    );
  }
});
