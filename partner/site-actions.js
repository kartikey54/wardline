// Registers Brightwater's reads with the agent runtime, for the assistant on this page.
import { App } from "./page.js";
import { lookupTest } from "./spec.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_feed_spec",
      description: "Read Brightwater's published ORU^R01 interface spec: version, sending application, required fields, test catalog with LOINC codes, UCUM units and reference ranges, acknowledgment rules, what is never sent and the interface team's contact. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getFeedSpec(),
    });
    actions.register({
      name: "lookup_test",
      description: "Find tests in Brightwater's catalog by LOINC code (2345-7) or words (glucose, a1c). Returns code, name, unit and range. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: { query: { type: "string", minLength: 2, maxLength: 60, description: "A LOINC code or words from the test name." } },
      },
      execute: (args) => lookupTest(args.query),
    });
  }
}

export const registerActions = SiteActions.registerActions;
