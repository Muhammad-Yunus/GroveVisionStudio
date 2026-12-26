#!/usr/bin/env bash
set -euo pipefail

SETUP_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --setup-only) SETUP_ONLY=1 ;;
    *)
      echo "Unknown option: $arg (supported: --setup-only)" >&2
      exit 1
      ;;
  esac
done

echo "================================================================"
echo " Grove Vision Studio — Resilient Environment & Runtime Setup"
echo "================================================================"

run_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo -E "$@"
  else
    echo "[ERROR] Root/sudo privileges required for: $*" >&2
    return 1
  fi
}

retry_cmd() {
  local attempts=3
  local delay=3
  local n=1
  while true; do
    if "$@"; then
      return 0
    fi
    if [ "$n" -ge "$attempts" ]; then
      echo "[ERROR] Command failed after ${attempts} attempts: $*" >&2
      return 1
    fi
    echo "[WARN] Attempt ${n}/${attempts} failed; retrying in ${delay}s: $*"
    sleep "$delay"
    n=$((n + 1))
    delay=$((delay * 2))
  done
}

# 0. Resolve project root (works inside cloned repo or standalone execution)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_URL="${REPO_URL:-https://github.com/Muhammad-Yunus/GroveVisionStudio.git}"
APP_DIR="${APP_DIR:-/content/GroveVisionStudio}"

if [ -f "$SCRIPT_DIR/package.json" ] && [ -f "$SCRIPT_DIR/server.ts" ]; then
  APP_DIR="$SCRIPT_DIR"
elif [ -f "$PWD/package.json" ] && [ -f "$PWD/server.ts" ]; then
  APP_DIR="$PWD"
elif [ ! -f "$APP_DIR/package.json" ]; then
  echo "[0/6] Cloning Grove Vision Studio into $APP_DIR..."
  retry_cmd git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
echo "[0/6] Project directory: $APP_DIR"

# 1. System base tools & Python >= 3.10 check
echo "[1/6] Checking system packages..."
if command -v apt-get >/dev/null 2>&1; then
  NEED_APT=0
  for cmd in curl git unzip xz python3 gpg; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      NEED_APT=1
      break
    fi
  done
  if [ "$NEED_APT" -eq 1 ] || [ ! -d /etc/ssl/certs ]; then
    export DEBIAN_FRONTEND=noninteractive
    run_root dpkg --configure -a >/dev/null 2>&1 || true
    retry_cmd run_root apt-get update -y
    retry_cmd run_root apt-get install -y --no-install-recommends \
      ca-certificates curl git gnupg unzip xz-utils psmisc python3 python3-pip python3-venv
  fi
fi

# 2. Node.js >= 20 (Node 22 LTS)
echo "[2/6] Checking Node.js (>= 20 required for Vite 8 & tsx)..."
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/' || echo 0)"
fi
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Installing Node.js 22 LTS (current major=$NODE_MAJOR)..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    # Remove old Ubuntu libnode packages that conflict with NodeSource Node 22
    run_root apt-get remove -y libnode-dev libnode72 nodejs-doc >/dev/null 2>&1 || true
    curl -fsSL https://deb.nodesource.com/setup_22.x | run_root bash -
    retry_cmd run_root apt-get install -y nodejs
  else
    echo "[ERROR] Node.js >= 20 is required and apt-get is unavailable. Please install Node.js 22+." >&2
    exit 1
  fi
fi
NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/' || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[ERROR] Node.js upgrade failed (detected $(node -v))." >&2
  exit 1
fi
echo "  Node: $(node -v) | npm: $(npm -v)"

# 3. Bootstrap .env + install npm dependencies + TypeScript/Vite build check
echo "[3/6] Installing Node dependencies & verifying frontend/server build..."
if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "  Created .env from .env.example"
fi
mkdir -p .data/projects .data/logs workspace_models

retry_cmd env NPM_CONFIG_PRODUCTION=false npm install --include=dev --legacy-peer-deps --no-audit --no-fund
npx tsx --version >/dev/null
npx vite --version >/dev/null
node -e "import('better-sqlite3').then(({default:D})=>{const db=new D(':memory:');if(db.prepare('SELECT 1 AS ok').get().ok!==1)process.exit(1);db.close();console.log('  [OK] better-sqlite3 native addon verified.');})"
npm run lint
npm run build
if [ ! -f "dist/index.html" ]; then
  echo "[ERROR] npm run build completed without dist/index.html!" >&2
  exit 1
