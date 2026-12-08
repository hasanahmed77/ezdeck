// Q-05: k6 load test of the public viewer and the PIN check.
//   k6 run -e BASE=http://localhost:3117 -e SEED="$(node --experimental-strip-types loadtest/seed.mjs)" loadtest/viewer-and-pin.js
//
// Three scenarios at once:
//  - viewer: up to 50 visitors opening a folder, presenting a file and following a download link.
//  - pin_distributed: an attacker guessing PINs from a new IP every time. The per-folder limit
//    (50 wrong tries an hour, ADR 0003) must cap how many guesses are ever checked.
//  - pin_single_ip: one IP hammering a PIN. The per-visitor limit (5 a minute) must cap it.
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";

const BASE = __ENV.BASE || "http://localhost:3117";
const OUT = __ENV.OUT || "loadtest/results";
const seed = JSON.parse(__ENV.SEED);
const folder = `${BASE}/${seed.username}/${seed.openSlug}`;

const wrongDistributed = new Counter("pin_wrong_distributed");
const limitedDistributed = new Counter("pin_limited_distributed");
const wrongSingle = new Counter("pin_wrong_single_ip");
const limitedSingle = new Counter("pin_limited_single_ip");

export const options = {
  scenarios: {
    viewer: {
      executor: "ramping-vus",
      exec: "viewer",
      startVUs: 0,
      stages: [
        { duration: "20s", target: 50 },
        { duration: "40s", target: 50 },
        { duration: "10s", target: 0 },
      ],
    },
    pin_distributed: {
      executor: "constant-arrival-rate",
      exec: "pinDistributed",
      rate: 10,
      timeUnit: "1s",
      duration: "60s",
      preAllocatedVUs: 20,
    },
    pin_single_ip: {
      executor: "constant-arrival-rate",
      exec: "pinSingleIp",
      rate: 2,
      timeUnit: "1s",
      duration: "60s",
      preAllocatedVUs: 5,
    },
  },
  thresholds: {
    "http_req_duration{scenario:viewer}": ["p(95)<500"],
    "http_req_failed{scenario:viewer}": ["rate<0.01"],
    "checks{scenario:viewer}": ["rate>0.99"],
    "http_req_duration{scenario:pin_distributed}": ["p(95)<800"],
    // However many guesses arrive, at most 50 are ever checked against the PIN in an hour...
    pin_wrong_distributed: ["count<=50"],
    pin_limited_distributed: ["count>0"],
    // ...and one IP gets 5 a minute (at most 10 in a 60 s run that can straddle two windows).
    pin_wrong_single_ip: ["count<=10"],
    pin_limited_single_ip: ["count>0"],
    // Not targets: these make k6 keep per-request stats for the summary table.
    "http_req_duration{name:folder page}": ["p(95)<5000"],
    "http_req_duration{name:present page}": ["p(95)<5000"],
    "http_req_duration{name:download hop}": ["p(95)<5000"],
    "http_req_duration{name:PIN attempt}": ["p(95)<5000"],
    "http_reqs{scenario:viewer}": ["count>0"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "max"],
};

export function viewer() {
  const page = http.get(folder, { tags: { name: "folder page" } });
  check(page, { "folder page 200": (r) => r.status === 200 });
  sleep(0.5);
  const present = http.get(`${folder}/1`, { tags: { name: "present page" } });
  check(present, { "present page 200": (r) => r.status === 200 });
  const id = seed.fileIds[Math.floor(Math.random() * seed.fileIds.length)];
  const download = http.get(`${folder}/files/${id}?download=1`, {
    redirects: 0,
    tags: { name: "download hop" },
  });
  check(download, { "download redirects to a signed URL": (r) => r.status === 307 });
  sleep(1);
}

function tryPin(slug, ip) {
  const pin = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  return http.post(
    `${BASE}/${seed.username}/${slug}`,
    JSON.stringify([seed.username, slug, pin === "4821" ? "0000" : pin]),
    {
      headers: {
        "Next-Action": seed.unlockAction,
        "Content-Type": "text/plain;charset=UTF-8",
        Accept: "text/x-component",
        "X-Forwarded-For": ip,
      },
      tags: { name: "PIN attempt" },
    },
  );
}

const randomIp = () =>
  `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 254) + 1}`;

export function pinDistributed() {
  const r = tryPin("exam", randomIp());
  if (r.body.includes("Wrong PIN")) wrongDistributed.add(1);
  else if (r.body.includes("Too many tries")) limitedDistributed.add(1);
  check(r, { "PIN attempt answered": (res) => res.status === 200 });
}

export function pinSingleIp() {
  const r = tryPin("quiz", "203.0.113.7");
  if (r.body.includes("Wrong PIN")) wrongSingle.add(1);
  else if (r.body.includes("Too many tries")) limitedSingle.add(1);
  check(r, { "PIN attempt answered": (res) => res.status === 200 });
}

/** A markdown table for the README and the workflow summary, plus the raw JSON. */
export function handleSummary(data) {
  const m = data.metrics;
  const trend = (name) => m[name]?.values;
  const row = (label, t) =>
    t
      ? `| ${label} | ${t.med.toFixed(0)} ms | ${t["p(95)"].toFixed(0)} ms | ${t.max.toFixed(0)} ms |`
      : "";
  const count = (name) => m[name]?.values.count ?? 0;
  const pass = (name) =>
    Object.values(m[name]?.thresholds ?? {}).every((t) => t.ok) ? "✅" : "❌";
  const md = [
    "| Request | Median | p95 | Max |",
    "| --- | --- | --- | --- |",
    row("Folder page", trend("http_req_duration{name:folder page}")),
    row("Present page", trend("http_req_duration{name:present page}")),
    row("Download hop (307)", trend("http_req_duration{name:download hop}")),
    row("PIN attempt", trend("http_req_duration{name:PIN attempt}")),
    "",
    `Viewer: ${m["http_reqs{scenario:viewer}"]?.values.count ?? 0} requests, ` +
      `${((m["http_req_failed{scenario:viewer}"]?.values.rate ?? 0) * 100).toFixed(2)}% failed ${pass("http_req_failed{scenario:viewer}")}, ` +
      `p95 ${(m["http_req_duration{scenario:viewer}"]?.values["p(95)"] ?? 0).toFixed(0)} ms ${pass("http_req_duration{scenario:viewer}")}`,
    `Distributed PIN attack: ${count("pin_wrong_distributed")} guesses checked, ${count("pin_limited_distributed")} refused by the per-folder limit ${pass("pin_wrong_distributed")}`,
    `Single-IP PIN attack: ${count("pin_wrong_single_ip")} guesses checked, ${count("pin_limited_single_ip")} refused by the per-visitor limit ${pass("pin_wrong_single_ip")}`,
  ].join("\n");
  return {
    stdout: `\n${md}\n`,
    [`${OUT}/summary.md`]: md + "\n",
    [`${OUT}/summary.json`]: JSON.stringify(data, null, 2),
  };
}
