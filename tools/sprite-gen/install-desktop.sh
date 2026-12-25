#!/usr/bin/env bash
# Install Sprite Studio into the desktop for the current user.
# Creates:
#   ~/.local/bin/sprite-studio
#   ~/.local/share/applications/sprite-studio.desktop
#   ~/.local/share/icons/hicolor/256x256/apps/sprite-studio.png
# Safe to run more than once: files are overwritten in place.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${HOME:?HOME is not set}"

NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "Error: node was not found on PATH. Install Node.js first." >&2
  exit 1
fi

ICON_SRC="$SCRIPT_DIR/icon.png"
STUDIO_JS="$SCRIPT_DIR/studio.mjs"
if [ ! -f "$STUDIO_JS" ]; then
  echo "Error: $STUDIO_JS is missing. Run this script from the repo." >&2
  exit 1
fi
if [ ! -f "$ICON_SRC" ]; then
  echo "Error: $ICON_SRC is missing. Run: node tools/sprite-gen/make-icon.mjs" >&2
  exit 1
fi

BIN_DIR="$HOME_DIR/.local/bin"
LAUNCHER="$BIN_DIR/sprite-studio"
APPS_DIR="$HOME_DIR/.local/share/applications"
DESKTOP_FILE="$APPS_DIR/sprite-studio.desktop"
ICON_DIR="$HOME_DIR/.local/share/icons/hicolor/256x256/apps"
ICON_DEST="$ICON_DIR/sprite-studio.png"

mkdir -p "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"
cp -f "$ICON_SRC" "$ICON_DEST"
chmod 644 "$ICON_DEST"

# --- Launcher -------------------------------------------------------------
cat > "$LAUNCHER" <<EOF
#!/usr/bin/env bash
# Sprite Studio launcher (created by tools/sprite-gen/install-desktop.sh).
# Starts the local server if it is not up, then opens the page in an app window.
set -u

STUDIO_DIR='$SCRIPT_DIR'
NODE_BIN='$NODE_BIN'
URL='http://127.0.0.1:8790'
LOG_DIR="\${XDG_STATE_HOME:-\$HOME/.local/state}/sprite-studio"
mkdir -p "\$LOG_DIR" 2>/dev/null || true

is_up() {
  "\$NODE_BIN" -e "fetch('\$URL/api/status').then(function (r) { process.exit(r.ok ? 0 : 1); }).catch(function () { process.exit(1); })" >/dev/null 2>&1
}

if ! is_up; then
  nohup "\$NODE_BIN" "\$STUDIO_DIR/studio.mjs" >>"\$LOG_DIR/server.log" 2>&1 &
  for _ in \$(seq 1 60); do
    if is_up; then break; fi
    sleep 0.1
  done
fi

if ! is_up; then
  echo "Sprite Studio did not start. See \$LOG_DIR/server.log" >&2
  if command -v notify-send >/dev/null 2>&1; then
    notify-send "Sprite Studio" "The server did not start. See \$LOG_DIR/server.log" >/dev/null 2>&1 || true
  fi
  exit 1
fi

# Prefer a Chromium app window, then fall back to the default browser.
for browser in chromium chromium-browser google-chrome google-chrome-stable; do
  if command -v "\$browser" >/dev/null 2>&1; then
    nohup "\$browser" --app="\$URL" --class=SpriteStudio >/dev/null 2>&1 &
    exit 0
  fi
done

if command -v xdg-open >/dev/null 2>&1; then
  nohup xdg-open "\$URL" >/dev/null 2>&1 &
  exit 0
fi

echo "No chromium, chrome or xdg-open found. Open \$URL in a browser." >&2
exit 1
EOF
chmod 755 "$LAUNCHER"

# --- Desktop entry --------------------------------------------------------
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Sprite Studio
Comment=Generate Emberfall sprite images with Cloudflare Workers AI
Exec="$LAUNCHER"
Icon=$ICON_DEST
Terminal=false
Categories=Graphics;Development;
StartupNotify=true
StartupWMClass=SpriteStudio
EOF
chmod 644 "$DESKTOP_FILE"

# Refresh desktop and icon caches when the helpers are installed.
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$HOME_DIR/.local/share/icons/hicolor" >/dev/null 2>&1 || true

echo "Sprite Studio installed."
echo "  Launcher:  $LAUNCHER"
echo "  App entry: $DESKTOP_FILE"
echo "  Icon:      $ICON_DEST"
echo "Look for \"Sprite Studio\" in your apps list."
echo "If the repo folder moves, run this install again."
