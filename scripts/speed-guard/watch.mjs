import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AGENT, brandPaths, config, pageType, riyadhTime, sendWhatsApp, summary } from "./shared.mjs";

// حارس السرعة, layer 3: every ten minutes on GitHub, request the public pages and the catalogue (which reads the
// database), time the answers, and alert once when a page type is slow or failing several runs in a row, then once
// when it recovers. It only sends GET requests, runs no page scripts, and so records nothing in brand statistics
// GitHub drops most ten-minute schedules (24 runs in ten days by 2026-12-05), so one run repeats the round every ten
// minutes for SPEED_GUARD_LOOP_MINUTES and the workflow then starts the next run itself
// The same round reads which production deployment serves the site and starts layer 2 (Lighthouse) when it changes.
// The platform's own repository is private, so nothing here reads it: the signal is the public page itself

const { slowMs, timeoutMs, failuresInARow, repeatAlertMinutes } = config.watch;
const stateFile = path.join(process.cwd(), ".speed-guard-state", "state.json");
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { counts: {}, incident: null };

/** The production deployment serving the site now, read from the asset links of a public page. Null when unknown */
async function deploymentId() {
  try {
    const response = await fetch(new URL(config.deployment?.path || "/", config.site), { headers: { "user-agent": AGENT, "cache-control": "no-cache" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const html = await response.text();
    const id = /dpl_[A-Za-z0-9]{8,}/.exec(html)?.[0];
    if (id) return id;
    // No deployment id in the page: the set of built asset links changes with every build
    const assets = [...new Set(html.match(/\/_next\/static\/[^"'\\\s?)]+/g) || [])].sort();
    return assets.length ? `assets-${createHash("sha1").update(assets.join("\n")).digest("hex").slice(0, 16)}` : null;
  } catch {
    return null;
  }
}

/** Starts the Lighthouse workflow of this repository. Returns whether GitHub accepted it */
async function startLighthouse() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repository } = process.env;
  if (!token || !repository) { console.log("[speed-guard] outside GitHub, Lighthouse not started"); return false; }
  try {
    const response = await fetch(`https://api.github.com/repos/${repository}/actions/workflows/speed-guard-deploy.yml/dispatches`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "BrandaSpeedGuard" },
      body: JSON.stringify({ ref: "main" }), signal: AbortSignal.timeout(20000),
    });
    console.log(`[speed-guard] Lighthouse ${response.ok ? "started" : "not started: " + response.status}`);
    return response.ok;
  } catch (error) {
    console.log(`[speed-guard] Lighthouse not started: ${error instanceof Error ? error.name : "error"}`);
    return false;
  }
}

/** A new deployment is measured once. The first id ever seen is only remembered; an unknown id changes nothing */
async function followDeployment() {
  const id = await deploymentId();
  if (!id || id === state.deployment) return null;
  if (!state.deployment) { state.deployment = id; return null; }
  // Remembered only when the run was accepted, so a refused start is tried again on the next round
  if (process.env.SPEED_GUARD_DRY_RUN === "1" || await startLighthouse()) { state.deployment = id; return id; }
  return null;
}

async function measure(value) {
  const started = performance.now();
  try {
    const response = await fetch(new URL(value, config.site), { headers: { "user-agent": AGENT, "cache-control": "no-cache" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    const headersMs = Math.round(performance.now() - started);
    await response.arrayBuffer();
    const totalMs = Math.round(performance.now() - started);
    return { path: value, status: response.status, headersMs, totalMs, bad: response.status >= 400 || totalMs > slowMs };
  } catch (error) {
    return { path: value, status: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "error", headersMs: null, totalMs: Math.round(performance.now() - started), bad: true };
  }
}

/** One round: time every page, update the counts, alert or announce the recovery. Returns whether an alert went out */
async function round() {
  const paths = [...config.watch.fixedPaths, ...(await brandPaths(config.watch.sampleBrands))];
  const results = [];
  for (const value of paths) results.push(await measure(value));

  // Count bad runs in a row per page type
  const types = new Map();
  for (const result of results) { const type = pageType(result.path); types.set(type, (types.get(type) || false) || result.bad); }
  for (const [type, bad] of types) state.counts[type] = bad ? (state.counts[type] || 0) + 1 : 0;
  const failing = Object.entries(state.counts).filter(([, count]) => count >= failuresInARow).map(([type]) => type);

  const now = Date.now();
  let alerted = false;
  const lineFor = result => `${result.path}  ${result.status}  ${result.totalMs} ms`;
  if (failing.length) {
    const worst = results.filter(result => result.bad && failing.includes(pageType(result.path)));
    const due = !state.incident || now - state.incident.lastAlertAt >= repeatAlertMinutes * 60000;
    if (due) {
      const first = !state.incident;
      alerted = true;
      await sendWhatsApp([
        first ? "حارس السرعة: المنصة بطيئة الحين" : "حارس السرعة: البطء مستمر",
        `من ${failuresInARow} فحوصات ورا بعض، الساعة ${riyadhTime()}`,
        ...worst.slice(0, 6).map(lineFor),
        `الحد ${slowMs / 1000} ثواني، وأرسل لك أول ما ترجع طبيعية`,
      ].join("\n"));
      state.incident = { since: state.incident?.since || now, lastAlertAt: now };
    }
  } else if (state.incident) {
    const minutes = Math.round((now - state.incident.since) / 60000);
    await sendWhatsApp(`حارس السرعة: المنصة رجعت طبيعية\nاستمر البطء ${minutes} دقيقة تقريبًا، الساعة ${riyadhTime()}`);
    state.incident = null;
  }

  const deployed = await followDeployment();

  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state));
  summary([
    "### حارس السرعة: المراقبة",
    "| الصفحة | الحالة | بداية الرد | الوقت الكامل |", "|---|---|---|---|",
    ...results.map(result => `| ${result.path} | ${result.status} | ${result.headersMs ?? "-"} ms | ${result.totalMs} ms${result.bad ? " ⚠️" : ""} |`),
    ...(deployed ? [`\nنشر جديد على الموقع (${deployed})، بدأ فحص ما بعد النشر`] : []),
    failing.length ? `\nبطء متكرر في: ${failing.join(", ")}` : results.some(result => result.bad) ? "\nفيه بطء في هذا الفحص، والتنبيه يطلع لو تكرر" : "\nكل الصفحات ضمن الحد",
  ]);
  return alerted;
}

const loopMinutes = Math.max(0, Number(process.env.SPEED_GUARD_LOOP_MINUTES) || 0);
const deadline = Date.now() + loopMinutes * 60000;
let anyAlert = false;
for (;;) {
  const started = Date.now();
  // A failed round (the site or the catalogue unreachable in an unexpected way) never stops the watch
  try { anyAlert = (await round()) || anyAlert; } catch (error) { console.error("[speed-guard] round failed", error instanceof Error ? error.message : error); }
  const next = started + 600000;
  if (next > deadline) break;
  await new Promise(resolve => setTimeout(resolve, Math.max(0, next - Date.now())));
}
// Fail the run only when an alert went out, so GitHub emails once per alert, not every ten minutes
if (anyAlert) process.exit(1);
