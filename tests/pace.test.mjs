// node tests/pace.test.mjs — runs Pace.js outside QML.
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"

const source = readFileSync(new URL("../Pace.js", import.meta.url), "utf8").replace(/^\.pragma library\s*/, "")
const P = new Function(source + "\nreturn { view, ingest, activeAgents, shownAgents, barMeters, currentAgent, paceColor, anchors, themeColors, cleanText, paceKey, emptiesInMs, spanMs, chart, recordHistory, localDate }")()

const H = 3600e3, D = 24 * H
const now = Date.parse("2026-12-16T00:00:00Z")
const iso = (ms) => new Date(ms).toISOString()
let failures = 0
function test(name, fn) {
  try { fn(); console.log("ok  ", name) } catch (e) { failures++; console.log("FAIL", name, "\n  ", e.message) }
}

const claude = {
  id: "claude", name: "Claude", tierLabel: "Pro",
  limits: [
    { label: "Session (5-hour)", percent: 0.2, resetsAt: iso(now + 4 * H) },   // 1h of 5h gone, 20% used: on pace
    { label: "Weekly (7-day)", percent: 0.05, resetsAt: iso(now + 6 * D) },    // 1 of 7 days gone, 5% used: under
  ],
}

test("allowance is the longest window, session the short one", () => {
  const v = P.view(claude, now)
  assert.equal(v.total.title, "Weekly")
  assert.equal(v.session.title, "Session")
  assert.ok(Math.abs(v.total.remaining - 0.95) < 1e-9)
})

test("pace ratio and heat", () => {
  const v = P.view(claude, now)
  assert.ok(Math.abs(v.session.ratio - 1) < 1e-9, "session on pace")
  assert.ok(Math.abs(v.session.heat - 0.5) < 1e-9)
  assert.ok(v.total.ratio < 0.5 && v.total.heat === 0, "weekly well under")
  assert.equal(P.paceKey(v.total.ratio), "pace.under")
})

test("full window is red", () => {
  const v = P.view({ id: "x", limits: [{ label: "Weekly", percent: 1, resetsAt: iso(now + D) }] }, now)
  assert.equal(v.total.heat, 1)
  assert.equal(v.session, null)
})

test("expired window starts over", () => {
  const v = P.view({ id: "x", limits: [{ label: "Weekly", percent: 0.9, resetsAt: iso(now - 1000) }] }, now)
  assert.equal(v.total.used, 0)
})

test("model-scoped windows never stand for the agent", () => {
  const cursor = { id: "cursor", limits: [
    { label: "Included total", title: "Monthly", percent: 0.1, resetsAt: iso(now + 10 * D) },
    { label: "Auto models", title: "Auto models Monthly", percent: 0.9, resetsAt: iso(now + 10 * D) },
  ] }
  const v = P.view(cursor, now)
  assert.equal(v.total.title, "Monthly")
  assert.equal(v.total.used, 0.1)
  assert.equal(v.session, null)
})

test("no limits, no view", () => {
  assert.equal(P.view({ id: "opencode", limits: [] }, now), null)
})

test("session-file activity marks an agent active", () => {
  const r = P.ingest({ activity: { claude: (now - 60e3) / 1000 }, records: [claude] }, {}, now)
  assert.equal(r.lastActive.claude, now - 60e3)
  assert.equal(P.currentAgent(r.lastActive, r.records, now, H), "claude")
  assert.equal(P.currentAgent(r.lastActive, r.records, now + 2 * H, H), "", "ages out after the window")
})

test("a record that fills further marks its agent active", () => {
  const first = P.ingest({ activity: {}, records: [{ ...claude, updatedAt: iso(now - 5 * 60e3) }] }, {}, now)
  assert.equal(first.lastActive.claude, undefined, "nothing to compare against yet")
  const more = { ...claude, updatedAt: iso(now), limits: [{ ...claude.limits[0], percent: 0.25 }, claude.limits[1]] }
  const second = P.ingest({ activity: {}, records: [more] }, first, now)
  assert.equal(second.lastActive.claude, now)
})

test("a new window is not use", () => {
  const first = P.ingest({ activity: {}, records: [claude] }, {}, now)
  const next = { ...claude, limits: [{ label: "Session (5-hour)", percent: 0.3, resetsAt: iso(now + 9 * H) }] }
  const second = P.ingest({ activity: {}, records: [next] }, first, now)
  assert.equal(second.lastActive.claude, undefined)
})

test("last used agent without limits falls back to one with them", () => {
  const records = { claude, opencode: { id: "opencode", limits: [] } }
  assert.equal(P.currentAgent({ claude: now - 10 * 60e3, opencode: now - 60e3 }, records, now, H), "claude")
})

test("bad ids and future times are dropped", () => {
  const r = P.ingest({ activity: { "../etc": 1, claude: (now + 3600e3) / 1000 }, records: [{ id: "<b>x</b>" }] }, {}, now)
  assert.equal(r.lastActive["../etc"], undefined)
  assert.equal(r.lastActive.claude, now, "clamped to now")
  assert.equal(Object.keys(r.records).length, 0)
})

