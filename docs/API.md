# Aquaculture IoT Control Suite - REST & WebSocket API Reference

This document specifies the complete HTTP REST and WebSocket API exposed by the FastAPI backend (`backend/app/routes/api.py`, `backend/app/routes/ws.py`) and validated with Pydantic v2 (`backend/app/schemas/aqua.py`).

Interactive OpenAPI documentation is automatically served when the backend is running:
- **Swagger UI**: `http://localhost:8000/docs`
- **ReDoc**: `http://localhost:8000/redoc`

---

## 1. Base URLs & Conventions

| Protocol | Default Local Endpoint | Description |
| :--- | :--- | :--- |
| REST API | `http://localhost:8000/api` | JSON request/response endpoints |
| WebSocket | `ws://localhost:8000/ws/aqua` | Live `AquaSnapshot` telemetry stream (1 Hz default) & command channel |

### Standard Error Responses

| HTTP Status | Condition |
| :--- | :--- |
| `400 Bad Request` | Invalid operational value (e.g., `target_kg <= 0` or `seconds <= 0` in simulator step). |
| `404 Not Found` | Referenced `pond_id` (default ponds: `POND-01`, `POND-02`) or `aerator_id` (`AER-1`, `AER-2`) does not exist. |
| `422 Unprocessable Entity` | Pydantic schema validation failure or unsupported species/growth-stage preset (`InvalidPresetError`). |

---

## 2. REST Endpoints

### 2.1 Health Check

`GET /api/health`

Returns service liveness and identity metadata.

**Example Request**
```bash
curl -s http://localhost:8000/api/health
```

**Response (`200 OK` - `HealthResponse`)**
```json
{
  "status": "ok",
  "service": "aquaculture-iot-control-suite"
}
```

---

### 2.2 Get Complete Aquaculture Snapshot

`GET /api/aqua/state`

Returns the current `AquaSnapshot` containing the simulation clock, production cycle metadata, biological presets, cycle economics, all ponds (`POND-01`, `POND-02`) with water quality telemetry, dual aerators (`AER-1`, `AER-2`), feeder status, fertigation pulse state, and active alerts.

**Example Request**
```bash
curl -s http://localhost:8000/api/aqua/state
```

