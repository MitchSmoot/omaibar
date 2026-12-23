.pragma library

// Pure logic for OmAIbar: no QML types, so tests/pace.test.mjs runs it in node.
//
//   ingest()        folds one probe result into the widget's state
//   activeAgents()  which agents' meters to show, the one used last first
//   currentAgent()  the one used last, or ""
//   view()          the allowance and session windows of one record, with pace
//   paceColor()     a continuous green → yellow → red for a pace ratio

var HOUR = 3600 * 1000
var DAY = 24 * HOUR
var ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/
var MAX_AGE = 7 * DAY

function finite(value, fallback) {
  var n = Number(value)
  return isFinite(n) ? n : fallback
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }

// Text from a record is someone else's: keep it short and free of control
// characters. Every sink it reaches is plain text.
function cleanText(value, max) {
  var text = String(value === undefined || value === null ? "" : value)
  text = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim()
  return text.length > max ? text.slice(0, max - 1) + "…" : text
}

function validId(id) { return typeof id === "string" && ID_PATTERN.test(id) }

function timeMs(value) {
  if (typeof value === "number") return isFinite(value) ? value : NaN
  var ms = new Date(String(value || "")).getTime()
  return isFinite(ms) ? ms : NaN
}

// ------------------------------------------------------------- windows

function windowIsLong(text) {
  return text.indexOf("week") >= 0 || text.indexOf("7-day") >= 0 || text.indexOf("seven") >= 0
    || text.indexOf("month") >= 0 || text.indexOf("30-day") >= 0
}

// The same reading the Agents panel gives a limit's label.
function spanMs(text) {
  text = String(text || "").toLowerCase()
  if (text.indexOf("month") >= 0 || text.indexOf("30-day") >= 0) return 30 * DAY
  if (windowIsLong(text)) return 7 * DAY
  var days = text.match(/(\d+)\s*-?\s*d(?:ay)?s?\b/)
  if (days) return Number(days[1]) * DAY
  var hours = text.match(/(\d+)\s*-?\s*h(?:our)?s?\b/)
  if (hours) return Number(hours[1]) * HOUR
  if (text.indexOf("daily") >= 0) return DAY
  if (text.indexOf("session") >= 0) return 5 * HOUR
  return 0
}

function titleFor(entry) {
  var title = cleanText(entry.title, 40)
  if (title !== "") return title
  var label = String(entry.label || "").toLowerCase()
  if (label.indexOf("month") >= 0) return "Monthly"
  if (windowIsLong(label)) return "Weekly"
  if (label.indexOf("session") >= 0) return "Session"
  var plain = cleanText(String(entry.label || "").replace(/\s*\(.*\)\s*/, ""), 40)
  return plain === "" ? "Limit" : plain
}

// A model-scoped allowance ("Fable Weekly", "Auto models Monthly") only stops
// that model, so it never stands for the agent.
function scoped(title) {
  return /^.+ (Session|Weekly|Monthly)$/.test(title)
}

function windows(record, nowMs) {
  var list = record && Array.isArray(record.limits) ? record.limits : []
  var out = []
  for (var i = 0; i < list.length && i < 12; i++) {
    var entry = list[i] || {}
    var used = finite(entry.percent, NaN)
    if (!(used >= 0)) continue
    var title = titleFor(entry)
    var span = spanMs(entry.label) || spanMs(title)
    var reset = timeMs(entry.resetsAt)
    // A window whose reset has passed has started over.
    if (isFinite(reset) && reset <= nowMs) { used = 0; reset = NaN }
    out.push({ key: percentKey(entry), title: title, used: clamp(used, 0, 1), span: span, resetMs: reset, scoped: scoped(title) })
  }
  return out
}

// Elapsed share of the window, or -1 when the record can't say.
function elapsed(w, nowMs) {
  if (!(w.span > 0) || !isFinite(w.resetMs)) return -1
  return clamp(1 - (w.resetMs - nowMs) / w.span, 0, 1)
}

// How fast the allowance is going: used share over elapsed share. 1 empties it
// right as it resets; 2 empties it halfway through. The first tenth of a
// window counts as a tenth, so one early prompt doesn't read as a sprint.
function paceRatio(w, nowMs) {
  if (w.used >= 0.995) return Infinity
  var e = elapsed(w, nowMs)
  if (e < 0) return w.used / 0.5
  return w.used / Math.max(e, 0.1)
}

