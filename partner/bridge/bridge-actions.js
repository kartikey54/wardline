// The reads Brightwater shares with other agent sites, through its action bridge.
// The spec is public interface documentation, the same facts the page shows, so every
// site may read it. The frame has no page, so these read the spec module directly.
import { feedSpec, lookupTest } from "../spec.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_feed_spec",
      description: "Read Brightwater's published ORU^R01 interface spec: version, sending application, required fields, test catalog with LOINC codes, UCUM units and reference ranges, acknowledgment rules, what is never sent and the interface team's contact. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => feedSpec(),
    });
    actions.register({
      name: "lookup_test",
      description: "Find tests in Brightwater's catalog by LOINC code (2345-7) or words (glucose, a1c). Returns code, name, unit and range. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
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

export const registerActions = BridgeActions.registerActions;
