// Checks Brightwater's spec reads, shared reads and network. No LLM provider is called.
// Run from the repository root: node --test "partner/tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { StubDocument } from "./stub_document.mjs";
import { feedSpec, lookupTest, checkResults } from "../spec.js";

globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), "http://localhost:8081/");
const { App } = await import("../page.js");
const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
const config = JSON.parse(await readFile(new URL("../brightwater_lab.network.json", import.meta.url), "utf8"));

test("the network is valid and calls only Wardline", () => {
  const network = new AgentNetwork(config, "brightwater_lab");
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.equal(network.findFrontMan(), "brightwater_interface_desk");
  assert.deepEqual(manifest.allowed_peers, ["http://127.0.0.1:8080"]);
});

test("test look-ups match codes and words, and refuse unknown tests", () => {
  assert.equal(lookupTest("2345-7").tests[0].unit, "mg/dL");
  assert.equal(lookupTest("glucose").tests[0].range, "70-99");
  assert.equal(lookupTest("a1c").tests[0].loinc, "4548-4");
  assert.equal(lookupTest("troponin").ok, false);
  assert.equal(lookupTest("").ok, false);
});

test("the spec says original mode and requires OBR-25", () => {
  const s = feedSpec();
  assert.match(s.acknowledgment.mode, /Original mode/);
  assert.ok(s.required.some((r) => r.field === "OBR-25"));
});

test("the page renders the catalog and the finder uses the same look-up", () => {
  assert.equal(document.getElementById("tests-body").children.length, feedSpec().tests.length);
  const r = App.page.showTests("potassium");
  assert.equal(r.ok, true);
  assert.match(document.getElementById("finder-result").textContent, /2823-3/);
});

test("the bridge shares its three spec reads with every site, and nothing else", async () => {
  const { registerActions } = await import("../bridge/bridge-actions.js");
  const shared = [];
  registerActions({ register: (d) => shared.push(d) });
  assert.deepEqual(shared.map((d) => d.name).sort(), ["check_results", "get_feed_spec", "lookup_test"]);
  for (const d of shared) {
    assert.equal(d.effect, "read");
    assert.deepEqual(d.callerOrigins, ["*"]);
  }
  assert.deepEqual(manifest.actions.agentTools.sort(), ["check_results", "get_feed_spec", "lookup_test"]);
});

test("check_results finds each planted fault of the faulty sample, and passes a conforming line", () => {
  const r = checkResults([
    { code: "2345-7", codingSystem: "LN", unit: "mmol/L", range: "3.9-5.5" },
    { code: "2823-3", codingSystem: "LN", unit: "mmol/L", range: "3.5-5.1" },
    { code: "HBA1C", codingSystem: "L", unit: "%", range: "4.0-5.6" },
  ], "");
  assert.equal(r.conforms, false);
  const where = r.findings.map((f) => `${f.line} ${f.field}`);
  assert.deepEqual(where, ["OBX #1 OBX-6", "OBX #1 OBX-7", "OBX #3 OBX-3", "OBX #3 OBX-3", "OBR OBR-25"]);
  const ok = checkResults([{ code: "2823-3", codingSystem: "LN", unit: "mmol/L", range: "3.5-5.1" }], "F");
  assert.equal(ok.conforms, true);
});
