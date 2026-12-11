// The Wardline page: one page object shared by the page's own controls and the
// assistant's tools (site-actions.js), so both follow the same rules.
//
// Page operations render real values for the visitor. What they return goes to the
// assistant, so every return value is the desk's model-safe view.

import { Desk } from "./lib/desk.js";
import { SAMPLES } from "./lib/samples.js";
import { lookupReference } from "./lib/reference.js";

/** Small text helpers. */
const AppText = {
  count: (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`,
};

/** Model log entries kept on the page. */
const MAX_LOG = 60;

/**
 * Find a page element by id.
 *
 * :param id: The element id.
 * :return: The element.
 */
function $(id) {
  return document.getElementById(id);
}

/**
 * Make an element with text.
 *
 * :param tag: Tag name.
 * :param text: Text content.
 * :param attrs: Attributes to set.
 * :return: The element.
 */
function el(tag, text = "", attrs = {}) {
  const node = document.createElement(tag);
  if (text) {
    node.textContent = text;
  }
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  return node;
}

export class WardlinePage {
  /**
   * :param clock: Returns the current Date; tests pass a fixed one.
   */
  constructor(clock = () => new Date()) {
    this.desk = new Desk(clock);
    this.log = [];
    this.listeners = new Set();
    this.bind();
    this.renderAll();
  }

  // ---------- operations shared by the page and the assistant ----------

  /** The model-safe desk summary. */
  getState() {
    return this.desk.state();
  }

  /**
   * Load a synthetic sample into the workspace.
   *
   * :param id: Sample id.
   * :param options: {fromAssistant: true} refuses to replace a message the visitor pasted.
   * :return: The new state, or {ok: false, reason, field}.
   */
  loadSample(id, { fromAssistant = false } = {}) {
    if (fromAssistant && this.desk.source === "pasted") {
      return { ok: false, reason: "The workspace holds a message the visitor pasted, and loading a sample would erase it. Ask the visitor to clear it or load the sample from the page.", field: "id" };
    }
    const r = this.desk.loadSample(id);
    if (!r.ok) {
      return r;
    }
    $("message").value = this.desk.text;
    $("sample-select").value = id;
    this.renderAll();
    return { ok: true, loaded: r.sample, state: this.desk.state() };
  }

  /**
   * Replace the workspace with typed or pasted text (page only).
   *
   * :param text: The message.
   * :return: {ok, version} or a refusal.
   */
  setMessage(text) {
    const r = this.desk.setMessage(text);
    this.renderAll();
    return r;
  }

  /** The workspace, shielded, field by field. */
  inspect(segment) {
    return this.desk.inspect(segment);
  }

  /** Identifier report, no values. */
  phiReport() {
    return this.desk.phiReport();
  }

  /** HL7 reference look-up. No patient data involved. */
  lookupReference(query) {
    return lookupReference(query);
  }

  /**
   * Convert the workspace to FHIR and show it in the FHIR panel.
   *
   * :return: The model-safe summary, or a refusal.
   */
  convertToFhir() {
    const r = this.desk.convertToFhir();
    this.renderOutputs();
    if (r.ok) {
      this.selectTab("fhir");
    }
    this.renderState();
    return r;
  }

  /**
   * Build an acknowledgment and show it in the ACK panel.
   *
   * :param args: {code, errors, text}.
   * :return: The model-safe ACK, or a refusal.
   */
  buildAck(args) {
    const r = this.desk.buildAck(args);
    this.renderOutputs();
    if (r.ok) {
      this.selectTab("ack");
    }
    this.renderState();
    return r;
  }

  /**
   * The read-only check before saving. Returns what the dialog shows, never file content.
   *
   * :param args: {what, expectedVersion}.
   * :return: {ok: true, filename, hidden} or a refusal.
   */
  checkSave(args) {
    const r = this.desk.checkSave(args);
    if (!r.ok) {
      return r;
    }
    return { ok: true, what: r.what, filename: r.filename, hidden: r.hidden, characters: r.content.length };
  }

  /**
   * Save a de-identified copy to the visitor's computer.
   *
   * :param args: {what, expectedVersion}.
   * :return: A receipt, or a refusal. Throws only when the browser cannot save.
   */
  saveCopy(args) {
    const r = this.desk.checkSave(args);
    if (!r.ok) {
      return r;
    }
    this.download(r.filename, r.content);
    $("save-error").textContent = "";
    return { ok: true, saved: r.filename, identifiersReplaced: r.hidden, note: "Saved to the visitor's downloads. Identifiers are replaced by tokens." };
  }

  /**
   * Hand a file to the browser's download.
   *
   * :param filename: The file name.
   * :param content: The file text.
   */
  download(filename, content) {
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- model log and token display ----------

  /**
   * Record what the model received, for the Model log tab.
   *
   * :param source: Tool name or "chat".
   * :param payload: The exact model-bound value.
   */
  recordModelView(source, payload) {
    const text = typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
    this.log.unshift({ at: new Date().toLocaleTimeString("en-US", { hour12: false }), source, text });
    this.log.length = Math.min(this.log.length, MAX_LOG);
    this.renderLog();
  }

  /**
   * Value behind a token, for display on this page only.
   *
   * :param token: Such as "[NAME-1]".
   * :return: The value, or undefined.
   */
  revealToken(token) {
    return this.desk.vault.valueOf(token);
  }

  /**
   * Make text the visitor typed into the chat safe for the model.
   *
   * :param text: The chat message.
   * :return: {text, replaced: [tokens]}.
   */
  guardChat(text) {
    const before = this.desk.vault.size;
    const safe = this.desk.vault.scrub(text);
    const tokens = [...new Set(safe.match(/\[[A-Z-]+-\d+\]/g) || [])].filter((t) => !String(text).includes(t));
    if (this.desk.vault.size !== before) {
      this.renderViews();
    }
    return { text: safe, replaced: tokens };
  }

  // ---------- rendering ----------

  renderAll() {
    this.renderState();
    this.renderViews();
    this.renderProblems();
    this.renderOutputs();
    this.renderLog();
  }

  renderState() {
    const a = this.desk.analysis();
    const kind = { hl7v2: "HL7 v2", fhir: "FHIR JSON", text: "Free text", empty: "Empty" }[a.kind];
    let line = "The workspace is empty. Load a sample or paste a message.";
    if (a.kind === "hl7v2") {
      line = `${kind} ${a.info.key || "message"}, version ${a.info.version || "not given"}, ${a.msg.segments.length} segments, ${AppText.count(a.issues.filter((i) => i.level === "error").length, "problem")}.`;
    } else if (a.kind !== "empty") {
      line = `${kind}, ${this.desk.text.length.toLocaleString("en-US")} characters.`;
    }
    $("workspace-status").textContent = line;
    const n = this.desk.currentTokens().size;
    $("shield-count").textContent = n ? `${n} identifier${n === 1 ? "" : "s"} held back on this page.` : "No identifiers yet.";
  }

  renderViews() {
    const a = this.desk.analysis();
    const raw = $("view-raw");
    const model = $("view-model");
    raw.replaceChildren(...this.highlight(this.desk.text, a.shielded.marks, "mark-person"));
    model.replaceChildren(...this.highlightTokens(a.shielded.text));
    this.renderState();
  }

  /**
   * Split raw text into text and <mark> nodes for each identifier.
   *
   * :param text: Raw text.
   * :param marks: Offsets from the shield.
   * :param cls: data-mark value.
   * :return: A list of nodes.
   */
  highlight(text, marks, cls) {
    const spans = [...marks];
    const re = this.desk.vault.valuePattern();
    if (re) {
      for (const m of String(text).matchAll(re)) {
        const end = m.index + m[0].length;
        if (!spans.some((s) => s.start < end && m.index < s.end)) {
          spans.push({ start: m.index, end, token: this.desk.vault.byKey.get(m[0].toLowerCase())?.token || "" });
        }
      }
    }
    spans.sort((x, y) => x.start - y.start);
    const out = [];
    let pos = 0;
    const show = (s) => s.replace(/\r\n?/g, "\n");
    for (const s of spans) {
      if (s.start < pos) {
        continue;
      }
      if (s.start > pos) {
        out.push(document.createTextNode ? document.createTextNode(show(text.slice(pos, s.start))) : el("span", show(text.slice(pos, s.start))));
      }
      out.push(el("mark", show(text.slice(s.start, s.end)), { "data-mark": cls, title: s.token ? `Shown to the model as ${s.token}` : "Identifier" }));
      pos = s.end;
    }
    if (pos < text.length) {
      out.push(document.createTextNode ? document.createTextNode(show(text.slice(pos))) : el("span", show(text.slice(pos))));
    }
    return out;
  }

  /**
   * Split shielded text into text and token nodes.
   *
   * :param text: Shielded text.
   * :return: A list of nodes.
   */
  highlightTokens(text) {
    const out = [];
    let pos = 0;
    const s = String(text).replace(/\r\n?/g, "\n");
    for (const m of s.matchAll(/\[[A-Z-]+-\d+\]/g)) {
      if (m.index > pos) {
        out.push(document.createTextNode ? document.createTextNode(s.slice(pos, m.index)) : el("span", s.slice(pos, m.index)));
      }
      out.push(el("mark", m[0], { "data-mark": "mark-model" }));
      pos = m.index + m[0].length;
    }
    if (pos < s.length) {
      out.push(document.createTextNode ? document.createTextNode(s.slice(pos)) : el("span", s.slice(pos)));
    }
    return out;
  }

  renderProblems() {
    const a = this.desk.analysis();
    const list = $("problem-list");
    const items = [];
    if (a.kind === "hl7v2") {
      for (const i of a.issues) {
        const li = el("li", "", { "data-level": i.level });
        li.append(el("span", i.where || "message", { class: "issue-where" }), el("span", i.text, { class: "issue-text" }));
        if (i.fix) {
          li.append(el("span", i.fix, { class: "issue-fix" }));
        }
        items.push(li);
      }
      if (!a.issues.length) {
        items.push(el("li", "No structural problems found.", { "data-level": "ok" }));
      }
    } else if (a.kind === "empty") {
      items.push(el("li", "Load a sample to see its problems here.", { "data-level": "info" }));
    } else {
      items.push(el("li", `Structural checks run on HL7 v2. This is ${a.kind === "fhir" ? "FHIR JSON" : "free text"}; the shield still applies.`, { "data-level": "info" }));
    }
    list.replaceChildren(...items);
  }

  renderOutputs() {
    const f = this.desk.fhir;
    $("fhir-output").textContent = f ? f.text : "";
    $("fhir-summary").textContent = f
      ? `${Object.entries(f.resources).map(([t, n]) => `${n} ${t}`).join(", ")}. ${f.issues.length} structural issue${f.issues.length === 1 ? "" : "s"}, ${f.flags.length} mapping note${f.flags.length === 1 ? "" : "s"}.`
      : "No FHIR output yet.";
    const k = this.desk.ack;
    $("ack-output").textContent = k ? k.text.split("\r").join("\n") : "";
    $("ack-notes").replaceChildren(...(k ? k.notes.map((n) => el("li", n.text, { "data-level": n.level })) : []));
  }

  renderLog() {
    const list = $("model-log");
    if (!this.log.length) {
      list.replaceChildren(el("li", "Nothing yet. When the assistant reads the desk, each result appears here exactly as the model got it.", { "data-level": "info" }));
      return;
    }
    list.replaceChildren(...this.log.map((e) => {
      const li = el("li");
      li.append(el("span", `${e.at} ${e.source}`, { class: "log-head" }), el("pre", e.text, { class: "log-body" }));
      return li;
    }));
  }

  /**
   * Show one desk tab.
   *
   * :param name: "problems", "fhir", "ack" or "log".
   */
  selectTab(name) {
    for (const t of ["problems", "fhir", "ack", "log"]) {
      const on = t === name;
      const tab = $(`tab-${t}`);
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.setAttribute("tabindex", on ? "0" : "-1");
      $(`out-${t}`).hidden = !on;
    }
  }

  // ---------- page controls ----------

  bind() {
    const select = $("sample-select");
    select.replaceChildren(...SAMPLES.map((s) => {
      const o = el("option", s.label);
      o.value = s.id;
      return o;
    }));
    $("sample-form").addEventListener("submit", (e) => {
      e.preventDefault();
      this.loadSample(select.value);
    });
    $("clear-message").addEventListener("click", () => {
      $("message").value = "";
      this.setMessage("");
    });
    let timer = null;
    $("message").addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const r = this.setMessage($("message").value);
        $("message").setCustomValidity(r.ok ? "" : r.reason);
      }, 250);
    });
    $("convert-fhir").addEventListener("click", () => {
      const r = this.convertToFhir();
      if (!r.ok) {
        $("fhir-summary").textContent = r.reason;
      }
    });
    $("ack-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = this.buildAck({ code: $("ack-code").value });
      if (!r.ok) {
        $("ack-notes").replaceChildren(el("li", r.reason, { "data-level": "error" }));
      }
    });
    $("save-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = this.saveCopy({ what: $("save-what").value, expectedVersion: this.desk.version });
      $("save-error").textContent = r.ok ? "" : r.reason;
    });
    const names = ["problems", "fhir", "ack", "log"];
    for (const t of names) {
      const tab = $(`tab-${t}`);
      tab.addEventListener("click", () => this.selectTab(t));
      tab.addEventListener("keydown", (e) => {
        const i = names.indexOf(t);
        const next = e.key === "ArrowRight" ? names[(i + 1) % names.length] : e.key === "ArrowLeft" ? names[(i + names.length - 1) % names.length] : null;
        if (next) {
          e.preventDefault();
          this.selectTab(next);
          $(`tab-${next}`).focus();
        }
      });
    }
  }
}

export class App {
  /** The one page object, made at startup and shared with the assistant's actions. */
  static page = new WardlinePage(globalThis.WARDLINE_CLOCK || (() => new Date()));
}
