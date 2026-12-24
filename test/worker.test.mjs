// Run with: node --test
// The archive is served in byte ranges, without asking the bucket for its details before every one.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const FILE = "mexico_sidewalks-4.pmtiles";
const PATH = `/mx/data/${FILE}`;
const { default: worker } = await import("../worker.js");

let now = 1e12; // each test starts an hour after the last, so nothing kept from it is still fresh
Date.now = () => now;
const files = {};
const count = { head: 0, get: 0 };
const details = (f) => ({ etag: f.etag, httpEtag: `"${f.etag}"`, size: f.body.length });
const BUCKET = {
  async head(key) {
    count.head++;
    return files[key] ? details(files[key]) : null;
  },
  async get(key, { range, onlyIf } = {}) {
    count.get++;
    const f = files[key];
    if (!f) return null;
    if (onlyIf && onlyIf.etagMatches !== f.etag) return details(f); // R2 answers without a body
    if (range.offset >= f.body.length) throw new Error("range not satisfiable");
    const bytes = new TextEncoder().encode(f.body.slice(range.offset, range.offset + range.length));
    return { ...details(f), body: bytes, arrayBuffer: async () => bytes.buffer };
  },
};
const edge = new Map();
globalThis.caches = { default: {
  async match(req) { return edge.get(req.url)?.clone(); },
  async put(req, res) { edge.set(req.url, res); },
} };
const waiting = [];
const read = async (range, query = "") => {
  const req = new Request(`https://www.opensidewalks.org${PATH}${query}`, { headers: { range: `bytes=${range}` } });
  const res = await worker.fetch(req, { BUCKET }, { waitUntil: (p) => waiting.push(p) });
  await Promise.all(waiting.splice(0));
  return res;
};

beforeEach(() => {
  now += 3600e3;
  edge.clear();
  count.head = count.get = 0;
  files[FILE] = { etag: "one", body: "A".repeat(64) };
});

test("the archive's details are read once for many ranges, and again after ten minutes", async () => {
  for (const r of ["0-15", "16-31", "32-47"]) assert.equal((await read(r)).status, 206);
  assert.deepEqual(count, { head: 1, get: 3 });
  now += 601e3;
  await read("48-63");
  assert.equal(count.head, 2);
});

test("a range's own address (?r=) reads the same edge copy", async () => {
  await read("0-15");
  const res = await read("0-15", "?r=0-15");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 0-15/64");
  assert.equal(count.get, 1);
});

test("an archive replaced under the same name is read under its new ETag", async () => {
  await read("0-15");
  files[FILE] = { etag: "two", body: "B".repeat(40) };
  const res = await read("16-47");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("etag"), '"two"');
  assert.equal(res.headers.get("content-range"), "bytes 16-39/40");
  assert.equal(await res.text(), "B".repeat(24));
});

test("a range past the end of a shorter replacement is a 416, and a removed archive a 404", async () => {
  await read("0-15");
  files[FILE] = { etag: "two", body: "B".repeat(40) };
  assert.equal((await read("50-60")).status, 416);
  delete files[FILE];
  assert.equal((await read("20-30")).status, 404);
});

test("whole-file and over-long requests are still refused", async () => {
  assert.equal((await read("0-")).status, 416);
  assert.equal((await read(`0-${3 * 1024 * 1024}`)).status, 416);
});

test("staging keeps its own host and stays out of search results", async () => {
  const get = (url, env) => worker.fetch(new Request(url), { ASSETS: { fetch: async () => new Response("page") }, ...env }, {});
  const staging = await get("https://staging.opensidewalks.org/mx/map/", { STAGING: "1" });
  assert.equal(staging.status, 200);
  assert.equal(staging.headers.get("x-robots-tag"), "noindex, nofollow");
  const live = await get("https://www.opensidewalks.org/mx/map/", {});
  assert.equal(live.status, 200);
  assert.equal(live.headers.get("x-robots-tag"), null);
});
