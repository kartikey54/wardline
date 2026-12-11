// The actions Wardline shares with other agent sites, through its action bridge.
// When another site's assistant calls the wardline network, the bridge loads this file in
// a hidden frame on this site's origin. It has no page and no workspace, so it can share
// only what involves no patient data: the HL7 v2.5.1 reference look-ups.
import { lookupReference } from "../lib/reference.js";

class BridgeActions {
  /**
   * Every site on the web. The look-up returns only public HL7 reference facts that the
   * page's own reference data already holds, so any caller may use it.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared read.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register({
      name: "lookup_reference",
      description: "Look up HL7 v2.5.1 reference facts: a segment (PID), a field (PID-8), a table (table 0008), a trigger event (ORU^R01) or a data type (XPN). Uses no patient data. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string", minLength: 2, maxLength: 20, description: "What to look up, such as PID-7, table 0078 or ADT^A01." },
        },
      },
      execute: (args) => lookupReference(args.query),
    });
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
