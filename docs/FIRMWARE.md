# Aquaculture IoT Control Suite — ESP32 Firmware Architecture

## 1. Overview & Repository Layout

The edge firmware runs on an **ESP32 (Arduino / FreeRTOS)** target (`esp32dev`) built with **PlatformIO** and C++17. All hardware-independent control algorithms live in a pure C++17 header so they can be verified deterministically on a host machine (`native` environment) without physical hardware.

| Path | Responsibility |
| :--- | :--- |
| `firmware/platformio.ini` | Dual-environment PlatformIO config (`esp32dev` target + `native` Unity C++17 host runner) |
| `firmware/include/Config.h.example` | Sanitized hardware GPIO map, control thresholds, and placeholder network credentials |
| `firmware/include/AquaControlLogic.h` | Pure C++17 domain logic (`AeratorPriorityEngine`, `BootRecoveryCycle`, `MedianFilter7`, `FertigationPulseController`, `FeederSafetyMonitor`) |
| `firmware/src/main.cpp` | ESP32 HAL integration (ST7920 GLCD, DS3231 RTC, NVS, RS485 Modbus RTU, HX711, 555 WDT, MQTT/HTTP) |
| `firmware/test/test_native/test_aqua_logic.cpp` | Comprehensive Unity C++17 unit test suite (18 test cases) |

---

## 2. Hardware Pinout Table (ESP32 WROOM-32)

All GPIO assignments match `aqua::config` in `firmware/include/Config.h.example`.

| Subsystem | Signal / Constant | GPIO | Direction / Bus | Notes |
| :--- | :--- | :---: | :--- | :--- |
| **ST7920 128x64 GLCD** | `PIN_GLCD_CS` | `5` | Output / VSPI CS | Pulled `LOW` 50 us before relay switch for EMI isolation |
| **ST7920 128x64 GLCD** | `PIN_GLCD_SCK` | `18` | Output / VSPI SCK | Hardware VSPI clock |
| **ST7920 128x64 GLCD** | `PIN_GLCD_MOSI` | `23` | Output / VSPI MOSI | Hardware VSPI serial data (`SID`) |
| **ST7920 128x64 GLCD** | `PIN_GLCD_RST` | `19` | Output | Display hardware reset |
| **External Watchdog** | `PIN_WDT_555_PULSE` | `4` | Output | Toggled every `2000 ms` (`WDT_HEARTBEAT_INTERVAL_MS`) to feed NE555 timer |
| **DS3231 Precision RTC** | `PIN_I2C_SDA` | `21` | Bidirectional / I2C | I2C data (4.7 kOhm pull-up) |
| **DS3231 Precision RTC** | `PIN_I2C_SCL` | `22` | Output / I2C | I2C clock (4.7 kOhm pull-up) |
| **Dual Aerator Control** | `PIN_RELAY_AERATOR_1` | `26` | Output (Active-LOW) | Drives Aerator 1 contactor coil via opto-isolated relay |
| **Dual Aerator Control** | `PIN_RELAY_AERATOR_2` | `27` | Output (Active-LOW) | Drives Aerator 2 contactor coil via opto-isolated relay |
| **AC Feedback Sense** | `PIN_AC_SENSE_AERATOR_1` | `34` | Input-only (Opto) | Active-LOW AC presence sense for 15s phase-loss interlock |
| **AC Feedback Sense** | `PIN_AC_SENSE_AERATOR_2` | `35` | Input-only (Opto) | Active-LOW AC presence sense for 15s phase-loss interlock |
| **Fish Feeder & Scale** | `PIN_RELAY_FEEDER_AUGER` | `25` | Output (Active-LOW) | Feeder auger motor relay |
| **HX711 Load Cell** | `PIN_LOADCELL_DOUT` | `36` | Input-only (`VP`) | 24-bit ADC data out |
| **HX711 Load Cell** | `PIN_LOADCELL_SCK` | `13` | Output | 24-bit ADC serial clock (Channel A, Gain 128) |
| **RS485 Modbus RTU** | `PIN_RS485_RX` | `16` | Input / `Serial2` | MAX485 `RO` (9600 baud, `8N1`) |
| **RS485 Modbus RTU** | `PIN_RS485_TX` | `17` | Output / `Serial2` | MAX485 `DI` |
| **RS485 Modbus RTU** | `PIN_RS485_DE_RE` | `2` | Output | Half-duplex transceiver direction (`HIGH` TX / `LOW` RX) |
| **Fertigation Dosing** | `PIN_RELAY_EC_DOSING` | `32` | Output (Active-LOW) | Nutrient concentrate dosing pump/solenoid |
| **Fertigation Dosing** | `PIN_RELAY_PH_DOWN` | `33` | Output (Active-LOW) | Acid (`pH Down`) dosing pump/solenoid |
| **Fertigation Mixing** | `PIN_RELAY_FERT_AUX` | `14` | Output (Active-LOW) | Auxiliary mixing valve energized during EC or pH pulses |

