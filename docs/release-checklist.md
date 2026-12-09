# Release checklist

`./scripts/check.sh` and `./scripts/load-smoke.sh` load the widget only in a
throwaway Quickshell instance or a preview window, never in the running bar.
Before tagging a release, load it in a real bar.

1. Run `./scripts/check.sh`. It must end with "All checks passed."
   Then run `./scripts/load-smoke.sh`, which loads the service and panel in a
   throwaway Quickshell instance and fails on QML errors and on the plugin's
   own QML warnings. It runs only read-only probes (Proton, NetworkManager, a
   `git status` of the checkout, and with a tunnel up the routing check, which
   can notify about a leak it finds).
2. Install the branch over the plugin, for example by checking it out in
   `~/.config/omarchy/plugins/io.github.BVisagie.protonvpn/`. Saving there
   reloads the widget. Reloading the widget leaves an existing tunnel up.
3. Watch `journalctl --user -f` (or the terminal running `omarchy-shell`) for
   QML errors while the widget loads.
4. Check, with the panel open and closed:
   - the bar icon and tooltip for connected and disconnected;
   - the panel opens, the keyboard cursor moves through every row, and `Esc`
     closes it (with a tooltip showing, the first `Esc` hides the tooltip);
   - the foot of the panel reads "Proton VPN CLI <version> · Plugin <version> · <commit>",
     with ", modified" after you change a tracked file;
   - with `cliMirrorVersion` set to a newer version and `cliLastCheckMs` to
     the current time in milliseconds (`omarchy bar set … --json`), the foot
     line still shows only the installed version, **Update Proton VPN CLI**
     appears above CONNECT naming the new version and is a cursor stop, the
     **Proton VPN CLI** row in SETTINGS reads "Update available" with no Update
     button of its own, and with the panel closed one notification arrives
     and opens the panel on click; it does not repeat after a shell reload;
     remove `cliMirrorVersion`, `cliLastCheckMs`, and `cliNotifiedVersion`
     afterwards;
   - SETTINGS folds open and closed, and every value matches
     `protonvpn config list`;
   - QUICK CONNECT lists favorites and recents by full name, and `f` stars a row;
   - SETTINGS fits without scrolling in a usual state (connected, five QUICK
     CONNECT rows), and ends with the **Proton VPN CLI** row (a status and
     Check) and, while disconnected, the **Proton VPN account** row (Sign out);
   - a desktop notification arrives when the tunnel goes down while the panel is
     closed (only when it is safe to drop the VPN);
   - `omarchy-shell io.github.BVisagie.protonvpn statusJson` prints JSON, and
     while connected its `routing` reads `ok` for ipv4 and dns, and for ipv6
     `ok`, `none` without IPv6, `blocked` with the CLI's IPv6 setting off, or
     `unknown` while the firewall Kill Switch runs, with no tunnel-check warning
     in the panel.
5. Switch Setup > Language to another language and back; the panel follows
   without a restart.
6. Try a vertical bar (`omarchy bar position left`) and move it back.
7. Check what the shell around the plugin changes:
   - the bar icon and label read clearly on a transparent bar
     (`"bar": { "background": "none" }` in `shell.json`, the default on new
     installs);
   - with `connectOnLogin` on, a reboot through the login screen connects once,
     and a shell reload afterwards (`omarchy restart shell`) does not connect
     again;
   - `omarchy plugin update io.github.BVisagie.protonvpn` while connected
     reloads the widget without running a Proton command twice, and the next
     action still runs (the runner's lock was released);
   - with two monitors, both bar widgets show the same state, and an action
     from one updates the other.
8. Every merge to `main` reaches installs, so any pull request that changes
   shipped code bumps the version: `manifest.json`, `VERSION` in `Model.js`, and
   `CHANGELOG.md` together. Date the changelog entry in that pull request once
   it is ready to merge, then tag the merge commit `v<version>`.