**Response (`200 OK` - `AquaSnapshot`)**
```json
{
  "timestamp": "2026-12-11T09:00:00Z",
  "simulation_seconds": 0.0,
  "cycle": {
    "cycle_id": "CYCLE-2026-01",
    "species": "Tilapia",
    "growth_stage": "Juvenile",
    "days_elapsed": 14,
    "cycle_week": 3,
    "fingerlings_count": 20000,
    "mortality_pct": 5.0,
    "target_weight_g": 200.0,
    "market_price_per_kg": 4.2,
    "presets": {
      "species": "Tilapia",
      "growth_stage": "Juvenile",
      "do_min_mg_l": 4.5,
      "do_target_mg_l": 6.0,
      "nh3_max_mg_l": 0.05,
      "nh3_safe_mg_l": 0.025,
      "temp_min_c": 25.0,
      "temp_max_c": 30.0,
      "ph_min": 6.8,
      "ph_max": 8.0,
      "ec_min_ms_cm": 0.8,
      "ec_max_ms_cm": 2.0,
      "feeding_rate_pct_bw": 4.0,
      "target_weight_g": 200.0,
      "market_price_per_kg": 4.2
    },
    "economics": {
      "total_kwh": 0.0,
      "electricity_cost": 0.0,
      "operational_costs_total": 5050.0,
      "total_cost": 5050.0,
      "expected_biomass_kg": 3800.0,
      "projected_revenue": 15960.0,
      "projected_profit": 10910.0,
      "cost_per_kg": 1.3289,
      "roi_pct": 216.0396,
      "break_even_weight_kg": 1202.381,
      "cost_breakdown": {
        "FINGERLINGS": 3200.0,
        "FEED": 1850.0
      }
    },
    "costs": [
      {
        "id": 1,
        "category": "FINGERLINGS",
        "amount": 3200.0,
        "description": "Initial fingerling stocking batch",
        "created_at": "2026-12-11T09:00:00Z"
      },
      {
        "id": 2,
        "category": "FEED",
        "amount": 1850.0,
        "description": "Starter and grower pelleted feed inventory",
        "created_at": "2026-12-11T09:00:00Z"
      }
    ]
  },
  "ponds": [
    {
      "pond_id": "POND-01",
      "name": "North Nursery Pond",
      "volume_m3": 500.0,
      "telemetry": {
        "dissolved_oxygen_mg_l": 6.2,
        "ammonia_mg_l": 0.02,
        "temperature_c": 26.5,
        "ph": 7.4,
        "ec_ms_cm": 1.4,
        "lux": 450.0,
        "sensor_valid": true
      },
      "aerators": [
        {
          "aerator_id": "AER-1",
          "pond_id": "POND-01",
          "mode": "AUTO",
          "active_mode": "AUTO",
          "relay_on": false,
          "ac_detected": false,
          "is_on": false,
          "ac_fault_injected": false,
          "rated_power_watts": 1500.0,
          "power_watts": 0.0,
          "daily_runtime_seconds": 0.0,
          "manual_elapsed_seconds": 0.0,
          "manual_timeout_seconds": 7200.0,
          "phase_loss_elapsed_seconds": 0.0,
          "phase_loss_threshold_seconds": 15.0,
          "phase_loss_fault": false,
          "timer_start_minute": 1320,
          "timer_end_minute": 300,
          "current_minute_of_day": 720,
          "day_clock_seconds": 43200.0,
          "lux_on_threshold": 150.0,
          "lux_off_threshold": 300.0
        }
      ],
      "feeder": {
        "state": "OFF",
        "food_weight_kg": 250.0,
        "weight_threshold_kg": 100.0,
        "manual_override": false,
        "dispense_fault": false,
        "last_target_kg": 0.0,
        "last_actual_kg": 0.0,
        "total_dispensed_kg": 0.0,
        "fault_reason": null
      },
      "fertigation": {
        "ec_dosing_active": false,
        "ph_dosing_active": false,
        "ec_target_min": 0.8,
        "ec_target_max": 2.0,
        "ph_target_min": 6.8,
        "ph_target_max": 8.0,
        "pulse_duration_seconds": 5.0,
        "cooldown_seconds": 30.0,
        "cooldown_remaining_seconds": 0.0,
        "pulse_elapsed_seconds": 0.0,
        "total_pulses": 0,
        "safety_cutoff": false,
        "cutoff_reason": null
      },
      "water_quality_safe": true,
      "energy_kwh": 0.0,
      "current_power_watts": 0.0,
      "electricity_cost": 0.0
    }
  ],
  "alerts": []
}
```

---

### 2.3 Set Aerator Mode (with Dual-Aerator Manual Sync)

`POST /api/aqua/ponds/{pond_id}/aerators/{aerator_id}/mode`

Changes the control mode of `AER-1` or `AER-2` in `POND-01` or `POND-02`. Entering or exiting `MANUAL_CLASSIC` or `MANUAL_SMART` automatically synchronizes both aerators in that pond.

**Path Parameters**
- `pond_id`: `POND-01` or `POND-02`
- `aerator_id`: `AER-1` or `AER-2`

**Request Body (`AeratorModeRequest`)**
| Field | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `mode` | `AeratorMode` | `MANUAL_CLASSIC \| MANUAL_SMART \| TIMER \| LUX \| AUTO` | required | Target aerator control mode |
| `is_on` | `bool \| null` | optional | `null` | Desired state for manual modes (defaults to `true` when omitted) |
| `timer_start_minute` | `int \| null` | `[0, 1439]` | `null` | Optional minute-of-day window start for `TIMER` mode |
| `timer_end_minute` | `int \| null` | `[0, 1439]` | `null` | Optional minute-of-day window end (supports `start > end` midnight wrap-around) |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/aqua/ponds/POND-01/aerators/AER-1/mode \
  -H "Content-Type: application/json" \
  -d '{"mode": "MANUAL_SMART", "is_on": true}'