> **Note on Input-Only Pins:** GPIOs `34`, `35`, and `36` on the ESP32 do not have internal pull-up/pull-down resistors and require external 10 kOhm pull-ups on the optocoupler / HX711 interface board.

---

## 3. EMI Back-EMF Suppression & Hardware Safety Design

High-power pond paddlewheel aerator contactors (`1.5 kW+` inductive AC loads) and solenoid dosing valves generate fast `dV/dt` and `dI/dt` switching transients that commonly corrupt unbuffered SPI displays (`ST7920`) and serial telemetry buses (`RS485`). The firmware and hardware mitigate this across four layers:

1. **ST7920 SPI Bus CS Isolation Guard (`setRelayEmiGuarded`)**:
   - The ST7920 SPI interface uses an active-HIGH chip-select (`CS`).
   - Whenever a relay state changes, `main.cpp` explicitly drives `PIN_GLCD_CS` (`GPIO 5`) `LOW` and holds for `GLCD_CS_GUARD_PRE_US` (`50 us`) prior to toggling the relay GPIO, ensuring the ST7920 ignores any coupled clock/data edges on `SCK`/`MOSI`.
   - After switching the relay coil, the firmware observes a `GLCD_EMI_SETTLE_MS` (`25 ms`) settling delay so contactor arc and flyback transients decay before the next `U8g2` display buffer transfer.
   - Shadow state tracking prevents unnecessary 25 ms delays when relay states are unchanged.
2. **Coil Flyback & AC Contact Suppression**:
   - DC relay driver coils include Schottky flyback diodes (`1N5819` / `1N4007`) and optocoupler isolation between the ESP32 3.3 V rail and the 5 V/12 V relay coil supply.
   - AC contactor coils and solenoid outputs use RC snubbers (`100 Ohm + 0.1 uF X2`) across the switched contacts to damp Back-EMF arcing.
3. **RS485 7-Sample Sliding-Window Median Filter (`MedianFilter7`)**:
   - Sensor readings polled over Modbus RTU (`MODBUS_SLAVE_WQ = 1`, `MODBUS_SLAVE_LUX = 2`) pass through independent 7-sample median filters (`g_filter_do`, `g_filter_nh3`, `g_filter_temp`, `g_filter_ph`, `g_filter_ec`, `g_filter_lux`), rejecting single-cycle EMI outliers and `NaN`/`Inf` frames.
4. **External NE555 Hardware Watchdog (`GPIO 4`)**:
   - `serviceWatchdogHeartbeat()` toggles `PIN_WDT_555_PULSE` every `2000 ms`. If a brownout or bus lockup stalls the main loop beyond the 555 RC timeout window, the external 555 pulls ESP32 `EN` `LOW` to force a clean hardware reset, while `forceAllRelaysSafeOff()` de-energizes all actuators at boot.

---

## 4. Control Architecture & Sequence Diagrams

### 4.1 Dual-Aerator 5-Tier Priority Hierarchy

