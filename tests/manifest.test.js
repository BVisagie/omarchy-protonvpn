const { describe, it } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"))

describe("plugin manifest", () => {
  it("declares one shared service and the existing bar widget", () => {
    assert.equal(manifest.schemaVersion, 1)
    assert.equal(manifest.id, "io.github.BVisagie.protonvpn")
    assert.equal(manifest.version, require("../Model.js").VERSION)
    assert.deepEqual(manifest.kinds, ["service", "bar-widget"])
    assert.equal(manifest.entryPoints.service, "Service.qml")
    assert.equal(manifest.entryPoints.barWidget, "Panel.qml")
    assert.equal(manifest.barWidget.allowMultiple, false)
  })

  it("publishes bounded polling settings", () => {
    assert.equal(manifest.barWidget.defaults.refreshIntervalSec, 30)
    assert.equal(manifest.barWidget.defaults.linkWatchIntervalSec, 4)
    const watch = manifest.barWidget.schema.find((entry) => entry.key === "linkWatchIntervalSec")
    assert.deepEqual(
      { min: watch.min, max: watch.max, step: watch.step, defaultValue: watch.defaultValue },
      { min: 2, max: 60, step: 1, defaultValue: 4 }
    )
  })

  it("publishes a notification setting that defaults to drops", () => {
    assert.equal(manifest.barWidget.defaults.notifications, "drops")
    const entry = manifest.barWidget.schema.find((item) => item.key === "notifications")
    assert.equal(entry.type, "enum")
    assert.deepEqual(entry.options.map((o) => o.value), ["off", "drops", "all"])
    assert.equal(entry.defaultValue, "drops")
  })

  it("publishes the bar label and remembered recents as opt-ins", () => {
    const label = manifest.barWidget.schema.find((item) => item.key === "barLabel")
    assert.deepEqual(label.options.map((o) => o.value), require("../Model.js").BAR_LABELS)
    assert.equal(manifest.barWidget.defaults.barLabel, "none")
    assert.equal(manifest.barWidget.defaults.rememberRecent, false)
    assert.equal(manifest.barWidget.defaults.connectOnLogin, false)
    assert.equal(manifest.barWidget.defaults.autoConnectWifi, false)
  })

  it("publishes the automatic CLI update check as an opt-in that defaults to off", () => {
    assert.equal(manifest.barWidget.defaults.cliUpdateCheck, "off")
    const entry = manifest.barWidget.schema.find((item) => item.key === "cliUpdateCheck")
    assert.equal(entry.type, "enum")
    assert.deepEqual(entry.options.map((o) => o.value), require("../Model.js").CLI_UPDATE_CHECKS)
    assert.equal(entry.defaultValue, "off")
  })

  it("publishes reconnect on drop as an opt-in boolean", () => {
    assert.equal(manifest.barWidget.defaults.reconnectOnDrop, false)
    const entry = manifest.barWidget.schema.find((item) => item.key === "reconnectOnDrop")
    assert.equal(entry.type, "boolean")
    assert.equal(entry.defaultValue, false)
  })
})
