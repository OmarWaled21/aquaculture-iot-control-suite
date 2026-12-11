# Aquaculture IoT Control Suite - System Architecture

## 1. High-Level Multi-Tier Architecture

The **Aquaculture IoT Control Suite** is a deterministic, cyber-physical control and bio-economics digital twin for commercial fish farming ponds (`POND-01` North Nursery Pond and `POND-02` South Grow-Out Pond). It coordinates three decoupled architectural layers:

1. **Presentation & Supervisory Console (`frontend/`)**: Next.js 16 + TypeScript + Tailwind CSS dashboard (`AquaDashboard`) composed of modular panels (`PondTelemetryPanel`, `AeratorControlMatrix`, `FeederSafetyPanel`, `CycleFinancePanel`, `AquaAlertLog`), driven by `useAquaSuite` and `AquaApiClient` (`IAquaApiClient`) with automatic fallback to a deterministic client-side `AquaOfflineSimulator`.
2. **Backend Domain & Simulation Engine (`backend/`)**: FastAPI + Pydantic v2 + SQLAlchemy 2.0 (SQLite / PostgreSQL compatible) executing the 5-tier `AeratorService`, `FeederService`, `FertigationService`, `FinanceService`, species/stage `presets`, and `AquaSimulatorService` over REST (`/api/aqua/*`) and live WebSockets (`/ws/aqua`).
3. **ESP32 Edge Control Core (`firmware/`)**: Pure C++17 hardware-independent domain library (`firmware/include/AquaControlLogic.h`) paired with Arduino/FreeRTOS hardware bindings (`firmware/src/main.cpp`), host-native Unity tests (`firmware/test/test_native/test_aqua_logic.cpp`), and a sanitized configuration template (`firmware/include/Config.h.example`) for ST7920 GLCD EMI-guarded relays, external 555 hardware watchdog, DS3231 RTC boot-recovery, RS485 Modbus RTU sensors, HX711 feeder load-cell verification, and EC/pH dosing relays.

```mermaid
flowchart TD
    subgraph UI["Frontend Supervisory Console (Next.js + TypeScript)"]
        Dash["AquaDashboard"]
        Panels["PondTelemetryPanel / AeratorControlMatrix / FeederSafetyPanel / CycleFinancePanel / AquaAlertLog"]
        Hook["useAquaSuite Hook"]
        ApiClient["AquaApiClient (IAquaApiClient)"]
        OfflineSim["AquaOfflineSimulator (Client Fallback)"]
        Dash --> Panels
        Dash --> Hook
        Hook --> ApiClient
        ApiClient -->|Backend Unreachable| OfflineSim
    end

    subgraph Backend["FastAPI Domain Engine (Python 3.12)"]
        Routes["REST (/api/aqua/*) & WebSocket (/ws/aqua)"]
        SimSvc["AquaSimulatorService"]
        AerSvc["AeratorService (5-Tier + Dual Sync)"]
        FeedSvc["FeederService (Safety FSM + 90% Verify)"]
        FertSvc["FertigationService (5s Pulse / 30s Cooldown)"]
        FinSvc["FinanceService (Trapezoidal kWh & Slab Billing)"]
        Presets["Biological Presets (Tilapia / Sea Bass)"]
        Repo["IAquaRepository (SQLAlchemyAquaRepository)"]
        DB[("SQLite / PostgreSQL ORM")]
        Routes --> SimSvc
        SimSvc --> AerSvc
        SimSvc --> FeedSvc
        SimSvc --> FertSvc
        SimSvc --> FinSvc
        SimSvc --> Presets
        SimSvc --> Repo
        Repo --> DB
    end

    subgraph Edge["ESP32 Edge Firmware (C++17 / PlatformIO)"]
        MainCpp["main.cpp (ST7920 GLCD, 555 WDT, DS3231 RTC, RS485 Modbus, MQTT/HTTP)"]
        Cfg["Config.h.example (GPIO, EMI Guard, Safety Defaults)"]
        AerEdge["AeratorPriorityEngine"]
        BootEdge["BootRecoveryCycle (NVS + Backward-Clock Guard)"]
        MedEdge["MedianFilter7 (RS485 Modbus Outlier Rejection)"]
        FertEdge["FertigationPulseController (Early Abort + Cutoff)"]
        FeedEdge["FeederSafetyMonitor (100kg Threshold + 90% Check)"]
        MainCpp --> Cfg
        MainCpp --> AerEdge
        MainCpp --> BootEdge
        MainCpp --> MedEdge
        MainCpp --> FertEdge
        MainCpp --> FeedEdge
    end

    ApiClient <-->|REST JSON + 1Hz WebSocket| Routes
    Backend -.->|MQTT / HTTP Telemetry Contract| Edge
```

