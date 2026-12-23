pragma Singleton

import QtQuick
import Quickshell
import Quickshell.Io
import "Pace.js" as Pace

// What every OmAIbar widget shows, held once. The shell draws a bar on each
// monitor; without this each would probe, refresh and save for itself, and a
// choice made on one would not reach the others.
Singleton {
  id: root

  // Set by the widgets from their settings, which are the same on every bar.
  property int widgets: 0
  property int activeMinutes: 60
  property bool refreshWhileActive: true
  property int refreshSec: 300

  readonly property string statePath: (Quickshell.env("XDG_STATE_HOME") || (Quickshell.env("HOME") || "") + "/.local/state") + "/omarchy/omaibar.json"
  readonly property string probePath: decodeURIComponent(String(Qt.resolvedUrl("probe.sh")).replace(/^file:\/\//, ""))

  property var records: ({})
  property var lastActive: ({})
  property var seen: ({})
  property var history: ({})
  property var lastRefresh: ({})
  property string chosenDisplay: ""
  property bool stateLoaded: false
  property double nowMs: Date.now()

  function setDisplay(mode) {
    chosenDisplay = mode
    saveState()
  }

  // ------------------------------------------------------------- probe

  // One cheap look a minute: which agents wrote a session file lately, and
  // the Agents records as they stand. It reads files only.
  Timer {
    id: probeTimer
    interval: 60000
    running: root.stateLoaded && root.widgets > 0
    repeat: true
    triggeredOnStart: true
    onTriggered: if (!probe.running) probe.running = true
  }

  Process {
    id: probe
    command: ["bash", root.probePath, String(root.activeMinutes)]
    stdout: StdioCollector {
      onStreamFinished: root.ingest(this.text)
    }
  }

  function ingest(text) {
    if (!text || text.length > 2000000) return
    var data
    try { data = JSON.parse(text) } catch (e) { return }
    var now = Date.now()
    var result = Pace.ingest(data, { lastActive: lastActive, seen: seen, history: history }, now)
    records = result.records
    lastActive = result.lastActive
    seen = result.seen
    history = result.history
    nowMs = now
    if (result.changed) saveState()
    refreshActive(result.local, now)
  }

  // While an agent is in use, its limits are worth more than every fifteen
  // minutes: ask for them again, no more than once per refreshSec.
  Process { id: refresher }

  function refreshActive(local, now) {
    if (!refreshWhileActive || refresher.running) return
    var ids = []
    var due = refreshSec * 1000
    for (var i = 0; i < local.length; i++) {
      var id = local[i].id
      var record = records[id]
      if (!record || !Array.isArray(record.limits) || record.limits.length === 0) continue
      if (now - local[i].ms > due) continue
      if (now - Number(record.limitsFetchedAt || 0) < due) continue
      if (now - Number(lastRefresh[id] || 0) < due) continue
      ids.push(id)
    }
    if (ids.length === 0) return
    var marks = Object.assign({}, lastRefresh)
    for (var j = 0; j < ids.length; j++) marks[ids[j]] = now
    lastRefresh = marks
    refresher.command = ["omarchy-agent-usage-update", "--limits-only"].concat(ids)
    refresher.running = true
  }

  // ------------------------------------------------------------- persistence

  FileView {
    id: stateFile
    path: root.statePath
    printErrors: false
    atomicWrites: true
    onLoaded: {
      try {
        var saved = JSON.parse(stateFile.text())
        if (saved && typeof saved === "object") {
          root.lastActive = saved.lastActive && typeof saved.lastActive === "object" ? saved.lastActive : {}
          root.seen = saved.seen && typeof saved.seen === "object" ? saved.seen : {}
          root.history = saved.history && typeof saved.history === "object" ? saved.history : {}
          root.chosenDisplay = typeof saved.display === "string" ? saved.display : ""
        }
      } catch (e) {}
      root.stateLoaded = true
    }
    onLoadFailed: root.stateLoaded = true
  }

  function saveState() {
    stateFile.setText(JSON.stringify({ version: 2, lastActive: lastActive, seen: seen, history: history, display: chosenDisplay }))
  }
}