function decorate(w, nowMs) {
  if (!w) return null
  var ratio = paceRatio(w, nowMs)
  var empties = emptiesInMs(w, nowMs)
  return {
    key: w.key,
    // A model-scoped pool goes by its pool's name ("Auto models").
    title: w.scoped ? w.title.replace(/ (Session|Weekly|Monthly)$/, "") : w.title,
    scoped: w.scoped === true,
    used: w.used,
    elapsed: elapsed(w, nowMs),
    runsOutMs: empties,
    // Positive: how long before the reset it would run out.
    shortByMs: empties > 0 ? w.resetMs - nowMs - empties : -1,
    remaining: 1 - w.used,
    span: w.span,
    resetMs: w.resetMs,
    ratio: ratio,
    // Share of the allowance used by the reset at this pace, or -1 unknown.
    projected: elapsed(w, nowMs) >= 0 ? clamp(ratio, 0, 1) : -1,
    // 0 green (half pace or less), 0.5 yellow (on pace), 1 red (1.5× or more).
    heat: clamp(ratio - 0.5, 0, 1)
  }
}

// The allowance (longest window) and, when the agent also has one, the
// session (a window under a day). A lone short window is the allowance.
function view(record, nowMs) {
  var all = windows(record, nowMs)
  var list = all.filter(function(w) { return !w.scoped })
  if (list.length === 0) return null
  var total = null
  var session = null
  for (var i = 0; i < list.length; i++) {
    var w = list[i]
    if (!total || w.span > total.span || (w.span === total.span && w.used > total.used)) total = w
  }
  for (var j = 0; j < list.length; j++) {
    var s = list[j]
    if (s === total || !(s.span > 0) || s.span >= DAY) continue
    if (!session || s.span < session.span || (s.span === session.span && s.used > session.used)) session = s
  }
  return {
    id: String(record.id),
    name: cleanText(record.name || record.id, 40),
    tier: cleanText(record.tierLabel, 40),
    stale: record.limitsStale === true,
    total: decorate(total, nowMs),
    session: decorate(session, nowMs),
    // Model-scoped pools beside the allowance, in the record's order: Cursor's
    // Auto and selected ("Named") models, for one.
    pools: all.filter(function(w) { return w.scoped }).slice(0, 4).map(function(w) { return decorate(w, nowMs) })
  }
}

// ------------------------------------------------------------- activity

function percentKey(entry) { return String(entry.label || "") + "|" + String(entry.title || "") }

function snapshot(record) {
  var percents = {}
  var list = Array.isArray(record.limits) ? record.limits : []
  for (var i = 0; i < list.length && i < 12; i++) {
    var entry = list[i] || {}
    var p = finite(entry.percent, NaN)
    var reset = timeMs(entry.resetsAt)
    if (p >= 0) percents[percentKey(entry)] = { p: p, reset: isFinite(reset) ? reset : 0 }
  }
  return {
    tokens: finite(record.todayTotalTokens, 0),
    prompts: finite(record.todayPrompts, 0),
    updated: isFinite(timeMs(record.updatedAt)) ? timeMs(record.updatedAt) : 0,
    percents: percents
  }
}

// Did the record move in a way only use can move it? Today's counts going up,
// or a window filling further before its reset (a reset that moves by more
// than a minute is a new window, not use).
function grew(prev, next) {
  if (!prev) return false
  if (next.tokens > Number(prev.tokens) || next.prompts > Number(prev.prompts)) return true
  for (var key in next.percents) {
    var a = prev.percents ? prev.percents[key] : null
    var b = next.percents[key]
    if (!a) continue
    var sameWindow = !(a.reset > 0 && b.reset > 0) || Math.abs(a.reset - b.reset) < 60000
    if (sameWindow && Number(b.p) > Number(a.p) + 0.0005) return true
  }
  return false
}

