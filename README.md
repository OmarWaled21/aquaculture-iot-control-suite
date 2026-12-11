# Aquaculture IoT Control Suite

[![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)](backend/requirements.txt)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)](backend/app/main.py)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](frontend/package.json)
[![ESP32](https://img.shields.io/badge/ESP32-C%2B%2B17_Firmware-E7352C?style=flat-square&logo=espressif&logoColor=white)](firmware/platformio.ini)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

**Aquaculture IoT Control Suite** is a cyber-physical supervisory control and bio-economics digital twin for commercial aquaculture farms (`POND-01` North Nursery Pond & `POND-02` South Grow-Out Pond). It unifies a **FastAPI + WebSocket + SQLAlchemy** simulation and control engine, a **Next.js 16 / TypeScript** supervisory console with offline simulation fallback, and a hardware-independent **ESP32 C++17** domain control library.

---

## Key Biological & Engineering Highlights

- **5-Tier Dual-Aerator Priority Arbitration (`AER-1` & `AER-2`)**
  - **Tier 1 (`MANUAL_CLASSIC`)**: Hardware contactor bypass detection (`ac_detected && !relay_on`) that overrides software timers and latches.
  - **Tier 2 (`MANUAL_SMART`)**: Operator software override with automatic **120-minute (`7200 s`) expiration** and **dual-aerator synchronization** on entry, exit, and timeout.
  - **Tier 3 (`TIMER`)**: Minute-of-day schedules supporting **midnight wrap-around** (`22:00` / `1320` -> `05:00` / `300`).
  - **Tier 4 (`LUX`)**: Ambient light hysteresis (`ON < 150 lx`, `OFF > 300 lx`).
  - **Tier 5 (`AUTO`)**: Closed-loop dissolved oxygen ($\text{DO}$) and unionized ammonia ($\text{NH}_3$) hysteresis driven by species/stage biological presets.
  - **15-Second AC Phase-Loss Protection**: Latches `PHASE_LOSS_FAULT` whenever an aerator is commanded ON without opto-isolated AC feedback for `15.0 s`.
- **Fish Feeder Safety FSM & 90% Mass Verification**
  - Enforces `OFF`, `ON`, `STOPPED`, and `ERROR` transitions across hopper inventory (`< 100.0 kg` threshold blocks even manual override), water-quality safety (`DO < do_min`, `NH3 > nh3_max`, or invalid sensor), and **90% auger dispense verification** (`actual_kg < 0.9 * target_kg`).
- **EC/pH Periodic Pulse Fertigation & Sensor Cutoff**
  - Executes `5.0 s` dosing pulses gated by a `30.0 s` inter-pulse cooldown (`FERTIGATION_PULSE_COOLDOWN_SECONDS`), with immediate safety cutoff on `sensor_valid == false` and early hysteresis abort in C++17 firmware.
- **Species/Stage Presets & Cycle Bio-Economics**
  - Dynamic biological target envelopes for **Tilapia** and **Sea Bass** across **Fingerling**, **Juvenile**, and **Grow-Out** stages.
  - Real-time **trapezoidal $\text{kWh}$ energy integration**, **5-tier progressive commercial electricity slab billing** (`0.65` to `1.60 / kWh`), and live **Cost/kg**, **ROI %**, and **Break-Even Weight (kg)** calculations persisted in SQLite/SQLAlchemy.
- **ESP32 C++17 Edge Control Core (`AquaControlLogic.h`)**
  - Pure C++17 modules for `AeratorPriorityEngine`, NVS `BootRecoveryCycle` (power-loss phase resume without re-flooding + backward-clock protection), 7-sample `MedianFilter7` for RS485 Modbus RTU probes, `FertigationPulseController`, and `FeederSafetyMonitor`, paired with ST7920 GLCD EMI guard (`50 us` CS hold, `25 ms` settle) and external 555 hardware watchdog pinout (`Config.h.example`).

---

## System Architecture

```mermaid
flowchart TD
    subgraph UI["Frontend Console (Next.js 16 + TypeScript)"]
        Dash["AquaDashboard"]
        Hook["useAquaSuite"]
        Client["AquaApiClient (IAquaApiClient)"]
        SimUI["AquaOfflineSimulator (Offline Fallback)"]
        Dash --> Hook --> Client
        Client -->|Backend Offline| SimUI
    end

    subgraph Backend["FastAPI Backend (Python 3.12)"]
        Routes["REST (/api/aqua/*) & WS (/ws/aqua)"]
        Sim["AquaSimulatorService"]
        Aer["AeratorService (5-Tier + 15s Phase-Loss)"]
        Feed["FeederService (Safety FSM + 90% Check)"]
        Fert["FertigationService (5s Pulse / 30s Cooldown)"]
        Fin["FinanceService (Trapezoidal kWh + Slabs)"]
        Repo["SQLAlchemyAquaRepository (SQLite / PostgreSQL)"]
        Routes --> Sim
        Sim --> Aer
        Sim --> Feed
        Sim --> Fert
        Sim --> Fin
        Sim --> Repo
    end

    subgraph Edge["ESP32 Edge Firmware (C++17 / PlatformIO)"]
        MainCpp["main.cpp (Wi-Fi / MQTT / RS485 Modbus / ST7920 / 555 WDT)"]
        Logic["AquaControlLogic.h"]
        Cfg["Config.h.example (EMI Guard, GPIO & Safety Defaults)"]
        MainCpp --> Logic
        MainCpp --> Cfg
    end

    Client <-->|REST JSON + 1Hz WebSocket| Routes
    Backend <-->|MQTT Telemetry & Commands| MainCpp
```

For full sequence flows, feeder `stateDiagram-v2`, trapezoidal $\text{kWh}$ & bio-economics formulas, and SOLID layering, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
cp .env.example .env
docker compose up --build
```

- **Supervisory Console UI**: `http://localhost:3000`
- **FastAPI Backend & Swagger UI**: `http://localhost:8000/docs`
- **Health Endpoint**: `http://localhost:8000/api/health`

### Option 2: Local Development

#### 1. Backend (Python 3.12 + FastAPI)
```bash
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 2. Frontend (Node.js 22 + Next.js)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

#### 3. Edge Firmware (PlatformIO)
```bash
cd firmware
cp include/Config.h.example include/Config.h
# Update Wi-Fi/MQTT placeholders in include/Config.h (never commit Config.h)
pio run -e esp32dev
```

---

## API & Firmware Overview

- **REST & WebSocket Reference**: See [docs/API.md](docs/API.md) for full request/response schemas and `curl` examples covering `/api/health`, `/api/aqua/state`, `/api/aqua/ponds/{pond_id}/aerators/{aerator_id}/mode`, `/api/aqua/ponds/{pond_id}/feeder/dispense`, `/api/aqua/ponds/{pond_id}/telemetry`, `/api/aqua/cycle/stage`, `/api/aqua/cycle/costs`, `/api/aqua/simulator/step`, and `ws://localhost:8000/ws/aqua`.
- **Firmware Domain Header & Pinout**: See `firmware/include/AquaControlLogic.h`, `firmware/src/main.cpp`, and `firmware/include/Config.h.example` for the C++17 state engines, EMI guard timings, 555 watchdog pulse (`GPIO 4`), DS3231 RTC (`I2C 21/22`), RS485 Modbus RTU (`Serial2`), and HX711 load-cell pins.

---

## Testing & CI Pipeline

GitHub Actions (`.github/workflows/ci.yml`) automates verification across all tiers:

### Backend Unit & Integration Tests
```bash
cd backend
pytest --cov=app --cov-report=term-missing
```

### Frontend Lint, Typecheck, Vitest & Build
```bash
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

### Firmware Native C++17 Unity Tests
```bash
cd firmware
pio test -e native -v
```

---

## Repository Structure

```text
aquaculture-iot-control-suite/
├── .github/workflows/
│   └── ci.yml                       # CI workflow (backend, frontend, firmware native tests)
├── backend/
│   ├── app/
│   │   ├── core/                    # Settings, DI singletons, domain exceptions
│   │   ├── models/                  # SQLAlchemy ORM models (Cycle, Pond, Aerator, Cost, Alert)
│   │   ├── repositories/            # IAquaRepository ABC & SQLAlchemyAquaRepository
│   │   ├── routes/                  # FastAPI REST endpoints (/api/*) & WS (/ws/aqua)
│   │   ├── schemas/                 # Pydantic v2 domain models, enums & request DTOs
│   │   ├── services/                # Aerator, Feeder, Fertigation, Finance, Presets, Simulator
│   │   └── main.py                  # FastAPI app factory & lifespan
│   ├── tests/
│   │   ├── unit/                    # Aerator, Feeder, Fertigation & Finance unit tests
│   │   └── integration/             # FastAPI REST, SQLite persistence & WebSocket tests
│   ├── .env.example
│   ├── Dockerfile
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── app/                     # Next.js App Router layout, styles & root page
│   │   ├── components/              # AquaDashboard, PondTelemetryPanel, AeratorControlMatrix, etc.
│   │   ├── hooks/                   # useAquaSuite state & WebSocket hook
│   │   ├── services/                # AquaApiClient & AquaOfflineSimulator
│   │   ├── types/                   # TypeScript domain contracts
│   │   ├── utils/                   # Economics, trapezoidal kWh & interlock helpers
│   │   └── __tests__/               # Vitest unit & component tests
│   ├── .env.example
│   ├── Dockerfile
│   ├── next.config.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── vitest.config.ts
├── firmware/
│   ├── include/
│   │   ├── AquaControlLogic.h       # Pure C++17 aerator, boot-recovery, median, fertigation & feeder logic
│   │   └── Config.h.example         # Sanitized ESP32 GPIO, ST7920 EMI guard, 555 WDT & MQTT template
│   ├── src/
│   │   └── main.cpp                 # ESP32 Arduino/FreeRTOS HAL, ST7920 GLCD, RS485 Modbus, NVS & MQTT
│   ├── test/test_native/
│   │   └── test_aqua_logic.cpp      # Host-native Unity C++17 unit tests (18 test cases)
│   └── platformio.ini               # esp32dev + native Unity PlatformIO environments
├── docs/
│   ├── API.md                       # Complete REST & /ws/aqua WebSocket specification
│   └── ARCHITECTURE.md              # System architecture, 5-tier & feeder diagrams, formulas & SOLID
├── .env.example
├── .gitignore
├── docker-compose.yml
└── LICENSE
```

---

## License

Released under the [MIT License](LICENSE) — Copyright (c) 2026 Omar Waled.
