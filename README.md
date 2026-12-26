<img src="public/app-icon.svg" alt="Grove Vision Studio Icon" width="72" height="72" />

# Grove Vision Studio

**A unified, browser-based Edge AI & Embedded Vision IDE for the Seeed Studio Grove Vision AI Module V2 (Himax WiseEye2 HX6538 + Arm Ethos-U55 NPU) paired with the Seeed Studio XIAO ESP32S3.**

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Muhammad-Yunus/GroveVisionStudio/blob/main/Grove_Vision_Studio_Colab_Runtime.ipynb)
[![React 19](https://img.shields.io/badge/React-19-0078D4?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Fluent UI v9](https://img.shields.io/badge/Fluent%20UI-v9-0078D4?style=flat-square)](https://react.fluentui.dev/)
[![Target MCU](https://img.shields.io/badge/Target-XIAO%20ESP32S3%20%2B%20HX6538-0F766E?style=flat-square&logo=espressif&logoColor=white)](https://wiki.seeedstudio.com/grove_vision_ai_v2/)
[![SSCMA & Vela](https://img.shields.io/badge/Edge%20ML-Seeed%20SSCMA%20%2B%20Ethos--U55%20Vela-107C10?style=flat-square)](https://github.com/Seeed-Studio/ModelAssistant)
[![Colab T4 Runtime](https://img.shields.io/badge/Runtime-Google%20Colab%20T4%20%2B%20ngrok-F9AB00?style=flat-square&logo=googlecolab&logoColor=white)](./Grove_Vision_Studio_Colab_Runtime.ipynb)
[![SQLite + Drizzle](https://img.shields.io/badge/DB-SQLite%20%2B%20Drizzle%20ORM-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://orm.drizzle.team/)
[![Local Project Storage](https://img.shields.io/badge/Storage-Local%20Project%20Folders-D97706?style=flat-square)](./.data/projects)

---

## Screenshots

### Main Workbench — Node Block Editor & Hardware Digital Twin
Visual pipeline builder with **22 ESP32-S3 compilable nodes**, **10 ready-to-deploy presets**, an interactive Front/Back **Grove Vision AI V2 + XIAO ESP32S3 + OV5647** pinout digital twin, and live WebSerial video/telemetry controls.

![Grove Vision Studio Block Editor View](docs/main-block-editor.png)

### Arduino C++17 Code View (1:1 Deterministic Sync)
Light-themed Monaco C++17 code view deterministically synchronized with the node graph, generating real `Seeed_Arduino_SSCMA.h`, `WiFi.h`, `WebServer.h`, `ESPmDNS.h`, `ESP32Servo.h`, `SD.h`, IoU tracker, tripwire line counter, and HTML5 Canvas overlay sketches ready for `arduino-cli` compilation.

![Grove Vision Studio Code View](docs/main-code-view.png)

### Train ML — End-to-End SSCMA + Ethos-U55 Vela Pipeline
Four-stage embedded vision training workflow powered by **Seeed-Studio/ModelAssistant (SSCMA)** and **Arm Ethos-U Vela**: (1) USB Frame Acquisition & Bounding-Box Annotation (COCO JSON), (2) ModelAssistant Config (`Swift-YOLO`, `FOMO`, `MobileNetV2`, `Pose`), (3) Training + Pruning + INT8 PTQ/QAT, and (4) `vela` compilation + browser **XMODEM-1K** `.tflite` flashing.

![Grove Vision Studio Model Training View](docs/training-model-view.png)

---

## Key Capabilities

- **22 Compilable Node Blocks across 5 Categories**:
  - *Sources*: `Camera OV5647 Input`
  - *AI & Edge ML*: `YOLO-Swift Object Detector`, `FOMO Centroid Detector`, `Pose / Point Estimation`, `Image Classification`
  - *Transport & Protocols*: `SSCMA UART Client`, `SSCMA I2C Client`
  - *Tracking, Counting & Logic*: `Class & Score Filter`, `ROI Zone Intrusion`, `Object Tracker (IoU + ID)`, `Object Counter & Tripwire`, `Debounce / Hysteresis Gate`
  - *XIAO ESP32S3 & Web*: `WiFi AP / Station`, `mDNS (.local Discovery)`, `XIAO ESP32S3 WebServer`, `Web Preview Canvas Drawer`, `PWM Servo Pan Tracker`, `LED / Buzzer Alert`, `GPIO Relay / Pin Trigger`, `microSD CSV Logger`, `USB Serial Telemetry (JSON)`, `HTTP Webhook Alert`
- **10 Built-in Project Presets**:
  `YOLO-Swift`, `Object Tracking & Counting`, `ROI Smart Surveillance`, `Auto Pan-Tilt Gimbal`, `People Flow + SD Audit`, `Factory Defect Webhook`, `LAN Vision Station (.local)`, `FOMO Tiny Object`, `Pose Keypoints`, `Edge Image Classifier`.
- **Direct Browser Hardware Control (WebSerial)**:
  - Live `AT+INVOKE` stream decoding (`240x240` JPEG frame + bounding boxes, keypoints, classes, NPU perf latency) with threshold sliders (`AT+TSCORE`, `AT+TIOU`).
  - Browser-native **XMODEM-1K** `.tflite` Vela model flashing directly to the Himax WiseEye2 HX6538.
  - Browser-native **`esptool-js`** firmware flashing (`bootloader.bin`, `partitions.bin`, `sketch.ino.bin`) directly to the XIAO ESP32S3.

---

## Project Structure

```text
GroveVisionStudio/
├── docs/                                    # Real application screenshots for documentation
│   ├── main-block-editor.png
│   ├── main-code-view.png
│   └── training-model-view.png
├── server/                                  # Express backend services & Python ML worker
│   ├── db.ts                                # SQLite (better-sqlite3) + Drizzle ORM
│   ├── gemini.ts                            # Server-side @google/genai assistant integration
│   ├── storage.ts                           # 1:1 local project-folder storage (atomic writes + safe paths)
│   └── workers/
│       └── train_sscma.py                   # Real SSCMA training, pruning, TFLite INT8 & Vela compiler
├── src/                                     # React 19 + TypeScript + Fluent UI v9 frontend
│   ├── codegen/
│   │   └── arduinoGenerator.ts              # 22 node generators, 10 presets & validator
│   ├── components/
│   │   ├── AiAssistantDrawer.tsx            # Optional node/AT-command engineering helper
│   │   ├── BottomConsole.tsx                # System Log, Serial Monitor, Build, Colab Worker tabs
│   │   ├── CodeEditorPane.tsx               # Light-theme Monaco C++17 editor + arduino-cli trigger
│   │   ├── DeviceDigitalTwin.tsx            # Interactive Front/Back Grove V2 + XIAO S3 + OV5647 twin
│   │   ├── NodeFlowEditor.tsx               # White dot-grid @xyflow/react v13 node canvas
│   │   ├── RightDebugPane.tsx               # WebSerial live video/detection HUD & node inspector
│   │   └── TrainMlWorkspace.tsx             # 4-step COCO annotation -> SSCMA -> Vela pipeline
│   ├── db/
│   │   ├── drizzle.config.ts                # Drizzle Kit configuration
│   │   └── schema.ts                        # SQLite schema (projects, datasets, builds, jobs)
│   ├── hardware/
│   │   ├── espFlasher.ts                    # esptool-js XIAO ESP32S3 USB flashing
│   │   ├── sscmaSerial.ts                   # WebSerial SSCMA AT-protocol client & ESP monitor
│   │   └── xmodemFlasher.ts                 # XMODEM-1K .tflite flasher for Grove Vision V2
│   ├── types/
│   │   └── studio.ts                        # Shared TypeScript interfaces
│   ├── App.tsx                              # 4-pane Fluent Blue workbench shell
│   ├── index.css                            # Tailwind CSS v4 + light React Flow styling
│   └── main.tsx                             # React entrypoint
├── Grove_Vision_Studio_Colab_Runtime.ipynb  # One-click Google Colab T4 + ngrok deployment notebook
├── colab_setup.sh                           # Shell provisioning script (Cloudflare Tunnel / Colab)
├── server.ts                                # Express + Vite dev/prod server + SSE build/train streams
├── .env.example                             # SQLite, local PROJECTS_DIR, Gemini & toolchain env template
├── .gitignore                               # Excludes node_modules, dist, .env, .data, local assets
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser Workbench (HTTPS Context)"]
        UI["React 19 + Fluent UI v9\nNodeFlow / Monaco C++ / Train ML"]
        Twin["2D Hardware Twin\nPinout & Bus Inspector"]
        Serial["WebSerial Engine\nSSCMA AT · XMODEM-1K · esptool-js"]
    end

    subgraph Tunnel["HTTPS Ingress (Colab T4)"]
        Ngrok["ngrok / Cloudflare Tunnel\n:443 -> :3000"]
    end

    subgraph Backend["Express + Worker Host (server.ts :3000)"]
        API["REST + SSE APIs\n/api/projects · /api/datasets\n/api/firmware · /api/training"]
        Cli["arduino-cli\nesp32:esp32s3 + Seeed_Arduino_SSCMA"]
        Worker["Python T4 Worker\ntrain_sscma.py + ethos-u-vela"]
    end

    subgraph Persistence["Persistence Layer"]
        DB[("SQLite\nDrizzle ORM")]
        S3[("Project Folders\n./.data/projects/<id>/")]
    end

    subgraph Hardware["Edge Hardware over USB"]
        GV2["Grove Vision AI V2\nHimax HX6538 + Ethos-U55 + OV5647"]
        XIAO["XIAO ESP32S3\nWiFi · Tracker · Servo · SD · WebUI"]
    end

    UI <--> Ngrok
    Ngrok <--> API
    API --> Cli
    API --> Worker
    API <--> DB
    API <--> S3
    Worker --> S3
    Serial <-->|"UART 921600 / XMODEM"| GV2
    Serial <-->|"USB CDC / esptool"| XIAO
    GV2 <-->|"UART / I2C (SSCMA)"| XIAO
```

### Runtime Flow
1. **Graph -> Firmware**: Editing nodes or choosing a preset in `NodeFlowEditor` deterministically updates the C++17 Arduino sketch (`arduinoGenerator.ts`) and synchronizes UART/I2C pin mappings on `DeviceDigitalTwin`.
2. **Firmware Compile & Flash**: Clicking **Deploy & Flash** sends the `.ino` source to `POST /api/firmware/compile`, compiles via `arduino-cli` (`esp32:esp32:XIAO_ESP32S3`), streams build logs over SSE, stores `bootloader.bin` / `partitions.bin` / `sketch.ino.bin` / `build.log` inside `.data/projects/<projectId>/firmware/builds/<buildId>/`, and flashes the XIAO ESP32S3 directly from Chrome/Edge via `esptool-js`.
3. **Training & Vela Compilation**: Annotated COCO samples are persisted to SQLite + `.data/projects/<projectId>/datasets/<datasetId>/`, then `train_sscma.py` executes real **ModelAssistant** training, structured pruning, simplified ONNX export, **TensorFlow-backed INT8 quantization** (`onnx2tf==2.6.8 --tflite_backend tf_converter` in an isolated `.venv-tf-export` / `venv_tf_export` environment to prevent `flatbuffer_direct` corruption on Grove Vision AI V2 and `flatbuffers` version conflicts), and **`ethos-u-vela==4.2.0`** NPU compilation (`--accelerator-config ethos-u55-64`). The resulting `*_vela.tflite` is saved in `.data/projects/<projectId>/models/<jobId>/` and flashed to Grove Vision AI V2 via **XMODEM-1K**.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Fluent UI v9 (`@fluentui/react-components`), Tailwind CSS v4, Lucide Icons |
| **Visual Editors** | `@xyflow/react` v13 (Node Graph), `@monaco-editor/react` (C++17 Light Theme) |
| **Hardware Protocols** | WebSerial API, `esptool-js`, custom XMODEM-1K flasher, SSCMA AT Protocol (`AT+INVOKE`, `AT+TSCORE`, `AT+TIOU`) |
| **Backend Server** | Node.js 22, Express 4, Server-Sent Events (SSE), `tsx`, Vite 8 |
| **Database & Storage** | SQLite (`better-sqlite3` + Drizzle ORM), 1:1 Local Project Folders (`PROJECTS_DIR`, default `./.data/projects`) |
| **Edge ML & Firmware** | Seeed-Studio/ModelAssistant (SSCMA), PyTorch, TensorFlow + `onnx2tf==2.6.8` (`tf_converter` INT8), `ethos-u-vela==4.2.0`, `arduino-cli` |
| **Optional AI Helper** | Google Gemini (`@google/genai`) server-side proxy |

---

## How to Build

### Prerequisites
- **Node.js 20+** (Node 22 LTS recommended) & `npm`
- **Python 3.10+** (3.12 recommended for local ML training using two isolated venvs: `.venv-sscma` with PyTorch + `ModelAssistant` + `ethos-u-vela==4.2.0` + `flatbuffers==24.3.25`, and `.venv-tf-export` with TensorFlow + `onnx2tf==2.6.8` `tf_converter`; auto-discovered or configured via `TF_EXPORT_PYTHON`)
- **`arduino-cli`** with `esp32:esp32` core, `ArduinoJson`, and `Seeed Arduino SSCMA` library (if compiling firmware locally)
- Chromium-based browser (**Chrome** or **Edge**) over **HTTPS** or `http://localhost` for WebSerial access

### Local Setup & Production Build

1. **Install dependencies** (include devDependencies for `vite` & `tsc` even if `NODE_ENV=production` is set):
   ```bash
   NPM_CONFIG_PRODUCTION=false npm install --include=dev --legacy-peer-deps
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Update `.env` if you want to customize `SQLITE_DB_PATH` (defaults to `./.data/studio.db`), `PROJECTS_DIR` (defaults to `./.data/projects`, mirroring every project 1:1 with `project.json`, `firmware/`, `datasets/`, and `models/`), or optional `GEMINI_API_KEY`.

3. **Run in Development Mode**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

4. **Type-check & Production Build**:
   ```bash
   npm run lint
   npm run build
   NODE_ENV=production npm start
   ```

### Windows PowerShell Setup & Diagnostics
Run the interactive Windows installer script to check system diagnostics, confirm each missing dependency before installation (Git, Node.js 22 LTS, optional VS 2022 C++ Build Tools, Arduino CLI + `esp32:esp32` + `ArduinoJson` + `Seeed Arduino SSCMA`, optional Python 3.12 + ModelAssistant + isolated **`.venv-sscma`** [`ethos-u-vela==4.2.0`, `flatbuffers==24.3.25`] & **`.venv-tf-export`** [TensorFlow + `onnx2tf==2.6.8` `tf_converter`]), clean up any legacy `flatbuffer_direct` packages when upgrading existing venvs, write `SSCMA_DIR` / `SSCMA_PYTHON` / `TF_EXPORT_PYTHON` / `VELA_PATH` into `.env`, verify `npm install` / `lint` / `build` / SQLite / smoke compile, and capture detailed redacted logs:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
```

Useful flags:
- `-SkipML`: Skip optional Python / SSCMA / TF Export / Arm Ethos-U Vela installation (~3–5 GB)
- `-SkipArduino`: Skip Arduino CLI & ESP32-S3 core installation
- `-SetupOnly`: Verify and build without launching the server
- `-StartServer`: Launch the server and poll `/api/health` immediately
- `-Yes`: Auto-confirm installation prompts (non-interactive mode)
- `-Port 3000`: Override HTTP server port

All installer logs, PowerShell transcripts, and rotating JSONL runtime server logs are written to `.data/logs/` (secrets redacted automatically).

`setup-windows.ps1` records only newly installed dependencies in `.data/install-manifest.json`. To cleanly uninstall (including `.venv-sscma` and `.venv-tf-export`) without touching pre-existing system tools (like existing Python, Node.js, Git, or VS Build Tools):
```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-windows.ps1 -DryRun   # preview only
powershell -ExecutionPolicy Bypass -File .\uninstall-windows.ps1           # interactive safe uninstall
```
Optional flags: `-AppOnly` (remove only app-local folders), `-RemoveData` (also prompt to delete `.env`, `.data/projects/`, and `.data/studio.db`), `-Yes` (auto-confirm non-user-data removals).

---

## How to Deploy

### Option A: Google Colab T4 GPU + ngrok (Recommended for Training & WebSerial)

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Muhammad-Yunus/GroveVisionStudio/blob/main/Grove_Vision_Studio_Colab_Runtime.ipynb)

WebSerial (`navigator.serial`) requires an HTTPS origin when accessed remotely. The included [`Grove_Vision_Studio_Colab_Runtime.ipynb`](Grove_Vision_Studio_Colab_Runtime.ipynb) notebook provisions everything inside a free Google Colab T4 GPU runtime:

1. Click **Open in Colab** above (or upload/clone this repository into Google Colab and select **Runtime -> Change runtime type -> T4 GPU**).
2. Open **`Grove_Vision_Studio_Colab_Runtime.ipynb`** and set your `NGROK_AUTHTOKEN` (plus optional `SQLITE_DB_PATH`, `PROJECTS_DIR`, and `GEMINI_API_KEY` values).
3. Run the notebook cells sequentially:
   - Installs **Node.js 22 LTS** and runs `NPM_CONFIG_PRODUCTION=false npm install --include=dev --legacy-peer-deps`
   - Installs **`arduino-cli`**, the `esp32:esp32` board core, `ArduinoJson`, and **`Seeed Arduino SSCMA`** (with XIAO ESP32S3 smoke compile)
   - Clones **Seeed-Studio/ModelAssistant** (`SSCMA`), sets up isolated **`/content/venv_sscma`** (`ethos-u-vela==4.2.0`, `flatbuffers==24.3.25`) and **`/content/venv_tf_export`** (`onnx2tf==2.6.8` `tf_converter`, reusing Colab's preinstalled TensorFlow), removes any legacy `flatbuffer_direct` packages, and verifies Python worker imports (`server/workers/train_sscma.py`)
   - Bootstraps `.env`, validates `npm run lint && npm run build`, and starts the production Express + worker server (`npm start` on port `3000`, passing `TF_EXPORT_PYTHON` and `VELA_PATH`)
   - Launches a **`pyngrok`** HTTPS tunnel and prints the public `https://*.ngrok-free.app` IDE URL.

### Option B: Cloudflare Tunnel on Colab / Linux GPU Server
If you prefer Cloudflare Quick Tunnels instead of ngrok, run the bundled setup script:
```bash
chmod +x colab_setup.sh
./colab_setup.sh               # Full setup + build + server + Cloudflare HTTPS tunnel
# Or install & verify everything without starting the tunnel:
./colab_setup.sh --setup-only
```
This provisions Node 22+, `arduino-cli` + smoke-compile, `ModelAssistant` + isolated `venv_sscma` (`ethos-u-vela==4.2.0`) & `venv_tf_export` (`onnx2tf==2.6.8` `tf_converter` — reuses system TensorFlow on Colab, or installs TensorFlow on standard Linux hosts), `.env`, builds & verifies the app, starts the Express server on port `3000` (with `/api/health` readiness check), and exposes an HTTPS `trycloudflare.com` URL.

> **Upgrading from an earlier clone?** After `git pull`, re-run **Colab Cell 3 & Cell 6** (or `./colab_setup.sh --setup-only` on Linux, or `.\setup-windows.ps1` on Windows) once to create the isolated `tf_converter` environment and clean up legacy `flatbuffer_direct` packages.
