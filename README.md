# Wardline

**The interface desk where the model never sees the patient.**

Wardline is an open agentic website for healthcare integration engineers. Paste an HL7 v2 message, a FHIR resource or a clinical note, and a small network of agents, running in your browser, explains what is wrong with it, looks up fields and tables, converts HL7 v2 to FHIR R4, drafts the acknowledgment, asks the sending lab's own agent about its published spec, and saves a de-identified copy.

The language model does all of that through tokens. Every patient identifier stays on the page: the model sees `PID|1||[MRN-1]^^^RIVMC^MR||[NAME-1]^[NAME-2]^[NAME-3]||[DATE-1]|F`, your screen shows the real message, and when the model answers "PID-7 [DATE-1] is not a valid HL7 date", the page shows you the value in its place.

It conforms to the [Minimum Viable Specification for a Worldwide Agentic Web](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) (MVP Profile 0.3) and was built for the Open Agentic Web Challenge.

## Why

Integration engineers spend their days in raw HL7 and FHIR, and raw HL7 is full of names, birth dates, record numbers and phone numbers. That is exactly the work an AI assistant is good at, and exactly the data most teams are not allowed to paste into one. Wardline makes the open agentic web's browser-only model work for this: the agents run in the visitor's tab, the visitor brings their own model key, and the page itself decides what the model may see.

## Try it

Needs Node.js 22 or newer. No install step and no dependencies.

```sh
sh scripts/dev.sh        # or: npm run dev, or: docker compose up
```

Live demo (free, no sign-in; the workspace, problem finder, FHIR converter and ACK builder work without any model):

- Wardline: <https://wardline-ezj.pages.dev/>
- Brightwater Reference Lab (fictional partner site): <https://brightwater-ref-lab.pages.dev/>

Or run it locally, then open:

- Wardline: <http://127.0.0.1:8080/>
- Brightwater Reference Lab, the partner site: <http://localhost:8081/>

The two sites run on two host names on purpose: they are two independent origins, as on the web.

1. In Wardline, load **Lab result from Brightwater (has faults)**. Compare **You see** with **The model sees**.
2. Open **AI model settings** in the assistant and connect a provider. **Connect with Otari** or **Connect with OpenRouter** (free model) need no copying. A local Ollama works too: provider URL `http://127.0.0.1:11434/v1`, model `qwen3:14b`, any key.
3. Ask: *"Check the Brightwater result against Brightwater's published interface spec and draft the acknowledgment."* Approve the consent card for Brightwater. Watch **Agents working for you** and the **Model log** tab, which lists every tool result and chat message the page handed to the model, exactly as the model got it.
4. Type a name or a phone number into the chat. The page replaces it before it leaves and tells you what it held back.

When you are done, delete the saved setup under **Advanced settings** and close the tab.

## How it works

```
 visitor's browser (one tab)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  Wardline page (127.0.0.1:8080)                                          │
 │   workspace ── Desk (lib/desk.js) ── PHI shield (lib/shield.js) ── vault │
 │        │            │ real values to the page, tokens to the model        │
 │        ▼            ▼                                                     │
 │   site-actions.js: website_* tools ──► runtime/ (agent loop, consent,     │
 │                                        BYOK, limits)                      │
 │   network wardline: wardline_desk ──► ack_advisor                         │
 │                          └──► brightwater_lab (peer, loaded after consent)│
 │                                   └─ reads Brightwater's spec through its │
 │                                      bridge frame on localhost:8081       │
 └──────────────────────────────┬───────────────────────────────────────────┘
                                │ chat completions with tokens only
                                ▼
                     the visitor's own LLM router (BYOK)
```

**The shield** (`site/lib/shield.js`) has two layers:

1. **Field policy.** Every HL7 v2 field the Safe Harbor rules mark as identifying (75 fields across PID, NK1, GT1, IN1, MRG, PV1, OBR, OBX and DG1, such as PID-5 and PID-7) is tokenized whatever it holds, so a malformed birth date that no pattern would recognise is still hidden.
2. **Pattern screening.** A rule-based screener for the 18 HIPAA Safe Harbor identifier categories (`site/lib/phi/`) covers FHIR JSON, free text and HL7 free-text fields such as OBX-5 and NTE-3.

Then a final egress pass scrubs every model-bound result: any value in the vault, wherever it reappears (inside a validation message, a FHIR bundle in another date format), becomes its token, and the free-text screener runs once more. The same value always gets the same token, and each token carries its shape (`99/99/9999`) and, for dates, whether it is a valid HL7 date, so the model can still diagnose format faults it cannot see.

The vault never leaves the page: it is not in any model call, storage, network file or peer request. Tokens in the assistant's answers are turned back into values in the page only (`site/site.js`, `revealIn`), and the chat guard (`guardChat`) scrubs what the visitor types before the runtime sends it.

**The network** (`site/wardline.hocon`, published as `site/wardline.network.json`):

| Agent | Job | Tools |
|---|---|---|
| `wardline_desk` (front) | Explains faults, converts, coordinates | 8 `website_*` site actions, `ack_advisor`, the Brightwater peer network |
| `ack_advisor` | Decides AA, AE or AR and writes one ERR per fault | the same site actions (instructions scope it to read, inspect, look up and `build_ack`) |

**Site actions** (`site/site-actions.js`): `get_desk_state`, `inspect_message`, `list_identifiers` and `lookup_reference` read; `load_sample`, `convert_to_fhir` and `build_ack` change only the page; `save_deidentified_copy` writes a file to the visitor's computer and is `irreversible`, so the page shows its own confirmation dialog with the file name and the number of identifiers replaced, and refuses a stale workspace version.

