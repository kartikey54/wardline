// Brightwater's spec page. Renders the published spec and runs the test finder.
// The page object is shared with the assistant's actions (site-actions.js).
import { SPEC, feedSpec, lookupTest } from "./spec.js";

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
 * :return: The element.
 */
function el(tag, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export class SpecPage {
  constructor() {
    this.render();
    $("finder").addEventListener("submit", (e) => {
      e.preventDefault();
      this.showTests($("finder-query").value);
    });
  }

  /** The whole published spec. */
  getFeedSpec() {
    return feedSpec();
  }

  /**
   * Find tests and show them in the finder.
   *
   * :param query: LOINC code or words.
   * :return: The look-up result.
   */
  showTests(query) {
    const r = lookupTest(query);
    $("finder-result").textContent = r.ok ? r.tests.map((t) => `${t.loinc} ${t.name}: ${t.unit || "no unit"} ${t.range}`).join("\n") : r.reason;
    return r;
  }

  render() {
    $("tests-body").replaceChildren(...SPEC.tests.map((t) => {
      const tr = el("tr");
      tr.append(el("td", t.loinc), el("td", t.name), el("td", t.unit || "none"), el("td", t.range || "none"));
      return tr;
    }));
    $("required-body").replaceChildren(...SPEC.required.map((r) => {
      const tr = el("tr");
      tr.append(el("td", r.field), el("td", r.rule));
      return tr;
    }));
    const ack = SPEC.acknowledgment;
    $("ack-list").replaceChildren(...[["Mode", ack.mode], ["Answer within", ack.within], ["AA", ack.AA], ["AE", ack.AE], ["AR", ack.AR], ["No ACK", ack.noAck]].map(([k, v]) => {
      const div = el("div");
      div.append(el("dt", k), el("dd", v));
      return div;
    }));
    $("never-list").replaceChildren(...SPEC.neverSent.map((n) => el("li", n)));
  }
}

export class App {
  static page = new SpecPage();
}
