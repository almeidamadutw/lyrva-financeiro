import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClinicorpPatientContact } from "../supabase/functions/clinicorp-reminder-contacts/patient-contact.mjs";

test("uses the exact Clinicorp patient record and ignores the boleto phone", () => {
  const outcome = parseClinicorpPatientContact({
    PatientId: 123,
    Name: " Paciente  Exemplo ",
    Phone: "(55) 99000-5165",
    PayerPhone: "(55) 99000-1580",
    Status: "ACTIVE",
  }, "123");
  assert.deepEqual(outcome, { fullName: "Paciente Exemplo", phone: "5555990005165" });
});

test("supports the verified mobile field and fails closed without a patient phone", () => {
  const exact = { PatientId: "123", Name: "Paciente Exemplo", PayerPhone: "5555990001580" };
  assert.deepEqual(parseClinicorpPatientContact({ data: [{ ...exact,
    MobilePhone: "+55 (55) 99000-5165", Phone: "1234" }] }, "123"),
  { fullName: "Paciente Exemplo", phone: "5555990005165" });
  assert.deepEqual(parseClinicorpPatientContact(exact, "123"), { fullName: "Paciente Exemplo", phone: null });
  assert.deepEqual(parseClinicorpPatientContact({ ...exact, Phone: "5555990005165", Status: "DELETED" }, "123"),
    { fullName: "Paciente Exemplo", phone: null });
});

test("rejects wrong, ambiguous and numerically degraded patient IDs", () => {
  const person = { PatientId: "123", Name: "Paciente Exemplo", Phone: "5555990005165" };
  assert.equal(parseClinicorpPatientContact(person, "124"), null);
  assert.equal(parseClinicorpPatientContact([person, person], "123"), null);
  assert.equal(parseClinicorpPatientContact({ ...person, PatientId: 9007199254740992 }, "9007199254740992"), null);
});
