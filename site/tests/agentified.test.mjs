// Checks that Wardline's network, manifest, page and actions work together in the real
// browser runtime, with a DOM stand-in and a scripted model. No LLM provider is called.
// Run from the repository root: node --test "site/tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { StubOption } from "./stub_option.mjs";
import { ScriptedModel } from "./scripted_model.mjs";

const NETWORK = "wardline";
const BASE = "http://127.0.0.1:8080";
const CALL_BUDGET = 16000;
const PARTNER = "http://localhost:8081/brightwater_lab";

globalThis.WARDLINE_CLOCK = () => new Date(2026, 11, 10, 9, 30, 0);
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
globalThis.Option = StubOption;
const { registerActions } = await import("../site-actions.js");
const { App } = await import("../app.js");
const { AssistantMount } = await import("../site.js");
const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
const config = JSON.parse(await readFile(new URL(`../${NETWORK}.network.json`, import.meta.url), "utf8"));
const scope = { base: BASE, network: NETWORK };

// Saving a file needs a browser; record the call instead.
const downloads = [];
App.page.download = (filename, content) => downloads.push({ filename, content });

/**
 * A registry with the site's actions.
 *
 * :return: The registry.
 */
async function registry() {
  const r = new ActionRegistry();
  await registerActions({ register: r.register.bind(r, scope) });
  return r;
}

/**
 * The runner context the engine would build.
 *
 * :param reg: The action registry.
 * :param model: The scripted model.
 * :param confirm: The confirmation callback, or undefined.
 * :return: The context.
 */
function context(reg, model, confirm) {
  const network = new AgentNetwork(config, NETWORK);
  return {
    network,
    manifest,
    actions: reg,
    baseOrigin: BASE,
    displayOrigin: new URL(BASE).host,
    trace: new TraceBus(),
    isTop: true,
    frontMan: network.findFrontMan(),
    history: [],
    llm: model,
    confirmWebsiteActions: confirm,
  };
}

/**
 * The front agent's tool table.
 *
 * :param ctx: The context.
 * :param agent: Agent name, default the front agent.
 * :return: The table.
 */
async function tools(ctx, agent = ctx.frontMan) {
  return buildToolTable(ctx, ctx.network.getAgentSpec(agent), [], null);
}

test("the published network is valid, has two agents and matches the manifest", () => {
  const network = new AgentNetwork(config, NETWORK);
  assert.deepEqual(validateNetwork(network).errors, []);
  assert.equal(network.findFrontMan(), "wardline_desk");
  assert.equal(manifest.networks[0].front_man, "wardline_desk");
  assert.ok(network.getAgentSpec("ack_advisor"), "second agent exists");
  assert.deepEqual(manifest.networks[0].sample_queries, config.metadata.sample_queries);
});

test("every agentTools name is registered, local-only, and only the save is irreversible", async () => {
  const reg = await registry();
  const catalog = reg.catalog(scope);
  const names = catalog.map((e) => e.name).sort();
  assert.deepEqual(names, [...manifest.actions.agentTools].sort());
  for (const e of catalog) {
    assert.equal(e.availability || "local-only", "local-only");
  }
  assert.deepEqual(catalog.filter((e) => e.effect === "irreversible").map((e) => e.name), ["save_deidentified_copy"]);
});

test("the front agent gets its tools, the advisor and the partner, within the call budget", async (t) => {
  const reg = await registry();
  const model = new ScriptedModel([{ tool: "website_get_desk_state" }, { text: "The desk is empty." }]);
  const ctx = context(reg, model, async () => true);
  const table = await tools(ctx);
  for (const name of manifest.actions.agentTools) {
    assert.ok(table.toolByName.has(`website_${name}`), `website_${name}`);
  }
  assert.ok(table.toolByName.has("ack_advisor"));
  assert.ok([...table.toolByName.values()].some((e) => JSON.stringify(e).includes(PARTNER)), "partner tool present");
  const result = await runAgent(ctx, ctx.frontMan, "What is on the desk?", null, []);
  assert.equal(model.toolResults(1)[0].status, "succeeded");
  assert.match(result.text, /empty/);
  const sent = model.calls[0];
  const size = sent.messages[0].content.length + JSON.stringify(sent.tools).length;
  t.diagnostic(`one model call sends ${size} characters of prompt and tool definitions`);
  assert.ok(size <= CALL_BUDGET, `${size} > ${CALL_BUDGET}`);
});

test("the irreversible save is hidden without a confirmation callback", async () => {
  const reg = await registry();
  const table = await tools(context(reg, new ScriptedModel([]), undefined));
  assert.ok(!table.toolByName.has("website_save_deidentified_copy"));
  assert.ok(table.toolByName.has("website_get_desk_state"));
});

test("a model run loads a sample and inspects it, and only tokens reach the model", async () => {
  const reg = await registry();
  const model = new ScriptedModel([
    { tool: "website_load_sample", arguments: { id: "bw-oru-faulty" } },
    { tool: "website_inspect_message", arguments: {} },
    { text: "PID-7 [DATE-1] is not a valid HL7 date." },
  ]);
  const ctx = context(reg, model, async () => true);
  await runAgent(ctx, ctx.frontMan, "Load the Brightwater result and check it.", null, []);
  const all = JSON.stringify(model.calls.map((c) => c.messages));
  for (const secret of ["Samplepatient", "Avery", "1986031", "555-0144", "412 Orchard", "800441"]) {
    assert.ok(!all.includes(secret), `${secret} reached the model`);
  }
  assert.ok(all.includes("[NAME-1]"));
  assert.equal(document.getElementById("message").value.includes("Samplepatient"), true, "the visitor still sees the real message");
  assert.ok(App.page.log.length >= 2, "the page logged what the model got");
  assert.equal(App.page.log[0].source, "website_inspect_message");
});