fi
echo "  [OK] TypeScript check, better-sqlite3, tsx runtime, and Vite production bundle verified."

# 4. Install arduino-cli + esp32:esp32 core + Seeed Arduino SSCMA + smoke-compile
echo "[4/6] Installing arduino-cli, ESP32-S3 core, and Seeed Arduino SSCMA..."
ARDUINO_BIN_DIR="/usr/local/bin"
if [ ! -w "$ARDUINO_BIN_DIR" ] && [ "$(id -u)" -ne 0 ] && ! command -v sudo >/dev/null 2>&1; then
  ARDUINO_BIN_DIR="$HOME/.local/bin"
  mkdir -p "$ARDUINO_BIN_DIR"
  export PATH="$ARDUINO_BIN_DIR:$PATH"
fi

if ! command -v arduino-cli >/dev/null 2>&1; then
  TMP_ACLI="$(mktemp -d)"
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64|amd64) ACLI_ARCH="64bit" ;;
    aarch64|arm64) ACLI_ARCH="ARM64" ;;
    *) ACLI_ARCH="64bit" ;;
  esac
  TAR_URL="https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_Linux_${ACLI_ARCH}.tar.gz"
  if curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 --connect-timeout 20 "$TAR_URL" -o "$TMP_ACLI/arduino-cli.tar.gz"; then
    tar -xzf "$TMP_ACLI/arduino-cli.tar.gz" -C "$TMP_ACLI" arduino-cli
    run_root install -m 0755 "$TMP_ACLI/arduino-cli" "$ARDUINO_BIN_DIR/arduino-cli"
    echo "  [OK] arduino-cli installed from downloads.arduino.cc"
  else
    echo "  [WARN] downloads.arduino.cc failed; falling back to GitHub install.sh with retry..."
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 --connect-timeout 20 \
      https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh -o "$TMP_ACLI/install.sh"
    run_root env BINDIR="$ARDUINO_BIN_DIR" sh "$TMP_ACLI/install.sh"
  fi
  rm -rf "$TMP_ACLI"
fi

ARDUINO_CLI_PATH="$(command -v arduino-cli || echo "$ARDUINO_BIN_DIR/arduino-cli")"
export ARDUINO_CLI_PATH
if [ ! -x "$ARDUINO_CLI_PATH" ]; then
  echo "[ERROR] arduino-cli binary missing after installation." >&2
  exit 1
fi

"$ARDUINO_CLI_PATH" config init --overwrite >/dev/null 2>&1 || true
"$ARDUINO_CLI_PATH" config set board_manager.additional_urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
"$ARDUINO_CLI_PATH" config set network.connection_timeout 600s
"$ARDUINO_CLI_PATH" config set library.enable_unsafe_install true

if ! retry_cmd "$ARDUINO_CLI_PATH" core update-index; then
  echo "  [WARN] espressif.github.io index failed; trying raw.githubusercontent.com..."
  "$ARDUINO_CLI_PATH" config set board_manager.additional_urls https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
  retry_cmd "$ARDUINO_CLI_PATH" core update-index
fi
retry_cmd "$ARDUINO_CLI_PATH" core install esp32:esp32
retry_cmd "$ARDUINO_CLI_PATH" lib install "ArduinoJson"
if ! "$ARDUINO_CLI_PATH" lib install "Seeed Arduino SSCMA"; then
  echo "  Registry lookup failed; installing Seeed_Arduino_SSCMA directly from GitHub..."
  retry_cmd "$ARDUINO_CLI_PATH" lib install --git-url https://github.com/Seeed-Studio/Seeed_Arduino_SSCMA.git
fi

"$ARDUINO_CLI_PATH" board details -b esp32:esp32:XIAO_ESP32S3 >/dev/null