```

**Response**: `200 OK` (`AquaSnapshot`) or `404 Not Found`.

---

### 2.4 Dispense Fish Feed (with Safety Interlocks & 90% Verification)

`POST /api/aqua/ponds/{pond_id}/feeder/dispense`

Commands the pond fish feeder to dispense `target_kg` of feed. Enforces hopper minimum inventory (`>= 100.0 kg`), water quality safety (`DO >= do_min_mg_l`, `NH3 <= nh3_max_mg_l`, `sensor_valid == true` unless `manual_override = true`), and `>= 90%` load-cell dispense verification (`actual_kg >= 0.9 * target_kg`).

**Request Body (`FeederDispenseRequest`)**
| Field | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `target_kg` | `float` | `(0.0, 1000.0]` | required | Target feed quantity in kilograms |
| `actual_kg` | `float \| null` | `[0.0, 1000.0]` | `null` | Optional measured auger output (defaults to `target_kg`; values `< 0.9 * target_kg` latch `ERROR`) |
| `manual_override` | `bool` | — | `false` | Bypass water quality `STOPPED` interlock (still blocked if hopper `< 100 kg`) |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/aqua/ponds/POND-01/feeder/dispense \
  -H "Content-Type: application/json" \
  -d '{"target_kg": 10.0, "actual_kg": 9.5, "manual_override": false}'
```

**Response**: `200 OK` (`AquaSnapshot`), `400 Bad Request`, or `404 Not Found`.

---

### 2.5 Update Pond Telemetry & Hardware Feedback

`POST /api/aqua/ponds/{pond_id}/telemetry`

Partially updates water-quality sensor readings, hopper weight, time-of-day clock, or contactor relay/AC feedback (`aerator_ac_detected`, `aerator_relay_on`) and immediately re-evaluates all aerator, feeder, and fertigation interlocks.

**Request Body (`TelemetryUpdateRequest` — all fields optional)**
| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `dissolved_oxygen_mg_l` | `float \| null` | `[0.0, 25.0]` | Dissolved oxygen (mg/L) |
| `ammonia_mg_l` | `float \| null` | `[0.0, 10.0]` | Unionized ammonia NH3 (mg/L) |
| `temperature_c` | `float \| null` | `[0.0, 50.0]` | Water temperature (C) |
| `ph` | `float \| null` | `[0.0, 14.0]` | Water pH |
| `ec_ms_cm` | `float \| null` | `[0.0, 100.0]` | Electrical conductivity (mS/cm) |
| `lux` | `float \| null` | `[0.0, 150000.0]` | Ambient solar irradiance (lux) |
| `sensor_valid` | `bool \| null` | — | Probe validity flag (`false` trips fertigation safety cutoff & feeder interlock) |
| `food_weight_kg` | `float \| null` | `[0.0, 10000.0]` | Current feeder hopper weight (kg) |
| `current_minute_of_day` | `int \| null` | `[0, 1439]` | Override pond clock minute-of-day for `TIMER` evaluation |
| `ac_detected` | `bool \| null` | — | Broadcast AC contactor feedback across all aerators in pond |
| `aerator_ac_detected` | `dict[str, bool] \| null` | — | Per-aerator AC feedback map (e.g. `{"AER-1": false}`) |
| `aerator_relay_on` | `dict[str, bool] \| null` | — | Per-aerator relay command map (e.g. `{"AER-1": false}`) |

**Example Request (Inject Low DO & Verify Interlocks)**
```bash
curl -s -X POST http://localhost:8000/api/aqua/ponds/POND-01/telemetry \
  -H "Content-Type: application/json" \
  -d '{"dissolved_oxygen_mg_l": 3.8, "ammonia_mg_l": 0.02}'
```