test("a write refuses a bad sample id through the schema without changing the page", async () => {
  const reg = await registry();
  const ctx = context(reg, new ScriptedModel([]), async () => true);
  const table = await tools(ctx);
  const before = App.page.desk.version;
  await assert.rejects(dispatchToolCall(ctx, table.toolByName.get("website_load_sample"), { id: "real-patient" }, null, []), /Invalid arguments\.id/);
  assert.equal(App.page.desk.version, before);
});

test("convert and build_ack show real values on the page and tokens to the model", async () => {
  App.page.loadSample("bw-oru-faulty");
  const conv = App.page.convertToFhir();
  assert.equal(conv.ok, true);
  assert.ok(document.getElementById("fhir-output").textContent.includes("Samplepatient"), "page shows the real bundle");
  assert.ok(!JSON.stringify(conv).includes("Samplepatient"), "model gets tokens");
  assert.equal(document.getElementById("out-fhir").hidden, false, "the FHIR tab is shown");
  const ack = App.page.buildAck({ code: "AE", errors: [{ errorCode: "102", field: "PID-7" }] });
  assert.equal(ack.ok, true);
  assert.match(document.getElementById("ack-output").textContent, /MSA\|AE\|BW20261209-0042/);
});

test("the save dialog shows real details, and a stale version opens no dialog", async () => {
  App.page.loadSample("adt-a01");
  const version = App.page.desk.version;
  const item = { action: "save_deidentified_copy", origin: BASE, effect: "irreversible", arguments: { what: "workspace", expectedVersion: version } };
  const content = AssistantMount.dialogContent(item);
  assert.equal(content.title, "Save a de-identified copy?");
  assert.equal(content.details.File, "wardline-deidentified.hl7");
  assert.ok(Number(content.details["Identifiers replaced"]) > 5);
  assert.equal(content.refusal, undefined);
  const stale = AssistantMount.dialogContent({ ...item, arguments: { what: "workspace", expectedVersion: version - 1 } });
  assert.match(stale.refusal, /changed/);
  const noFhir = AssistantMount.dialogContent({ ...item, arguments: { what: "fhir", expectedVersion: version } });
  assert.match(noFhir.refusal, /Convert the message first/);
});

test("an approved save downloads a de-identified file; a declined one saves nothing", async () => {
  const reg = await registry();
  App.page.loadSample("adt-a01");
  const args = { what: "workspace", expectedVersion: App.page.desk.version };
  downloads.length = 0;
  const declined = await dispatchToolCall(context(reg, new ScriptedModel([]), async () => false), (await tools(context(reg, new ScriptedModel([]), async () => false))).toolByName.get("website_save_deidentified_copy"), args, null, []);
  assert.match(JSON.stringify(declined), /cancelled/);
  assert.equal(downloads.length, 0);
  const ctx = context(reg, new ScriptedModel([]), async () => true);
  const receipt = await dispatchToolCall(ctx, (await tools(ctx)).toolByName.get("website_save_deidentified_copy"), args, null, []);
  assert.match(JSON.stringify(receipt), /succeeded/);
  assert.equal(downloads.length, 1);
  assert.ok(!downloads[0].content.includes("Samplepatient"));
  assert.ok(downloads[0].content.includes("[NAME-1]"));
});

test("the chat guard replaces identifiers the visitor types and logs what the model got", () => {
  App.page.loadSample("bw-oru-faulty");
  const g = App.page.guardChat("Avery Samplepatient called from 555-555-0144 about DOB 1986031");
  assert.ok(!/Avery|Samplepatient|555-0144|1986031/.test(g.text), g.text);
  assert.ok(g.replaced.length >= 3);
  assert.equal(App.page.revealToken(g.replaced[0]) !== undefined, true);
});

test("the bridge shares only the patient-free reference look-up, with every site", async () => {
  const { registerActions: registerBridge } = await import("../bridge/bridge-actions.js");
  const shared = [];
  registerBridge({ register: (d) => shared.push(d) });
  assert.deepEqual(shared.map((d) => d.name), ["lookup_reference"]);
  assert.deepEqual(shared[0].callerOrigins, ["*"]);
  assert.equal(shared[0].effect, "read");
  assert.equal(shared[0].execute({ query: "PID-8" }).name, "Administrative Sex");
});

test("the assistant cannot load a sample over a message the visitor pasted", () => {
  App.page.setMessage("MSH|^~\\&|A|B|C|D|20261209||ADT^A08|X9|P|2.5.1\rPID|1||555^^^R^MR||Pasted^Person");
  const r = App.page.loadSample("adt-a01", { fromAssistant: true });
  assert.equal(r.ok, false);
  assert.equal(App.page.desk.source, "pasted");
  assert.equal(App.page.loadSample("adt-a01").ok, true, "the page's own button still loads it");
});