---

## 2. 5-Tier Dual-Aerator Control Priority Hierarchy

Both the Python backend (`AeratorService`) and C++17 edge core (`AeratorPriorityEngine`) enforce a strict 5-tier priority arbitration model across dual paddlewheel aerators (`AER-1` and `AER-2`, `1500 W` each). Entering or exiting any manual mode (`MANUAL_CLASSIC`, `MANUAL_SMART`) automatically synchronizes both aerators in the pond.

```mermaid
flowchart TD
    Start(["Evaluate Pond Aerators (AER-1 & AER-2)"]) --> CheckExp{"MANUAL_SMART elapsed >= 120 min?"}
    CheckExp -->|Yes| SyncAuto["Sync Both Pond Aerators -> AUTO + Emit MANUAL_OVERRIDE_EXPIRED"]
    CheckExp -->|No| Tier1
    SyncAuto --> Tier1

    Tier1{"Tier 1: Hardware Bypass<br/>ac_detected == true AND relay_on == false?"}
    Tier1 -->|Yes| MC["Active Mode: MANUAL_CLASSIC<br/>is_on=true, power=rated_W, clear phase_loss_fault"]
    Tier1 -->|No| Tier2

    Tier2{"Tier 2: mode == MANUAL_SMART?"}
    Tier2 -->|Yes| MS["Active Mode: MANUAL_SMART<br/>Hold commanded state, increment 120-min timer"]
    Tier2 -->|No| Tier3

    Tier3{"Tier 3: mode == TIMER?"}
    Tier3 -->|Yes| TMR["Active Mode: TIMER<br/>Wrap-around window check (e.g. 22:00..05:00)"]
    Tier3 -->|No| Tier4

    Tier4{"Tier 4: mode == LUX?"}
    Tier4 -->|Yes| LUX["Active Mode: LUX<br/>ON if lux < 150 | OFF if lux > 300 | Hold deadband"]
    Tier4 -->|No| AUTO

    AUTO["Tier 5: AUTO (Biological Preset Hysteresis)<br/>ON if DO < do_min OR NH3 > nh3_max<br/>OFF if DO >= do_target AND NH3 <= nh3_safe"]

    MS --> PhaseCheck
    TMR --> PhaseCheck
    LUX --> PhaseCheck
    AUTO --> PhaseCheck

    PhaseCheck{"is_on == true AND ac_detected == false?"}
    PhaseCheck -->|">= 15.0 seconds"| Fault["Latch PHASE_LOSS_FAULT (power_watts = 0 W, CRITICAL Alert)"]
    PhaseCheck -->|"< 15.0 seconds"| Accum["Increment phase_loss_elapsed_seconds, power_watts = 0 W"]
    PhaseCheck -->|"AC Present or OFF"| Healthy["Clear phase_loss_fault, power_watts = rated_W if ON else 0 W"]
```

### Priority Summary & Failsafe Timers

| Tier | Mode | Trigger / Arbitration Rule | Failsafe / Synchronization Behavior |
| :--- | :--- | :--- | :--- |
| **Tier 1** | `MANUAL_CLASSIC` | Physical contactor bypass (`ac_detected && !relay_on`) | Overrides software timers and fault latches; emits `MANUAL_CLASSIC_BYPASS` warning |
| **Tier 2** | `MANUAL_SMART` | Operator software override | Synchronizes `AER-1` & `AER-2`; auto-expires after `120 min` (`7200 s`) back to `AUTO` |
| **Tier 3** | `TIMER` | Minute-of-day window `[start, end)` | Supports midnight wrap-around (`start > end`, default `1320 -> 300` / `22:00 -> 05:00`) |
| **Tier 4** | `LUX` | Ambient light hysteresis | Turns ON below `150 lx`, turns OFF above `300 lx`, holds previous state in deadband |
| **Tier 5** | `AUTO` | Biological preset DO/NH3 hysteresis | Turns ON when `DO < do_min` or `NH3 > nh3_max`; turns OFF only when `DO >= do_target` and `NH3 <= nh3_safe` |

---

## 3. Fish Feeder Safety State Machine (`FeederService`)

The fish feeder enforces feed inventory protection, biological water-quality interlocks, and closed-loop auger mass verification (`>= 90%` of target kg).

