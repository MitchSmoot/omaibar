import QtQuick
import QtQuick.Effects
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Pace.js" as Pace

// OmAIbar sits beside the Agents icon and takes no room until an agent has been
// used within the last hour (activeMinutes). Then it shows meters of what's
// left on each agent used in that time, the one used last first: the
// allowance, and the session beside it when the agent has one, each colored
// by pace. Hover for an agent's card; click to pin it.
BarWidget {
  id: root
  moduleName: "mitchsmoot.omaibar"

  // ------------------------------------------------------------- settings

  function intSetting(name, fallback, lo, hi) {
    var n = Math.round(Number(setting(name, fallback)))
    return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback
  }
  readonly property int activeMinutes: intSetting("activeMinutes", 60, 5, 1440)
  readonly property bool refreshWhileActive: setting("refreshWhileActive", true) !== false
  readonly property int refreshSec: intSetting("refreshWhileActiveSec", 300, 120, 3600)
  readonly property bool showMark: setting("showMark", true) !== false

  // Which agents get meters: "recent" (each used within activeMinutes, the
  // default), "last" (only the one used last) or "all" (every agent with
  // limits). The card's chips set it; shell.json's "display" is the default.
  readonly property var displayModes: ["recent", "last", "all"]
  readonly property string displayMode: displayModes.indexOf(Store.chosenDisplay) >= 0 ? Store.chosenDisplay
    : displayModes.indexOf(String(setting("display", "recent"))) >= 0 ? String(setting("display", "recent")) : "recent"
  function setDisplay(mode) {
    if (displayModes.indexOf(mode) >= 0 && mode !== displayMode) Store.setDisplay(mode)
  }

  // ------------------------------------------------------------- paths

  readonly property string omarchyPath: Quickshell.env("OMARCHY_PATH") || "/usr/share/omarchy"
  readonly property string agentsDir: omarchyPath + "/shell/plugins/agents"

  // ------------------------------------------------------------- state

  // A bar, and so one of these widgets, exists per monitor. What they show
  // lives in Store, which they all share: one probe, one refresher, one file.
  readonly property var records: Store.records
  readonly property var lastActive: Store.lastActive
  readonly property var history: Store.history
  readonly property double nowMs: Store.nowMs
  Component.onCompleted: Store.widgets++
  Component.onDestruction: Store.widgets--
  Binding { target: Store; property: "activeMinutes"; value: root.activeMinutes; restoreMode: Binding.RestoreNone }
  Binding { target: Store; property: "refreshWhileActive"; value: root.refreshWhileActive; restoreMode: Binding.RestoreNone }
  Binding { target: Store; property: "refreshSec"; value: root.refreshSec; restoreMode: Binding.RestoreNone }

  // The agents shown, the one used last first, and each one's windows.
  readonly property var activeIds: Pace.shownAgents(displayMode, lastActive, records, nowMs, activeMinutes * 60000)
  readonly property var views: {
    var out = {}
    for (var i = 0; i < activeIds.length; i++) out[activeIds[i]] = Pace.view(records[activeIds[i]], nowMs)
    return out
  }
  readonly property bool showing: activeIds.length > 0

  // The agent the card shows: the one clicked while pinned, else the one
  // under the pointer, else the one used last.
  property bool pinned: false
  property string pinnedId: ""
  property string hoverId: ""
  readonly property string selectedId: {
    var pick = pinned ? pinnedId : hoverId
    return activeIds.indexOf(pick) >= 0 ? pick : (activeIds.length > 0 ? activeIds[0] : "")
  }
  readonly property var view: (selectedId !== "" && views[selectedId]) || null
  readonly property bool hasSession: view !== null && view.session !== null

  // What the bar draws. It keeps the last agents it had while it fades out,
  // and is rebuilt only when the agents themselves change.
  property var groupIds: []
  property var groupData: ({})
  onViewsChanged: syncGroups()
  function syncGroups() {
    if (activeIds.length === 0) return
    var data = {}
    for (var i = 0; i < activeIds.length; i++) {
      var v = views[activeIds[i]]
      if (!v) return
      data[activeIds[i]] = { meters: Pace.barMeters(v) }
    }
    groupData = data
    if (activeIds.join(" ") !== groupIds.join(" ")) groupIds = activeIds.slice()
  }

  // ------------------------------------------------------------- look

  readonly property color fg: bar ? bar.barForeground : Commons.Color.foreground
  readonly property color track: Style.selectedFillFor(fg, Commons.Color.accent)
  property var paceAnchors: Pace.anchors({})

  function paceColor(heat) {
    var c = Pace.paceColor(heat, paceAnchors)
    return Qt.hsla(c.h, c.s, c.l, 1)
  }

  function markSource(id) {
    return id !== "" ? "file://" + agentsDir + "/assets/" + id + ".svg" : ""
  }

  readonly property real thickness: Math.max(3, Math.round(Style.space(4)))
  readonly property real meterGap: Math.max(2, Math.round(Style.space(3)))
  readonly property real meterLength: Math.round(Style.space(38))
  readonly property real markSize: Style.bar.iconSize
  readonly property real markGap: Math.round(Style.space(6))
  readonly property real groupGap: Math.round(Style.space(12))
  readonly property real padding: Math.round(Style.space(7))

  readonly property real slotExtent: showing ? (vertical ? groups.implicitHeight : groups.implicitWidth) + padding * 2 : 0

  // Gone from the bar, not just empty, until there's something to show.
  visible: showing || (vertical ? implicitHeight : implicitWidth) > 0.5

  implicitWidth: vertical ? barSize : slotExtent
  implicitHeight: vertical ? slotExtent : barSize
  Behavior on implicitWidth {
    enabled: !root.vertical
    NumberAnimation { duration: Style.duration(root.showing ? 200 : 140); easing.type: Easing.Bezier; easing.bezierCurve: Style.easeOut }
  }
  Behavior on implicitHeight {
    enabled: root.vertical
    NumberAnimation { duration: Style.duration(root.showing ? 200 : 140); easing.type: Easing.Bezier; easing.bezierCurve: Style.easeOut }
  }

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  // ------------------------------------------------------------- pointer

  // Its own pointer handling, shared with nothing. Hovering an agent's
  // meters opens its card after a moment, and the card stays while the
  // pointer is on the meters or the card. A click pins it: it then stays put
  // until a click anywhere else, and clicking another agent's meters shows
  // that one.
  MouseArea {
    id: pointer
    anchors.fill: parent
    enabled: root.showing
    hoverEnabled: true
    acceptedButtons: Qt.LeftButton
    cursorShape: Qt.PointingHandCursor
    onPositionChanged: function(mouse) { root.pointAt(mouse.x, mouse.y) }
    onEntered: root.pointAt(mouseX, mouseY)
    onPressed: function(mouse) { root.pointAt(mouse.x, mouse.y) }
    onClicked: {
      hoverDelay.stop()
      root.pinnedId = root.hoverId !== "" ? root.hoverId : root.selectedId
      root.pinned = true
      root.hoverWanted = true
    }
  }

  function pointAt(x, y) {
    var p = pointer.mapToItem(groups, x, y)
    var item = groups.childAt(p.x, p.y)
    if (item && item.groupId) hoverId = item.groupId
  }

  // ------------------------------------------------------------- meters

  component Meter: Item {
    id: meter
    property real remaining: 0
    property real heat: 0
    property bool along: true // horizontal; false fills bottom-up
    implicitWidth: along ? root.meterLength : root.thickness
    implicitHeight: along ? root.thickness : root.meterLength

    property real shown: Math.max(0, Math.min(1, remaining))
    Behavior on shown { NumberAnimation { duration: Style.duration(240); easing.type: Easing.OutCubic } }

    Rectangle {
      id: meterTrack
      anchors.fill: parent
      radius: Math.min(width, height) / 2
      color: root.track
    }
    Rectangle {
      anchors.left: meter.along ? meterTrack.left : undefined
      anchors.bottom: meter.along ? undefined : meterTrack.bottom
      anchors.verticalCenter: meter.along ? meterTrack.verticalCenter : undefined
      anchors.horizontalCenter: meter.along ? undefined : meterTrack.horizontalCenter
      width: meter.along ? Math.max(meter.shown > 0 ? meterTrack.radius * 2 : 0, meterTrack.width * meter.shown) : meterTrack.width
      height: meter.along ? meterTrack.height : Math.max(meter.shown > 0 ? meterTrack.radius * 2 : 0, meterTrack.height * meter.shown)
      radius: meterTrack.radius
      color: root.paceColor(meter.heat)
      Behavior on color { ColorAnimation { duration: Style.duration(240) } }
    }
  }

  // One agent in the bar: its mark, its allowance, and its session beside it.
  component Group: Item {
    id: group
    property string groupId: ""
    readonly property var info: root.groupData[groupId] || null
    readonly property var first: info && info.meters.length > 0 ? info.meters[0] : null
    readonly property var second: info && info.meters.length > 1 ? info.meters[1] : null
    readonly property bool hasSession: second !== null
    readonly property bool hasMark: root.showMark && groupMarkImage.status === Image.Ready
    readonly property real markExtent: hasMark ? root.markSize + root.markGap : 0
    readonly property real across: hasSession ? root.thickness * 2 + root.meterGap : root.thickness

    implicitWidth: root.vertical ? root.barSize : markExtent + root.meterLength
    implicitHeight: root.vertical ? markExtent + root.meterLength : root.barSize

    // With the card open on one agent, the others step back.
    opacity: card.open && root.groupIds.length > 1 && root.selectedId !== groupId ? 0.5 : 1
    Behavior on opacity { NumberAnimation { duration: Style.duration(160); easing.type: Easing.OutCubic } }
    scale: pointer.pressed && root.hoverId === groupId ? 0.94 : 1
    Behavior on scale { NumberAnimation { duration: Style.duration(160); easing.type: Easing.Bezier; easing.bezierCurve: Style.easeOut } }

    Item {
      visible: group.hasMark
      width: root.markSize
      height: root.markSize
      x: root.vertical ? (parent.width - width) / 2 : 0
      y: root.vertical ? 0 : (parent.height - height) / 2
      LayoutMirroring.enabled: false

      Image {
        id: groupMarkImage
        anchors.fill: parent
        visible: false
        source: root.markSource(group.groupId)
        sourceSize: Qt.size(Math.round(root.markSize * Screen.devicePixelRatio), Math.round(root.markSize * Screen.devicePixelRatio))
        fillMode: Image.PreserveAspectFit
        smooth: true
        layer.enabled: true
      }
      // Paint the bar's foreground through the mark's alpha, as the tray
      // does, so every mark reads as one of the bar's own icons.
      Rectangle {
        anchors.fill: parent
        color: root.fg
        layer.enabled: true
        layer.effect: MultiEffect {
          maskEnabled: true
          maskSource: groupMarkImage
          maskThresholdMin: 0.5
          maskSpreadAtMin: 1.0
        }
      }
    }

    // The allowance first (top, or left on a vertical bar), the session beside
    // it; for an agent with model pools and no session (Cursor), Auto models
    // first and selected models beside it.
    Item {
      width: root.vertical ? group.across : root.meterLength
      height: root.vertical ? root.meterLength : group.across
      x: root.vertical ? (parent.width - width) / 2 : group.markExtent
      y: root.vertical ? group.markExtent : (parent.height - height) / 2

      Meter {
        along: !root.vertical
        remaining: group.first ? group.first.remaining : 0
        heat: group.first ? group.first.heat : 0
      }
      Meter {
        visible: group.hasSession
        along: !root.vertical
        x: root.vertical ? root.thickness + root.meterGap : 0
        y: root.vertical ? 0 : root.thickness + root.meterGap
        remaining: group.second ? group.second.remaining : 0
        heat: group.second ? group.second.heat : 0
      }
    }
  }

  Grid {
    id: groups
    anchors.centerIn: parent
    columns: root.vertical ? 1 : Math.max(1, root.groupIds.length)
    columnSpacing: root.groupGap
    rowSpacing: root.groupGap
    opacity: root.showing ? 1 : 0
    visible: opacity > 0
    scale: root.showing ? 1 : 0.97
    Behavior on scale { NumberAnimation { duration: Style.duration(180); easing.type: Easing.Bezier; easing.bezierCurve: Style.easeOut } }
    Behavior on opacity { NumberAnimation { duration: Style.duration(root.showing ? 180 : 120); easing.type: Easing.OutCubic } }

    Repeater {
      model: root.groupIds
      Group {
        required property string modelData
        groupId: modelData
      }
    }
  }

  // ------------------------------------------------------------- hover card

  // Hovering the meters opens a card with each window drawn out: its meter
  // with an on-pace tick, its usage over time (20-minute slots for a session,
  // days for a week or month) against the on-pace rate, and where this pace
  // ends up. Pointing at a bar or the meter reads it out under the chart.

  readonly property color cardText: Commons.Color.popups.text
  readonly property color cardDim: Util.alpha(cardText, 0.62)
  readonly property color cardTrack: Style.selectedFillFor(cardText, Commons.Color.accent)

  readonly property var currentRecord: selectedId !== "" ? records[selectedId] : null
  function historyFor(w) {
    var mine = selectedId !== "" ? history[selectedId] : null
    return mine && w ? mine[w.key] : null
  }
  readonly property var totalPlot: view !== null ? Pace.chart(view.total, historyFor(view.total), nowMs, currentRecord ? currentRecord.recentDays : null) : null
  readonly property var sessionPlot: hasSession ? Pace.chart(view.session, historyFor(view.session), nowMs, currentRecord ? currentRecord.recentDays : null) : null

  // Open while the pointer is on the meters or the card, after a moment's
  // hover; a little grace on leaving lets it cross from one to the other.
  property bool hoverWanted: false
  readonly property bool pointerNear: pointer.containsMouse || card.containsMouse
  onPointerNearChanged: {
    if (pointerNear) {
      leaveDelay.stop()
      if (!hoverWanted) hoverDelay.restart()
    } else {
      hoverDelay.stop()
      if (!pinned) leaveDelay.restart()
    }
  }
  Timer {
    id: hoverDelay
    interval: 350
    onTriggered: root.hoverWanted = root.pointerNear
  }
  Timer {
    id: leaveDelay
    interval: 300
    onTriggered: if (!root.pinned) root.hoverWanted = false
  }

  // The card's own close, and the bar's when another panel opens.
  function close() {
    hoverDelay.stop()
    leaveDelay.stop()
    pinned = false
    hoverWanted = false
  }
  onShowingChanged: if (!showing) close()

  function pct(fraction) {
    var p = Math.max(0, fraction * 100)
    return Commons.I18n.formatNumber(p, p > 0 && p < 10 ? 1 : 0)
  }
  function bucketLabel(plot, b) {
    var day = new Date(b.start)
    if (plot.daily) return strings.t("card.day").arg(Qt.locale(Commons.I18n.formatLocale).dayName(day.getDay(), Locale.ShortFormat)).arg(Commons.I18n.formatNumber(day.getDate()))
    return strings.t("card.range").arg(timeLabel(b.start)).arg(timeLabel(b.end))
  }
  function bucketHint(plot, b) {
    var label = bucketLabel(plot, b)
    if (b.future) return strings.t("card.bucketFuture").arg(label)
    return strings.t(b.estimated > 0 ? "card.bucketAbout" : "card.bucketUsed").arg(label).arg(pct(b.used + b.estimated)).arg(pct(b.pace))
  }

  function duration(ms) {
    if (!(ms > 0)) return strings.t("duration.now")
    var minutes = Math.floor(ms / 60000)
    var hours = Math.floor(minutes / 60)
    var days = Math.floor(hours / 24)
    if (days > 0) return strings.t("duration.daysHours").arg(Commons.I18n.formatNumber(days)).arg(Commons.I18n.formatNumber(hours % 24))
    if (hours > 0) return strings.t("duration.hoursMinutes").arg(Commons.I18n.formatNumber(hours)).arg(Commons.I18n.formatNumber(minutes % 60))
    return strings.t("duration.minutes").arg(Commons.I18n.formatNumber(Math.max(1, minutes)))
  }

  function timeLabel(ms) {
    return new Date(ms).toLocaleTimeString(Qt.locale(Commons.I18n.formatLocale), Locale.ShortFormat)
  }
  function dateLabel(ms) {
    return new Date(ms).toLocaleDateString(Qt.locale(Commons.I18n.formatLocale), Locale.ShortFormat)
  }
  function dayLabel(ms) {
    return Qt.locale(Commons.I18n.formatLocale).dayName(new Date(ms).getDay(), Locale.NarrowFormat)
  }

  component PlainText: Text {
    textFormat: Text.PlainText
    color: root.cardText
    font.family: Style.font.family
    font.pixelSize: Style.font.body
    elide: Text.ElideRight
  }

  component WindowSection: Column {
    id: section
    property var w: null
    property var plot: null
    spacing: Style.space(6)

    // What the pointer is on: a bucket of the chart, or the meter.
    readonly property int hotIndex: {
      if (!plotHover.hovered || plotArea.n === 0) return -1
      var i = Math.floor(plotHover.point.position.x / (plotArea.barWidth + plotArea.gap))
      i = Math.max(0, Math.min(plotArea.n - 1, i))
      return LayoutMirroring.enabled ? plotArea.n - 1 - i : i
    }
    readonly property string hint: !w ? ""
      : hotIndex >= 0 && plot ? root.bucketHint(plot, plot.buckets[hotIndex])
      : meterHover.hovered ? (w.elapsed >= 0
          ? strings.t("card.meterPace").arg(root.pct(w.used)).arg(root.pct(w.elapsed))
          : strings.t("card.meterUsed").arg(root.pct(w.used)))
      : ""

    // Title, and what's left.
    Item {
      width: section.width
      height: Math.max(sectionTitle.implicitHeight, sectionLeft.implicitHeight)
      PlainText {
        id: sectionTitle
        anchors.left: parent.left
        width: Math.min(implicitWidth, parent.width - sectionLeft.implicitWidth - Style.space(8))
        text: section.w ? strings.t("window." + section.w.title, section.w.title) : ""
        font.bold: true
      }
      PlainText {
        id: sectionLeft
        anchors.right: parent.right
        color: root.cardDim
        font.pixelSize: Style.font.bodySmall
        text: !section.w ? "" : (isFinite(section.w.resetMs)
          ? strings.t("card.leftResets").arg(Commons.I18n.formatNumber(Math.round(section.w.remaining * 100))).arg(root.duration(section.w.resetMs - root.nowMs))
          : strings.t("card.left").arg(Commons.I18n.formatNumber(Math.round(section.w.remaining * 100))))
      }
    }

    // What's left, with a tick where it would be on pace.
    Item {
      width: section.width
      height: Math.max(4, Math.round(Style.space(6)))
      HoverHandler {
        id: meterHover
        margin: Style.space(4)
      }
      Rectangle {
        id: bigTrack
        anchors.fill: parent
        radius: height / 2
        color: root.cardTrack
      }
      Rectangle {
        anchors.left: bigTrack.left
        height: bigTrack.height
        radius: bigTrack.radius
        width: section.w ? Math.max(section.w.remaining > 0 ? height : 0, bigTrack.width * section.w.remaining) : 0
        color: section.w ? root.paceColor(section.w.heat) : "transparent"
      }
      Rectangle {
        visible: section.w !== null && section.w.elapsed >= 0
        width: Math.max(2, Math.round(Style.space(2)))
        height: bigTrack.height * 2.2
        radius: width / 2
        anchors.verticalCenter: bigTrack.verticalCenter
        x: section.w ? (LayoutMirroring.enabled ? section.w.elapsed : 1 - section.w.elapsed) * (bigTrack.width - width) : 0
        color: root.cardText
      }
    }

    // The tick's name, under it, kept inside the card at either end.
    Item {
      visible: section.w !== null && section.w.elapsed >= 0
      width: section.width
      height: visible ? onPaceLabel.implicitHeight : 0
      PlainText {
        id: onPaceLabel
        readonly property real at: section.w ? (LayoutMirroring.enabled ? section.w.elapsed : 1 - section.w.elapsed) * parent.width : 0
        x: Math.max(0, Math.min(parent.width - width, at - width / 2))
        color: root.cardDim
        font.pixelSize: Style.font.caption
        text: strings.t("card.onPace")
      }
    }

    // Usage per slot or day, against what one slot would use on pace.
    Item {
      id: plotArea
      visible: section.plot !== null
      width: section.width
      height: visible ? Math.round(Style.space(46)) : 0
      readonly property int n: section.plot ? section.plot.buckets.length : 0
      readonly property real gap: n > 20 ? 1 : Math.max(2, Math.round(Style.space(3)))
      readonly property real barWidth: n > 0 ? (width - gap * (n - 1)) / n : 0
      readonly property real ceiling: section.plot ? Math.max(section.plot.max, section.plot.pace * 1.6, 0.0001) : 1

      HoverHandler { id: plotHover }

      Repeater {
        model: section.plot ? section.plot.buckets : []
        Item {
          required property var modelData
          required property int index
          readonly property real total: modelData.used + modelData.estimated
          x: LayoutMirroring.enabled ? plotArea.width - (index + 1) * plotArea.barWidth - index * plotArea.gap : index * (plotArea.barWidth + plotArea.gap)
          width: plotArea.barWidth
          height: plotArea.height
          opacity: section.hotIndex < 0 || section.hotIndex === index ? 1 : 0.45
          Behavior on opacity { NumberAnimation { duration: Style.duration(100); easing.type: Easing.OutCubic } }

          // A bucket still to come is a stub on the baseline.
          Rectangle {
            visible: modelData.future || total <= 0
            anchors.bottom: parent.bottom
            width: parent.width
            height: Math.max(1, Math.round(Style.space(2)))
            radius: Math.min(width, height) / 2
            color: root.cardTrack
          }
          // Estimated (before OmAIbar was watching) under what it saw.
          Rectangle {
            visible: !modelData.future && modelData.estimated > 0
            anchors.bottom: parent.bottom
            width: parent.width
            height: Math.max(1, plotArea.height * modelData.estimated / plotArea.ceiling)
            radius: Math.min(width / 2, Style.space(2))
            color: root.paceColor(Math.max(0, Math.min(1, total / modelData.pace - 0.5)))
            opacity: 0.38
          }
          Rectangle {
            visible: !modelData.future && modelData.used > 0
            anchors.bottom: parent.bottom
            anchors.bottomMargin: plotArea.height * modelData.estimated / plotArea.ceiling
            width: parent.width
            height: Math.max(1, plotArea.height * modelData.used / plotArea.ceiling)
            radius: Math.min(width / 2, Style.space(2))
            color: root.paceColor(Math.max(0, Math.min(1, total / modelData.pace - 0.5)))
          }
        }
      }

      // The on-pace rate, dashed.
      Row {
        id: paceLine
        y: section.plot ? Math.round(plotArea.height - plotArea.height * section.plot.pace / plotArea.ceiling) : 0
        spacing: Math.max(2, Math.round(Style.space(3)))
        Repeater {
          model: Math.max(0, Math.ceil(plotArea.width / (Math.max(3, Math.round(Style.space(4))) + paceLine.spacing)))
          Rectangle {
            width: Math.max(3, Math.round(Style.space(4)))
            height: 1
            color: root.cardDim
          }
        }
      }
    }

    // Axis: days under a week's bars; start and end for slots and months.
    Item {
      visible: section.plot !== null
      width: section.width
      height: visible ? axisStart.implicitHeight : 0
      readonly property bool perDay: section.plot !== null && section.plot.daily && section.plot.buckets.length <= 8
      readonly property bool reading: section.hint !== ""
      // The readout takes the axis's place while the pointer is on something.
      PlainText {
        visible: parent.reading
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        font.pixelSize: Style.font.caption
        text: section.hint
      }
      PlainText {
        id: axisStart
        visible: !parent.perDay && !parent.reading
        anchors.left: parent.left
        color: root.cardDim
        font.pixelSize: Style.font.caption
        text: !section.plot ? "" : section.plot.daily ? root.dateLabel(section.plot.start) : root.timeLabel(section.plot.start)
      }
      PlainText {
        visible: !parent.perDay && !parent.reading
        anchors.right: parent.right
        color: root.cardDim
        font.pixelSize: Style.font.caption
        text: !section.plot ? "" : section.plot.daily ? root.dateLabel(section.plot.end) : root.timeLabel(section.plot.end)
      }
      Repeater {
        model: parent.perDay ? section.plot.buckets : []
        PlainText {
          required property var modelData
          required property int index
          visible: !parent.reading
          x: (LayoutMirroring.enabled ? plotArea.width - (index + 1) * plotArea.barWidth - index * plotArea.gap : index * (plotArea.barWidth + plotArea.gap)) + (plotArea.barWidth - width) / 2
          color: modelData.current ? root.cardText : root.cardDim
          font.bold: modelData.current
          font.pixelSize: Style.font.caption
          text: root.dayLabel(modelData.start)
        }
      }
    }

    // Where this pace ends up.
    PlainText {
      width: section.width
      wrapMode: Text.WordWrap
      elide: Text.ElideNone
      font.pixelSize: Style.font.bodySmall
      readonly property bool short: section.w !== null && section.w.runsOutMs > 0
      color: short ? root.paceColor(1) : root.cardDim
      text: !section.w ? ""
        : short ? strings.t("card.runsOut").arg(root.duration(section.w.runsOutMs)).arg(root.duration(section.w.shortByMs))
        : section.w.used >= 0.995 ? strings.t("card.empty")
        : section.w.used > 0 && section.w.projected >= 0 ? strings.t("card.lastsUsing").arg(Commons.I18n.formatNumber(Math.max(1, Math.round(section.w.projected * 100))))
        : strings.t(Pace.paceKey(section.w.ratio))
    }
  }

  PopupCard {
    id: card
    anchorItem: root
    bar: root.bar
    owner: root
    // Pinned, a click anywhere else closes it, as the shell's other cards do.
    triggerMode: root.pinned ? "click" : "hover"
    open: root.showing && (root.pinned || root.hoverWanted)
    contentWidth: card.fittedContentWidth(Style.space(300))
    contentHeight: card.fittedContentHeight(cardColumn.implicitHeight)

    Column {
      id: cardColumn
      width: parent.width
      spacing: Style.space(14)

      // The agent, and how fresh its numbers are.
      Item {
        width: cardColumn.width
        height: Math.max(cardName.implicitHeight, Style.bar.iconSize)
        Item {
          id: cardMark
          readonly property bool shown: root.showMark && cardMarkImage.status === Image.Ready
          visible: shown
          width: shown ? Style.bar.iconSize : 0
          height: Style.bar.iconSize
          anchors.verticalCenter: parent.verticalCenter
          // Its own copy: the card is another window, and a texture doesn't
          // cross windows.
          Image {
            id: cardMarkImage
            anchors.fill: parent
            visible: false
            source: root.markSource(root.selectedId)
            sourceSize: Qt.size(Math.round(Style.bar.iconSize * Screen.devicePixelRatio), Math.round(Style.bar.iconSize * Screen.devicePixelRatio))
            fillMode: Image.PreserveAspectFit
            smooth: true
            layer.enabled: true
          }
          Rectangle {
            anchors.fill: parent
            color: root.cardText
            layer.enabled: true
            layer.effect: MultiEffect {
              maskEnabled: true
              maskSource: cardMarkImage
              maskThresholdMin: 0.5
              maskSpreadAtMin: 1.0
            }
          }
        }
        PlainText {
          id: cardName
          anchors.left: cardMark.right
          anchors.leftMargin: cardMark.shown ? Style.space(8) : 0
          anchors.verticalCenter: parent.verticalCenter
          width: Math.min(implicitWidth, parent.width - cardMark.width - cardFresh.implicitWidth - Style.space(16))
          font.pixelSize: Style.font.subtitle
          font.bold: true
          text: !root.view ? "" : root.view.tier !== "" ? strings.t("tooltip.heading").arg(root.view.name).arg(root.view.tier) : root.view.name
        }
        PlainText {
          id: cardFresh
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          color: root.cardDim
          font.pixelSize: Style.font.caption
          readonly property real fetched: root.currentRecord ? Number(root.currentRecord.limitsFetchedAt || 0) : 0
          text: root.view && root.view.stale ? strings.t("tooltip.stale")
            : fetched > 0 ? strings.t("card.updated").arg(root.duration(root.nowMs - fetched)) : ""
        }
      }

      WindowSection {
        width: cardColumn.width
        w: root.view !== null ? root.view.total : null
        plot: root.totalPlot
      }
      WindowSection {
        visible: root.hasSession
        width: cardColumn.width
        w: root.hasSession ? root.view.session : null
        plot: root.sessionPlot
      }
      // Model pools (Cursor's Auto and selected models), each drawn out too.
      Repeater {
        model: root.view !== null ? root.view.pools : []
        WindowSection {
          required property var modelData
          width: cardColumn.width
          w: modelData
          plot: Pace.chart(modelData, root.historyFor(modelData), root.nowMs, root.currentRecord ? root.currentRecord.recentDays : null)
        }
      }

      // Which agents the bar shows.
      Item {
        width: cardColumn.width
        height: displayChips.implicitHeight
        PlainText {
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          width: Math.min(implicitWidth, parent.width - displayChips.implicitWidth - Style.space(8))
          color: root.cardDim
          font.pixelSize: Style.font.bodySmall
          text: strings.t("card.show")
        }
        ButtonGroup {
          id: displayChips
          anchors.right: parent.right
          focusable: false
          spacing: Style.space(4)
          fontSize: Style.font.bodySmall
          foreground: root.cardText
          background: Commons.Color.popups.background
          options: [
            { value: "recent", label: strings.t("display.recent"), tooltip: strings.t("display.recentHint") },
            { value: "last", label: strings.t("display.last"), tooltip: strings.t("display.lastHint") },
            { value: "all", label: strings.t("display.all"), tooltip: strings.t("display.allHint") }
          ]
          value: root.displayMode
          onChanged: function(v) { root.setDisplay(v) }
        }
      }

    }
  }

  // ------------------------------------------------------------- theme

  // The shell rereads the theme when it changes and its colors move with it;
  // follow them and reread the palette's red, yellow and green.
  FileView {
    id: themeColors
    path: Commons.Color.currentThemePath + "/colors.toml"
    printErrors: false
    onLoaded: root.paceAnchors = Pace.anchors(Pace.themeColors(themeColors.text()))
    onLoadFailed: root.paceAnchors = Pace.anchors({})
  }
  Connections {
    target: Commons.Color
    function onForegroundChanged() { themeColors.reload() }
    function onBackgroundChanged() { themeColors.reload() }
    function onAccentChanged() { themeColors.reload() }
    function onUrgentChanged() { themeColors.reload() }
  }
}
