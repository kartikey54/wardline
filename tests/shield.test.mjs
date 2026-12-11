// Unit tests for the PHI shield, the desk and the reference look-ups. No DOM, no model.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { Vault, shieldPayload, kindOf, describeDate, shapeOf, hl7PolicySpans } from "../site/lib/shield.js";
import { Desk, parseFieldRef } from "../site/lib/desk.js";
import { lookupReference } from "../site/lib/reference.js";
import { SAMPLES } from "../site/lib/samples.js";

const FIXED = () => new Date(2026, 11, 10, 9, 30, 0);

/**
 * Whether text holds value as a whole word (so "Sam" does not match "Sampledoctor").
 *
 * :param text: The text searched.
 * :param value: The value.
 * :return: True when found.
 */
function holds(text, value) {
  const esc = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_])${esc}(?![A-Za-z0-9_])`, "i").test(text);
}

/**
 * Every raw value the vault holds, long enough to search for.
 *
 * :param vault: A filled Vault.
 * :return: The values.
 */
function secretsOf(vault) {
  return [...vault.byToken.values()].map((e) => e.value).filter((v) => v.length >= 3);
}

test("kindOf tells HL7, FHIR, text and empty apart", () => {
  assert.equal(kindOf("MSH|^~\\&|A"), "hl7v2");
  assert.equal(kindOf("\x0bMSH|^~\\&|A"), "hl7v2");
  assert.equal(kindOf('{"resourceType":"Patient"}'), "fhir");
  assert.equal(kindOf("{not json"), "text");
  assert.equal(kindOf("Patient seen today"), "text");
  assert.equal(kindOf("   "), "empty");
});

test("the same value always gets the same token, and tokens never carry the value", () => {
  const v = new Vault();
  const a = v.tokenFor("Samplepatient", "name");
  const b = v.tokenFor(" samplepatient ", "name");
  const c = v.tokenFor("Avery", "name");
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^\[NAME-\d+\]$/);
  assert.equal(v.valueOf(a), "Samplepatient");
  assert.ok(!JSON.stringify(v.describe()).includes("Samplepatient"));
});

test("field policy tokenizes a malformed birth date a pattern detector misses", () => {
  const msg = "MSH|^~\\&|A|B|C|D|20261209||ADT^A08|X1|P|2.5.1\rPID|1||800441||Samplepatient^Avery||03/11/1986|F";
  const spans = hl7PolicySpans(msg);
  const pid7 = spans.find((s) => s.field === "PID-7");
  assert.ok(pid7, "PID-7 is covered by the field policy");
  assert.equal(msg.slice(pid7.start, pid7.end), "03/11/1986");
  const v = new Vault();
  const r = shieldPayload(msg, v);
  assert.ok(!r.text.includes("03/11/1986"));
  assert.ok(!r.text.includes("Samplepatient"));
  assert.ok(r.text.includes("ADT^A08"), "structure stays readable");
  const dob = v.describe().find((d) => d.firstSeenIn === "PID-7");
  assert.equal(dob.dateCheck, "not a valid HL7 date or timestamp");
  assert.equal(dob.shape, "99/99/9999");
});

test("scrub replaces known values inside other text, on word boundaries only", () => {
  const v = new Vault();
  v.tokenFor("Lee", "name");
  v.tokenFor("Riverton", "city");
  assert.equal(v.scrub("Mr Lee called", { freeText: false }), "Mr [NAME-1] called");
  assert.equal(v.scrub("Sleep well", { freeText: false }), "Sleep well");
  assert.equal(v.scrub("RIVERTON_MC", { freeText: false }), "RIVERTON_MC", "facility codes stay");
  assert.equal(v.scrub("lives in Riverton.", { freeText: false }), "lives in [PLACE-1].");
});

test("free-text scrub catches identifiers it has never seen", () => {
  const v = new Vault();
  const out = v.scrub("Call 212-555-0147 or jane.sample@example.com, SSN 123-45-6789.");
  assert.ok(!out.includes("555-0147"));
  assert.ok(!out.includes("example.com"));
  assert.ok(!out.includes("123-45-6789"));
});

test("dates link across HL7 and FHIR spellings", () => {
  const v = new Vault();
  const t = v.tokenFor("19860311", "date");
  assert.equal(v.scrub("birthDate 1986-03-11", { freeText: false }), `birthDate ${t}`);
});

test("describeDate and shapeOf reveal format, not value", () => {
  assert.equal(describeDate("19860311"), "valid HL7 date (YYYYMMDD)");
  assert.equal(describeDate("19861311"), "not a valid HL7 date (month out of range)");
  assert.equal(describeDate("19860231"), "not a valid HL7 date (day out of range)");
  assert.equal(describeDate("20261209074500-0500"), "valid HL7 timestamp (YYYYMMDDHHMMSS+ZZZZ)");
  assert.equal(shapeOf("(555)555-0144"), "(999)999-9999");
});

test("no sample's identifiers reach any model-bound desk result", () => {
  for (const sample of SAMPLES) {
    const d = new Desk(FIXED);
    d.loadSample(sample.id);
    const results = [d.state(), d.inspect(), d.inspect("PID"), d.phiReport(), d.convertToFhir(), d.buildAck({}), d.buildAck({ code: "AE", errors: [{ errorCode: "102", field: "PID-7" }] })];
    const secrets = secretsOf(d.vault);
    assert.ok(secrets.length > 0, `${sample.id} has identifiers`);
    const text = JSON.stringify(results);
    for (const s of secrets) {
      assert.ok(!holds(text, s), `${sample.id}: "${s}" leaked into a model result`);
    }
  }
});

test("the faulty Brightwater sample shows its planted faults to the model", () => {
  const d = new Desk(FIXED);
  d.loadSample("bw-oru-faulty");
  const i = d.inspect();
  assert.equal(i.message.ackMode, "original");
  assert.equal(i.orders[0]["OBR-25 result status"], "(empty)");
  const glucose = i.observations.find((o) => o["OBX-3 code"] === "2345-7");
  assert.equal(glucose["OBX-6 unit"], "mmol/L");
  const a1c = i.observations.find((o) => o.occurrence === 3);
  assert.equal(a1c["OBX-3 coding system"], "L");
  assert.ok(i.acknowledgmentChecks.some((c) => c.errorCode === "102" && c.at === "PID-7"));
  assert.ok(JSON.stringify(i).includes("[NAME-"), "names arrive as tokens");
});

test("state gives today's date in the clear and no fault hints", () => {
  const d = new Desk(FIXED);
  d.loadSample("bw-oru-faulty");
  const s = d.state();
  assert.deepEqual(s.today, { iso: "2026-12-10", label: "Thu, Dec 10, 2026" });
  assert.ok(!JSON.stringify(s.samples).includes("malformed"));
});

test("desk operations refuse bad input without changing anything", () => {
  const d = new Desk(FIXED);
  assert.equal(d.loadSample("nope").ok, false);
  assert.equal(d.convertToFhir().ok, false, "empty workspace");
  d.loadSample("fhir-patient");
  const v = d.version;
  assert.equal(d.convertToFhir().ok, false, "FHIR input does not convert");
  assert.equal(d.buildAck({}).ok, false);
  d.loadSample("adt-a01");
  assert.equal(d.buildAck({ code: "ZZ" }).ok, false);
  assert.equal(d.buildAck({ errors: [{ errorCode: "999" }] }).ok, false);
  assert.equal(d.buildAck({ errors: [{ errorCode: "102", field: "nonsense" }] }).ok, false);
  assert.equal(d.ack, null, "nothing was built");
  assert.notEqual(d.version, v);
  assert.equal(d.setMessage("x".repeat(200_001)).ok, false);
});

test("ACK echoes the control ID and writes one ERR per fault", () => {
  const d = new Desk(FIXED);
  d.loadSample("bw-oru-faulty");
  const r = d.buildAck({ code: "AE", errors: [{ errorCode: "102", field: "PID-7" }, { errorCode: "103", field: "OBX-3", occurrence: 3 }, { errorCode: "101", field: "OBR-25" }] });
  assert.equal(r.ok, true);
  assert.equal(r.acknowledgment[1], "MSA|AE|BW20261209-0042");
  assert.deepEqual(r.acknowledgment.slice(2), [
    "ERR||PID^1^7|102^Data type error^HL70357|E",
    "ERR||OBX^3^3|103^Table value not found^HL70357|E",
    "ERR||OBR^1^25|101^Required field missing^HL70357|E",
  ]);
  assert.match(r.acknowledgment[0], /^MSH\|\^~\\&\|RIVERTON_EHR\|RIVERTON_MC\|BWLIS\|BRIGHTWATER_LAB\|20261210093000/);
});

test("saving checks the version and returns only de-identified content", () => {
  const d = new Desk(FIXED);
  d.loadSample("adt-a01");
  assert.equal(d.checkSave({ what: "workspace", expectedVersion: d.version + 1 }).ok, false);
  assert.equal(d.checkSave({ what: "workspace", expectedVersion: d.version - 1 }).ok, false);
  assert.equal(d.checkSave({ what: "fhir", expectedVersion: d.version }).ok, false, "no FHIR output yet");
  const ok = d.checkSave({ what: "workspace", expectedVersion: d.version });
  assert.equal(ok.ok, true);
  assert.equal(ok.filename, "wardline-deidentified.hl7");
  for (const s of secretsOf(d.vault)) {
    assert.ok(!holds(ok.content, s), `"${s}" in the saved copy`);
  }
  d.convertToFhir();
  const f = d.checkSave({ what: "fhir", expectedVersion: d.version });
  assert.equal(f.ok, true);
  for (const s of secretsOf(d.vault)) {
    assert.ok(!holds(f.content, s), `"${s}" in the saved FHIR copy`);
  }
});

test("parseFieldRef builds ERR-2 locations", () => {
  assert.deepEqual(parseFieldRef("PID-7"), ["PID", "1", "7"]);
  assert.deepEqual(parseFieldRef("obx-6", 2), ["OBX", "2", "6"]);
  assert.deepEqual(parseFieldRef("PID-5.1"), ["PID", "1", "5", "1", "1"]);
  assert.equal(parseFieldRef("PID 7"), null);
});

test("reference look-ups answer fields, tables, events, segments and data types", () => {
  assert.equal(lookupReference("PID-8").name, "Administrative Sex");
  assert.equal(lookupReference("pid-8").table.id, "0001");
  assert.equal(lookupReference("table 0008").values.AE, "Application error");
  assert.equal(lookupReference("0078").kind, "table");
  assert.equal(lookupReference("ORU^R01").structure, "ORU_R01");
  assert.equal(lookupReference("adt_a01").kind, "event");
  assert.equal(lookupReference("OBX").kind, "segment");
  assert.equal(lookupReference("XPN").kind, "dataType");
  assert.equal(lookupReference("ZZZ-1").ok, false);
  assert.equal(lookupReference("hello").ok, false);
});

test("shapes hide letters and digits of any script", () => {
  assert.equal(shapeOf("王小明"), "AAA");
  assert.equal(shapeOf("Müller-٣"), "AAAAAA-9");
});

test("a two-letter surname from the field policy is hidden everywhere it recurs", () => {
  const d = new Desk(FIXED);
  d.setMessage("MSH|^~\\&|A|B|C|D|20261209||ORU^R01^ORU_R01|X1|P|2.5.1\rPID|1||800441^^^R^MR||Li^Wei^J||19860311|F\rNTE|1|L|Li said the sample was late.");
  const text = JSON.stringify([d.inspect(), d.state()]);
  assert.ok(!/\bLi\b/.test(text), "Li leaked");
  assert.ok(!text.includes("Wei"));
});

test("tokens keep their meaning when the workspace changes", () => {
  const d = new Desk(FIXED);
  d.loadSample("adt-a01");
  const t = d.vault.tokenFor("Samplepatient", "name");
  d.loadSample("vxu-v04");
  assert.equal(d.vault.valueOf(t), "Samplepatient");
  assert.notEqual(d.vault.tokenFor("Testcase", "name"), t);
  assert.ok(!JSON.stringify(d.inspect().identifiers).includes(t), "old tokens are not listed for the new message");
});

test("state lists the desk's own faults with table 0357 codes", () => {
  const d = new Desk(FIXED);
  d.loadSample("adt-broken");
  const f = d.state().message.faultsFoundByTheDesk;
  assert.ok(f.some((x) => x.field === "PID-8" && x.errorCode === "103"));
  assert.ok(f.some((x) => x.field === "PV1-2" && x.errorCode === "101"));
});
