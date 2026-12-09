const { describe, it } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Model = require("../Model.js")

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8")
}

function probe(overrides) {
  return Object.assign({ exitCode: 1, stdout: "", stderr: "", timedOut: false, cliMissing: false }, overrides)
}

describe("status parsing", () => {
  it("parses disconnected status", () => {
    const parsed = Model.parseStatus(fixture("status-disconnected.txt"))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.state, "disconnected")
    assert.equal(parsed.status.server, "")
  })

  it("parses connected status fields", () => {
    const parsed = Model.parseStatus(fixture("status-connected.txt"))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.state, "connected")
    assert.equal(parsed.status.server, "CH#42")
    assert.equal(parsed.status.location, "Zurich, Switzerland")
    assert.equal(parsed.status.load, 23)
    assert.equal(parsed.status.protocol, "WireGuard")
  })

  it("ignores server-list update prefixes", () => {
    const parsed = Model.parseStatus(fixture("status-connected-prefix.txt"))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.status.server, "NL#14")
    assert.equal(parsed.status.location, "Amsterdam, Netherlands")
  })

  it("keeps commas and spaces inside locations", () => {
    const parsed = Model.parseStatus(fixture("status-connected-comma-location.txt"))
    assert.equal(parsed.status.server, "US#88")
    assert.equal(parsed.status.location, "Washington, D.C., United States")
  })

  it("parses Secure Core via-locations", () => {
    const parsed = Model.parseStatus(fixture("status-connected-securecore.txt"))
    assert.equal(parsed.status.server, "IS-CH#1")
    assert.equal(parsed.status.location, "Reykjavik, via Switzerland")
  })

  it("rejects partial connected output", () => {
    const parsed = Model.parseStatus(fixture("status-partial.txt"))
    assert.equal(parsed.ok, false)
    assert.equal(parsed.kind, "parse")
  })

  it("rejects malformed output instead of assuming disconnected", () => {
    const parsed = Model.parseStatus(fixture("status-malformed.txt"))
    assert.equal(parsed.ok, false)
    const view = Model.classifyProbe(probe({ exitCode: 0, stdout: fixture("status-malformed.txt") }))
    assert.equal(view.state, "error")
    assert.notEqual(view.state, "disconnected")
  })
})

describe("CLI compatibility", () => {
  it("recognizes the 1.1.1 help banner and every command it lists", () => {
    const cli = Model.parseCliHelp(fixture("cli-help-1.1.1.txt"))
    assert.equal(cli.version, "1.1.1")
    assert.equal(cli.support, "tested")
    assert.deepEqual(cli.commands, ["signin", "signout", "info", "connect", "disconnect", "status", "servers", "countries", "cities", "config"])
    assert.equal(Model.compatibilityWarning(cli), "")
  })

  it("reads commands only from the command list, not the usage examples", () => {
    // 1.1.1's help adds examples such as "protonvpn connect --country US".
    const examplesOnly = "Usage: protonvpn\n  Examples:\n    protonvpn connect   # Connect\n    protonvpn config list\n 1.1.1\n"
    assert.deepEqual(Model.parseCliHelp(examplesOnly).commands, [])
  })

  it("asks to update a CLI older than the one the plugin needs", () => {
    const older = Model.parseCliHelp("Proton VPN command-line interface 1.0.5\n  status  Show status\n")
    assert.equal(older.support, "older")
    assert.equal(Model.compatibilityWarning(older), "Proton VPN CLI 1.0.5 is older than 1.1.1, which this plugin needs. Update the system to get it.")
  })

  it("warns without blocking unknown or future versions", () => {
    const future = Model.parseCliHelp("Proton VPN command-line interface 1.1.2\n  status  Show status\n")
    assert.equal(future.support, "newer")
    assert.equal(Model.compatibilityWarning(future), "Proton VPN CLI 1.1.2 is newer than 1.1.1, the version this plugin is tested with.")
    assert.equal(Model.parseCliHelp("Proton VPN command-line interface 1.10.0\n").support, "newer")
    assert.match(Model.compatibilityWarning(Model.parseCliHelp("Usage: protonvpn")), /identify/i)
  })
})

describe("live NetworkManager status", () => {
  it("recognizes only an activated Proton tunnel device", () => {
    const link = Model.parseActiveVpn(fixture("nmcli-active.txt"))
    assert.equal(link.active, true)
    assert.equal(link.server, "NL#742")
    assert.equal(link.device, "proton0")
    assert.equal(link.type, "wireguard")
  })

  it("notices an active Proton Kill Switch without mistaking it for a tunnel", () => {
    const blocked = Model.parseActiveVpn(fixture("nmcli-killswitch-blocking.txt"))
    assert.equal(blocked.active, false)
    assert.equal(blocked.killSwitch, true)
    assert.equal(Model.parseActiveVpn("pvpn-killswitch-perm:dummy:pvpnksintrf1:activated").killSwitch, true)
    // IPv6 leak protection and the transient routed kill switch are not a block.
    assert.equal(Model.parseActiveVpn(fixture("nmcli-inactive.txt")).killSwitch, false)
    assert.equal(Model.parseActiveVpn("pvpn-routed-killswitch:dummy:pvpnrouteintrf0:activated").killSwitch, false)
    assert.equal(Model.parseActiveVpn("pvpn-killswitch:dummy:pvpnksintrf0:activating").killSwitch, false)
    const both = Model.parseActiveVpn(fixture("nmcli-active.txt") + "\npvpn-killswitch:dummy:pvpnksintrf0:activated\n")
    assert.equal(both.active, true)
    assert.equal(both.killSwitch, true)
  })

  it("calls traffic blocked only when the tunnel is down and nmcli was read", () => {
    const link = { known: true, available: true, active: false, killSwitch: true }
    for (const state of ["disconnected", "checking", "stale"]) assert.equal(Model.killSwitchBlocking(link, state), true, state)
    for (const state of ["connected", "connecting", "disconnecting", "signedOut", "guiConflict", "error"]) {
      assert.equal(Model.killSwitchBlocking(link, state), false, state)
    }
    assert.equal(Model.killSwitchBlocking(Object.assign({}, link, { active: true }), "disconnected"), false)
    assert.equal(Model.killSwitchBlocking(Object.assign({}, link, { killSwitch: false }), "disconnected"), false)
    assert.equal(Model.killSwitchBlocking(Object.assign({}, link, { available: false }), "disconnected"), false)
    assert.equal(Model.killSwitchBlocking(Object.assign({}, link, { known: false }), "disconnected"), false)
    const view = { state: "disconnected", blocking: true }
    assert.match(Model.tooltipText(view), /Kill Switch is blocking/)
    assert.match(Model.heroMeta(view), /Kill Switch/)
    assert.equal(Model.iconUrgent("disconnected", true), true)
    assert.equal(Model.iconUrgent("disconnected", false), false)
    assert.equal(Model.iconWarning("disconnected", true), true)
  })

  it("does not trust a misleading connection name or kill-switch device", () => {
    assert.equal(Model.parseActiveVpn(fixture("nmcli-inactive.txt")).active, false)
    assert.equal(Model.parseActiveVpn("ProtonVPN fake:wireguard:wg0:activated").active, false)
    assert.equal(Model.parseActiveVpn("ProtonVPN real:vpn:proton1:deactivated").active, false)
  })

  it("lets a live tunnel claim connected only from states it can explain", () => {
    for (const state of ["checking", "disconnected", "connected", "stale"]) {
      assert.equal(Model.linkMayClaimConnected(state), true, state)
    }
    for (const state of ["guiConflict", "signedOut", "error", "cliMissing", "connecting", "disconnecting", ""]) {
      assert.equal(Model.linkMayClaimConnected(state), false, state)
    }
  })

  it("trusts a tunnel over CLI Disconnected only after a successful nmcli read", () => {
    assert.equal(Model.linkConfirmsTunnel({ known: true, available: true, active: true }), true)
    assert.equal(Model.linkConfirmsTunnel({ known: true, available: false, active: true }), false)
    assert.equal(Model.linkConfirmsTunnel({ known: false, available: true, active: true }), false)
    assert.equal(Model.linkConfirmsTunnel({ known: true, available: true, active: false }), false)
    assert.equal(Model.linkConfirmsTunnel(null), false)
  })

  it("takes fields from the right when a connection name contains a colon", () => {
    const link = Model.parseActiveVpn("ProtonVPN NL\\: special:wireguard:proton2:activated")
    assert.equal(link.active, true)
    assert.equal(link.server, "NL: special")
  })
})

describe("successful connection details", () => {
  it("extracts server, location, and CLI-supplied exit IP", () => {
    const outcome = Model.parseConnectOutcome(fixture("connect-success.txt"))
    assert.deepEqual(outcome, {
      server: "NL#742",
      location: "Amsterdam, Netherlands",
      exitIp: "185.246.211.74",
      portForwarding: ""
    })
  })

  it("reads the CLI's port-forwarding note without asking for the port", () => {
    const outcome = Model.parseConnectOutcome(fixture("connect-port-forwarding.txt"))
    assert.equal(outcome.server, "CH#118")
    assert.equal(outcome.portForwarding, "active")
    assert.match(Model.portForwardingNotice("active"), /natpmpc/)
    const unsupported = Model.parseConnectOutcome("Connected to NL#1 in Amsterdam, Netherlands.\n\nNote: Port forwarding is enabled but this server does not support it.\n")
    assert.equal(unsupported.portForwarding, "unsupported")
    assert.match(Model.portForwardingNotice("unsupported"), /P2P/)
    assert.equal(Model.portForwardingNotice(""), "")
  })

  it("keeps three deduplicated session-only recent targets", () => {
    const first = Model.recentTarget({ mode: "city", country: "NL", city: "Amsterdam" }, Model.parseConnectOutcome(fixture("connect-success.txt")))
    let recents = Model.recordRecentTarget([], first)
    recents = Model.recordRecentTarget(recents, Model.recentTarget({ mode: "p2p", country: "CH" }))
    recents = Model.recordRecentTarget(recents, Model.recentTarget({ mode: "fastest" }))
    recents = Model.recordRecentTarget(recents, first)
    assert.equal(recents.length, 3)
    assert.equal(recents[0].label, "Amsterdam")
    assert.equal(recents[0].detail, "NL#742 · Amsterdam, Netherlands")
    assert.equal(recents.filter((item) => item.mode === "city").length, 1)
  })
})