test("markup-shaped names stay inert text", () => {
  const v = P.view({ id: "x", name: '<img src="https://example.invalid/t">\n', limits: [{ label: "Weekly", percent: 0 }] }, now)
  assert.equal(v.name, '<img src="https://example.invalid/t">')
  assert.ok(!/[\n\r]/.test(v.name))
  assert.ok(P.cleanText("a".repeat(100), 40).length === 40)
})

test("gradient is continuous and goes green → yellow → red", () => {
  const a = P.anchors({ red: "#ff5f4a", yellow: "#ffc27a", green: "#ff9f0a" })   // a theme whose green is orange
  assert.equal(Math.round(a.green.h), 130, "off-hue green is pulled back to green")
  let prev = null
  for (let i = 0; i <= 100; i++) {
    const c = P.paceColor(i / 100, a)
    if (prev) assert.ok(Math.min(Math.abs(c.h - prev.h), 1 - Math.abs(c.h - prev.h)) < 0.03, "no hue jumps at " + i)
    prev = c
  }
  assert.ok(Math.abs(P.paceColor(0, a).h * 360 - 130) < 1)
  assert.ok(Math.abs(P.paceColor(1, a).h * 360 - a.red.h) < 1)
})

test("theme colors parse from either key style", () => {
  assert.deepEqual(P.themeColors('red = "#ff0000"\ngreen = "#00ff00"\nyellow="#ffff00"'), { red: "#ff0000", yellow: "#ffff00", green: "#00ff00" })
  assert.deepEqual(P.themeColors('color1 = "#aa0000"\ncolor2 = "#00aa00"\ncolor3 = "#aaaa00"'), { red: "#aa0000", yellow: "#aaaa00", green: "#00aa00" })
})

test("empties-early estimate", () => {
  const w = { used: 0.5, span: 10 * H, resetMs: now + 8 * H }   // 50% in 2h → empties in 2h more
  assert.ok(Math.abs(P.emptiesInMs(w, now) - 2 * H) < 1000)
  assert.equal(P.emptiesInMs({ used: 0.1, span: 10 * H, resetMs: now + 8 * H }, now), -1)
})

test("state survives a JSON round trip without spurious changes", () => {
  const rec = { id: "grokbot", limits: [{ label: "Weekly", percent: 0.06 }] }   // no reset, no updatedAt
  const first = P.ingest({ activity: {}, records: [rec] }, {}, now)
  const saved = JSON.parse(JSON.stringify({ lastActive: first.lastActive, seen: first.seen }))
  const second = P.ingest({ activity: {}, records: [rec] }, saved, now)
  assert.equal(second.changed, false)
  assert.equal(second.lastActive.grokbot, undefined)
})

test("history keeps a sample per move and drops a reset window", () => {
  const h = {}
  const rec = (p, at, reset) => ({ id: "claude", limitsFetchedAt: at, limits: [{ label: "Session (5-hour)", percent: p, resetsAt: iso(reset) }] })
  P.recordHistory(h, rec(0.1, now - 30 * 60e3, now + 4 * H), now)
  P.recordHistory(h, rec(0.1, now - 20 * 60e3, now + 4 * H), now)   // no move, no sample
  P.recordHistory(h, rec(0.2, now - 10 * 60e3, now + 4 * H), now)
  const key = "Session (5-hour)|"
  assert.equal(h.claude[key].samples.length, 2)
  P.recordHistory(h, rec(0.01, now, now + 5 * H), now)               // new window
  assert.equal(h.claude[key].samples.length, 1)
})

test("session chart: 15 slots, estimate before watching, seen use after", () => {
  // Window started 1h ago; first seen at 40m in with 10%, then 20% at 60m.
  const reset = now + 4 * H, start = reset - 5 * H
  const w = P.view({ id: "claude", limits: [{ label: "Session (5-hour)", percent: 0.2, resetsAt: iso(reset) }] }, now).total
  const c = P.chart(w, { samples: [[start + 40 * 60e3, 0.1], [start + 60 * 60e3, 0.2]] }, now, null)
  assert.equal(c.buckets.length, 15)
  const est = c.buckets.reduce((a, b) => a + b.estimated, 0)
  const used = c.buckets.reduce((a, b) => a + b.used, 0)
  assert.ok(Math.abs(est - 0.1) < 1e-9 && Math.abs(used - 0.1) < 1e-9)
  assert.ok(c.buckets[0].estimated > 0 && c.buckets[1].estimated > 0 && c.buckets[2].estimated === 0)
  assert.ok(c.buckets[2].used > 0 && c.buckets[3].current === true && c.buckets[4].future === true)
  assert.ok(Math.abs(c.pace - 1 / 15) < 1e-12)
})

