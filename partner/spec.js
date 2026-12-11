// Brightwater Reference Lab's published interface spec: the one source for the page,
// the page's assistant and the reads the bridge shares with other agent sites.
// Brightwater is fictional. Everything here is public interface documentation: no
// patient data.

export const SPEC = Object.freeze({
  lab: "Brightwater Reference Lab",
  feed: "Outbound results (ORU^R01)",
  hl7Version: "2.5.1",
  sendingApplication: "BWLIS",
  sendingFacility: "BRIGHTWATER_LAB",
  specVersion: "4.2",
  effective: "2026-11-01",
  acknowledgment: {
    mode: "Original mode. Brightwater leaves MSH-15 and MSH-16 empty and expects one ACK per message.",
    within: "30 seconds",
    AA: "Message accepted. Brightwater marks the result delivered.",
    AE: "Brightwater queues the message for its interface team, who correct and resend it within one business day. Put each fault in its own ERR segment with ERR-2 location and ERR-3 code from HL7 table 0357.",
    AR: "Brightwater does not resend. Use AR only for an unsupported message type, event or version, then call the interface team.",
    noAck: "Brightwater resends the same message, with the same MSH-10, up to 3 times, 5 minutes apart.",
  },
  required: [
    { field: "MSH-9", rule: "ORU^R01^ORU_R01" },
    { field: "PID-3", rule: "The ordering facility's medical record number, with its assigning authority in PID-3.4." },
    { field: "PID-7", rule: "Date of birth as YYYYMMDD." },
    { field: "OBR-4", rule: "LOINC panel or test code, coding system LN." },
    { field: "OBR-25", rule: "Result status: F final, C corrected or P preliminary. Always sent." },
    { field: "OBX-3", rule: "LOINC code, coding system LN. Brightwater never sends local codes." },
    { field: "OBX-6", rule: "UCUM unit, exactly as in the test catalog." },
    { field: "OBX-7", rule: "Reference range for the unit in OBX-6." },
    { field: "OBX-8", rule: "Abnormal flag from HL7 table 0078: N, L, H, LL or HH." },
    { field: "OBX-11", rule: "Observation status: F, C or P." },
  ],
  neverSent: ["Social security numbers", "Insurance or account numbers", "Free-text patient names or phone numbers in NTE comments"],
  tests: Object.freeze([
    { loinc: "2345-7", name: "Glucose [Mass/volume] in Serum or Plasma", unit: "mg/dL", range: "70-99" },
    { loinc: "2823-3", name: "Potassium [Moles/volume] in Serum or Plasma", unit: "mmol/L", range: "3.5-5.1" },
    { loinc: "2951-2", name: "Sodium [Moles/volume] in Serum or Plasma", unit: "mmol/L", range: "136-145" },
    { loinc: "2160-0", name: "Creatinine [Mass/volume] in Serum or Plasma", unit: "mg/dL", range: "0.6-1.1" },
    { loinc: "4548-4", name: "Hemoglobin A1c/Hemoglobin.total in Blood", unit: "%", range: "4.0-5.6" },
    { loinc: "24323-8", name: "Comprehensive metabolic 2000 panel - Serum or Plasma", unit: "", range: "" },
  ]),
  contact: "Interface team, interfaces@brightwater.example, weekdays 8:00 to 18:00 Eastern.",
});

/**
 * The whole spec as plain JSON.
 *
 * :return: A copy of the spec.
 */
export function feedSpec() {
  return JSON.parse(JSON.stringify(SPEC));
}

/**
 * Find catalog tests by LOINC code or by words in the name.
 *
 * :param query: A LOINC code such as "2345-7", or words such as "glucose" or "a1c".
 * :return: {ok: true, tests} or {ok: false, reason}.
 */
export function lookupTest(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    return { ok: false, reason: "Give a LOINC code or a test name." };
  }
  const words = q.split(/\s+/);
  const tests = SPEC.tests.filter((t) => t.loinc === q || words.every((w) => t.name.toLowerCase().includes(w)));
  if (!tests.length) {
    return { ok: false, reason: `Brightwater's catalog has no test matching "${query}". It lists ${SPEC.tests.length} tests.` };
  }
  return { ok: true, tests: tests.map((t) => ({ ...t })) };
}

/**
 * Check result lines against the catalog: coding system, code, unit and range. Takes
 * only codes and units, never values or patient data.
 *
 * :param observations: [{code, codingSystem, unit, range}] from a message's OBX segments.
 * :param resultStatus: The message's OBR-25, or "" when empty.
 * :return: {ok: true, conforms, findings: [{line, field, problem, expected}]}.
 */
export function checkResults(observations = [], resultStatus = undefined) {
  const findings = [];
  observations.forEach((o, i) => {
    const line = `OBX #${i + 1}`;
    const system = String(o.codingSystem || "").toUpperCase();
    const test = SPEC.tests.find((t) => t.loinc === String(o.code || "").trim());
    if (system !== "LN") {
      findings.push({ line, field: "OBX-3", problem: `coding system "${o.codingSystem || "(empty)"}" is not LN; Brightwater sends LOINC codes only`, expected: "a LOINC code from the catalog, coding system LN" });
    }
    if (!test) {
      findings.push({ line, field: "OBX-3", problem: `code "${o.code || "(empty)"}" is not in Brightwater's catalog`, expected: SPEC.tests.map((t) => t.loinc).join(", ") });
      return;
    }
    if (o.unit !== undefined && test.unit && String(o.unit).trim() !== test.unit) {
      findings.push({ line, field: "OBX-6", problem: `unit "${o.unit}" for ${test.loinc} differs from the catalog`, expected: test.unit });
    }
    if (o.range !== undefined && test.range && String(o.range).trim() !== test.range) {
      findings.push({ line, field: "OBX-7", problem: `range "${o.range}" for ${test.loinc} differs from the catalog`, expected: `${test.range} ${test.unit}` });
    }
  });
  if (resultStatus !== undefined && !["F", "C", "P"].includes(String(resultStatus).trim().toUpperCase())) {
    findings.push({ line: "OBR", field: "OBR-25", problem: `result status "${resultStatus || "(empty)"}" is not F, C or P; Brightwater always sends it`, expected: "F, C or P" });
  }
  return { ok: true, conforms: findings.length === 0, checked: observations.length, findings, spec: `Brightwater results interface ${SPEC.specVersion}` };
}
