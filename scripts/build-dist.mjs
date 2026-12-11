// Build the two static sites for hosting, with their real https addresses.
//
//   node scripts/build-dist.mjs --wardline https://wardline.example --partner https://brightwater.example
//
// Copies site/ and partner/ to dist/wardline and dist/brightwater, replaces the local
// development addresses (127.0.0.1:8080 and localhost:8081) in each network source and
// manifest, rebuilds both networks with the agentify-website build script, and writes a
// Netlify/Cloudflare Pages style _headers file for each (CORS on the public agent files,
// the sandbox worker's CSP, and a restrictive page CSP that allows the LLM routers).
// Tests are left out of dist/.

import { cp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, a) => (v.startsWith("--") ? [...acc, [v.slice(2), a[i + 1]]] : acc), []));
const WARDLINE = (args.wardline || "").replace(/\/+$/, "");
const PARTNER = (args.partner || "").replace(/\/+$/, "");
if (!/^https:\/\/[^/]+$/.test(WARDLINE) || !/^https:\/\/[^/]+$/.test(PARTNER)) {
  console.error("Usage: node scripts/build-dist.mjs --wardline https://<origin> --partner https://<origin>  (origins only, https, no path)");
  process.exit(2);
}

const LOCAL_WARDLINE = "http://127.0.0.1:8080";
const LOCAL_PARTNER = "http://localhost:8081";
const BUILD = `${ROOT}tools/agentify-website/scripts/build_network.mjs`;

/** The LLM routers the settings panel offers; the page CSP must allow them. */
const ROUTERS = [
  "https://api.otari.ai", "https://eu.api.otari.ai", "https://openrouter.ai", "https://api.openai.com",
  "https://api.anthropic.com", "https://generativelanguage.googleapis.com", "https://api.groq.com",
];

/**
 * Replace the local addresses in a text file.
 *
 * :param path: The file.
 */
async function rewrite(path) {
  const s = await readFile(path, "utf8");
  await writeFile(path, s.split(LOCAL_WARDLINE).join(WARDLINE).split(LOCAL_PARTNER).join(PARTNER));
}

/**
 * The _headers file for one site.
 *
 * :param network: The network name.
 * :param peer: The other site's origin.
 * :return: The file text.
 */
function headers(network, peer) {
  const cors = ["/agent-manifest.json", `/${network}.network.json`, "/links.json", "/agent-mcp.json", "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json"];
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    // Loopback routers (a local Ollama or LiteLLM) stay reachable for visitors who bring one.
    `connect-src 'self' ${peer} ${ROUTERS.join(" ")} http://127.0.0.1:* http://localhost:*`,
    `frame-src 'self' ${peer} https://openrouter.ai https://otari.ai`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
  return [
    ...cors.flatMap((p) => [p, "  Access-Control-Allow-Origin: *"]),
    "/runtime/sandbox-worker.js",
    "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
    "/",
    `  Content-Security-Policy: ${csp}`,
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    "/index.html",
    `  Content-Security-Policy: ${csp}`,
    "",
  ].join("\n");
}

await rm(`${ROOT}dist`, { recursive: true, force: true });
for (const [src, out, network, peer] of [["site", "wardline", "wardline", PARTNER], ["partner", "brightwater", "brightwater_lab", WARDLINE]]) {
  const dir = `${ROOT}dist/${out}`;
  await cp(`${ROOT}${src}`, dir, { recursive: true, filter: (p) => !p.includes("/tests") });
  for (const f of [`${network}.hocon`, "agent-manifest.json"]) {
    await rewrite(`${dir}/${f}`);
  }
  execFileSync(process.execPath, [BUILD, `${dir}/${network}.hocon`, "--manifest", `${dir}/agent-manifest.json`], { stdio: "inherit" });
  await writeFile(`${dir}/_headers`, headers(network, peer));
  const left = (await readdir(dir, { recursive: true })).filter((f) => /\.(json|hocon)$/.test(f));
  for (const f of left) {
    const s = await readFile(`${dir}/${f}`, "utf8");
    if (s.includes(LOCAL_WARDLINE) || s.includes(LOCAL_PARTNER)) {
      throw new Error(`${out}/${f} still names a local address`);
    }
  }
}
console.log(`dist/wardline -> ${WARDLINE}\ndist/brightwater -> ${PARTNER}`);
