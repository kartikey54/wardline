# Third-party material

Wardline's own code is MIT licensed (see `LICENSE`). These parts come from elsewhere and keep their own licenses:

| Path | What | License |
|---|---|---|
| `site/runtime/`, `partner/runtime/` | Browser agent runtime from the open agentic web reference ([cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), `skills/agentify-website/runtime`, itself a patched copy of [nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy)), copied unchanged | Apache 2.0, see `site/runtime/LICENSE.txt` |
| `tools/agentify-website/` | The same repository's build, serve and partner-check scripts, templates and test stand-ins (`site/tests/stub_*.mjs`, `scripted_model.mjs` are copies) | Apache 2.0, see `tools/agentify-website/LICENSE` |
| `site/fonts/`, `partner/fonts/` | Host Grotesk and Atkinson Hyperlegible Mono | SIL Open Font License 1.1 |

The HL7 v2 parser, dictionary, HL7 v2 to FHIR mapper, FHIR structural check, ACK builder (`site/lib/vendor/`) and the Safe Harbor screener (`site/lib/phi/`) are the author's own earlier work, included here under the MIT license.

HL7 and FHIR are registered trademarks of Health Level Seven International. This project is not affiliated with or endorsed by HL7. Brightwater Reference Lab is fictional; all sample data is synthetic.