```mermaid
flowchart TD
    IN["Evaluate AeratorInputs (dtSeconds)"] --> T1{"Tier 1: mode == MANUAL_CLASSIC?"}
    T1 -- "Yes" --> OUT1["Bypass fault & timeout -> relayOn = manualCommandOn"]
    T1 -- "No" --> PL{"phaseLossFault latched?"}
    PL -- "Yes" --> OFF_FLT["Force relayOn = false until clearPhaseLossFault()"]
    PL -- "No" --> T2{"Tier 2: MANUAL_SMART active & < 7200s?"}
    T2 -- "Yes" --> ON2["relayOn = manualCommandOn (accumulates manualElapsedSec)"]
    T2 -- "No (timed out or not manual)" --> T3{"Tier 3: TIMER or timerEnabled & in 22:00-05:00 window?"}
    T3 -- "Yes" --> ON3["activeMode = TIMER, relayOn = true"]
    T3 -- "No" --> T4{"Tier 4: LUX or luxEnabled (<=150 ON / >=300 OFF)?"}
    T4 -- "Handled" --> ON4["activeMode = LUX, relayOn = lastLuxOn"]
    T4 -- "Fallthrough" --> T5["Tier 5: AUTO (DO <= 4.5 / NH3 >= 0.05 ON; DO >= 6.0 & NH3 <= 0.02 OFF; invalid sensor fail-safe ON)"]
    ON2 --> AC["15s AC Phase-Loss Check (desiredOn && !acDetected)"]
    ON3 --> AC
    ON4 --> AC
    T5 --> AC
```

### 4.2 Boot Recovery & Fertigation Pulse Hysteresis Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Boot as ESP32 Setup / Loop
    participant NVS as NVS Preferences (aqua_boot)
    participant RTC as DS3231 RTC (I2C)
    participant BRC as BootRecoveryCycle
    participant Fert as FertigationPulseController
    participant Relay as EMI-Guarded Relays (CS LOW 50us + 25ms)

    Note over Boot,BRC: Power-Loss Periodic Cycle Boot Recovery
    Boot->>NVS: loadBootCycleFromNvs() [phase_start, is_on, on_sec, off_sec, init]
    Boot->>RTC: g_rtc.now().unixtime()
    RTC-->>Boot: nowUnix (epoch seconds)
    Boot->>BRC: recoverFromBoot(nowUnix)
    alt nowUnix < cyclePhaseStartUnix (Backward-Clock Guard)
        BRC-->>Boot: backwardClockDetected=true, stateDirty=true (re-anchor start)
    else Power returned within same ON/OFF phase
        BRC-->>Boot: Resume remainingSec only (no re-flooding), stateDirty=false
    else Outage spanned >= 1 phase transition
        BRC-->>Boot: O(1) modulo fast-forward -> new phase & remainingSec, stateDirty=true
    end
    opt stateDirty == true
        Boot->>NVS: saveBootCycleToNvs(state)
    end

    Note over Boot,Relay: Fertigation EC/pH Pulse Hysteresis & Cooldown
    loop Every 500 ms Control Tick
        Boot->>Fert: step(ecMsCm, ph, sensorValid, dtMs)
        alt sensorValid == false or NaN
            Fert-->>Boot: phase=SAFETY_CUTOFF, ecRelayOn=false, phDownRelayOn=false
        else EC < 1.0 mS/cm (from IDLE)
            Fert-->>Boot: phase=EC_PULSING, ecRelayOn=true (5000 ms max)
            Boot->>Relay: setRelayEmiGuarded(PIN_RELAY_EC_DOSING, true)
            alt EC >= 2.5 mS/cm mid-pulse (Early Hysteresis Abort)
                Fert-->>Boot: earlyAborted=true, phase=COOLDOWN (30000 ms)
                Boot->>Relay: setRelayEmiGuarded(PIN_RELAY_EC_DOSING, false)
            else 5000 ms pulse completed
                Fert-->>Boot: totalPulses++, phase=COOLDOWN (30000 ms)
                Boot->>Relay: setRelayEmiGuarded(PIN_RELAY_EC_DOSING, false)
            end
        else pH > 8.0 (from IDLE, mutually exclusive)
            Fert-->>Boot: phase=PH_PULSING, phDownRelayOn=true (early abort if pH <= 6.8)
        end
    end
```

---

## 5. MQTT & HTTP Protocol Payloads

All topics are parameterized in `firmware/include/Config.h.example` (default pond `POND-01`):

| Channel | Default Topic / URL | QoS / Method | Purpose |
| :--- | :--- | :---: | :--- |
| Telemetry | `aqua/POND-01/telemetry` | MQTT (non-retained) | Published every `5000 ms` (`TELEMETRY_PUBLISH_MS`) |
| Device Status (LWT) | `aqua/POND-01/status` | MQTT QoS 1 (retained) | `{"online":true}` on connect; `{"online":false}` via LWT |
| Remote Commands | `aqua/POND-01/cmd` | MQTT Sub | Receives aerator mode, feed dispense, fault clear, cycle toggle |
| Safety Alerts | `aqua/POND-01/alert` | MQTT (non-retained) | Edge-triggered on `PHASE_LOSS_FAULT`, `FEEDER_DISPENSE_FAULT`, `FERTIGATION_SENSOR_CUTOFF` |
| HTTP Fallback | `http://api.example.local:8000/api/v1/telemetry` | HTTP `POST` | Used automatically with `Authorization: Bearer <API_AUTH_TOKEN>` when MQTT is offline |

