// The reads Brightwater shares with other agent sites, through its action bridge.
// The spec is public interface documentation, the same facts the page shows, so every
// site may read it. The frame has no page, so these read the spec module directly.
import { feedSpec, lookupTest, checkResults } from "../spec.js";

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
    actions.register({
      name: "check_results",
      description: "Check result lines against Brightwater's catalog: coding system, LOINC code, UCUM unit and range per OBX, and OBR-25. Takes codes and units only, never result values or patient details. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["observations"],
        properties: {
          observations: {
            type: "array",
            minItems: 1,
            maxItems: 30,
            description: "One entry per OBX, in message order.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["code", "codingSystem"],
              properties: {
                code: { type: "string", maxLength: 40, description: "OBX-3.1" },
                codingSystem: { type: "string", maxLength: 20, description: "OBX-3.3, such as LN or L" },
                unit: { type: "string", maxLength: 40, description: "OBX-6.1" },
                range: { type: "string", maxLength: 40, description: "OBX-7" },
              },
            },
          },
          resultStatus: { type: "string", maxLength: 5, description: "OBR-25. Empty string when the message leaves it empty." },
        },
      },
      execute: (args) => checkResults(args.observations, args.resultStatus),
    });
  }
}

export const registerActions = BridgeActions.registerActions;