describe("probe classification", () => {
  const connected = Model.classifyProbe(probe({ exitCode: 0, stdout: fixture("status-connected.txt") }))

  it("reports CLI missing first", () => {
    const view = Model.classifyProbe(probe({ cliMissing: true, stdout: fixture("status-disconnected.txt"), exitCode: 0 }))
    assert.equal(view.state, "cliMissing")
  })

  it("detects GUI conflict from official wording", () => {
    const view = Model.classifyProbe(probe({ stderr: fixture("gui-conflict.txt") }))
    assert.equal(view.state, "guiConflict")
    assert.match(Model.tooltipText(view), /desktop app/i)
  })

  it("detects signed-out only from authentication diagnostics", () => {
    const view = Model.classifyProbe(probe({ stderr: fixture("signed-out-connect.txt") }))
    assert.equal(view.state, "signedOut")
    const generic = Model.classifyProbe(probe({ stderr: "Error: boom", exitCode: 1 }))
    assert.notEqual(generic.state, "signedOut")
    assert.notEqual(generic.state, "disconnected")
    assert.equal(generic.state, "error")
  })

  it("does not treat a generic failure as disconnected", () => {
    const view = Model.classifyProbe(probe({ stderr: "Error: something went wrong", exitCode: 1 }))
    assert.equal(view.state, "error")
    assert.notEqual(view.state, "disconnected")
    assert.notEqual(view.state, "signedOut")
  })

  it("marks a transient failure stale and keeps the last status", () => {
    const view = Model.classifyProbe(probe({ stderr: fixture("network-error.txt"), timedOut: false }), connected)
    assert.equal(view.state, "stale")
    assert.equal(view.status.server, "CH#42")
    assert.equal(view.status.location, "Zurich, Switzerland")
    assert.match(view.message, /network/i)
  })

  it("marks a poll timeout stale when a valid status exists", () => {
    const view = Model.classifyProbe(probe({ timedOut: true, stderr: "" }), connected)
    assert.equal(view.state, "stale")
    assert.equal(view.status.server, "CH#42")
  })

  it("marks a parse failure stale when a valid status exists", () => {
    const view = Model.classifyProbe(probe({ exitCode: 0, stdout: fixture("status-partial.txt") }), connected)
    assert.equal(view.state, "stale")
    assert.equal(view.status.server, "CH#42")
    assert.notEqual(view.state, "disconnected")
  })

  it("trusts complete status output when the CLI segfaults on exit", () => {
    const view = Model.classifyProbe(probe({ exitCode: 139, stdout: fixture("status-connected.txt") }))
    assert.equal(view.state, "connected")
    assert.equal(view.stale, false)
    assert.equal(view.status.server, "CH#42")
  })

  it("keeps a crash with unparseable output stale", () => {
    const view = Model.classifyProbe(probe({ exitCode: 139, stdout: fixture("status-partial.txt") }), connected)
    assert.equal(view.state, "stale")
    assert.equal(view.status.server, "CH#42")
  })

  it("does not trust a crash that still reports sign-in or GUI errors", () => {
    const view = Model.classifyProbe(probe({ exitCode: 139, stdout: fixture("status-connected.txt"), stderr: fixture("gui-conflict.txt") }))
    assert.equal(view.state, "guiConflict")
  })

  it("only treats SIGSEGV after output as a readable crash", () => {
    assert.equal(Model.readSucceeded({ exitCode: 0 }), true)
    assert.equal(Model.readSucceeded({ exitCode: 139 }), true)
    assert.equal(Model.readSucceeded({ exitCode: 139, timedOut: true }), false)
    assert.equal(Model.readSucceeded({ exitCode: 139, stderr: "omarchy-protonvpn: command timed out\n" }), false)
    assert.equal(Model.readSucceeded({ exitCode: 1 }), false)
    assert.equal(Model.readSucceeded({ exitCode: 134 }), false)
  })

  it("requires every known setting before trusting crashed config output", () => {
    assert.equal(Model.configListComplete(Model.parseConfigList(fixture("config-list.txt"))), true)
    assert.equal(Model.configListComplete(Model.parseConfigList(fixture("config-list-free.txt"))), true)
    const truncated = fixture("config-list.txt").split("\n").slice(0, 6).join("\n")
    const parsed = Model.parseConfigList(truncated)
    assert.equal(parsed.ok, true)
    assert.equal(Model.configListComplete(parsed), false)
  })

  it("never treats a crashed write as successful", () => {
    const result = Model.classifyCommandResult({ exitCode: 139, stdout: fixture("connect-success.txt"), stderr: "" })
    assert.equal(result.ok, false)
  })

  it("uses empty successful output as a compatibility error", () => {
    const view = Model.classifyProbe(probe({ exitCode: 0, stdout: "" }))
    assert.equal(view.state, "error")
    assert.notEqual(view.state, "disconnected")
  })

  it("keeps a generic probe failure as stale when a prior status exists", () => {
    const view = Model.classifyProbe(probe({ stderr: "Error: boom", exitCode: 1 }), connected)
    assert.equal(view.state, "stale")
    assert.equal(view.status.server, "CH#42")
    assert.equal(view.connectedSnapshot, true)
    assert.equal(Model.canWrite(view.state), false)
  })

  it("classifies keyring failures without treating them as signed out", () => {
    const view = Model.classifyProbe(probe({ stderr: fixture("keyring-error.txt") }))
    assert.equal(view.state, "error")
    assert.equal(view.kind, "keyring")
    assert.notEqual(view.state, "signedOut")
    assert.match(view.message, /keyring/i)
  })

  it("classifies Proton connection timeouts separately from plugin watchdog timeouts", () => {
    const result = Model.classifyCommandResult(probe({ stderr: fixture("connect-timeout.txt") }))
    assert.equal(result.ok, false)
    assert.equal(result.kind, "connectionTimeout")
    assert.notEqual(result.stateHint, "signedOut")
    assert.match(result.message, /handshake/i)
  })

  it("classifies daemon failures separately from authentication", () => {
    const view = Model.classifyProbe(probe({ stderr: fixture("daemon-error.txt") }))
    assert.equal(view.kind, "daemon")
    assert.notEqual(view.state, "signedOut")
  })
})

describe("safety gate", () => {
  it("allows toggle only while connected or disconnected", () => {
    assert.equal(Model.canToggleConnection("connected"), true)
    assert.equal(Model.canToggleConnection("disconnected"), true)
    ;["checking", "cliMissing", "guiConflict", "signedOut", "connecting", "disconnecting", "error", "stale"].forEach((state) => {
      assert.equal(Model.canToggleConnection(state), false, state)
      assert.equal(Model.canWrite(state), false, state)
    })
  })

  it("blocks kill-switch changes when a stale snapshot is still connected", () => {
    const prior = Model.classifyProbe(probe({ exitCode: 0, stdout: fixture("status-connected.txt") }))
    const stale = Model.classifyProbe(probe({ stderr: fixture("network-error.txt") }), prior)
    assert.equal(stale.state, "stale")
    assert.equal(Model.isVpnActive(stale), true)
    const blocked = Model.buildConfigSetCommand("kill-switch", "standard", { connected: Model.isVpnActive(stale) })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.kind, "prerequisite")
    assert.match(Model.writeBlockedReason("stale"), /outdated/i)
  })
})

describe("location tables", () => {
  it("parses country names that contain spaces", () => {
    const parsed = Model.parseCountries(fixture("countries-list.txt"))
    assert.equal(parsed.ok, true)
    const bosnia = parsed.countries.find((c) => c.code === "BA")
    assert.equal(bosnia.name, "Bosnia and Herzegovina")
    assert.equal(parsed.countries.find((c) => c.code === "US").name, "United States")
  })

  it("parses city names and feature lists", () => {
    const parsed = Model.parseCities(fixture("cities-us.txt"))
    assert.equal(parsed.ok, true)
    const ny = parsed.cities.find((c) => c.name === "New York")
    const slc = parsed.cities.find((c) => c.name === "Salt Lake City")
    const atl = parsed.cities.find((c) => c.name === "Atlanta")
    assert.ok(ny)
    assert.ok(slc)
    assert.equal(atl.features, "P2P, Tor")
  })

  it("treats country-list authentication as signed out, not empty", () => {
    const result = Model.classifyCommandResult(probe({ stderr: fixture("signed-out-countries.txt") }))
    assert.equal(result.stateHint, "signedOut")
    assert.notEqual(result.kind, "empty")
  })

  it("parses an empty country table without inventing rows", () => {
    const parsed = Model.parseCountries(fixture("countries-empty.txt"))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.countries.length, 0)
  })
})

describe("configuration parsing", () => {
  it("parses every setting", () => {
    const parsed = Model.parseConfigList(fixture("config-list.txt"))
    assert.equal(parsed.ok, true)
    Model.CONFIG_SETTINGS.forEach((setting) => {
      assert.equal(parsed.settings[setting.key] !== undefined, true, setting.key)
    })
    assert.equal(parsed.settings.netshield, "malware-only")
    assert.equal(parsed.settings["kill-switch"], "off")
    assert.equal(parsed.settings["vpn-accelerator"], "on")
  })

  it("records paid-plan placeholders without hiding the setting", () => {
    const parsed = Model.parseConfigList(fixture("config-list-free.txt"))
    assert.equal(parsed.upgrade.netshield, true)
    assert.equal(parsed.upgrade["kill-switch"], false)
    assert.equal(parsed.settings.ipv6, "on")
  })

  it("parses custom DNS addresses from the value column", () => {
    const parsed = Model.parseConfigList(fixture("config-list-custom-dns.txt"))
    const dns = Model.parseCustomDnsValue(parsed.settings["custom-dns"])
    assert.equal(dns.enabled, true)
    assert.deepEqual(dns.ips, ["1.1.1.1", "8.8.8.8"])
  })

  it("rejects incompatible configuration tables", () => {
    const parsed = Model.parseConfigList(fixture("config-incompatible.txt"))
    assert.equal(parsed.ok, false)
    assert.match(parsed.message, /incompatible/i)
  })
})

