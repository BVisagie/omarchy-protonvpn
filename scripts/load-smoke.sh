#!/usr/bin/env bash
# Load Service.qml and Panel.qml in a throwaway Quickshell instance, outside
# omarchy-shell, and fail on QML errors and on QML warnings from the plugin's
# own files. It opens no window, and the service runs only its read-only
# probes (which, protonvpn status/--help/config list, countries list, nmcli,
# git status of this checkout, pacman -Q and -Sddp and stat for the CLI
# package, and with a tunnel up ip route get, resolvectl, and busctl). No
# settings are handed over, so it never notifies about a CLI update. It never connects, disconnects, or changes settings, but with
# a tunnel up and a leak found it can send a real desktop notification.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
shell_dir="${OMARCHY_PATH:-/usr/share/omarchy}/shell"
command -v quickshell >/dev/null || { echo "quickshell is not installed" >&2; exit 1; }
[[ -d $shell_dir/Commons ]] || { echo "Omarchy shell sources not found at $shell_dir" >&2; exit 1; }

harness="$(mktemp -d)"
trap 'rm -rf "$harness"' EXIT
for dir in Commons Ui services; do ln -s "$shell_dir/$dir" "$harness/$dir"; done
ln -s "$root" "$harness/plugin"
cat >"$harness/shell.qml" <<'QML'
import QtQuick
import Quickshell
import "plugin" as P

ShellRoot {
  P.Service { id: svc }
  Item { P.Panel { id: panel } }
  Timer {
    interval: 9000
    running: true
    onTriggered: {
      console.log("SMOKE state=" + svc.state + " link=" + svc.linkActive + " events=" + svc.linkEvents + " config=" + svc.configLoaded
        + " panel=" + panel.view.state + " build=" + JSON.stringify(svc.pluginBuild))
      Qt.quit()
    }
  }
}
QML

log="$(timeout 30 quickshell --no-color -p "$harness/shell.qml" 2>&1 || true)"
# A warning from the plugin's own files is a bug that still loads. Quickshell
# names the file right after the category ("WARN scene: @plugin/Panel.qml[60:3]:
# Unable to assign [undefined] to QColor") or after the item ("WARN scene: QML
# Rectangle at @plugin/Panel.qml[5:15]: Binding loop detected"). Other
# components' warnings, the desktop portal's for one, are not the plugin's.
plugin_warnings='WARN[^:]*:.*@plugin/'
grep -E "SMOKE|ERROR|TypeError|ReferenceError|is not a type|is not defined|$plugin_warnings" <<<"$log" || true
grep -q 'SMOKE state=' <<<"$log" || { echo "load smoke: the harness never reported" >&2; exit 1; }
if grep -Eq 'ERROR|TypeError|ReferenceError|is not a type|is not defined' <<<"$log"; then
  echo "load smoke: QML errors above" >&2
  exit 1
fi
if grep -Eq "$plugin_warnings" <<<"$log"; then
  echo "load smoke: QML warnings from the plugin above" >&2
  exit 1
fi
if [[ -e $root/.git ]] && grep -q 'build=null' <<<"$log"; then
  echo "load smoke: the version line found no commit in this git checkout" >&2
  exit 1
fi
echo "load smoke: Service.qml and Panel.qml load"
