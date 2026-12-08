#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

fail() {
  echo "check failed: $*" >&2
  exit 1
}

echo "==> Node tests"
node --test tests/*.test.js

echo "==> Python tests"
python3 -m unittest discover -s tests -p 'test_*.py' -v

echo "==> Shipped files"
# Omarchy refuses a plugin folder with a symlink anywhere in it.
if git ls-files -s | awk '$1 == "120000"' | grep -q .; then
  fail "a tracked symlink would make omarchy plugin add refuse the plugin"
fi

echo "==> Manifest validation"
if command -v omarchy >/dev/null 2>&1; then
  # Validate what a clone would contain, not local leftovers.
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  shipped="$work/shipped"
  mkdir "$shipped"
  git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' file; do
    [[ -e $file ]] || continue
    mkdir -p "$shipped/$(dirname "$file")"
    cp -P "$file" "$shipped/$file"
  done
  omarchy plugin validate "$shipped"

  echo "==> Bar preview"
  # Omarchy's own preview renders the widget on a strip of bar, in a floating
  # window that takes no focus, and fails on QML warnings from the plugin. It
  # needs Hyprland with a display on: offscreen it cannot draw a widget with
  # a popup panel, and this one has one.
  if ! command -v omarchy-agent-look-plugin >/dev/null 2>&1; then
    echo "omarchy agent look plugin is not installed (Omarchy 4.6 adds it); skipped the bar preview"
  elif ! hyprctl monitors -j 2>/dev/null | jq -e 'any(.[]; .dpmsStatus)' >/dev/null 2>&1; then
    echo "no Hyprland display on; skipped the bar preview"
  # The preview reads OMARCHY_PATH unguarded, which a stripped environment
  # (an IDE task runner, say) may not pass on.
  elif ! look="$(OMARCHY_PATH="${OMARCHY_PATH:-/usr/share/omarchy}" \
    omarchy-agent-look-plugin "$shipped" --out "$work/preview.png" 2>&1)"; then
    echo "$look" >&2
    fail "omarchy agent look plugin reported problems"
  else
    echo "bar preview: no QML problems"
  fi
else
  echo "omarchy is not on PATH; manifest covered by portable tests"
fi

echo "==> QML files present"
for file in Panel.qml Service.qml ProtonVpnIcon.qml Model.js Scheduler.js scripts/run_bounded.py i18n/en.json; do
  [[ -s "$file" ]] || fail "missing $file"
done

echo "==> Meaningful QML validation"
qmlint_bin=""
if command -v qmllint >/dev/null 2>&1; then
  qmlint_bin="$(command -v qmllint)"
elif [[ -x /usr/lib/qt6/bin/qmllint ]]; then
  qmlint_bin="/usr/lib/qt6/bin/qmllint"
fi

if [[ -n "$qmlint_bin" ]]; then
  include=()
  if [[ -n "${OMARCHY_PATH:-}" && -d "$OMARCHY_PATH/shell" ]]; then
    include=(-I "$OMARCHY_PATH/shell")
  elif [[ -d /usr/share/omarchy/shell ]]; then
    include=(-I /usr/share/omarchy/shell)
  fi
  # Unresolved Quickshell/Omarchy imports are expected outside omarchy-shell.
  # Fail only on syntax/parse errors, not the import-resolution warning flood.
  report="$(mktemp)"
  set +e
  # qmllint can loop on some valid QML (two inline components with the same
  # id name did); a hang must fail the check, not stall it.
  timeout 120 "$qmlint_bin" "${include[@]}" Panel.qml Service.qml ProtonVpnIcon.qml >"$report" 2>&1
  lint_status=$?
  set -e
  if [[ $lint_status -eq 124 ]]; then
    rm -f "$report"
    fail "qmllint did not finish in two minutes"
  fi
  if grep -Ei 'syntax error|invalid token|unexpected token|Expected token' "$report" >/dev/null; then
    echo "qmllint reported syntax errors:" >&2
    grep -Ei 'syntax error|invalid token|unexpected token|Expected token' "$report" >&2
    rm -f "$report"
    fail "qmllint syntax"
  fi
  rm -f "$report"
  echo "qmllint: no syntax errors (import-resolution warnings ignored)"
else
  echo "qmllint not installed; skipped binary lint"
fi

echo "==> Shell-load smoke"
node -e "require('./Model.js'); require('./Scheduler.js'); if (!require('./Model.js').canWrite || !require('./Scheduler.js').enqueueJob) process.exit(1)"
python3 -m py_compile scripts/run_bounded.py
python3 - "$root" <<'PY'
import pathlib, sys
root = pathlib.Path(sys.argv[1])
for name in ("Panel.qml", "Service.qml", "ProtonVpnIcon.qml"):
    text = (root / name).read_text(encoding="utf-8")
    if text.count("{") != text.count("}"):
        raise SystemExit(f"{name} brace mismatch")
    if "import QtQuick" not in text:
        raise SystemExit(f"{name} missing QtQuick import")
print("qml smoke: brace balance and QtQuick imports ok")
PY

echo "All checks passed."
