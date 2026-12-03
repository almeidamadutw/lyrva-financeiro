import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePersonNames } from "../lib/person-name-order.ts";

test("ordena nomes em português sem distinguir maiúsculas e acentos", () => {
  assert.deepEqual(
    ["Zélia", "íris", " Ângela ", "ana", "Álvaro"].sort(comparePersonNames),
    ["Álvaro", "ana", " Ângela ", "íris", "Zélia"],
  );
  assert.equal(comparePersonNames("Érica", "erica"), 0);
});

test("coloca cadastros sem nome depois dos demais", () => {
  assert.deepEqual(["", null, "Rita", "   ", "Bia"].sort(comparePersonNames), ["Bia", "Rita", "", null, "   "]);
});
