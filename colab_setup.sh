#!/usr/bin/env bash
set -euo pipefail

echo "=== Grove Vision Studio — Google Colab T4 GPU Setup ==="

# 1. Install system tools & Node.js 22 if missing
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# 2. Install arduino-cli + ESP32-S3 core + Seeed_Arduino_SSCMA
if ! command -v arduino-cli >/dev/null 2>&1; then
  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh
fi

arduino-cli config init --overwrite || true
arduino-cli config set board_manager.additional_urls https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
arduino-cli core update-index
arduino-cli core install esp32:esp32
arduino-cli lib install "Seeed_Arduino_SSCMA"

# 3. Clone Seeed-Studio/ModelAssistant & install Arm Ethos-U Vela
SSCMA_DIR="${SSCMA_DIR:-/content/ModelAssistant}"
if [ ! -d "$SSCMA_DIR" ]; then
  git clone --depth 1 https://github.com/Seeed-Studio/ModelAssistant.git "$SSCMA_DIR"
fi
pip install -q -U openmim ethos-u-vela pillow
mim install -q "mmengine>=0.7.0" "mmcv>=2.0.0" "mmdet>=3.0.0"
pip install -q -e "$SSCMA_DIR" --no-deps || true
pip install -q -r "$SSCMA_DIR/requirements/mminstall.txt" || pip install -q -r "$SSCMA_DIR/requirements.txt" || true

# 4. Install Cloudflared for HTTPS tunnel (required for browser WebSerial API)
if ! command -v cloudflared >/dev/null 2>&1; then
  curl -L --output /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod +x /usr/local/bin/cloudflared
fi

# 5. Build Grove Vision Studio frontend & start Express backend on port 3000
npm install --legacy-peer-deps
npm run build

echo "Starting Grove Vision Studio server on :3000..."
PORT=3000 NODE_ENV=production npx tsx server.ts &
SERVER_PID=$!

trap "kill $SERVER_PID 2>/dev/null || true" EXIT

echo "Launching Cloudflare HTTPS tunnel for WebSerial support..."
cloudflared tunnel --url http://localhost:3000