### 5.1 Telemetry JSON Payload (`aqua/POND-01/telemetry`)

Top-level telemetry keys align directly with the backend `TelemetryUpdateRequest` schema (`dissolved_oxygen_mg_l`, `ammonia_mg_l`, `temperature_c`, `ph`, `ec_ms_cm`, `lux`, `sensor_valid`, `food_weight_kg`, `current_minute_of_day`, `aerator_ac_detected`, `aerator_relay_on`), accompanied by edge diagnostics:

```json
{
  "device_id": "ESP32-AQUA-01",
  "pond_id": "POND-01",
  "timestamp_unix": 1700000000,
  "current_minute_of_day": 1350,
  "dissolved_oxygen_mg_l": 6.18,
  "ammonia_mg_l": 0.019,
  "temperature_c": 26.4,
  "ph": 7.35,
  "ec_ms_cm": 1.42,
  "lux": 120.0,
  "sensor_valid": true,
  "food_weight_kg": 240.0,
  "aerator_ac_detected": { "AER-1": true, "AER-2": true },
  "aerator_relay_on": { "AER-1": true, "AER-2": true },
  "aerators": {
    "AER-1": {
      "mode": "TIMER",
      "active_mode": "TIMER",
      "relay_on": true,
      "ac_detected": true,
      "phase_loss_fault": false,
      "manual_elapsed_s": 0.0
    },
    "AER-2": {
      "mode": "TIMER",
      "active_mode": "TIMER",
      "relay_on": true,
      "ac_detected": true,
      "phase_loss_fault": false,
      "manual_elapsed_s": 0.0
    }
  },
  "fertigation": {
    "phase": "IDLE",
    "ec_dosing_active": false,
    "ph_dosing_active": false,
    "safety_cutoff": false,
    "cooldown_rem_ms": 0,
    "total_pulses": 3,
    "early_aborts": 0
  },
  "feeder": {
    "state": "STOPPED",
    "hopper_weight_kg": 240.0,
    "low_hopper_warning": false,
    "dispense_fault": false,
    "total_dispensed_kg": 10.0
  },
  "boot_recovery": {
    "is_on_phase": true,
    "remaining_sec": 1200,
    "backward_clk": false
  }
}
```

### 5.2 Supported Command Payloads (`aqua/POND-01/cmd`)

- **Set Aerator Mode (with dual-aerator manual sync):**
  ```json
  { "action": "set_aerator_mode", "aerator_id": "AER-1", "mode": "MANUAL_SMART", "is_on": true, "timer_start_min": 1320, "timer_end_min": 300 }
  ```
- **Dispense Feed (enforces >= 100 kg hopper interlock unless `manual_override: true`):**
  ```json
  { "action": "dispense_feed", "target_kg": 5.0, "manual_override": false }
  ```
- **Clear Latched Safety Faults (15s phase-loss & <90% feeder fault):**
  ```json
  { "action": "clear_faults" }
  ```
- **Enable Periodic Boot-Recovery Cycle:**
  ```json
  { "action": "set_periodic_cycle", "enabled": true }
  ```

---

## 6. Building & Running Native Unit Tests

Run the C++17 Unity test suite via PlatformIO:

```bash
cd firmware
pio test -e native -v
```

Or compile directly on Windows with MSVC (`cl.exe`):

```powershell
cl.exe /std:c++17 /W4 /EHsc /DUNIT_TEST_NATIVE /Ifirmware/include /I<path-to-unity-src> `
  firmware/test/test_native/test_aqua_logic.cpp <path-to-unity-src>/unity.c `
  /Fe:test_aqua_logic.exe
.\test_aqua_logic.exe
```

Before flashing physical hardware, copy `firmware/include/Config.h.example` to `firmware/include/Config.h` (git-ignored) and replace placeholder Wi-Fi, MQTT, and API credentials with local environment values.