describe("connection commands", () => {
  it("builds argument arrays for every supported mode", () => {
    assert.deepEqual(Model.buildConnectCommand({ mode: "fastest" }).command, ["protonvpn", "connect"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "country", country: "US" }).command, ["protonvpn", "connect", "--country", "US"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "city", country: "US", city: "New York" }).command, ["protonvpn", "connect", "--country", "US", "--city", "New York"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "server", serverId: "IT#23" }).command, ["protonvpn", "connect", "IT#23"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "p2p", country: "IT" }).command, ["protonvpn", "connect", "--country", "IT", "--p2p"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "securecore" }).command, ["protonvpn", "connect", "--securecore"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "tor" }).command, ["protonvpn", "connect", "--tor"])
    assert.deepEqual(Model.buildConnectCommand({ mode: "random" }).command, ["protonvpn", "connect", "--random"])
  })

  it("rejects invalid combinations and server IDs", () => {
    assert.equal(Model.buildConnectCommand({ mode: "country" }).ok, false)
    assert.equal(Model.buildConnectCommand({ mode: "city", country: "US" }).ok, false)
    assert.equal(Model.buildConnectCommand({ mode: "server", serverId: "nope" }).ok, false)
    assert.equal(Model.buildConnectCommand({ mode: "server", serverId: "IT#23", country: "IT" }).ok, false)
  })

  it("cascade-resets connect draft fields when the mode changes", () => {
    const filled = { country: "US", city: "New York", serverId: "IT#23" }
    assert.deepEqual(Model.connectDraftForModeChange("city", "fastest", filled), { country: "", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("fastest", "city", filled), { country: "", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("country", "city", filled), { country: "US", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("city", "country", filled), { country: "US", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("city", "p2p", filled), { country: "US", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("p2p", "securecore", filled), { country: "US", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("city", "server", filled), { country: "", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("server", "fastest", filled), { country: "", city: "", serverId: "" })
    assert.deepEqual(Model.connectDraftForModeChange("server", "server", filled), { country: "", city: "", serverId: "IT#23" })
  })

  it("clears city when the country draft changes", () => {
    assert.deepEqual(
      Model.connectDraftForCountryChange({ country: "DE", city: "Berlin", serverId: "IT#23" }),
      { country: "DE", city: "", serverId: "IT#23" }
    )
  })

  it("labels empty connect dropdowns by required versus optional country", () => {
    assert.equal(Model.connectFieldTriggerLabel("country", { mode: "city" }), "Choose a country")
    assert.equal(Model.connectFieldTriggerLabel("country", { mode: "country" }), "Choose a country")
    assert.equal(Model.connectFieldTriggerLabel("country", { mode: "p2p" }), "Any country")
    assert.equal(Model.connectFieldTriggerLabel("country", { mode: "securecore" }), "Any country")
    assert.equal(Model.connectFieldTriggerLabel("country", { mode: "tor" }), "Any country")
    assert.equal(Model.connectFieldTriggerLabel("city", { mode: "city", country: "" }), "Choose a country first")
    assert.equal(Model.connectFieldTriggerLabel("city", { mode: "city", country: "US" }), "Choose a city")
    assert.equal(Model.connectFieldTriggerLabel("server", { mode: "server" }), "")
  })
})

describe("config writes", () => {
  it("builds argument arrays for every current setting", () => {
    assert.deepEqual(Model.buildConfigSetCommand("netshield", "malware-ads-trackers").command, ["protonvpn", "config", "set", "netshield", "malware-ads-trackers"])
    assert.deepEqual(Model.buildConfigSetCommand("kill-switch", "standard").command, ["protonvpn", "config", "set", "kill-switch", "standard"])
    assert.deepEqual(Model.buildConfigSetCommand("port-forwarding", "on").command, ["protonvpn", "config", "set", "port-forwarding", "on"])
    assert.deepEqual(Model.buildConfigSetCommand("vpn-accelerator", "off").command, ["protonvpn", "config", "set", "vpn-accelerator", "off"])
    assert.deepEqual(Model.buildConfigSetCommand("moderate-nat", "on").command, ["protonvpn", "config", "set", "moderate-nat", "on"])
    assert.deepEqual(Model.buildConfigSetCommand("ipv6", "off").command, ["protonvpn", "config", "set", "ipv6", "off"])
    assert.deepEqual(Model.buildConfigSetCommand("anonymous-crash-reports", "off").command, ["protonvpn", "config", "set", "anonymous-crash-reports", "off"])
  })

  it("passes custom DNS as one --dns argument after local validation", () => {
    const enabled = Model.buildConfigSetCommand("custom-dns", "on", { dns: "1.1.1.1, 8.8.8.8" })
    assert.deepEqual(enabled.command, ["protonvpn", "config", "set", "custom-dns", "on", "--dns", "1.1.1.1,8.8.8.8"])
    const disabled = Model.buildConfigSetCommand("custom-dns", "off")
    assert.deepEqual(disabled.command, ["protonvpn", "config", "set", "custom-dns", "off"])
    assert.equal(Model.buildConfigSetCommand("custom-dns", "on", { dns: "not-an-ip" }).ok, false)
    assert.equal(Model.validateDnsList("").ok, false)
    assert.equal(Model.validateDnsList("   ").ok, false)
    assert.equal(Model.validateDnsList("1.1.1.1, 999.1.1.1").ok, false)
    const ipv6 = Model.validateDnsList("2001:4860:4860::8888")
    assert.equal(ipv6.ok, true)
    assert.deepEqual(ipv6.ips, ["2001:4860:4860::8888"])
  })

  it("encodes kill-switch disconnect prerequisite and restart notices", () => {
    const blocked = Model.buildConfigSetCommand("kill-switch", "standard", { connected: true })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.kind, "prerequisite")
    assert.equal(Model.buildConfigSetCommand("ipv6", "on").restart, true)
    assert.equal(Model.restartNotice("custom-dns") !== "", true)
  })
})

describe("command result classification", () => {
  it("keeps paid-plan failures actionable", () => {
    const result = Model.classifyCommandResult(probe({ stderr: fixture("paid-plan-country.txt") }))
    assert.equal(result.ok, false)
    assert.equal(result.kind, "plan")
    assert.match(result.message, /free plan/i)
  })

  it("classifies invalid server and kill-switch errors", () => {
    assert.equal(Model.classifyCommandResult(probe({ stderr: fixture("invalid-server.txt") })).kind, "invalid")
    assert.equal(Model.classifyCommandResult(probe({ stderr: fixture("killswitch-connected.txt") })).kind, "prerequisite")
  })

  it("does not treat cities-list usage errors as signed out", () => {
    const result = Model.classifyCommandResult(probe({ stderr: fixture("cities-invalid-country.txt") }))
    assert.notEqual(result.stateHint, "signedOut")
    assert.equal(result.kind, "invalid")
  })
})

describe("display helpers", () => {
  it("caps diagnostics and keeps tooltips state-specific", () => {
    const long = Model.capOutput("x".repeat(800), 40)
    assert.equal(long.length, 40)
    assert.equal(Model.tooltipText({ state: "disconnected" }), "Proton VPN disconnected.")
    assert.match(Model.tooltipText({ state: "connected", status: { server: "CH#42", location: "Zurich, Switzerland", load: 23, protocol: "WireGuard" } }), /CH#42/)
    assert.equal(Model.copyCommandFor("signedOut"), Model.SIGNIN_COMMAND)
    assert.equal(Model.copyCommandFor("cliMissing"), "")
    assert.equal(Model.clampRefreshIntervalSec(3), 10)
    assert.equal(Model.clampRefreshIntervalSec(9000), 3600)
    assert.equal(Model.clampLinkWatchIntervalSec(1), 2)
    assert.equal(Model.clampLinkWatchIntervalSec(9000), 60)
    assert.equal(Model.CLI_PACKAGE, fixture("cli-version.txt").trim())
    assert.match(Model.degradedRemediation({ state: "error", kind: "keyring" }), /keyring/i)
    assert.match(Model.diagnosticDetail({ detail: "Secret Service not available" }), /Secret Service/)
  })
})

describe("Proton-sourced help copy", () => {
  it("gives every connection mode a help caption, tooltip, and option description", () => {
    Model.CONNECTION_MODES.forEach((mode) => {
      assert.ok(String(mode.help || "").trim() !== "", mode.value)
      assert.ok(String(mode.tooltip || "").trim() !== "", mode.value)
      assert.ok(String(mode.tooltip).length <= Model.TOOLTIP_MAX_LENGTH, mode.value)
      assert.ok(String(mode.description || "").trim() !== "", mode.value)
      assert.equal(Model.modeHelp(mode.value), mode.help)
      assert.equal(Model.modeTooltip(mode.value), mode.tooltip)
      assert.equal(Model.modeSummary(mode.value), "")
    })
  })

  it("gives country, city, and server fields help captions, tooltips, and short hints", () => {
    Model.CONNECT_FIELDS.forEach((field) => {
      assert.ok(String(field.help || "").trim() !== "", field.key)
      assert.ok(String(field.tooltip || "").trim() !== "", field.key)
      assert.ok(String(field.tooltip).length <= Model.TOOLTIP_MAX_LENGTH, field.key)
      assert.ok(String(field.summary || "").trim() !== "", field.key)
      assert.equal(Model.connectFieldHelp(field.key), field.help)
      assert.equal(Model.connectFieldTooltip(field.key), field.tooltip)
      assert.equal(Model.connectFieldSummary(field.key), field.summary)
    })
  })

  it("gives every setting a help caption and a one-line tooltip", () => {
    Model.CONFIG_SETTINGS.forEach((setting) => {
      assert.ok(String(setting.help || "").trim() !== "", setting.key)
      assert.ok(String(setting.tooltip || "").trim() !== "", setting.key)
      assert.ok(String(setting.tooltip).length <= Model.TOOLTIP_MAX_LENGTH, setting.key)
      assert.match(Model.settingCaption(setting.key), /\S/)
      assert.equal(Model.settingTooltip(setting.key), setting.tooltip)
    })
  })

  it("keeps operational summaries off settings that have nothing extra to say", () => {
    assert.equal(Model.settingSummary("kill-switch"), "")
    assert.equal(Model.settingSummary("vpn-accelerator"), "")
    assert.equal(Model.settingSummary("anonymous-crash-reports"), "")
    assert.equal(Model.settingDescription("vpn-accelerator"), "")
    assert.match(Model.settingSummary("netshield"), /Tor/i)
    assert.match(Model.settingSummary("port-forwarding"), /P2P/i)
    assert.match(Model.settingSummary("custom-dns"), /NetShield/i)
    assert.match(Model.settingSummary("moderate-nat"), /strict NAT/i)
    assert.match(Model.settingSummary("ipv6"), /Linux apps turn IPv6 on by default/i)
  })

  it("describes NetShield and Kill Switch values in one unelided line", () => {
    const netshield = Model.settingDef("netshield")
    const killSwitch = Model.settingDef("kill-switch")
    netshield.values.forEach((value) => {
      const description = String(netshield.valueDescriptions[value] || "").trim()
      assert.ok(description !== "", value)
      assert.ok(description.length <= Model.OPTION_DESCRIPTION_MAX_LENGTH, value)
    })
    killSwitch.values.forEach((value) => {
      const description = String(killSwitch.valueDescriptions[value] || "").trim()
      assert.ok(description !== "", value)
      assert.ok(description.length <= Model.OPTION_DESCRIPTION_MAX_LENGTH, value)
    })
  })

  it("keeps Proton default hints only where Proton is explicit", () => {
    assert.match(Model.settingCaption("moderate-nat"), /strict NAT/i)
    assert.match(Model.settingCaption("ipv6"), /Linux apps turn IPv6 on by default/i)
    assert.equal(Model.settingDef("vpn-accelerator").defaultHint, undefined)
    assert.equal(Model.settingDef("netshield").defaultHint, undefined)
    assert.match(Model.settingTooltip("custom-dns"), /new connection/i)
    assert.match(Model.settingTooltip("ipv6"), /new connection/i)
    assert.doesNotMatch(Model.settingDescription("custom-dns"), /help them fix bugs|third-party resolvers/i)
    assert.match(Model.settingDescription("custom-dns"), /NetShield/i)
    assert.match(Model.settingDescription("port-forwarding", { upgrade: true }), /Upgrade to enable/)
  })

  it("title-cases setting names that were sentence-cased", () => {
    assert.equal(Model.settingDef("kill-switch").label, "Kill Switch")
    assert.equal(Model.settingDef("port-forwarding").label, "Port Forwarding")
    assert.equal(Model.settingDef("anonymous-crash-reports").label, "Anonymous Crash Reports")
  })
})

describe("last-updated copy", () => {
  it("keeps the healthy last-updated value as a relative phrase only", () => {
    const now = 1_700_000_000_000
    const justNow = Model.lastUpdatedText({ state: "connected", lastUpdatedMs: now - 1000 }, now)
    assert.equal(justNow, "just now")
    assert.doesNotMatch(justNow, /^Updated /)
    const seconds = Model.lastUpdatedText({ state: "disconnected", lastUpdatedMs: now - 13_000 }, now)
    assert.equal(seconds, "13s ago")
    const stale = Model.lastUpdatedText({ state: "stale", lastUpdatedMs: now - 60_000 }, now)
    assert.equal(stale, "Last successful update 1m ago")
  })
})

describe("switching while connected", () => {
  const fastest = { mode: "fastest", country: "", city: "", serverId: "" }
  const zurich = { mode: "city", country: "CH", city: "Zurich", serverId: "" }

  it("treats choices as the same target when they build the same CLI command", () => {
    assert.equal(Model.connectTargetKey({ mode: "fastest", country: "NL" }), Model.connectTargetKey(fastest))
    assert.notEqual(Model.connectTargetKey(zurich), Model.connectTargetKey(fastest))
    assert.equal(Model.connectTargetKey({ mode: "city", country: "CH", city: "" }), "")
    assert.equal(Model.connectTargetKey(Model.recentTarget(zurich)), Model.connectTargetKey(zurich))
  })

  it("offers a switch only for a changed, valid choice while connected and idle", () => {
    const base = { state: "connected", busy: false, draft: zurich, activeTarget: Model.recentTarget(fastest), draftDirty: true }
    assert.equal(Model.shouldOfferSwitch(base), true)
    // A recreated panel or a RECENT reconnect leaves an untouched draft that
    // differs from the connection; that alone must not offer a switch.
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { draftDirty: false })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { state: "disconnected" })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { state: "stale" })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { busy: true })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { draft: { mode: "city", country: "CH", city: "" } })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { activeTarget: Model.recentTarget(zurich) })), false)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { activeTarget: null, draftDirty: true })), true)
    assert.equal(Model.shouldOfferSwitch(Object.assign({}, base, { activeTarget: null, draftDirty: false })), false)
    assert.equal(Model.shouldOfferSwitch(null), false)
  })

  it("labels the switch like the RECENT buttons", () => {
    assert.equal(Model.switchLabel(zurich), "Switch to Zurich")
    assert.equal(Model.switchLabel(fastest), "Switch to Fastest server")
    assert.equal(Model.switchLabel({ mode: "server", serverId: "IT#23" }), "Switch to IT#23")
  })

  it("shows city loading on the trigger without opening the picker", () => {
    assert.equal(Model.connectFieldTriggerLabel("city", { mode: "city", country: "CH", loading: true }), "Loading cities…")
    assert.equal(Model.connectFieldTriggerLabel("city", { mode: "city", country: "", loading: true }), "Choose a country first")
  })
})