// Folds one probe result into { records, lastActive, seen }. Returns the new
// state, whether anything worth saving changed, and the agents the probe saw
// write a session file.
function ingest(data, state, nowMs) {
  var records = {}
  var lastActive = {}
  var seen = {}
  var changed = false
  var local = []
  var key

  for (key in (state.lastActive || {})) {
    var kept = finite(state.lastActive[key], 0)
    if (validId(key) && kept > nowMs - MAX_AGE) lastActive[key] = Math.min(kept, nowMs)
    else changed = true
  }
  for (key in (state.seen || {})) if (validId(key)) seen[key] = state.seen[key]
  var history = {}
  for (key in (state.history || {})) if (validId(key)) history[key] = state.history[key]

  function touch(id, ms) {
    if (!(ms > 0)) return
    ms = Math.min(ms, nowMs)
    if (!(lastActive[id] >= ms)) { lastActive[id] = ms; changed = true }
  }

  var list = data && Array.isArray(data.records) ? data.records : []
  for (var i = 0; i < list.length && i < 64; i++) {
    var record = list[i]
    if (!record || !validId(record.id)) continue
    records[record.id] = record
    var snap = snapshot(record)
    var prev = seen[record.id]
    if (grew(prev, snap)) touch(record.id, snap.updated > 0 ? snap.updated : nowMs)
    if (!prev || JSON.stringify(prev) !== JSON.stringify(snap)) changed = true
    seen[record.id] = snap
    if (recordHistory(history, record, nowMs)) changed = true
  }

  var activity = data && data.activity && typeof data.activity === "object" ? data.activity : {}
  for (key in activity) {
    if (!validId(key)) continue
    var ms = finite(activity[key], 0) * 1000
    if (ms > 0) { touch(key, ms); local.push({ id: key, ms: Math.min(ms, nowMs) }) }
  }

  return { records: records, lastActive: lastActive, seen: seen, history: history, changed: changed, local: local }
}

// The agent used last within the window, if it has limits to show; else the
// last-used one within the window that does.
// Every agent used within windowMs that has limits to show, the one used
// last first.
function activeAgents(lastActive, records, nowMs, windowMs) {
  var ids = []
  for (var id in lastActive) {
    if (lastActive[id] > nowMs - windowMs) ids.push(id)
  }
  ids.sort(function(a, b) { return lastActive[b] - lastActive[a] || (a < b ? -1 : 1) })
  var out = []
  for (var i = 0; i < ids.length; i++) {
    var v = records[ids[i]] ? view(records[ids[i]], nowMs) : null
    if (v && v.total) out.push(ids[i])
  }
  return out
}

// Which agents the bar shows, the one used last first. "recent": every one
// used within windowMs; "last": only the one used last; "all": every agent
// with limits, recently used or not.
function shownAgents(mode, lastActive, records, nowMs, windowMs) {
  var recent = activeAgents(lastActive, records, nowMs, windowMs)
  if (mode === "last") return recent.slice(0, 1)
  if (mode !== "all") return recent
  var rest = []
  for (var id in records) {
    if (recent.indexOf(id) >= 0 || !validId(id)) continue
    var v = view(records[id], nowMs)
    if (v && v.total) rest.push(id)
  }
  rest.sort(function(a, b) { return (lastActive[b] || 0) - (lastActive[a] || 0) || (a < b ? -1 : 1) })
  return recent.concat(rest).slice(0, 12)
}

// The two meters an agent gets in the bar: its allowance and session, or,
// with no session but model pools, its first two pools (for Cursor, Auto
// then selected models).
function barMeters(v) {
  if (!v || !v.total) return []
  if (v.session) return [v.total, v.session]
  if (v.pools && v.pools.length >= 2) return [v.pools[0], v.pools[1]]
  return [v.total]
}

function currentAgent(lastActive, records, nowMs, windowMs) {
  var ids = activeAgents(lastActive, records, nowMs, windowMs)
  return ids.length > 0 ? ids[0] : ""
}

// ------------------------------------------------------------- color

function parseHex(hex) {
  var m = String(hex || "").trim().match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/i)
  if (!m) return null
  var n = parseInt(m[1], 16)
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }
}

function rgbToHsl(c) {
  var max = Math.max(c.r, c.g, c.b), min = Math.min(c.r, c.g, c.b)
  var l = (max + min) / 2
  var d = max - min
  if (d === 0) return { h: 0, s: 0, l: l }
  var s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  var h
  if (max === c.r) h = ((c.g - c.b) / d + (c.g < c.b ? 6 : 0))
  else if (max === c.g) h = (c.b - c.r) / d + 2
  else h = (c.r - c.g) / d + 4
  return { h: h * 60, s: s, l: l }
}