**Peer site.** Brightwater Reference Lab (`partner/`) is a fictional lab that publishes its results interface spec (test catalog, units, ranges, required fields, acknowledgment rules) as a page and as the `brightwater_lab` agent network. Its bridge shares three reads with every site: the spec, a test look-up, and `check_results`, a deterministic conformance check that takes only codes, coding systems, units, ranges and OBR-25. Wardline's agent loads that network after the visitor approves, runs it in the visitor's tab on the visitor's model, and sends it the result lines to check. The request text never contains result values, tokens or patient details. In the other direction, Brightwater's agent can load Wardline's network for HL7 reference questions; Wardline's bridge shares only `lookup_reference`, which touches no patient data.

## Conformance to the MVP profile

| MVP check (spec section 6) | Where |
|---|---|
| Two-agent HOCON network and manifest on an ordinary web host | `site/wardline.hocon`, `site/wardline.network.json`, `site/agent-manifest.json`, `links.json`, `.well-known/`; static files only |
| Runs in a browser with the default router, and with BYOK | Default router: hosted Otari (`llm_router`); BYOK through the settings panel, Connect with Otari or OpenRouter |
| An internal agent and a grounded capability through a registered site action | `ack_advisor`, and eight registered site actions with JSON Schemas and effects |
| After approval, load an exact named network from a second origin and run it locally | `http://localhost:8081/brightwater_lab`, behind the runtime's consent card, `allowed_peers` closed policy |
| The second site never receives the user key and cannot change the router | Runtime behaviour; `scripts/e2e-live.mjs` fails if the partner origin gets anything but GET requests for its public files, any request with the key, or if any non-GET request goes anywhere but the visitor's router |
| Private context absent at the peer unless allowed | No `sly_data` field is allowed downstream; in Wardline the patient data is not even in the model's context, only in the page's vault |
| Stops an invalid network, a cycle, an over-budget request and a denied origin | Inherited from the unchanged reference runtime (4 peer calls, 1 per peer, 24 agent calls, 90 s, depth 5, closed peer policy); not separately tested here |
| Show the visitor a write before it runs (section 3.1) | Partly: the irreversible save has its own confirmation dialog. Page-only writes (`load_sample`, `convert_to_fhir`, `build_ack`) run without one, as in the reference runtime; `load_sample` refuses to replace a message the visitor pasted |

## Tests

```sh
npm test         # 37 tests: shield, desk, reference, runtime integration, partner
npm run check    # rebuilds both networks in check mode: files up to date, no errors
                 # (it warns that partner_rules differs from the template: on purpose, see below)
```

The integration tests (`site/tests/agentified.test.mjs`) run the real runtime with a scripted model and a DOM stand-in. They check every tool registration and effect, the per-call prompt budget, that a scripted run reaches the model with tokens only, the confirmation dialog's details and refusals, that a declined save writes nothing, and that the bridge shares only the patient-free look-up.

`scripts/e2e-live.mjs` drives both sites in a real browser with a real model, asks four questions including one that types a patient's name and phone number into the chat, approves the consent card, and inspects every request that leaves the page. It fails if any value in the page's vault (or a fixed list of the sample's identifiers) appears in any of them, if the partner origin receives anything but GET requests for its public files or sees the key, or if the partner network was never loaded.

```sh
ROUTER=http://127.0.0.1:11434/v1 MODEL=qwen3:14b PLAYWRIGHT=/path/to/playwright/index.mjs node scripts/e2e-live.mjs
```

## Hosting

```sh
node scripts/build-dist.mjs --wardline https://<wardline origin> --partner https://<brightwater origin>
```

writes `dist/wardline` and `dist/brightwater` with the real addresses in both networks and a `_headers` file for each (CORS on the public agent files only, the sandbox worker's CSP, and a restrictive page CSP). Any static host that reads `_headers`, such as Cloudflare Pages or Netlify, serves them as they are.

## Limits

- The shield is a screening aid, not a de-identification guarantee. Use synthetic data. Provider names (PV1-7, OBR-16) are not hidden: Safe Harbor covers the patient, relatives, employers and household members.
- Text the visitor types is screened by patterns and by the values already in the workspace; a new name with no label around it can get through.
- The HL7 v2 dictionary covers 39 common segments of v2.5.1; the FHIR check knows only the resources the converter emits.
- Inherited from the reference runtime: `write` actions run without a dialog (only `irreversible` ones ask), every agent sees every site action, and the LLM router must allow browser calls.
- The network files, including the agents' instructions, are public by design.
- `partner_rules` in both networks is the template's text minus the partner-link step (Wardline names Brightwater in the answer instead), plus a ban on sending result values or tokens to a partner. The build warns about the difference.
- Answers are only as good as the model. Small local models (8B to 14B) sometimes skip a tool or invent a fault; the desk's own fault list and Brightwater's deterministic check are there to keep them grounded. Use a capable hosted model for real work.

## Layout

```
site/            Wardline: index.html, app.js (page), site.js (assistant mount, chat guard, reveal),
                 site-actions.js, wardline.hocon -> wardline.network.json, agent-manifest.json,
                 bridge/, runtime/ (unchanged), lib/ (desk, shield, reference, samples, vendor engines, phi screener)
partner/         Brightwater Reference Lab, the peer site, same structure
tools/           agentify-website build, serve and partner-check scripts (Apache 2.0)
tests/           unit tests; site/tests and partner/tests hold the runtime integration tests
scripts/         dev.sh, build-dist.mjs, e2e-live.mjs
```

## License

MIT for Wardline's own code. The runtime and tools are Apache 2.0, the fonts SIL OFL 1.1; see `NOTICE.md`. All data is synthetic. Brightwater Reference Lab is fictional.