# Smoke-compile minimal sketch so core/library/partition issues surface right now
SMOKE_DIR="/tmp/gvs_smoke_ino/smoke_xiao"
mkdir -p "$SMOKE_DIR" "$SMOKE_DIR/out"
cat <<'EOF' > "$SMOKE_DIR/smoke_xiao.ino"
#include <Arduino.h>
#include <Seeed_Arduino_SSCMA.h>
SSCMA AI;
void setup() { Serial.begin(115200); }
void loop() {}
EOF
if ! "$ARDUINO_CLI_PATH" compile --fqbn esp32:esp32:XIAO_ESP32S3:PartitionScheme=default_8MB --output-dir "$SMOKE_DIR/out" "$SMOKE_DIR" >/dev/null 2>&1; then
  "$ARDUINO_CLI_PATH" compile --fqbn esp32:esp32:XIAO_ESP32S3 --output-dir "$SMOKE_DIR/out" "$SMOKE_DIR"
fi
if ! ls "$SMOKE_DIR/out"/*.bin >/dev/null 2>&1; then
  echo "[ERROR] XIAO ESP32S3 smoke compilation produced no .bin files." >&2
  rm -rf /tmp/gvs_smoke_ino
  exit 1
fi
rm -rf /tmp/gvs_smoke_ino
echo "  [OK] arduino-cli verified ($("$ARDUINO_CLI_PATH" version)) & XIAO ESP32S3 smoke compile passed."

# 5. Python + ModelAssistant (SSCMA) + onnx2tf + Arm Ethos-U Vela
echo "[5/6] Installing ModelAssistant (SSCMA) + Arm Ethos-U Vela worker toolchain..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  run_root apt-get install -y -qq python3.12-venv python3-pip >/dev/null 2>&1 || \
    run_root apt-get install -y -qq python3-venv python3-pip >/dev/null 2>&1 || true
fi

BASE_PY="$(command -v python3.12 || command -v python3)"
PY_OK="$("$BASE_PY" -c 'import sys; print(1 if sys.version_info >= (3, 12) else (2 if sys.version_info >= (3, 10) else 0))')"
if [ "$PY_OK" = "0" ]; then
  echo "[ERROR] Python >= 3.10 required (3.12 recommended for onnx2tf>=2.5.0). Found $("$BASE_PY" --version)." >&2
  exit 1
elif [ "$PY_OK" = "2" ]; then
  echo "[WARN] Detected $("$BASE_PY" --version); onnx2tf>=2.5.0 officially requires Python >=3.12 (Colab default). Attempting install..."
fi

if [ -n "${SSCMA_PYTHON:-}" ] && [ -x "$SSCMA_PYTHON" ]; then
  PYTHON_BIN="$SSCMA_PYTHON"
  VENV_DIR="$(dirname "$(dirname "$PYTHON_BIN")")"
else
  if [ -d /content ]; then
    VENV_DIR="/content/venv_sscma"
  else
    VENV_DIR="$APP_DIR/.venv-sscma"
  fi
  if [ ! -x "$VENV_DIR/bin/python" ]; then
    echo "  [INFO] Creating Python virtualenv at $VENV_DIR (bypasses PEP 668)..."
    "$BASE_PY" -m venv "$VENV_DIR" --system-site-packages
  fi
  PYTHON_BIN="$VENV_DIR/bin/python"
fi
echo "  [OK] Python runtime: $("$PYTHON_BIN" --version) ($PYTHON_BIN)"

SSCMA_DIR="${SSCMA_DIR:-/content/ModelAssistant}"
export SSCMA_DIR
if [ -d "$SSCMA_DIR" ] && [ ! -f "$SSCMA_DIR/tools/train.py" ]; then
  echo "  [WARN] Existing $SSCMA_DIR is incomplete; refreshing clone..."
  rm -rf "$SSCMA_DIR"
fi
if [ ! -d "$SSCMA_DIR" ]; then
  retry_cmd git clone --depth 1 https://github.com/Seeed-Studio/ModelAssistant.git "$SSCMA_DIR"
fi

export PIP_DISABLE_PIP_VERSION_CHECK=1
export MPLBACKEND="Agg"
# Pin setuptools==81.0.0 to avoid setuptools 82+/84+ conflicts
"$PYTHON_BIN" -m pip install -q --upgrade pip "setuptools==81.0.0" wheel packaging pyserial
retry_cmd "$PYTHON_BIN" -m pip install -q --prefer-binary --upgrade-strategy only-if-needed -r "$SSCMA_DIR/requirements.txt"

# Always isolate onnx2tf (tf_converter backend) in its own venv.
# Removes the broken flatbuffer_direct path and isolates flatbuffers==25.12.19 (onnx2tf) from flatbuffers==24.3.25 (ethos-u-vela==4.2.0).
if [ -d /content ]; then
  TF_EXPORT_VENV="/content/venv_tf_export"
else
  TF_EXPORT_VENV="$APP_DIR/.venv-tf-export"
fi
SYS_PY="$(command -v python3 || true)"
if [ -n "$SYS_PY" ] && "$SYS_PY" -c "import tensorflow" >/dev/null 2>&1; then
  if [ ! -x "$TF_EXPORT_VENV/bin/python" ]; then
    echo "  [INFO] Creating isolated TF export virtualenv at $TF_EXPORT_VENV (inherits system TensorFlow)..."
    "$SYS_PY" -m venv "$TF_EXPORT_VENV" --without-pip --system-site-packages
  fi
  TF_EXPORT_PYTHON="$TF_EXPORT_VENV/bin/python"
  # Keep --python BEFORE install subcommand (required by pip >= 23) and bypass missing ensurepip on Colab Python 3.13
  retry_cmd "$SYS_PY" -m pip --python "$TF_EXPORT_PYTHON" install -q --prefer-binary --upgrade-strategy only-if-needed \
    "onnx2tf==2.6.8" onnx onnxruntime onnx-graphsurgeon sng4onnx sne4onnx onnxoptimizer onnxsim ai-edge-litert tf-keras
else
  if [ ! -x "$TF_EXPORT_VENV/bin/python" ]; then
    echo "  [INFO] Creating isolated TF export virtualenv at $TF_EXPORT_VENV (installing TensorFlow)..."
    "$BASE_PY" -m venv "$TF_EXPORT_VENV"
  fi
  TF_EXPORT_PYTHON="$TF_EXPORT_VENV/bin/python"
  retry_cmd "$TF_EXPORT_PYTHON" -m pip install -q --upgrade pip "setuptools==81.0.0" wheel packaging
  retry_cmd "$TF_EXPORT_PYTHON" -m pip install -q --prefer-binary --upgrade-strategy only-if-needed \
    tensorflow tf-keras "onnx2tf==2.6.8" onnx onnxruntime \
    onnx-graphsurgeon sng4onnx sne4onnx onnxoptimizer onnxsim ai-edge-litert opencv-python-headless
fi
"$TF_EXPORT_PYTHON" - <<'PYTF'
import inspect, tensorflow as tf, onnx, onnxsim, onnx2tf, ai_edge_litert, tf_keras
from onnx2tf import onnx2tf as _o2t_mod
sig = inspect.signature(_o2t_mod.convert)
assert "tflite_backend" in sig.parameters, f"onnx2tf.convert missing tflite_backend parameter (got {list(sig.parameters)[:15]})"
print(f"  [OK] Isolated tf_converter venv verified: tf={tf.__version__}, onnx2tf={onnx2tf.__version__}")
PYTF
export TF_EXPORT_PYTHON

# Remove legacy onnx2tf / flatbuffer_direct converter packages from venv_sscma so flatbuffers==24.3.25 stays clean for Vela 4.2.0
"$PYTHON_BIN" -m pip uninstall -y onnx2tf ai-edge-litert onnx-graphsurgeon sng4onnx sne4onnx onnxoptimizer >/dev/null 2>&1 || true
retry_cmd "$PYTHON_BIN" -m pip install -q --prefer-binary --upgrade-strategy only-if-needed \
  "numpy>=1.23.0,<2.3.0" "ethos-u-vela==4.2.0" "flatbuffers==24.3.25" six onnx onnxsim

"$PYTHON_BIN" -m pip install -q --no-build-isolation -e "$SSCMA_DIR" --no-deps || \
  "$PYTHON_BIN" -m pip install -q -e "$SSCMA_DIR" --no-deps || true

"$PYTHON_BIN" -m py_compile server/workers/train_sscma.py
"$PYTHON_BIN" - <<PYVERIFY
import os, sys
os.environ["MPLBACKEND"] = "Agg"
from pathlib import Path
sscma_dir = Path(os.environ["SSCMA_DIR"])
sys.path.insert(0, str(sscma_dir))
assert (sscma_dir / "tools" / "export.py").exists(), "Missing tools/export.py"
assert (sscma_dir / "tools" / "vela_config.ini").exists(), "Missing tools/vela_config.ini"
import numpy as np
import torch, cv2, PIL, onnx, onnxsim, flatbuffers, mmengine, sscma
assert hasattr(torch, "kthvalue"), "PyTorch kthvalue missing for Conv2d L1 pruning"
major_minor = tuple(int(x) for x in np.__version__.split(".")[:2])
assert (1, 23) <= major_minor < (2, 3), f"Incompatible numpy {np.__version__}"
print(f"  [OK] Pruning + Vela toolchain verified: torch={torch.__version__}, numpy={np.__version__}, cuda={torch.cuda.is_available()}, tf_export={os.environ.get('TF_EXPORT_PYTHON')}")
PYVERIFY

VELA_PATH="$(command -v vela || true)"
if [ -f "$VENV_DIR/bin/vela" ]; then
  run_root ln -sf "$VENV_DIR/bin/vela" /usr/local/bin/vela >/dev/null 2>&1 || true
  VELA_PATH="$VENV_DIR/bin/vela"
fi
"$VELA_PATH" --version

# 6. Install cloudflared (auto-detect x86_64/arm64) for HTTPS WebSerial tunnel
if [ "$SETUP_ONLY" -eq 1 ]; then
  echo "================================================================"
  echo " Setup & Verification COMPLETE (--setup-only). Ready to run:"
  echo "   PORT=3000 NODE_ENV=production APP_ROOT=\"$APP_DIR\" SSCMA_DIR=\"$SSCMA_DIR\" SSCMA_PYTHON=\"$PYTHON_BIN\" TF_EXPORT_PYTHON=\"$TF_EXPORT_PYTHON\" VELA_PATH=\"$VELA_PATH\" WORKSPACE_MODELS_DIR=\"$APP_DIR/workspace_models\" npm start"
  echo "================================================================"
  exit 0
fi

echo "[6/6] Ensuring cloudflared & starting Grove Vision Studio..."
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) CF_ARCH="amd64" ;;
  aarch64|arm64) CF_ARCH="arm64" ;;
  *)
    echo "[ERROR] Unsupported CPU architecture for cloudflared: $ARCH" >&2
    exit 1
    ;;
esac

if ! command -v cloudflared >/dev/null 2>&1; then
  retry_cmd run_root curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}" -o /usr/local/bin/cloudflared
  run_root chmod +x /usr/local/bin/cloudflared
fi

# Clean up any leftover listener on port 3000
if command -v fuser >/dev/null 2>&1; then
  fuser -k 3000/tcp >/dev/null 2>&1 || true
elif command -v lsof >/dev/null 2>&1; then
  lsof -ti:3000 | xargs -r kill -9 >/dev/null 2>&1 || true
fi
sleep 1

SERVER_LOG="$APP_DIR/.data/logs/grove_vision_studio.log"
mkdir -p "$APP_DIR/.data/logs"
PORT=3000 NODE_ENV=production APP_ROOT="$APP_DIR" SSCMA_DIR="$SSCMA_DIR" SSCMA_PYTHON="$PYTHON_BIN" \
  TF_EXPORT_PYTHON="$TF_EXPORT_PYTHON" VELA_PATH="$VELA_PATH" MPLBACKEND="Agg" \
  WORKSPACE_MODELS_DIR="$APP_DIR/workspace_models" ARDUINO_CLI_PATH="$ARDUINO_CLI_PATH" \
  npx tsx server.ts > "$SERVER_LOG" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

echo "Waiting for server health check on http://127.0.0.1:3000/api/health?refresh=1..."
READY=0
for _ in $(seq 1 30); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "[ERROR] Grove Vision Studio server crashed during startup! Last logs:" >&2
    tail -n 40 "$SERVER_LOG" >&2 || true
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:3000/api/health?refresh=1" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo "[ERROR] Server did not respond within 30s. Last logs:" >&2
  tail -n 40 "$SERVER_LOG" >&2 || true
  exit 1
fi

HEALTH_JSON="$(curl -s "http://127.0.0.1:3000/api/health?refresh=1")"
echo "Health: $HEALTH_JSON"
curl -fsS "http://127.0.0.1:3000/api/model-workspaces" >/dev/null && echo "  [OK] /api/model-workspaces endpoint ready (workspace_models/)."
echo "Launching Cloudflare HTTPS tunnel for WebSerial support..."
cloudflared tunnel --url http://127.0.0.1:3000
