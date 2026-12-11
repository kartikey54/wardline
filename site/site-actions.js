// Registers Wardline's desk operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every operation returns the desk's model-safe view: identifiers appear only as tokens.
// Each result is also written to the page's Model log, so the visitor can see exactly what
// the model received.
import { App } from "./app.js";
import { SAMPLE_IDS } from "./lib/samples.js";
import { ACK_CODES, ERROR_CODES } from "./lib/desk.js";

/**
 * Wrap an operation so its result is logged as the model will receive it.
 *
 * :param name: The action name.
 * :param fn: The operation, called with the validated arguments.
 * :return: The wrapped execute function.
 */
function logged(name, fn) {
  return (args) => {
    const result = fn(args || {});
    App.page.recordModelView(`website_${name}`, result);
    return result;
  };
}

class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    for (const def of SiteActions.definitions()) {
      actions.register(def);
    }
  }

  /**
   * The action definitions, in the order the model sees them.
   *
   * :return: A list of definitions.
   */
  static definitions() {
    return [
      {
        name: "get_desk_state",
        description: "Read the desk: today's date, the workspace kind and message summary (type, version, control ID, segments, the faults the desk's checks found, orders and observations), how many identifiers are hidden, the outputs present, the version, and the synthetic samples. Call it first in each turn about the workspace; the visitor can also change the page.",
        effect: "read",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: logged("get_desk_state", () => App.page.getState()),
      },
      {
        name: "load_sample",
        description: "Replace the workspace with a synthetic sample. Call it only when the visitor asks for a sample or for a demo. Clears the FHIR and ACK outputs. Refuses when the visitor pasted their own message. Returns the new state.",
        effect: "write",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["id"],
          properties: {
            id: { type: "string", enum: SAMPLE_IDS, description: "Sample id from website_get_desk_state." },
          },
        },
        execute: logged("load_sample", (a) => App.page.loadSample(a.id, { fromAssistant: true })),
      },
      {
        name: "inspect_message",
        description: "Read the workspace message field by field, with field names and data types, its structural problems and the acknowledgment checks (HL7 table 0357 codes with locations). Identifiers are tokens such as [NAME-1]; each token's shape and date validity is listed, so you can judge formats without values. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            segment: { type: "string", minLength: 3, maxLength: 3, description: "Optional segment id to read only that segment, such as PID or OBX." },
          },
        },
        execute: logged("inspect_message", (a) => App.page.inspect(a.segment)),
      },
      {
        name: "list_identifiers",
        description: "List where the workspace holds patient identifiers, by field or JSON path and Safe Harbor kind, with their tokens. Never returns values. Changes nothing.",
        effect: "read",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: logged("list_identifiers", () => App.page.phiReport()),
      },
      {
        name: "lookup_reference",
        description: "Look up HL7 v2.5.1 reference facts: a segment (PID), a field (PID-8), a table (table 0008), a trigger event (ORU^R01) or a data type (XPN). Uses no patient data. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["query"],
          properties: {
            query: { type: "string", minLength: 2, maxLength: 20, description: "What to look up, such as PID-7, table 0078 or ADT^A01." },
          },
        },
        execute: logged("lookup_reference", (a) => App.page.lookupReference(a.query)),
      },
      {
        name: "convert_to_fhir",
        description: "Convert the HL7 v2 workspace message to a FHIR R4 Bundle and show it in the page's FHIR panel with the real values. Returns resource counts, mapping notes, structural issues and the bundle with identifiers as tokens. Call it only when the visitor asks for FHIR.",
        effect: "write",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: logged("convert_to_fhir", () => App.page.convertToFhir()),
      },
      {
        name: "build_ack",
        description: "Build the HL7 acknowledgment for the workspace message and show it in the page's ACK panel. Nothing is sent anywhere. With no errors, the ERR segments come from the desk's own checks. Call it only when the visitor asks for an ACK, or asks how to answer the sender.",
        effect: "write",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            code: { type: "string", enum: ["auto", ...ACK_CODES], description: "MSA-1. auto takes the code from the checks. AA/AE/AR for original mode, CA/CE/CR for an enhanced-mode accept acknowledgment." },
            errors: {
              type: "array",
              maxItems: 10,
              description: "Your own ERR segments. Leave out to use the checks.",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["errorCode"],
                properties: {
                  errorCode: { type: "string", enum: ERROR_CODES, description: "HL7 table 0357 code, such as 102 for a data type error." },
                  field: { type: "string", maxLength: 12, description: "Where, such as PID-7 or OBX-6." },
                  occurrence: { type: "integer", minimum: 1, maximum: 99, description: "Which repeat of the segment, such as 3 for the third OBX. Default 1." },
                },
              },
            },
            text: { type: "string", maxLength: 80, description: "Optional MSA-3 text for older receivers. No patient details." },
          },
        },
        execute: logged("build_ack", (a) => App.page.buildAck(a)),
      },
      {
        name: "save_deidentified_copy",
        description: "Save a de-identified copy (identifiers replaced by tokens) of the workspace message or the FHIR output as a file on the visitor's computer. The browser asks the visitor to confirm. In the turn you call it, first call website_get_desk_state and pass its version. The page refuses a stale version.",
        effect: "irreversible",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["what", "expectedVersion"],
          properties: {
            what: { type: "string", enum: ["workspace", "fhir"], description: "workspace for the message, fhir for the converted bundle." },
            expectedVersion: { type: "integer", minimum: 0, description: "version from website_get_desk_state in this turn." },
          },
        },
        execute: logged("save_deidentified_copy", (a) => App.page.saveCopy(a)),
      },
    ];
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