describe("desktop notifications", () => {
  const base = { setting: "drops", openPanels: 0, selfInitiated: false, cycleActive: false, server: "CH#42", location: "Zurich, Switzerland" }

  it("reports an unexpected drop while every panel is closed", () => {
    const note = Model.linkNotification(true, false, base)
    assert.equal(note.summary, "Proton VPN disconnected")
    assert.equal(note.urgency, "critical")
  })

  it("stays quiet for our own disconnects, open panels, the Kill Switch cycle, and off", () => {
    assert.equal(Model.linkNotification(true, false, Object.assign({}, base, { selfInitiated: true })), null)
    assert.equal(Model.linkNotification(true, false, Object.assign({}, base, { openPanels: 1 })), null)
    assert.equal(Model.linkNotification(true, false, Object.assign({}, base, { cycleActive: true })), null)
    assert.equal(Model.linkNotification(true, false, Object.assign({}, base, { setting: "off" })), null)
  })

  it("reports connections only in all mode", () => {
    assert.equal(Model.linkNotification(false, true, base), null)
    const note = Model.linkNotification(false, true, Object.assign({}, base, { setting: "all", selfInitiated: true }))
    assert.equal(note.summary, "Proton VPN connected")
    assert.equal(note.body, "Connected to CH#42 · Zurich, Switzerland.")
    assert.equal(note.glyph, Model.NOTIFICATION_GLYPHS.connected)
  })

  it("says when Kill Switch is holding traffic and when a reconnect is coming", () => {
    const plain = Model.linkNotification(true, false, base)
    assert.equal(plain.body, "You're no longer protected.")
    assert.equal(plain.glyph, Model.NOTIFICATION_GLYPHS.dropped)
    const blocked = Model.linkNotification(true, false, Object.assign({}, base, { killSwitch: true, reconnecting: true }))
    assert.match(blocked.body, /^Kill Switch is blocking internet traffic/)
    assert.match(blocked.body, /Reconnecting automatically\.$/)
    assert.equal(blocked.glyph, Model.NOTIFICATION_GLYPHS.blocked)
    const failed = Model.reconnectFailedNotification({ setting: "drops", openPanels: 0, killSwitch: true })
    assert.equal(failed.urgency, "critical")
    assert.match(failed.body, /Kill Switch is still blocking/)
    assert.equal(Model.reconnectFailedNotification({ setting: "off", openPanels: 0 }), null)
    assert.equal(Model.reconnectFailedNotification({ setting: "drops", openPanels: 1 }), null)
  })

  it("sends through omarchy-notification-send and opens this panel on click", () => {
    const note = Model.linkNotification(false, true, Object.assign({}, base, { setting: "all", server: "-u low", location: "--exec rm" }))
    const command = Model.notificationCommand(note)
    assert.deepEqual(command.slice(0, 7), ["omarchy-notification-send", "--app-name", "Proton VPN", "--urgency", "normal", "--glyph", note.glyph])
    assert.deepEqual(command.slice(-4), ["--exec", "omarchy-shell", Model.PLUGIN_ID, "open"])
    // The helper has no `--`; CLI-supplied names must never lead a positional.
    assert.match(command[7], /^Proton VPN /)
    assert.match(command[8], /^Connected to /)
    assert.deepEqual(Model.notificationCommand(null), [])
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"))
    assert.equal(Model.PLUGIN_ID, manifest.id)
  })

  it("defaults unknown settings to drops", () => {
    assert.equal(Model.normalizeNotificationSetting(undefined), "drops")
    assert.equal(Model.normalizeNotificationSetting("loud"), "drops")
    assert.equal(Model.normalizeNotificationSetting("all"), "all")
  })
})