function hueDistance(a, b) {
  var d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

var TARGET = { green: 130, yellow: 48, red: 6 }
var FALLBACK = { green: "#7fbf6a", yellow: "#d9b45a", red: "#d0605a" }

// A theme's own red, yellow and green, as long as they still read as red,
// yellow and green; a theme that maps "green" to its orange accent keeps its
// lightness and saturation but gets a green hue, so the meter still means go.
function anchor(hex, name) {
  var c = parseHex(hex) || parseHex(FALLBACK[name])
  var hsl = rgbToHsl(c)
  if (hsl.s >= 0.2 && hueDistance(hsl.h, TARGET[name]) <= 30) return hsl
  return { h: TARGET[name], s: clamp(hsl.s, 0.45, 0.8), l: clamp(hsl.l, 0.42, 0.68) }
}

// theme: { red, yellow, green } hex strings from the theme's colors.toml.
function anchors(theme) {
  theme = theme || {}
  return { green: anchor(theme.green, "green"), yellow: anchor(theme.yellow, "yellow"), red: anchor(theme.red, "red") }
}

function lerp(a, b, t) { return a + (b - a) * t }

// heat 0 → green, 0.5 → yellow, 1 → red; hues travel the short way through
// orange, never round through blue.
function paceColor(heat, a) {
  var t = clamp(finite(heat, 0), 0, 1)
  var from = t <= 0.5 ? a.green : a.yellow
  var to = t <= 0.5 ? a.yellow : a.red
  var u = t <= 0.5 ? t * 2 : (t - 0.5) * 2
  var h1 = from.h, h2 = to.h
  if (h2 - h1 > 180) h2 -= 360
  else if (h1 - h2 > 180) h2 += 360
  var h = ((lerp(h1, h2, u) % 360) + 360) % 360
  return { h: h / 360, s: lerp(from.s, to.s, u), l: lerp(from.l, to.l, u) }
}

// key = "#rrggbb" lines out of colors.toml; both Omarchy's named keys and the
// older color1/2/3 terminal slots.
function themeColors(toml) {
  var out = {}
  var lines = String(toml || "").split("\n")
  for (var i = 0; i < lines.length && i < 400; i++) {
    var m = lines[i].match(/^\s*([a-z0-9_]+)\s*=\s*["']?(#[0-9a-fA-F]{6,8})["']?/)
    if (m) out[m[1]] = m[2]
  }
  return {
    red: out.red || out.color1,
    yellow: out.yellow || out.color3,
    green: out.green || out.color2
  }
}

// ------------------------------------------------------------- tooltip

// "fills in" is only worth saying when the window would empty early.
function emptiesInMs(w, nowMs) {
  if (!w || !(w.used > 0) || !(w.span > 0) || !isFinite(w.resetMs)) return -1
  var e = elapsed(w, nowMs)
  if (e <= 0) return -1
  var rate = w.used / (e * w.span)
  var left = (1 - w.used) / rate
  return left < w.resetMs - nowMs ? left : -1
}

function paceKey(ratio) {
  if (ratio < 0.8) return "pace.under"
  if (ratio <= 1.15) return "pace.on"
  return "pace.over"
}

// ------------------------------------------------------------- history

var MAX_SAMPLES = 1500

// The records only say where each window stands now, so the charts are drawn
// from what OmAIbar has seen: one [time, used] sample whenever a window's
// number moves, kept until its window resets. history[id][key] is
// { reset, span, samples }.
function recordHistory(history, record, nowMs) {
  var at = finite(record.limitsFetchedAt, NaN)
  if (!(at > 0)) at = timeMs(record.updatedAt)
  if (!(at > 0)) return false
  at = Math.min(at, nowMs)
  var list = windows(record, nowMs)
  var mine = history[record.id] && typeof history[record.id] === "object" ? history[record.id] : {}
  var next = {}
  var changed = false
  for (var i = 0; i < list.length; i++) {
    var w = list[i]
    if (!(w.span > 0) || !isFinite(w.resetMs)) continue
    var h = mine[w.key]
    var samples = h && Array.isArray(h.samples) && Math.abs(finite(h.reset, 0) - w.resetMs) < 60000 ? h.samples.slice() : null
    if (!samples) { samples = []; changed = true }
    var start = w.resetMs - w.span
    samples = samples.filter(function(s) { return Array.isArray(s) && s[0] >= start && s[0] <= nowMs })
    var last = samples.length ? samples[samples.length - 1] : null
    if (!last || (at > last[0] && Math.abs(w.used - last[1]) > 0.0005)) {
      samples.push([at, w.used])
      changed = true
    }
    if (samples.length > MAX_SAMPLES) samples = samples.slice(samples.length - MAX_SAMPLES)
    next[w.key] = { reset: w.resetMs, span: w.span, samples: samples }
  }
  if (changed || Object.keys(next).length !== Object.keys(mine).length) {
    history[record.id] = next
    return true
  }
  history[record.id] = mine
  return false
}

function localDate(ms) {
  var d = new Date(ms)
  var m = d.getMonth() + 1, day = d.getDate()
  return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day
}

// Spread amount over [from, to) across the buckets, by time, or by weight(bucket,
// overlap ms) when given.
function spread(buckets, field, from, to, amount, weight) {
  if (!(amount > 0) || !(to > from)) return
  var parts = []
  var total = 0
  for (var i = 0; i < buckets.length; i++) {
    var b = buckets[i]
    var overlap = Math.min(to, b.end) - Math.max(from, b.start)
    if (overlap <= 0) continue
    var wgt = weight ? weight(b, overlap) : overlap
    parts.push([i, wgt])
    total += wgt
  }
  if (!(total > 0)) {
    if (weight) spread(buckets, field, from, to, amount, null)
    return
  }
  for (var j = 0; j < parts.length; j++) buckets[parts[j][0]][field] += amount * parts[j][1] / total
}

function nextMidnight(ms) {
  var d = new Date(ms)
  d.setHours(24, 0, 0, 0)
  return d.getTime()
}

// One window's usage per bucket: 20-minute slots across a session window,
// calendar days across a week or a month (the first and last may be part
// days). Each bucket has `used` (share of the whole allowance used in it, as
// seen), `estimated` (usage from before OmAIbar was watching, spread by the
// record's tokens per day when it has them, evenly otherwise), whether it's
// still to come, and `pace`: what it would use on pace. The chart's `pace` is
// a whole slot's or day's.
function chart(w, entry, nowMs, recentDays) {
  if (!w || !(w.span > 0) || !isFinite(w.resetMs)) return null
  var start = w.resetMs - w.span
  var daily = w.span > DAY
  var ranges = []
  if (daily) {
    for (var b = start; b < w.resetMs && ranges.length < 32; ) {
      var e = Math.min(nextMidnight(b), w.resetMs)
      ranges.push([b, e])
      b = e
    }
  } else {
    var count = Math.max(1, Math.min(24, Math.round(w.span / (20 * 60000))))
    for (var i = 0; i < count; i++) ranges.push([start + i * w.span / count, start + (i + 1) * w.span / count])
  }
  var buckets = ranges.map(function(r) {
    return { start: r[0], end: r[1], used: 0, estimated: 0, pace: (r[1] - r[0]) / w.span,
             future: r[0] > nowMs, current: r[0] <= nowMs && nowMs < r[1] }
  })

  var samples = entry && Array.isArray(entry.samples) ? entry.samples.filter(function(s) {
    return Array.isArray(s) && s[0] >= start && s[0] <= nowMs && isFinite(Number(s[1]))
  }) : []
  samples.sort(function(a, b) { return a[0] - b[0] })

  var tokens = {}
  if (Array.isArray(recentDays)) {
    for (var d = 0; d < recentDays.length && d < 31; d++) {
      var day = recentDays[d] || {}
      if (typeof day.date === "string") tokens[day.date] = Math.max(0, finite(day.messageCount, 0))
    }
  }
  var byTokens = daily ? function(bucket, overlap) {
    return (tokens[localDate(bucket.start)] || 0) * overlap / (bucket.end - bucket.start)
  } : null

  var firstAt = samples.length ? samples[0][0] : nowMs
  var firstUsed = samples.length ? Number(samples[0][1]) : w.used
  spread(buckets, "estimated", start, Math.max(start + 1, firstAt), clamp(firstUsed, 0, 1), byTokens)

  var high = firstUsed
  for (var k = 1; k < samples.length; k++) {
    var used = Number(samples[k][1])
    if (used > high) {
      spread(buckets, "used", samples[k - 1][0], Math.max(samples[k - 1][0] + 1, samples[k][0]), used - high, null)
      high = used
    }
  }
  var max = 0
  for (var m = 0; m < buckets.length; m++) max = Math.max(max, buckets[m].used + buckets[m].estimated)
  var unit = daily ? DAY : w.span / buckets.length
  return { buckets: buckets, start: start, end: w.resetMs, pace: unit / w.span, max: max, daily: daily }
}