test("weekly chart: calendar days, unseen part spread by tokens per day", () => {
  const reset = now + 4 * D, start = reset - 7 * D   // three days in
  const w = P.view({ id: "claude", limits: [{ label: "Weekly (7-day)", percent: 0.3, resetsAt: iso(reset) }] }, now).total
  const c = P.chart(w, null, now, [
    { date: P.localDate(start), messageCount: 100 },
    { date: P.localDate(start + D), messageCount: 300 },
    { date: P.localDate(start + 2 * D), messageCount: 100 },
    { date: P.localDate(start + 3 * D), messageCount: 100 },
  ])
  assert.ok(c.daily)
  assert.ok(c.buckets.length === 7 || c.buckets.length === 8, "a bar per calendar day touched")
  for (const b of c.buckets.slice(1)) assert.equal(new Date(b.start).getHours(), 0, "days start at midnight")
  const sum = c.buckets.reduce((a, b) => a + b.estimated, 0)
  assert.ok(Math.abs(sum - 0.3) < 1e-9)
  const busy = c.buckets.find(b => P.localDate(b.start) === P.localDate(start + D))
  const quiet = c.buckets.find(b => P.localDate(b.start) === P.localDate(start + 2 * D))
  assert.ok(Math.abs(busy.estimated - 3 * quiet.estimated) < 1e-9, "busy day weighs 3x")
  assert.ok(c.buckets[c.buckets.length - 1].future)
  assert.ok(Math.abs(c.buckets.reduce((a, b) => a + b.pace, 0) - 1) < 1e-9, "part days pace for their part")
})

test("monthly chart has a bar a day", () => {
  const w = P.view({ id: "cursor", limits: [{ label: "Included total", title: "Monthly", percent: 0.1, resetsAt: iso(now + 10 * D) }] }, now).total
  assert.ok([30, 31].includes(P.chart(w, null, now, null).buckets.length))
})

test("runs-out projection on each window", () => {
  const v = P.view(claude, now)
  assert.equal(v.total.runsOutMs, -1, "weekly lasts")
  const fast = P.view({ id: "x", limits: [{ label: "Session (5-hour)", percent: 0.5, resetsAt: iso(now + 3 * H) }] }, now).total
  assert.ok(Math.abs(fast.runsOutMs - 2 * H) < 1000)
  assert.ok(Math.abs(fast.shortByMs - 1 * H) < 1000)
})


test("every recently used agent, last used first", () => {
  const now = Date.parse("2026-05-01T12:00:00Z")
  const lim = { limits: [{ label: "weekly", title: "Weekly", percent: 10, resetsAt: new Date(now + 3 * 86400e3).toISOString() }], limitsFetchedAt: now }
  const records = { claude: { id: "claude", ...lim }, codex: { id: "codex", ...lim }, opencode: { id: "opencode" } }
  const active = { claude: now - 20 * 60e3, codex: now - 5 * 60e3, opencode: now - 60e3, cursor: now - 2 * 60e3 }
  assert.deepEqual(P.activeAgents(active, records, now, H), ["codex", "claude"])
  assert.deepEqual(P.activeAgents(active, records, now + 50 * 60e3, H), ["codex"], "claude ages out first")
})

test("projected share at reset when it lasts", () => {
  const v = P.view(claude, now)
  assert.ok(Math.abs(v.total.projected - 0.05 * 7) < 0.01, "5% used a day into 7: about 35%")
  const fast = P.view({ id: "x", limits: [{ label: "Session (5-hour)", percent: 0.5, resetsAt: iso(now + 3 * H) }] }, now).total
  assert.equal(fast.projected, 1)
})

test("display modes: recent, last used, all", () => {
  const lim = { limits: [{ label: "weekly", title: "Weekly", percent: 0.1, resetsAt: iso(now + 3 * D) }] }
  const records = { claude: { id: "claude", ...lim }, codex: { id: "codex", ...lim }, cursor: { id: "cursor", ...lim }, opencode: { id: "opencode" } }
  const active = { claude: now - 20 * 60e3, codex: now - 5 * 60e3, cursor: now - 3 * H }
  assert.deepEqual(P.shownAgents("recent", active, records, now, H), ["codex", "claude"])
  assert.deepEqual(P.shownAgents("last", active, records, now, H), ["codex"])
  assert.deepEqual(P.shownAgents("all", active, records, now, H), ["codex", "claude", "cursor"])
  assert.deepEqual(P.shownAgents("all", {}, records, now, H), ["claude", "codex", "cursor"], "all shows even when idle")
})

test("cursor: auto and selected-model pools are meters, total stays the allowance", () => {
  const cursor = { id: "cursor", name: "Cursor", limits: [
    { label: "Included total", title: "Monthly", percent: 0.02, resetsAt: iso(now + 10 * D) },
    { label: "Auto models", title: "Auto models Monthly", percent: 0, resetsAt: iso(now + 10 * D) },
    { label: "Named models", title: "Named models Monthly", percent: 0.21, resetsAt: iso(now + 10 * D) },
  ] }
  const v = P.view(cursor, now)
  assert.equal(v.total.title, "Monthly")
  assert.deepEqual(v.pools.map((w) => w.title), ["Auto models", "Named models"])
  assert.ok(v.pools[1].ratio > v.pools[0].ratio)
  assert.deepEqual(P.barMeters(v).map((w) => w.title), ["Auto models", "Named models"])
  assert.deepEqual(P.barMeters(P.view(claude, now)).map((w) => w.title), ["Weekly", "Session"])
})

process.exit(failures ? 1 : 0)