```mermaid
stateDiagram-v2
    [*] --> OFF: Initialized (hopper >= 100 kg, WQ safe)

    OFF --> ERROR: food_weight_kg < 100.0 kg (Low Hopper)
    ON --> ERROR: food_weight_kg < 100.0 kg (Low Hopper)
    STOPPED --> ERROR: food_weight_kg < 100.0 kg (Low Hopper)

    OFF --> STOPPED: DO < do_min OR NH3 > nh3_max OR !sensor_valid
    ON --> STOPPED: Water quality unsafe (without manual_override)
    STOPPED --> OFF: Water quality returns safe

    OFF --> ON: dispense() verified (actual >= 0.90 * target, hopper >= 100 kg)
    STOPPED --> ON: dispense(manual_override=true) with hopper >= 100 kg
    ERROR --> ON: dispense() succeeds >= 90% after hopper refill >= 100 kg

    ON --> ERROR: actual_kg < 0.90 * target_kg (dispense_fault = true)
    OFF --> ERROR: actual_kg < 0.90 * target_kg (dispense_fault = true)

    ERROR --> OFF: Hopper >= 100 kg AND dispense_fault cleared AND WQ safe
```

### Feeder Interlock Precedence

1. **Hopper Minimum Weight (`< 100.0 kg`)**: Transitions unconditionally to `ERROR` and blocks dispensing **even when `manual_override = true`**, preventing dry auger operation.
2. **Dispense Mass Verification (`actual_kg < 0.9 * target_kg`)**: Latches `dispense_fault = true` and `ERROR`, raising a `FEEDER_ERROR` critical alert.
3. **Water Quality Safety Interlock**: When `sensor_valid == false`, `DO < do_min_mg_l`, or `NH3 > nh3_max_mg_l`, transitions to `STOPPED` (`FEEDER_INTERLOCK_STOPPED`) unless an operator explicitly sets `manual_override = true`.

---

## 4. EC/pH Fertigation Pulse & Edge Boot-Recovery Architecture

### Backend & Edge Fertigation Hysteresis
- **Safety Cutoff**: `sensor_valid == false` (or `NaN` in C++17) immediately forces `ec_dosing_active = false`, `ph_dosing_active = false`, sets `safety_cutoff = true`, and emits `FERTIGATION_SENSOR_CUTOFF`.
- **Periodic Pulse & Cooldown**: Dosing pulses run for `5.0 s` (`5000 ms`) followed by a mandatory `30.0 s` (`30000 ms`) inter-pulse cooldown (`FERTIGATION_PULSE_COOLDOWN_SECONDS`).
- **Early Hysteresis Abort**: In C++17 `FertigationPulseController`, EC and pH Down relays are mutually exclusive and abort immediately mid-pulse if `EC >= maxEcMsCm` or `pH <= minPh`.

### Edge Hardware Protection (`Config.h.example` & `AquaControlLogic.h`)
- **ST7920 GLCD EMI Guard**: Firmware pulls `PIN_GLCD_CS` (`GPIO 5`) LOW for `50 us` prior to relay switching and waits `25 ms` post-switch to prevent inductive flyback corruption on the SPI bus.
- **External 555 Hardware Watchdog**: Heartbeat pulse driven on `GPIO 4` every `2000 ms` to recover from MCU lockups.
- **NVS `BootRecoveryCycle`**: Persists `cyclePhaseStartUnix` and `cycleIsOnPhase` to NVS so power restoration resumes only the remaining seconds of the active phase (`O(1)` modulo fast-forward across extended outages plus backward-clock protection).
- **7-Sample `MedianFilter7`**: Rejects transient RS485 Modbus RTU sensor spikes across water-quality (`MODBUS_SLAVE_WQ = 1`) and lux (`MODBUS_SLAVE_LUX = 2`) probes.

---

## 5. Trapezoidal Energy Integration & Cycle Bio-Economics Formulas

Implemented symmetrically in `backend/app/services/finance_service.py` and `frontend/src/utils/economics.ts`:

### 5.1 Trapezoidal Energy Integration ($\text{kWh}$)
Over each simulation step $\Delta t$ (seconds) with pond load transitioning from $W_{\text{old}}$ to $W_{\text{new}}$ (Watts):

$$\Delta E_{\text{kWh}} = \frac{\left(\frac{W_{\text{old}} + W_{\text{new}}}{2}\right) \cdot \left(\frac{\Delta t}{3600}\right)}{1000}$$

### 5.2 Progressive 5-Tier Commercial Electricity Slab Tariff
Cumulative pond/cycle energy $E_{\text{kWh}}$ is billed across progressive slabs (`COMMERCIAL_ELECTRICITY_SLABS`):