**Example Request (Inject AC Phase Loss on `AER-1`)**
```bash
curl -s -X POST http://localhost:8000/api/aqua/ponds/POND-01/telemetry \
  -H "Content-Type: application/json" \
  -d '{"aerator_ac_detected": {"AER-1": false}}'
```

**Response**: `200 OK` (`AquaSnapshot`) or `404 Not Found`.

---

### 2.6 Switch Biological Species & Growth Stage Preset

`POST /api/aqua/cycle/stage`

Loads biological envelope presets for `Tilapia` or `Sea Bass` across `Fingerling`, `Juvenile`, or `Grow-Out`, updates pond fertigation EC/pH target ranges, and re-evaluates all pond interlocks.

**Request Body (`CycleStageRequest`)**
| Field | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `species` | `str` | `1..64` chars | `Tilapia` or `Sea Bass` (case/spacing aliases supported) |
| `growth_stage` | `str` | `1..64` chars | `Fingerling`, `Juvenile`, or `Grow-Out` |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/aqua/cycle/stage \
  -H "Content-Type: application/json" \
  -d '{"species": "Sea Bass", "growth_stage": "Grow-Out"}'
```

**Response**: `200 OK` (`AquaSnapshot`) or `422 Unprocessable Entity`.

---

### 2.7 Record Operational Cycle Cost

`POST /api/aqua/cycle/costs`

Persists an operational cost entry in SQLite/SQLAlchemy (`cycle_costs` table) and recalculates `total_cost`, `cost_per_kg`, `roi_pct`, `break_even_weight_kg`, and `cost_breakdown`.

**Request Body (`CostCreateRequest`)**
| Field | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `category` | `str` | `1..64` chars | required | Cost category (stored upper-cased, e.g. `FEED`, `LABOR`, `FINGERLINGS`, `MAINTENANCE`) |
| `amount` | `float` | `(0.0, 10000000.0]` | required | Operational cost amount |
| `description` | `str` | `0..256` chars | `""` | Cost description |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/aqua/cycle/costs \
  -H "Content-Type: application/json" \
  -d '{"category": "labor", "amount": 950.0, "description": "Technician weekly wages"}'
```

**Response**: `200 OK` (`AquaSnapshot`).

---

### 2.8 Advance Simulation Physics & Control Step

`POST /api/aqua/simulator/step`

Advances pond DO/NH3 physics, evaluates 5-tier aerator control, `120 min` manual timeout expiration, `15 s` phase-loss fault accumulation, feeder/fertigation pulse cooldowns, trapezoidal kWh integration, and progressive commercial slab billing.

**Request Body (`SimulatorStepRequest`, optional)**
| Field | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `seconds` | `float` | `(0.0, 86400.0]` | `1.0` | Simulation step duration in seconds |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/aqua/simulator/step \
  -H "Content-Type: application/json" \
  -d '{"seconds": 1800.0}'
```

**Response**: `200 OK` (`AquaSnapshot`) or `400 Bad Request`.

---

## 3. WebSocket Telemetry & Command Stream

**Endpoint**: `ws://localhost:8000/ws/aqua`

### Server -> Client Messages
Upon connection and periodically every `WS_BROADCAST_INTERVAL_SECONDS` (default `1.0 s`), the server pushes:
```json
{
  "type": "telemetry",
  "data": { "...": "Full AquaSnapshot JSON payload" }
}
```
Other server frames:
- `{"type": "pong"}` — response to `ping`
- `{"type": "error", "detail": "<error description>"}` — invalid JSON, unsupported action, or out-of-range `seconds`

### Client -> Server Commands

| Command Payload | Behavior |
| :--- | :--- |
| `{"action": "ping"}` | Heartbeat check; server responds with `{"type": "pong"}`. |
| `{"action": "snapshot"}` | Immediately emits `{"type": "telemetry", "data": <AquaSnapshot>}`. |
| `{"action": "tick", "seconds": 5.0}` | Advances simulation by `seconds` (`(0, 86400]`) and emits updated `telemetry` frame. |