describe("Kill Switch while connected", () => {
  it("returns to the active target, then the current server, then fastest", () => {
    const target = { mode: "city", country: "CH", city: "Zurich", serverId: "", label: "Zurich" }
    assert.deepEqual(Model.returnTarget(target, { server: "CH#42" }), target)
    assert.deepEqual(Model.returnTarget(null, { server: "CH#42" }), { mode: "server", serverId: "CH#42" })
    assert.deepEqual(Model.returnTarget(null, { server: "" }), { mode: "fastest" })
    assert.deepEqual(Model.returnTarget(null, { server: "bad server; rm" }), { mode: "fastest" })
  })

  it("returns to the fastest server on the free plan, which refuses server IDs", () => {
    assert.deepEqual(Model.returnTarget(null, { server: "NL-FREE#12" }, true), { mode: "fastest" })
    assert.deepEqual(Model.returnTarget({ mode: "fastest" }, { server: "NL-FREE#12" }, true), { mode: "fastest" })
  })

  it("walks disconnect, set, reconnect and ends idle", () => {
    assert.equal(Model.nextKillSwitchCycleStep("disconnecting", "disconnected"), "setting")
    assert.equal(Model.nextKillSwitchCycleStep("setting", "set"), "reconnecting")
    assert.equal(Model.nextKillSwitchCycleStep("reconnecting", "connected"), "idle")
  })

  it("aborts on a failed disconnect but reconnects after a failed setting", () => {
    assert.equal(Model.nextKillSwitchCycleStep("disconnecting", "disconnectFailed"), "idle")
    assert.equal(Model.nextKillSwitchCycleStep("setting", "setFailed"), "reconnecting")
    assert.equal(Model.nextKillSwitchCycleStep("reconnecting", "connectFailed"), "idle")
  })

  it("names the setting and the return target in the confirmation", () => {
    const text = Model.killSwitchConfirmText("off", { mode: "server", serverId: "CH#42" })
    assert.match(text, /Kill Switch to Off/)
    assert.match(text, /CH#42/)
    assert.match(Model.killSwitchConfirmText("standard", { mode: "fastest" }), /fastest server/)
  })

  it("still refuses a one-shot Kill Switch write while connected", () => {
    const blocked = Model.buildConfigSetCommand("kill-switch", "standard", { connected: true })
    assert.equal(blocked.ok, false)
  })
})

describe("free plan", () => {
  it("reads the plan from settings marked Upgrade to enable", () => {
    assert.equal(Model.isFreePlan(Model.parseConfigList(fixture("config-list-free.txt")).upgrade), true)
    assert.equal(Model.isFreePlan(Model.parseConfigList(fixture("config-list.txt")).upgrade), false)
    assert.equal(Model.isFreePlan(null), false)
  })

  it("marks paid-only modes and explains them before running the CLI", () => {
    assert.equal(Model.modeAvailable("fastest", true), true)
    for (const mode of Model.CONNECTION_MODES.map((def) => def.value).filter((value) => value !== "fastest")) {
      assert.equal(Model.modeAvailable(mode, true), false, mode)
      assert.equal(Model.modeAvailable(mode, false), true, mode)
      assert.match(Model.planBlockedReason(mode, true), /paid Proton VPN plan/, mode)
    }
    assert.equal(Model.planBlockedReason("country", false), "")
    assert.equal(Model.planBlockedReason(undefined, true), "")
    const free = Model.modeOptions(true)
    assert.equal(free.length, Model.CONNECTION_MODES.length)
    assert.equal(free.find((option) => option.value === "country").description, "Needs a paid plan")
    assert.equal(free.find((option) => option.value === "fastest").description, Model.modeDef("fastest").description)
    assert.deepEqual(Model.modeOptions(false), Model.CONNECTION_MODES.map((def) => ({ value: def.value, label: def.label, description: def.description })))
  })

  it("words tables and messages through the catalog when one is given", () => {
    const loc = { tr: (key, english) => "[" + key + "]", num: (value) => "n" + value }
    assert.equal(Model.modeLabel("country", loc), "[mode.country.label]")
    assert.equal(Model.settingLabel("kill-switch", loc), "[setting.kill-switch.label]")
    assert.equal(Model.settingShortLabel("anonymous-crash-reports", loc), "[setting.anonymous-crash-reports.shortLabel]")
    assert.equal(Model.settingShortLabel("anonymous-crash-reports"), "Crash Reports")
    assert.equal(Model.settingShortLabel("kill-switch"), "Kill Switch")
    assert.equal(Model.configValueLabel("netshield", "malware-only", loc), "[setting.netshield.value.malware-only]")
    assert.equal(Model.settingChoiceOptions("kill-switch", loc)[1].description, "[setting.kill-switch.valueDescription.standard]")
    assert.equal(Model.displayLoad(23.4, loc), "n23%")
    assert.equal(Model.relativeTime(1000, 61000, loc), "[age.minutes]")
    assert.equal(Model.fill("%1 of %2", "a", "b"), "a of b")
    assert.equal(Model.formatBytes(1500), "1.5 KB")
    assert.equal(Model.formatBytes(1500, { num: (value, places) => value.toFixed(places).replace(".", ",") }), "1,5 KB")
  })
})

describe("quick connect", () => {
  const countries = [{ code: "CH", name: "Switzerland" }, { code: "NL", name: "Netherlands" }]
  const zurich = { mode: "city", country: "CH", city: "Zurich", serverId: "" }
  const nl = { mode: "country", country: "NL", city: "", serverId: "" }

  it("reads saved targets back as untrusted", () => {
    assert.deepEqual(Model.normalizeTargets([zurich, zurich, nl, { mode: "country" }, { mode: "evil" },
      { mode: "server", serverId: "rm -rf" }, { mode: "country", country: 7 }, "x", null, { mode: "country", country: "x".repeat(65) }], 8), [zurich, nl])
    assert.deepEqual(Model.normalizeTargets("nope", 8), [])
    assert.deepEqual(Model.normalizeTargets([nl, zurich], 1), [nl])
    assert.deepEqual(Model.cleanTarget({ mode: "fastest", label: "<b>x</b>", extra: 1 }), { mode: "fastest", country: "", city: "", serverId: "" })
  })

  it("stars and unstars a target", () => {
    const one = Model.toggleFavorite([], Object.assign({ label: "Zurich" }, zurich))
    assert.deepEqual(one, [zurich])
    assert.equal(Model.isFavorite(one, zurich), true)
    assert.deepEqual(Model.toggleFavorite(one, zurich), [])
    const full = Array.from({ length: 8 }, (_, i) => ({ mode: "server", serverId: "CH#" + (i + 1) }))
    assert.equal(Model.toggleFavorite(full, nl).length, 8)
  })

  it("names targets in full", () => {
    assert.equal(Model.targetName(zurich, countries), "Zurich · Switzerland")
    assert.equal(Model.targetName(nl, countries), "Netherlands")
    assert.equal(Model.targetName(nl, []), "NL")
    assert.equal(Model.targetName({ mode: "p2p", country: "NL" }, countries), "P2P · Netherlands")
    assert.equal(Model.targetName({ mode: "server", serverId: "CH#242" }, countries), "CH#242")
    assert.equal(Model.targetName({ mode: "fastest" }, countries), "Fastest server")
  })

  it("lists favorites, then the current connection, then other recents", () => {
    const rows = Model.quickConnectRows([zurich], [nl, zurich, { mode: "fastest" }], nl)
    assert.deepEqual(rows.map((r) => [Model.targetName(r.target, countries), r.favorite, r.active]), [
      ["Netherlands", false, true],
      ["Zurich · Switzerland", true, false],
      ["Fastest server", false, false]
    ])
    assert.deepEqual(Model.quickConnectRows([nl], [], nl).map((r) => [r.favorite, r.active]), [[true, true]])
  })
})

describe("protocol names", () => {
  it("names the CLI's lowercase protocols properly", () => {
    assert.deepEqual(["wireguard", "openvpn-udp", "OpenVPN-TCP", "WireGuard", "something-new", ""].map(Model.protocolName),
      ["WireGuard", "OpenVPN UDP", "OpenVPN TCP", "WireGuard", "something-new", ""])
    assert.equal(Model.heroDetail({ state: "connected", status: { protocol: "wireguard" } }), "WireGuard")
  })

  it("names the protun protocols as Proton's apps do", () => {
    assert.deepEqual(["protun-udp", "protun-tcp", "protun-tls", "protun-smart", "protun-next"].map(Model.protocolName),
      ["WireGuard UDP", "WireGuard TCP", "Stealth", "Smart", "protun-next"])
  })
})

// Captured from proton-vpn-cli 1.1.1 on Omarchy 4.6, connected to a paid
// account's fastest server; the Wi-Fi name and exit IP are replaced.
describe("Proton VPN CLI 1.1.1 captures", () => {
  it("reads a connection, its status, and its lowercase protocol", () => {
    const outcome = Model.parseConnectOutcome(fixture("connect-success-1.1.1.txt"))
    assert.deepEqual(outcome, { server: "NL#86", location: "Amsterdam, Netherlands", exitIp: "203.0.113.86", portForwarding: "" })
    const view = Model.classifyProbe(probe({ exitCode: 0, stdout: fixture("status-connected-1.1.1.txt") }))
    assert.equal(view.state, "connected")
    assert.deepEqual([view.status.server, view.status.location, view.status.load, view.status.protocol],
      ["NL#86", "Amsterdam, Netherlands", 55, "wireguard"])
    assert.equal(Model.heroDetail({ state: "connected", status: view.status }), "WireGuard")
  })

  it("finds the WireGuard tunnel among NetworkManager's connections, loopback included", () => {
    const link = Model.parseActiveVpn(fixture("nmcli-active-1.1.1.txt"))
    assert.deepEqual([link.active, link.server, link.device, link.type, link.killSwitch], [true, "NL#86", "proton0", "wireguard", false])
    assert.equal(link.sinceMs, 1796759323000)
  })

  it("names a VPN plugin tunnel by its Proton connection, not the device's", () => {
    // Synthetic: a protun connection is a vpn connection on the physical
    // device plus a tun connection on proton0, as NetworkManager lists any
    // VPN plugin connection.
    const link = Model.parseActiveVpn(fixture("nmcli-active-protun.txt"))
    assert.deepEqual([link.active, link.name, link.server, link.device, link.type], [true, "ProtonVPN NL#86", "NL#86", "proton0", "tun"])
    assert.equal(link.sinceMs, 1796759323000)
  })

  it("follows a VPN plugin tunnel while only one of its two connections is listed", () => {
    const rows = fixture("nmcli-active-protun.txt").split("\n")
    const without = (pattern) => rows.filter((row) => !pattern.test(row)).join("\n")
    // The tun connection alone names no server, so a drop or connect in
    // flight is never taken for a switch to a server called "proton0".
    const tunOnly = Model.parseActiveVpn(without(/^ProtonVPN /))
    assert.deepEqual([tunOnly.active, tunOnly.server, tunOnly.device], [true, "", "proton0"])
    // The vpn connection alone is up on a device not known yet: no traffic
    // counters or tunnel check, and no false Kill Switch block.
    const vpnOnly = Model.parseActiveVpn(without(/^proton0:/))
    assert.deepEqual([vpnOnly.active, vpnOnly.server, vpnOnly.device, vpnOnly.type, vpnOnly.sinceMs, vpnOnly.killSwitch],
      [true, "NL#86", "", "vpn", 1796759323000, false])
    assert.equal(Model.isTunnelDevice(vpnOnly.device), false)
  })

  it("takes the server only from a vpn connection, and gives it only to a tun one", () => {
    const stale = "ProtonVPN CH#1:wireguard:wg0:activated:100\nproton0:tun:proton0:activated:200"
    assert.deepEqual(Model.parseActiveVpn(stale).server, "")
    const wireguard = fixture("nmcli-active-1.1.1.txt") + "\nProtonVPN CH#1:vpn:wlp0s20f3:activated:100"
    assert.deepEqual(Model.parseActiveVpn(wireguard).server, "NL#86")
  })

  it("finds IPv4, IPv6, and DNS inside the tunnel", () => {
    const run = (name) => ({ exitCode: 0, stdout: fixture(path.join("routing", name)), stderr: "" })
    const verdict = Model.routingVerdict({ ipv4: run("route4-connected-1.1.1.json"), ipv6: run("route6-connected-1.1.1.json"),
      dns: run("resolved-connected-1.1.1.json"), firewall: run("busctl-1.1.1-connected.json") }, "proton0")
    assert.deepEqual(verdict, { ipv4: "ok", ipv6: "ok", dns: "ok", leaks: [] })
  })
})

describe("sign-out", () => {
  it("answers as signed out and blocks writes", () => {
    const view = Model.signedOutView()
    assert.equal(view.state, "signedOut")
    assert.equal(view.signedIn, false)
    assert.equal(Model.canWrite(view.state), false)
  })
})

describe("status pairs", () => {
  it("states Kill Switch, NetShield, and Secure Core as facts", () => {
    const connected = { state: "connected", status: { server: "IS-CH#1" } }
    const flat = (pairs) => pairs.map((p) => p.label + " " + p.value).join(" · ")
    assert.equal(flat(Model.protectionPairs({ "kill-switch": "standard", netshield: "malware-ads-trackers" }, connected)),
      "Kill Switch On · NetShield Malware, ads, and trackers · Secure Core On")
    assert.equal(flat(Model.protectionPairs({ "kill-switch": "off", netshield: "off" }, { state: "connected", status: { server: "NL#1" } })),
      "Kill Switch Off · NetShield Off")
    assert.equal(flat(Model.protectionPairs({ "kill-switch": "off", netshield: "malware-only", "custom-dns": "on [1.1.1.1]" }, null)),
      "Kill Switch Off · NetShield Off (custom DNS)")
    assert.deepEqual(Model.protectionPairs({}, connected), [])
  })

  it("puts traffic in the same pairs once it is known", () => {
    assert.deepEqual(Model.trafficPairs(Model.emptyTraffic()), [])
    assert.deepEqual(Model.trafficPairs({ known: true, rxRate: 1500, txRate: 20, sessionRx: 2000000, sessionTx: 500000 }).map((p) => p.value),
      ["1.5 KB/s", "20 B/s", "2.5 MB"])
  })

  it("labels the CONNECT button with full place names", () => {
    const countries = [{ code: "DO", name: "Dominican Republic" }]
    const city = { mode: "city", country: "DO", city: "Santo Domingo" }
    assert.equal(Model.connectButtonLabel("disconnected", city, countries), "Connect to Santo Domingo · Dominican Republic")
    assert.equal(Model.connectButtonLabel("connected", { mode: "country", country: "DO" }, countries), "Switch to Dominican Republic")
    assert.equal(Model.connectButtonLabel("disconnected", { mode: "fastest" }, []), "Connect to Fastest server")
    assert.equal(Model.connectButtonLabel("disconnected", { mode: "city", country: "DO", city: "" }, countries), "Connect")
    assert.equal(Model.connectButtonLabel("disconnected", { mode: "country", country: "" }, countries), "Connect")
    assert.equal(Model.connectButtonLabel("connected", { mode: "server", serverId: "" }, countries), "Switch")
    assert.equal(Model.targetName({ mode: "city", country: "DO", city: "" }, countries), "Dominican Republic")
  })
})

describe("bar label", () => {
  const view = { state: "connected", status: { server: "IS-CH#1", location: "Reykjavik, via Switzerland" } }
  it("names the connection beside the icon only when asked and connected", () => {
    assert.equal(Model.barLabelText("country", view), "IS")
    assert.equal(Model.barLabelText("server", view), "IS-CH#1")
    assert.equal(Model.barLabelText("city", view), "Reykjavik")
    assert.equal(Model.barLabelText("country", { state: "connected", status: { server: "NL#806" } }), "NL")
    assert.equal(Model.barLabelText("none", view), "")
    assert.equal(Model.barLabelText("bogus", view), "")
    assert.equal(Model.barLabelText("server", { state: "disconnected", status: {} }), "")
    assert.equal(Model.barLabelText("city", { state: "connected", status: { location: "A very long city name indeed" } }).length, 16)
  })
})

describe("IPC", () => {
  it("parses connectTo targets and refuses anything else", () => {
    const t = (spec) => Model.parseTargetSpec(spec)
    assert.deepEqual(t("nl"), { mode: "country", country: "NL", city: "", serverId: "" })
    assert.deepEqual(t("ch#242"), { mode: "server", country: "", city: "", serverId: "CH#242" })
    assert.deepEqual(t("US  New York"), { mode: "city", country: "US", city: "New York", serverId: "" })
    assert.deepEqual(t("p2p NL"), { mode: "p2p", country: "NL", city: "", serverId: "" })
    assert.deepEqual(t("SecureCore"), { mode: "securecore", country: "", city: "", serverId: "" })
    assert.deepEqual(t("fastest"), { mode: "fastest", country: "", city: "", serverId: "" })
    for (const bad of ["", "fastest NL", "p2p Netherlands", "tor NL x", "Netherlands", "CH#", "; rm -rf ~", "x".repeat(90)]) {
      assert.equal(t(bad), null, bad)
    }
  })

  it("prints status as JSON with only what the panel shows", () => {
    const json = JSON.parse(Model.statusJson(
      { state: "connected", status: { server: "NL#806", location: "Amsterdam, Netherlands", load: 38, protocol: "wireguard", exitIp: "" }, blocking: false, stalled: false },
      { sinceMs: Date.UTC(2026, 10, 17, 9, 0), config: { "kill-switch": "standard", netshield: "malware-only" } }))
    assert.deepEqual(json, {
      state: "connected", connected: true, server: "NL#806", location: "Amsterdam, Netherlands", load: 38, protocol: "WireGuard",
      exitIp: "", connectedSince: "2026-11-17T09:00:00.000Z", killSwitch: "standard", netshield: "malware-only",
      killSwitchBlocking: false, stalled: false, routing: null, leaks: [], message: ""
    })
    assert.equal(JSON.parse(Model.statusJson({ state: "disconnected", status: { server: "old" } })).server, "")
    const routing = { ipv4: "ok", ipv6: "leak", dns: "ok", shown: [{ kind: "ipv6", device: "wlan0" }] }
    const leaking = JSON.parse(Model.statusJson({ state: "connected", status: {} }, { routing }))
    assert.deepEqual(leaking.routing, { ipv4: "ok", ipv6: "leak", dns: "ok" })
    assert.deepEqual(leaking.leaks, ["IPv6 traffic leaves through wlan0, outside the tunnel."])
    assert.equal(JSON.parse(Model.statusJson({ state: "disconnected" }, { routing })).routing, null)
  })
})

describe("tunnel routing check", () => {
  const ok = (stdout) => ({ exitCode: 0, stdout, timedOut: false })
  const routing = (name) => ok(fixture(path.join("routing", name)))
  const resolved = (name) => JSON.parse(fixture(path.join("routing", name)))
  const dnsOf = (entries) => Model.dnsVerdict(ok(JSON.stringify(entries)), "proton0")
  const link = (entries, name) => entries.find((e) => e.ifname === name)

  it("finds a healthy WireGuard tunnel healthy, with and without custom DNS", () => {
    for (const dns of ["resolved-connected.json", "resolved-custom-dns.json"]) {
      const verdict = Model.routingVerdict({ ipv4: routing("route4-connected.json"), ipv6: routing("route6-connected.json"), dns: routing(dns) }, "proton0")
      assert.deepEqual(verdict, { ipv4: "ok", ipv6: "ok", dns: "ok", leaks: [] }, dns)
    }
  })

  it("names the device traffic leaves through outside the tunnel", () => {
    const verdict = Model.routingVerdict({ ipv4: routing("route4-disconnected.json"), ipv6: routing("route6-disconnected.json"), dns: routing("resolved-connected.json"), firewall: routing("busctl-killswitch-idle.json") }, "proton0")
    assert.deepEqual(verdict.leaks, [{ kind: "ipv4", device: "enp0s1" }, { kind: "ipv6", device: "enp0s1" }])
    const exitNode = ok('[{"dst":"1.1.1.1","dev":"tailscale0","table":"52","flags":[]}]')
    assert.deepEqual(Model.routeVerdict(exitNode, "proton0"), { status: "leak", device: "tailscale0" })
  })

  it("treats Proton's blocking devices and a missing route as no leak", () => {
    for (const dev of ["pvpnksintrf0", "pvpnksintrf1", "pvpnrouteintrf0", "ipv6leakintrf0", "ipv6leakintrf1"]) {
      assert.equal(Model.routeVerdict(ok(`[{"dst":"2606:4700:4700::1111","dev":"${dev}","metric":95}]`), "proton0").status, "blocked", dev)
    }
    assert.equal(Model.routeVerdict({ exitCode: 2, stdout: "", timedOut: false }, "proton0").status, "none")
    assert.equal(Model.routeVerdict({ exitCode: 1, stdout: "", timedOut: false }, "proton0").status, "unknown")
    assert.equal(Model.routeVerdict({ exitCode: 124, stdout: "", timedOut: true }, "proton0").status, "unknown")
    assert.equal(Model.routeVerdict(ok("not json"), "proton0").status, "unknown")
  })

  it("cannot judge IPv6 while Proton's firewall Kill Switch runs, or when unsure", () => {
    const idle = routing("busctl-killswitch-idle.json")
    const running = ok('[{"name":"me.proton.vpn.kill_switch","pid":4242,"connection":":1.80"}]')
    assert.equal(Model.firewallKillSwitchState(idle), "stopped")
    assert.equal(Model.firewallKillSwitchState(running), "running")
    assert.equal(Model.firewallKillSwitchState(ok("[]")), "unknown")
    assert.equal(Model.firewallKillSwitchState(ok("{}")), "unknown")
    assert.equal(Model.firewallKillSwitchState(ok('"bad"')), "unknown")
    assert.equal(Model.firewallKillSwitchState(ok('{"length":1}')), "unknown")
    assert.equal(Model.firewallKillSwitchState(ok('[1]')), "unknown")
    // Listed without a pid but not just activatable: credentials were withheld.
    assert.equal(Model.firewallKillSwitchState(ok('[{"name":"me.proton.vpn.kill_switch","pid":null,"connection":":1.80"}]')), "unknown")
    // Not installed at all.
    assert.equal(Model.firewallKillSwitchState(ok('[{"name":"org.freedesktop.DBus","pid":1,"connection":"-"}]')), "stopped")
    assert.equal(Model.firewallKillSwitchState({ exitCode: 1, stdout: "", timedOut: false }), "unknown")
    assert.equal(Model.firewallKillSwitchState({ exitCode: 124, stdout: "", timedOut: true }), "unknown")
    const results = { ipv4: routing("route4-connected.json"), ipv6: routing("route6-disconnected.json"), dns: routing("resolved-connected.json") }
    assert.equal(Model.routingVerdict(Object.assign({ firewall: idle }, results), "proton0").ipv6, "leak")
    assert.equal(Model.routingVerdict(Object.assign({ firewall: running }, results), "proton0").ipv6, "unknown")
    assert.equal(Model.routingVerdict(Object.assign({ firewall: { exitCode: 1, stdout: "" } }, results), "proton0").ipv6, "unknown")
    assert.equal(Model.routingVerdict(results, "proton0").ipv6, "unknown")
  })

  it("follows resolved: a tunnel with ~. takes every ordinary lookup", () => {
    const entries = resolved("resolved-connected.json")
    // A LAN link that keeps DefaultRoute gets no ordinary lookups while proton0 has ~.
    Object.assign(link(entries, "enp0s1"), { defaultRoute: true, servers: [{ addressString: "192.168.1.203" }], searchDomains: [{ name: "home", routeOnly: false }], scopes: [{ protocol: "dns" }] })
    assert.equal(dnsOf(entries).status, "ok")
    // Global servers without ~. get none either.
    entries[0].servers = [{ addressString: "9.9.9.9" }]
    assert.equal(dnsOf(entries).status, "ok")
  })

  it("flags a second ~. scope, such as a tailnet taking all DNS", () => {
    const entries = resolved("resolved-connected.json")
    link(entries, "tailscale0").searchDomains.push({ name: ".", routeOnly: true })
    assert.deepEqual(dnsOf(entries), { status: "leak", device: "tailscale0", server: "100.100.100.100", global: false })
  })

  it("without a ~. scope, flags every DefaultRoute link and global server", () => {
    const entries = resolved("resolved-disconnected.json")
    assert.deepEqual(dnsOf(entries), { status: "leak", device: "enp0s1", server: "192.168.1.203", global: false })
    const tunnelOnly = resolved("resolved-connected.json")
    link(tunnelOnly, "proton0").searchDomains = []
    assert.equal(dnsOf(tunnelOnly).status, "ok")
    tunnelOnly[0].servers = [{ addressString: "9.9.9.9" }]
    assert.deepEqual(dnsOf(tunnelOnly), { status: "leak", device: "", server: "9.9.9.9", global: true })
  })

  it("ignores Proton's placeholder DNS and domain-only routes", () => {
    const entries = resolved("resolved-connected.json")
    Object.assign(link(entries, "pvpnksintrf0"), { defaultRoute: true, servers: [{ addressString: "0.0.0.0" }, { addressString: "::1" }], scopes: [{ protocol: "dns" }] })
    assert.equal(dnsOf(entries).status, "ok")
    // The tailnet keeps its own names in every fixture without warning.
    assert.equal(link(entries, "tailscale0").searchDomains.some((d) => d.name === "."), false)
  })

  it("skips links without an active DNS scope", () => {
    const entries = resolved("resolved-connected.json")
    // Kept settings on a link that is down: servers and ~. but no scope.
    Object.assign(link(entries, "wlan0"), { defaultRoute: true, servers: [{ addressString: "192.168.1.1" }], searchDomains: [{ name: ".", routeOnly: true }] })
    assert.equal(dnsOf(entries).status, "ok")
    link(entries, "wlan0").scopes = [{ protocol: "dns" }]
    assert.equal(dnsOf(entries).status, "leak")
  })

  it("follows a global server bound to a link", () => {
    const entries = resolved("resolved-connected.json")
    Object.assign(entries[0], { servers: [{ addressString: "10.2.0.1", ifindex: 6 }], searchDomains: [{ name: ".", routeOnly: true }] })
    assert.equal(dnsOf(entries).status, "ok")
    entries[0].servers = [{ addressString: "192.168.1.1", ifindex: 2 }]
    assert.deepEqual(dnsOf(entries), { status: "leak", device: "enp0s1", server: "192.168.1.1", global: false })
  })

  it("cannot judge DNS when resolved does not see every lookup", () => {
    const entries = resolved("resolved-connected.json")
    entries[0].resolvConfMode = "static"
    assert.equal(dnsOf(entries).status, "ok")
    entries[0].resolvConfMode = "foreign"
    assert.equal(dnsOf(entries).status, "unknown")
    assert.equal(Model.dnsVerdict(ok('{"length":1}'), "proton0").status, "unknown")
    assert.equal(Model.dnsVerdict({ exitCode: 1, stdout: "", timedOut: false }, "proton0").status, "unknown")
    assert.equal(Model.dnsVerdict(ok("[]"), "proton0").status, "unknown")
    const none = resolved("resolved-connected.json")
    delete link(none, "proton0").servers
    assert.equal(dnsOf(none).status, "unknown")
  })

  it("warns only once a second check agrees, and clears at once", () => {
    const leak = { ipv4: "ok", ipv6: "leak", dns: "ok", leaks: [{ kind: "ipv6", device: "wlan0" }] }
    const clean = { ipv4: "ok", ipv6: "ok", dns: "ok", leaks: [] }
    let state = Model.routingHealth(Model.emptyRouting(), leak, 1000)
    assert.deepEqual([state.shown.length, state.pending], [0, true])
    state = Model.routingHealth(state, leak, 1000 + Model.ROUTING_CONFIRM_MS - 1)
    assert.deepEqual([state.shown.length, state.pending], [0, true])
    state = Model.routingHealth(state, leak, 1000 + Model.ROUTING_CONFIRM_MS)
    assert.deepEqual([state.shown, state.pending], [leak.leaks, false])
    state = Model.routingHealth(state, clean, 21000)
    assert.deepEqual([state.shown, state.pending], [[], false])
  })

  it("confirms each leak on its own", () => {
    const v4 = { kind: "ipv4", device: "tailscale0" }
    const dns = { kind: "dns", device: "tailscale0", server: "100.100.100.100" }
    const both = { ipv4: "leak", ipv6: "ok", dns: "leak", leaks: [v4, dns] }
    const onlyV4 = { ipv4: "leak", ipv6: "ok", dns: "ok", leaks: [v4] }
    // A DNS finding that comes and goes neither hides nor delays a steady IPv4 one.
    let state = Model.routingHealth(Model.emptyRouting(), both, 0)
    state = Model.routingHealth(state, onlyV4, 6000)
    assert.deepEqual([state.shown, state.pending], [[v4], false])
    state = Model.routingHealth(state, both, 12000)
    assert.deepEqual([state.shown, state.pending], [[v4], true])
    state = Model.routingHealth(state, both, 17000)
    assert.deepEqual([state.shown, state.pending], [[v4, dns], false])
  })

  it("keeps a confirmed leak through a check that could not read that part", () => {
    const v6 = { kind: "ipv6", device: "wlan0" }
    const leak = { ipv4: "ok", ipv6: "leak", dns: "ok", leaks: [v6] }
    const unread = { ipv4: "ok", ipv6: "unknown", dns: "ok", leaks: [] }
    let state = Model.routingHealth(Model.routingHealth(Model.emptyRouting(), leak, 0), leak, 6000)
    assert.deepEqual(state.shown, [v6])
    state = Model.routingHealth(state, unread, 12000)
    assert.deepEqual([state.shown, state.ipv6], [[v6], "unknown"])
    // So the next reading does not notify again.
    assert.equal(Model.routingNotification(state.shown.length, Model.routingHealth(state, leak, 18000), { setting: "drops", openPanels: 0 }), null)
    // Only a reading of that part clears it.
    state = Model.routingHealth(state, { ipv4: "ok", ipv6: "ok", dns: "unknown", leaks: [] }, 24000)
    assert.deepEqual(state.shown, [])
  })

  it("never confirms a leak on a check that could not read that part", () => {
    const v6 = { kind: "ipv6", device: "wlan0" }
    const leak = { ipv4: "ok", ipv6: "leak", dns: "ok", leaks: [v6] }
    const unread = { ipv4: "ok", ipv6: "unknown", dns: "ok", leaks: [] }
    let state = Model.routingHealth(Model.emptyRouting(), leak, 0)
    state = Model.routingHealth(state, unread, 6000)
    assert.deepEqual([state.shown, state.pending], [[], true])
    assert.equal(Model.routingNotification(0, state, { setting: "drops", openPanels: 0 }), null)
    // The next real reading, still finding it, confirms it from when it was first seen.
    state = Model.routingHealth(state, leak, 12000)
    assert.deepEqual([state.shown, state.pending], [[v6], false])
  })

  it("words each leak and notifies once, only while the panel is closed", () => {
    assert.equal(Model.routingLeakText({ kind: "dns", device: "wlan0", server: "192.168.1.1" }), "DNS goes to 192.168.1.1 on wlan0, outside the tunnel.")
    assert.equal(Model.routingLeakText({ kind: "dnsGlobal", device: "", server: "9.9.9.9" }), "DNS goes to 9.9.9.9, set system-wide, instead of the tunnel's resolver.")
    assert.equal(Model.routingLeakText({ kind: "ipv4", device: "%1 " + "x".repeat(40) }).length < 90, true)
    const shown = { shown: [{ kind: "ipv4", device: "wlan0" }] }
    const note = Model.routingNotification(0, shown, { setting: "drops", openPanels: 0 })
    assert.equal(note.urgency, "critical")
    assert.match(note.body, /^Open the panel for details\. IPv4 traffic leaves through wlan0/)
    assert.equal(Model.routingNotification(1, shown, { setting: "drops", openPanels: 0 }), null)
    assert.equal(Model.routingNotification(0, shown, { setting: "off", openPanels: 0 }), null)
    assert.equal(Model.routingNotification(0, shown, { setting: "all", openPanels: 1 }), null)
    assert.equal(Model.routingNotification(0, { shown: [] }, { setting: "all", openPanels: 0 }), null)
  })

  it("reads only local state, through fixed commands", () => {
    const commands = Model.routingCommands()
    assert.deepEqual(Object.keys(commands), ["ipv4", "ipv6", "dns", "firewall"])
    for (const command of Object.values(commands)) assert.match(command[0], /^\/usr\/bin\/(ip|resolvectl|busctl)$/)
    assert.deepEqual(commands.ipv4.slice(1, 4), ["-j", "route", "get"])
  })
})

describe("trusted Wi-Fi", () => {
  it("keeps names as given, bounded, and toggles them", () => {
    assert.deepEqual(Model.normalizeNetworks(["Home", "Home", "", 7, "x".repeat(33), "Café <b>"]), ["Home", "Café <b>"])
    assert.deepEqual(Model.normalizeNetworks("Home"), [])
    assert.equal(Model.isTrustedNetwork(["Home"], "Home"), true)
    assert.equal(Model.isTrustedNetwork(["Home"], "home"), false)
    assert.equal(Model.isTrustedNetwork(["Home"], ""), false)
    assert.deepEqual(Model.toggleNetwork(["Home"], "Office"), ["Home", "Office"])
    assert.deepEqual(Model.toggleNetwork(["Home", "Office"], "Home"), ["Office"])
    assert.deepEqual(Model.toggleNetwork([], ""), [])
  })
})

describe("connection duration", () => {
  it("reads the activation time NetworkManager reports", () => {
    const link = Model.parseActiveVpn("ProtonVPN NL#806:wireguard:proton0:activated:1794925926\nWi:Fi:802-11-wireless:wlan0:activated:1794903424\n")
    assert.equal(link.server, "NL#806")
    assert.equal(link.sinceMs, 1794925926000)
    assert.equal(Model.parseActiveVpn(fixture("nmcli-active.txt")).sinceMs, 0)
    const colon = Model.parseActiveVpn("ProtonVPN: CH#1:wireguard:proton0:activated:5\n")
    assert.equal(colon.server, "CH#1")
    assert.equal(colon.sinceMs, 5000)
  })

  it("words short and long durations", () => {
    const at = (s) => Model.durationText(1000, 1000 + s * 1000)
    assert.deepEqual([at(42), at(720), at(4320), at(273600)], ["42s", "12m", "1h 12m", "3d 4h"])
    assert.equal(Model.durationText(0, 5000), "")
  })
})

describe("stalled tunnel", () => {
  function run(samples) {
    let health = Model.emptyHealth()
    for (const [atMs, rx, tx] of samples) health = Model.tunnelHealth(health, { rx, tx }, atMs)
    return health
  }

  it("flags data going out with nothing coming back for 30 seconds", () => {
    assert.equal(run([[0, 100, 100], [5000, 100, 3000], [25000, 100, 6000]]).stalled, false)
    assert.equal(run([[0, 100, 100], [5000, 100, 3000], [15000, 100, 5000], [30000, 100, 6000]]).stalled, true)
  })

  it("clears as soon as anything comes back", () => {
    const stalled = run([[0, 100, 100], [15000, 100, 3000], [30000, 100, 6000]])
    assert.equal(stalled.stalled, true)
    assert.equal(Model.tunnelHealth(stalled, { rx: 101, tx: 6100 }, 35000).stalled, false)
  })

  it("never calls an idle tunnel stalled", () => {
    assert.equal(run([[0, 100, 100], [15000, 100, 100], [60000, 100, 500]]).stalled, false)
  })

  it("starts over after a gap such as suspend, or reset counters", () => {
    assert.equal(run([[0, 100, 100], [15000, 100, 3000], [600000, 100, 9000]]).stalled, false)
    assert.equal(run([[0, 900, 900], [15000, 100, 3000], [30000, 100, 9000]]).stalled, false)
  })

  it("shows in the icon and tooltip", () => {
    assert.equal(Model.iconWarning("connected", false, true), true)
    assert.equal(Model.iconWarning("connected", false, false), false)
    assert.match(Model.tooltipText({ state: "connected", status: { server: "NL#1" }, stalled: true }), /nothing is coming back/i)
  })
})

describe("CLI package version", () => {
  it("reads pacman's fixed formats and refuses anything else", () => {
    assert.equal(Model.parseInstalledPackage("proton-vpn-cli 1.0.5-1\n"), "1.0.5-1")
    assert.equal(Model.parseInstalledPackage("error: package 'proton-vpn-cli' was not found"), "")
    assert.equal(Model.parseInstalledPackage("other 1.0-1"), "")
    assert.deepEqual(Model.parseSyncPackage("proton-vpn-cli extra 1.0.6-1\n"), { repo: "extra", version: "1.0.6-1" })
    assert.deepEqual(Model.parseSyncPackage("python-dep extra 9.9-1\nproton-vpn-cli extra 1.0.6-1\n"), { repo: "extra", version: "1.0.6-1" })
    assert.equal(Model.parseSyncPackage("python-dep extra 9.9-1\n"), null)
    assert.equal(Model.parseSyncPackage("proton-vpn-cli extra 1.0.6-1; rm -rf"), null)
    assert.equal(Model.parseSyncPackage(""), null)
    assert.equal(Model.parseCheckUpdates("linux 6.1-1 -> 6.2-1\nproton-vpn-cli 1.0.5-1 -> 1.0.6-1\n"), "1.0.6-1")
    assert.equal(Model.parseCheckUpdates("linux 6.1-1 -> 6.2-1\n"), null)
  })

  it("orders versions the way pacman's vercmp does", () => {
    // Each expected sign was taken from /usr/bin/vercmp.
    const cases = [
      ["1.0.5-1", "1.0.6-1", -1], ["1.0.10-1", "1.0.9-1", 1], ["1.0.5-1", "1.0.5-2", -1], ["1.0.5-1", "1.0.5-1", 0],
      ["1:1.0-1", "2.0-1", 1], ["1.0.5-1", "1.0.5.post1-1", -1], ["1.0a-1", "1.0-1", -1], ["1.0-1", "1.0b-1", 1],
      ["1.0rc1-1", "1.0-1", -1], ["1.0.0-1", "1.0-1", 1], ["1.0_1-1", "1.0.1-1", 0], ["2.0", "2.0-1", 0],
      ["1.0-1", "1.0.1", -1], ["1.2.3alpha", "1.2.3", -1], ["01.2", "1.2", 0], ["1..2", "1.2", 1],
      ["1.0+a", "1.0+b", -1], ["0:1.0", "1.0", 0], ["1.0~rc1", "1.0", 1]
    ]
    for (const [a, b, sign] of cases) assert.equal(Model.comparePackageVersions(a, b), sign, `${a} vs ${b}`)
  })

  it("lets a later local sync replace an older mirror check", () => {
    const now = Date.UTC(2026, 10, 17)
    const info = Model.cliVersionInfo({ installed: "1.0.5-1", repo: "extra", repoVersion: "1.0.6-1", repoSyncedMs: now, mirrorVersion: "", mirrorCheckedMs: now - 60000 }, now)
    assert.equal(info.latest, "1.0.6-1")
    assert.equal(info.newer, true)
  })

  it("says whether an update is available, and from where", () => {
    const now = Date.UTC(2026, 10, 17)
    const day = 86400000
    const repo = Model.cliVersionInfo({ installed: "1.0.5-1", repo: "extra", repoVersion: "1.0.5-1", repoSyncedMs: now - 26 * day }, now)
    assert.deepEqual([repo.latest, repo.source, repo.newer, repo.status], ["1.0.5-1", "extra, database dated 26d ago", false, "Up to date"])
    const mirror = Model.cliVersionInfo({ installed: "1.0.5-1", repo: "extra", repoVersion: "1.0.5-1", mirrorVersion: "1.0.6-1", mirrorCheckedMs: now }, now)
    assert.deepEqual([mirror.latest, mirror.source, mirror.newer, mirror.status], ["1.0.6-1", "mirrors, checked just now", true, "Update available"])
    const none = Model.cliVersionInfo({ installed: "1.0.5-1", mirrorVersion: "", mirrorCheckedMs: now }, now)
    assert.equal(none.latest, "1.0.5-1")
    // Nothing to compare with yet, so the SETTINGS footer never shows a bare label.
    assert.equal(Model.cliVersionInfo({ cliVersion: "1.0.5" }, now).status, "Not checked")
    assert.equal(Model.cliVersionInfo({}, now).status, "")
  })
})

describe("CLI update notice", () => {
  const hour = 3600000
  const day = 24 * hour
  const now = Date.UTC(2026, 11, 9)
  const newer = { installed: "1.1.1-1", latest: "1.1.2-1", newer: true }
  const ctx = { setting: "drops", openPanels: 0, notifiedVersion: "" }

  it("writes the CLI half of the panel's last line with the installed version only", () => {
    assert.equal(Model.cliVersionText({ installed: "", latest: "", newer: false }), "")
    assert.equal(Model.cliVersionText(null), "")
    assert.equal(Model.cliVersionText({ installed: "1.1.1-1", latest: "1.1.1-1", newer: false }), "Proton VPN CLI 1.1.1-1")
    // The Update row offers a newer one, so the last line does not repeat it.
    assert.equal(Model.cliVersionText(newer), "Proton VPN CLI 1.1.1-1")
  })

  it("reads stored versions and timestamps as untrusted", () => {
    assert.equal(Model.storedPackageVersion("1.2.0-1"), "1.2.0-1")
    assert.equal(Model.storedPackageVersion("1:1.2.0-1"), "1:1.2.0-1")
    for (const bad of ["", "--exec rm", "1.2 -u", 12, null, undefined, {}]) assert.equal(Model.storedPackageVersion(bad), "")
    assert.equal(Model.storedTimestamp(now), now)
    for (const bad of [0, -5, NaN, Infinity, "123", null, undefined]) assert.equal(Model.storedTimestamp(bad), 0)
    assert.equal(Model.upstreamVersion("2:1.1.1-3"), "1.1.1")
    assert.equal(Model.upstreamVersion("1.1.1"), "1.1.1")
  })

  it("keeps the automatic check off unless it is one of the schedules", () => {
    assert.deepEqual(Model.CLI_UPDATE_CHECKS, ["off", "daily", "weekly"])
    assert.equal(Model.normalizeUpdateCheckSetting(undefined), "off")
    assert.equal(Model.normalizeUpdateCheckSetting("hourly"), "off")
    assert.equal(Model.normalizeUpdateCheckSetting("weekly"), "weekly")
  })

  it("says when the automatic check is due", () => {
    assert.equal(Model.cliCheckDue(0, 0, now, "off"), false)
    assert.equal(Model.cliCheckDue(0, 0, now, "daily"), true)
    assert.equal(Model.cliCheckDue(0, 0, 1000, "daily"), true, "no attempt yet never blocks")
    assert.equal(Model.cliCheckDue(now - 23 * hour, 0, now, "daily"), false)
    assert.equal(Model.cliCheckDue(now - 24 * hour, 0, now, "daily"), true)
    assert.equal(Model.cliCheckDue(now - 6 * day, 0, now, "weekly"), false)
    assert.equal(Model.cliCheckDue(now - 7 * day, 0, now, "weekly"), true)
    // A failed attempt waits an hour.
    assert.equal(Model.cliCheckDue(now - 2 * day, now - 30 * 60000, now, "daily"), false)
    assert.equal(Model.cliCheckDue(now - 2 * day, now - hour, now, "daily"), true)
    // A clock that went backwards blocks nothing.
    assert.equal(Model.cliCheckDue(now + day, 0, now, "daily"), true)
    assert.equal(Model.cliCheckDue(now - 2 * day, now + hour, now, "daily"), true)
  })

  it("notifies once per new version with every panel closed", () => {
    const result = Model.cliUpdateNotification(newer, ctx)
    assert.equal(result.markVersion, "1.1.2-1")
    assert.equal(result.note.summary, "Proton VPN CLI update")
    assert.equal(result.note.body, "Version 1.1.2-1 is available; 1.1.1-1 is installed. This plugin is tested with " + Model.MAX_TESTED_CLI_VERSION + ".")
    assert.equal(result.note.urgency, "low")
    assert.equal(result.note.glyph, Model.NOTIFICATION_GLYPHS.update)
    const command = Model.notificationCommand(result.note)
    assert.match(command[7], /^Proton VPN /)
    assert.match(command[8], /^Version /)
    assert.deepEqual(command.slice(-4), ["--exec", "omarchy-shell", Model.PLUGIN_ID, "open"])
    assert.deepEqual(Model.cliUpdateNotification(newer, Object.assign({}, ctx, { notifiedVersion: "1.1.2-1" })), { note: null, markVersion: "" })
  })

  it("only marks the version when a panel already shows it", () => {
    assert.deepEqual(Model.cliUpdateNotification(newer, Object.assign({}, ctx, { openPanels: 2 })), { note: null, markVersion: "1.1.2-1" })
  })

  it("neither notifies nor marks with notifications off, or with nothing newer", () => {
    assert.deepEqual(Model.cliUpdateNotification(newer, Object.assign({}, ctx, { setting: "off" })), { note: null, markVersion: "" })
    assert.deepEqual(Model.cliUpdateNotification({ installed: "1.1.1-1", latest: "1.1.1-1", newer: false }, ctx), { note: null, markVersion: "" })
    // Unknown settings mean drops, as for the other notifications.
    assert.notEqual(Model.cliUpdateNotification(newer, Object.assign({}, ctx, { setting: "loud" })).note, null)
  })

  it("never puts an unvalidated version into a notification", () => {
    for (const bad of [{ installed: "1.1.1-1", latest: "--exec rm", newer: true }, { installed: "-u low", latest: "1.1.2-1", newer: true }]) {
      assert.deepEqual(Model.cliUpdateNotification(bad, ctx), { note: null, markVersion: "" })
    }
  })

  it("does not call a rebuild of the tested version untested", () => {
    const tested = Model.MAX_TESTED_CLI_VERSION
    const rebuild = Model.cliUpdateNotification({ installed: tested + "-1", latest: tested + "-2", newer: true }, ctx)
    assert.equal(rebuild.note.body, "Version " + tested + "-2 is available; " + tested + "-1 is installed.")
  })
})

describe("runner lock name", () => {
  it("matches scripts/run_bounded.py", () => {
    assert.equal(Model.runnerLockName("abc_123"), "omarchy-protonvpn-abc_123.lock")
    assert.equal(Model.runnerLockName("../evil"), "omarchy-protonvpn.lock")
    assert.equal(Model.runnerLockName(""), "omarchy-protonvpn.lock")
    const runner = fs.readFileSync(path.join(__dirname, "..", "scripts", "run_bounded.py"), "utf8")
    assert.match(runner, /re\.fullmatch\(r"\[A-Za-z0-9_\]\{1,128\}", signature\)/)
    assert.match(runner, /f"omarchy-protonvpn-\{signature\}\.lock"/)
  })
})

describe("NetworkManager monitor", () => {
  it("restarts with a capped backoff", () => {
    assert.deepEqual([0, 1, 2, 5, 6, 20].map(Model.monitorRestartDelayMs), [1000, 2000, 4000, 32000, 60000, 60000])
    assert.equal(Model.monitorRestartDelayMs("x"), 1000)
  })
})

describe("reconnect on drop", () => {
  it("backs off and then gives up", () => {
    assert.deepEqual(Model.RECONNECT_DELAYS_MS.map((_, i) => Model.reconnectDelayMs(i)), [3000, 10000, 30000, 60000, 120000])
    assert.equal(Model.reconnectDelayMs(Model.RECONNECT_DELAYS_MS.length), -1)
    assert.equal(Model.reconnectDelayMs(-1), -1)
    assert.equal(Model.reconnectDelayMs("x"), -1)
  })

  it("is off unless the setting is true", () => {
    assert.equal(Model.normalizeBooleanSetting(true), true)
    assert.equal(Model.normalizeBooleanSetting("true"), true)
    for (const value of [false, "false", undefined, null, 1, "yes"]) assert.equal(Model.normalizeBooleanSetting(value), false, String(value))
  })

  it("stops where only the user can fix things", () => {
    for (const state of ["signedOut", "guiConflict", "cliMissing"]) assert.equal(Model.reconnectAbandoned(state), true, state)
    for (const state of ["disconnected", "error", "stale", "checking"]) assert.equal(Model.reconnectAbandoned(state), false, state)
  })
})

describe("install and sign-in", () => {
  it("hands both to fixed Omarchy terminals", () => {
    assert.deepEqual(Model.INSTALL_LAUNCHER, ["omarchy-install-app", "Proton VPN CLI", Model.CLI_PACKAGE])
    assert.equal(Model.SIGNIN_LAUNCHER[0], "omarchy-launch-floating-terminal-with-presentation")
    assert.equal(Model.SIGNIN_LAUNCHER.length, 2)
    assert.match(Model.SIGNIN_SCRIPT, /protonvpn signin -- "\$u"$/)
    assert.doesNotMatch(Model.SIGNIN_SCRIPT, /password|--totp/i)
  })

  it("points degraded states at the panel actions", () => {
    assert.match(Model.degradedRemediation({ state: "cliMissing" }), /Install Proton VPN CLI/)
    assert.match(Model.degradedRemediation({ state: "cliMissing" }), /Arch extra/)
    assert.match(Model.degradedRemediation({ state: "signedOut" }), /Choose Sign in/)
    assert.match(Model.degradedRemediation({ state: "signedOut" }), new RegExp(Model.SIGNIN_COMMAND))
  })

  it("stops watching once the CLI is installed and answering as signed in", () => {
    assert.equal(Model.setupComplete("cliMissing", false), false)
    assert.equal(Model.setupComplete("checking", true), false)
    assert.equal(Model.setupComplete("signedOut", true), false)
    assert.equal(Model.setupComplete("disconnected", true), true)
    assert.equal(Model.setupComplete("connected", true), true)
    assert.equal(Model.setupComplete("guiConflict", true), true)
  })
})

describe("live traffic", () => {
  it("parses sysfs counters and rejects anything else", () => {
    assert.deepEqual(Model.parseInterfaceCounters("1200\n3400\n"), { rx: 1200, tx: 3400 })
    assert.equal(Model.parseInterfaceCounters("1200"), null)
    assert.equal(Model.parseInterfaceCounters("-1 5"), null)
    assert.equal(Model.parseInterfaceCounters("cat: no such file"), null)
  })

  it("computes rates and session totals, and restarts after a counter reset", () => {
    let t = Model.trafficSample(Model.emptyTraffic(), { rx: 1000, tx: 500 }, 10_000)
    assert.equal(t.known, false)
    assert.equal(Model.trafficText(t), "")
    t = Model.trafficSample(t, { rx: 3000, tx: 1500 }, 12_000)
    assert.equal(t.rxRate, 1000)
    assert.equal(t.txRate, 500)
    assert.equal(t.sessionRx + t.sessionTx, 3000)
    assert.equal(Model.trafficText(t), "↓ 1 KB/s  ↑ 500 B/s · 3 KB this session")
    const reset = Model.trafficSample(t, { rx: 10, tx: 10 }, 14_000)
    assert.equal(reset.rxRate, 0)
    assert.equal(reset.sessionRx, t.sessionRx)
  })

  it("formats byte counts compactly", () => {
    assert.equal(Model.formatBytes(0), "0 B")
    assert.equal(Model.formatBytes(1234), "1.23 KB")
    assert.equal(Model.formatBytes(312e6), "312 MB")
    assert.equal(Model.formatRate(1.5e9), "1.5 GB/s")
  })

  it("only builds sysfs paths for Proton tunnel devices", () => {
    assert.equal(Model.isTunnelDevice("proton0"), true)
    assert.equal(Model.isTunnelDevice("proton0/../../etc"), false)
    assert.equal(Model.isTunnelDevice("wlan0"), false)
    assert.equal(Model.isTunnelDevice(""), false)
  })
})

describe("plugin version line", () => {
  it("reads the commit, and local edits, from git status", () => {
    const head = "# branch.oid e991c06b84c0028c2fa0d45f6cc64089331f4551\n# branch.head main\n# branch.ab +0 -0\n"
    assert.deepEqual(Model.parsePluginBuild(head), { commit: "e991c06", modified: false })
    assert.deepEqual(Model.parsePluginBuild(head + "1 .M N... 100644 100644 100644 9873f90 9873f90 README.md\n"), { commit: "e991c06", modified: true })
    assert.deepEqual(Model.parsePluginBuild(head + "? i18n/de.json\n"), { commit: "e991c06", modified: true })
    for (const bad of ["", "# branch.oid (initial)\n# branch.head main\n", "fatal: not a git repository", null]) {
      assert.equal(Model.parsePluginBuild(bad), null)
    }
  })

  it("shows the version, with the commit when there is one", () => {
    const v = Model.VERSION
    assert.equal(Model.pluginVersionText(null), `Plugin ${v}`)
    assert.equal(Model.pluginVersionText({ commit: "e991c06", modified: false }), `Plugin ${v} · e991c06`)
    assert.equal(Model.pluginVersionText({ commit: "e991c06", modified: true }), `Plugin ${v} · e991c06, modified`)
  })

  it("asks git about the plugin's own checkout only", () => {
    assert.deepEqual(Model.pluginBuildCommand("/p"), ["/usr/bin/git", "-c", "core.fsmonitor=false", "--no-optional-locks", "--git-dir=/p/.git",
      "--work-tree=/p", "status", "--porcelain=v2", "--branch"])
  })
})