| Slab Tier | Cumulative $\text{kWh}$ Range | Tariff Rate (per $\text{kWh}$) |
| :--- | :--- | :--- |
| **Slab 1** | $0 \le E \le 100$ | `0.65` |
| **Slab 2** | $100 < E \le 250$ | `1.20` |
| **Slab 3** | $250 < E \le 600$ | `1.40` |
| **Slab 4** | $600 < E \le 1000$ | `1.55` |
| **Slab 5** | $E > 1000$ | `1.60` |

### 5.3 Cycle Bio-Economics KPIs

- **Cycle Week**:
  $$\text{Cycle Week} = \max\left(1, \left\lfloor \frac{\text{days\_elapsed}}{7} \right\rfloor + 1\right)$$
- **Expected Harvest Biomass ($\text{kg}$)**:
  $$\text{Biomass}_{\text{kg}} = N_{\text{fingerlings}} \cdot \left(1 - \frac{M_{\%}}{100}\right) \cdot \frac{W_{\text{target,g}}}{1000}$$
- **Total Cycle Cost**:
  $$\text{Cost}_{\text{total}} = \sum_{i} \text{Cost}_{\text{ops}, i} + \text{Cost}_{\text{elec}}$$
- **Projected Revenue & Profit**:
  $$\text{Revenue} = \text{Biomass}_{\text{kg}} \cdot P_{\text{market/kg}}, \qquad \text{Profit} = \text{Revenue} - \text{Cost}_{\text{total}}$$
- **Production Cost per $\text{kg}$**:
  $$\text{Cost/kg} = \begin{cases} \dfrac{\text{Cost}_{\text{total}}}{\text{Biomass}_{\text{kg}}} & \text{if } \text{Biomass}_{\text{kg}} > 0 \\ 0 & \text{otherwise} \end{cases}$$
- **Return on Investment ($\text{ROI}_{\%}$)**:
  $$\text{ROI}_{\%} = \begin{cases} \dfrac{\text{Profit}}{\text{Cost}_{\text{total}}} \times 100 & \text{if } \text{Cost}_{\text{total}} > 0 \\ 0 & \text{otherwise} \end{cases}$$
- **Break-Even Harvest Weight ($\text{kg}$)**:
  $$W_{\text{BE}} = \begin{cases} \dfrac{\text{Cost}_{\text{total}}}{P_{\text{market/kg}}} & \text{if } P_{\text{market/kg}} > 0 \\ 0 & \text{otherwise} \end{cases}$$

---

## 6. SOLID Architecture Principles Across the Stack

| Principle | Backend Implementation (`backend/app/`) | Frontend & Firmware Implementation |
| :--- | :--- | :--- |
| **Single Responsibility (SRP)** | `AeratorService` handles 5-tier arbitration; `FeederService` enforces hopper/WQ/90% interlocks; `FertigationService` runs pulse/cooldown math; `FinanceService` computes kWh/slabs/ROI; `SQLAlchemyAquaRepository` manages ORM persistence. | `economics.ts` isolates financial & interlock calculations; `aquaSimulator.ts` isolates offline physics; UI components (`AeratorControlMatrix`, `FeederSafetyPanel`, `CycleFinancePanel`) are pure presentation views. `AquaControlLogic.h` isolates pure C++17 logic from MCU HAL. |
| **Open/Closed (OCP)** | `BIOLOGICAL_PRESETS` and `COMMERCIAL_ELECTRICITY_SLABS` registry tables allow adding new species, stages, or tariff slabs without modifying core control engines. | `PondTelemetryPanel` and `CycleFinancePanel` render dynamically from `BiologicalTargets` and `CostCategory` contracts. |
| **Liskov Substitution (LSP)** | Any `IAquaRepository` implementation (SQLite file, SQLite in-memory, PostgreSQL) can be swapped seamlessly without altering `AquaSimulatorService`. | `IAquaApiClient` allows `AquaApiClient` (live FastAPI + offline fallback) and test doubles in Vitest to substitute identically in `useAquaSuite`. |
| **Interface Segregation (ISP)** | Focused Pydantic request/response DTOs (`AeratorModeRequest`, `FeederDispenseRequest`, `TelemetryUpdateRequest`, `CycleStageRequest`, `CostCreateRequest`) keep endpoints minimal and explicit. | Each React panel receives only the exact pond slice, callbacks, and `isBusy` flag it requires rather than the full root state object. |
| **Dependency Inversion (DIP)** | `AquaSimulatorService` depends on `IAquaRepository` injected via `app/core/dependencies.py`, decoupled from concrete SQLAlchemy sessions. | `useAquaSuite` depends on the `IAquaApiClient` interface (`AquaDashboard` accepts an optional `client?: IAquaApiClient` prop for clean testing). |
