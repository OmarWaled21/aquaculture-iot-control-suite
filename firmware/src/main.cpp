/**
 * @file main.cpp
 * @brief ESP32 Edge Controller Firmware for Aquaculture IoT Control Suite.
 *
 * Hardware & Control Architecture:
 *  - Dual-Aerator 5-tier priority engine (MANUAL_CLASSIC -> MANUAL_SMART -> TIMER -> LUX -> AUTO)
 *  - NVS + DS3231 RTC power-loss periodic cycle boot recovery (BootRecoveryCycle)
 *  - RS485 Modbus RTU multi-probe & lux pyranometer polling with 7-sample median filtering
 *  - Fertigation EC & pH Down periodic pulse dosing with 30s cooldown & early hysteresis abort
 *  - Fish feeder auger safety monitor (< 100 kg low hopper, < 90% HX711 dispense fault)
 *  - ST7920 128x64 GLCD with EMI-guarded relay switching (CS LOW 50 us + 25 ms settle)
 *  - External NE555 hardware watchdog heartbeat on GPIO 4
 *  - Non-blocking Wi-Fi + PubSubClient MQTT telemetry/commands with HTTP POST fallback
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <ModbusMaster.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <RTClib.h>
#include <SPI.h>
#include <U8g2lib.h>
#include <WiFi.h>
#include <Wire.h>

#include <cmath>
#include <cstring>

#if __has_include("Config.h")
#include "Config.h"
#else
#include "Config.h.example"
#endif

#include "AquaControlLogic.h"

namespace cfg = aqua::config;

namespace {

// -----------------------------------------------------------------------------
// Hardware Constants & NVS Keys
// -----------------------------------------------------------------------------
constexpr bool RELAY_ACTIVE_LOW = true;
constexpr char NVS_NAMESPACE[]  = "aqua_boot";

// Modbus register addresses (0-based holding/input registers)
constexpr uint16_t REG_WQ_DO_X100    = 0x0000; // mg/L * 100
constexpr uint16_t REG_WQ_NH3_X1000  = 0x0001; // mg/L * 1000
constexpr uint16_t REG_WQ_TEMP_X100  = 0x0002; // degC * 100
constexpr uint16_t REG_WQ_PH_X100    = 0x0003; // pH * 100
constexpr uint16_t REG_WQ_EC_X100    = 0x0004; // mS/cm * 100
constexpr uint16_t REG_WQ_COUNT      = 5;
constexpr uint16_t REG_LUX_VALUE     = 0x0000; // 16-bit lux (or x1)
constexpr uint16_t REG_LUX_COUNT     = 1;

// HX711 Load Cell Calibration Defaults (calibrate per physical cell)
constexpr double   HX711_COUNTS_PER_KG = 21500.0;
constexpr int32_t  HX711_TARE_OFFSET   = 8388608L;
constexpr uint32_t FEED_DISPENSE_TIMEOUT_MS = 15000U;

// -----------------------------------------------------------------------------
// Global Hardware Drivers & Network Clients
// -----------------------------------------------------------------------------
WiFiClient   g_wifi_client;
PubSubClient g_mqtt_client(g_wifi_client);
RTC_DS3231   g_rtc;
Preferences  g_prefs;
ModbusMaster g_modbus_wq;
ModbusMaster g_modbus_lux;

U8G2_ST7920_128X64_F_4W_HW_SPI g_glcd(
    U8G2_R0,
    /* cs=*/cfg::PIN_GLCD_CS,
    /* reset=*/cfg::PIN_GLCD_RST
);

// -----------------------------------------------------------------------------
// Pure C++17 Domain Logic Instances
// -----------------------------------------------------------------------------
aqua::AeratorConfig makeDefaultAeratorConfig() {
    aqua::AeratorConfig c{};
    c.manualTimeoutSec        = cfg::AERATOR_MANUAL_TIMEOUT_SEC;
    c.phaseLossThresholdSec   = cfg::AERATOR_PHASE_LOSS_SEC;
    c.timerStartMin           = cfg::AERATOR_TIMER_START_MIN;
    c.timerEndMin             = cfg::AERATOR_TIMER_END_MIN;
    c.luxOnThreshold          = cfg::AERATOR_LUX_ON_THRESHOLD;
    c.luxOffThreshold         = cfg::AERATOR_LUX_OFF_THRESHOLD;
    c.doMinMgL                = cfg::AERATOR_DO_MIN_MG_L;
    c.doTargetMgL             = cfg::AERATOR_DO_TARGET_MG_L;
    c.nh3MaxMgL               = cfg::AERATOR_NH3_MAX_MG_L;
    c.nh3SafeMgL              = cfg::AERATOR_NH3_SAFE_MG_L;
    c.failSafeOnInvalidSensor = true;
    return c;
}

aqua::FertigationConfig makeDefaultFertigationConfig() {
    aqua::FertigationConfig c{};
    c.pulseDurationMs = cfg::FERT_PULSE_DURATION_MS;
    c.cooldownMs      = cfg::FERT_COOLDOWN_MS;
    c.minEcMsCm       = cfg::FERT_EC_MIN_MS_CM;
    c.maxEcMsCm       = cfg::FERT_EC_MAX_MS_CM;
    c.minPh           = cfg::FERT_PH_MIN;
    c.maxPh           = cfg::FERT_PH_MAX;
    return c;
}

aqua::FeederConfig makeDefaultFeederConfig() {
    aqua::FeederConfig c{};
    c.lowWeightThresholdKg = cfg::FEEDER_LOW_WEIGHT_KG;
    c.minDispenseRatio     = cfg::FEEDER_MIN_DISPENSE_RATIO;
    return c;
}

aqua::AeratorPriorityEngine      g_aerator1(makeDefaultAeratorConfig());
aqua::AeratorPriorityEngine      g_aerator2(makeDefaultAeratorConfig());
aqua::BootRecoveryCycle          g_boot_cycle;
aqua::FertigationPulseController g_fertigation(makeDefaultFertigationConfig());
aqua::FeederSafetyMonitor        g_feeder(makeDefaultFeederConfig());

// 7-sample sliding-window median filters for RS485 Modbus inputs
aqua::MedianFilter7 g_filter_do;
aqua::MedianFilter7 g_filter_nh3;
aqua::MedianFilter7 g_filter_temp;
aqua::MedianFilter7 g_filter_ph;
aqua::MedianFilter7 g_filter_ec;
aqua::MedianFilter7 g_filter_lux;

// -----------------------------------------------------------------------------
// Runtime State & Diagnostics
// -----------------------------------------------------------------------------
struct RuntimeTelemetry {
    double   doMgL           = 6.2;
    double   nh3MgL          = 0.02;
    double   tempC           = 26.5;
    double   ph              = 7.4;
    double   ecMsCm          = 1.4;
    double   lux             = 450.0;
    bool     sensorValid     = false;
    uint8_t  wqFailStreak    = 0;
    uint8_t  luxFailStreak   = 0;
    uint32_t currentUnix     = 0;
    uint16_t minuteOfDay     = 720;
};

struct RelayShadowState {
    bool aerator1    = false;
    bool aerator2    = false;
    bool feederAuger = false;
    bool ecDosing    = false;
    bool phDown      = false;
    bool fertAux     = false;
};

struct ActiveFeedSession {
    bool     active          = false;
    double   targetKg        = 0.0;
    double   startWeightKg   = 0.0;
    uint32_t startedAtMs     = 0;
};

RuntimeTelemetry       g_telemetry;
RelayShadowState       g_relay_shadow;
ActiveFeedSession      g_feed_session;
aqua::BootRecoveryResult g_last_boot_result{};

aqua::AeratorMode g_mode_aer1      = aqua::AeratorMode::AUTO;
aqua::AeratorMode g_mode_aer2      = aqua::AeratorMode::AUTO;
bool              g_manual_cmd_1   = false;
bool              g_manual_cmd_2   = false;
bool              g_timer_enabled  = false;
bool              g_lux_enabled    = false;
bool              g_periodic_cycle_enabled = false;

aqua::AeratorDecision   g_dec1{};
aqua::AeratorDecision   g_dec2{};
aqua::FertigationOutput g_fert_out{};

bool     g_rtc_available       = false;
bool     g_wdt_pin_state       = false;
bool     g_prev_pl_fault_1     = false;
bool     g_prev_pl_fault_2     = false;
bool     g_prev_feed_fault     = false;
bool     g_prev_fert_cutoff    = false;

uint32_t g_last_wdt_ms         = 0;
uint32_t g_last_poll_ms        = 0;
uint32_t g_last_control_ms     = 0;
uint32_t g_last_telemetry_ms   = 0;
uint32_t g_last_glcd_ms        = 0;
uint32_t g_last_wifi_attempt   = 0;
uint32_t g_last_mqtt_attempt   = 0;
uint32_t g_mqtt_backoff_ms     = 2000;

// -----------------------------------------------------------------------------
// Relay & EMI-Guard Abstraction
// -----------------------------------------------------------------------------
inline uint8_t relayLevel(bool energized) {
    if (RELAY_ACTIVE_LOW) {
        return energized ? LOW : HIGH;
    }
    return energized ? HIGH : LOW;
}

/**
 * @brief Switches a relay coil with ST7920 SPI CS EMI isolation.
 *
 * Pulling PIN_GLCD_CS LOW deselects the ST7920 SPI interface for
 * GLCD_CS_GUARD_PRE_US (50 us) prior to coil switching, then holds for
 * GLCD_EMI_SETTLE_MS (25 ms) so inductive Back-EMF flyback transients
 * dissipate before the next SPI display refresh.
 */
void setRelayEmiGuarded(uint8_t pin, bool desiredOn, bool& shadowState) {
    if (shadowState == desiredOn) {
        return;
    }
    digitalWrite(cfg::PIN_GLCD_CS, LOW);
    delayMicroseconds(cfg::GLCD_CS_GUARD_PRE_US);

    digitalWrite(pin, relayLevel(desiredOn));
    shadowState = desiredOn;

    delay(cfg::GLCD_EMI_SETTLE_MS);
}

void forceAllRelaysSafeOff() {
    digitalWrite(cfg::PIN_GLCD_CS, LOW);
    delayMicroseconds(cfg::GLCD_CS_GUARD_PRE_US);

    digitalWrite(cfg::PIN_RELAY_AERATOR_1,    relayLevel(false));
    digitalWrite(cfg::PIN_RELAY_AERATOR_2,    relayLevel(false));
    digitalWrite(cfg::PIN_RELAY_FEEDER_AUGER, relayLevel(false));
    digitalWrite(cfg::PIN_RELAY_EC_DOSING,    relayLevel(false));
    digitalWrite(cfg::PIN_RELAY_PH_DOWN,      relayLevel(false));
    digitalWrite(cfg::PIN_RELAY_FERT_AUX,     relayLevel(false));

    g_relay_shadow = RelayShadowState{};
    delay(cfg::GLCD_EMI_SETTLE_MS);
}

// -----------------------------------------------------------------------------
// External NE555 Watchdog Heartbeat (GPIO 4)
// -----------------------------------------------------------------------------
void serviceWatchdogHeartbeat(uint32_t nowMs) {
    if ((nowMs - g_last_wdt_ms) >= cfg::WDT_HEARTBEAT_INTERVAL_MS) {
        g_last_wdt_ms   = nowMs;
        g_wdt_pin_state = !g_wdt_pin_state;
        digitalWrite(cfg::PIN_WDT_555_PULSE, g_wdt_pin_state ? HIGH : LOW);
    }
}

// -----------------------------------------------------------------------------
// RS485 DE/RE Direction Callbacks & Modbus Polling
// -----------------------------------------------------------------------------
void rs485PreTransmission() {
    digitalWrite(cfg::PIN_RS485_DE_RE, HIGH);
    delayMicroseconds(50);
}

void rs485PostTransmission() {
    Serial2.flush();
    delayMicroseconds(50);
    digitalWrite(cfg::PIN_RS485_DE_RE, LOW);
}

void pollModbusSensors() {
    bool wqOk  = false;
    bool luxOk = false;

    const uint8_t wqRes = g_modbus_wq.readHoldingRegisters(REG_WQ_DO_X100, REG_WQ_COUNT);
    if (wqRes == g_modbus_wq.ku8MBSuccess) {
        const double rawDo   = static_cast<double>(g_modbus_wq.getResponseBuffer(0)) / 100.0;
        const double rawNh3  = static_cast<double>(g_modbus_wq.getResponseBuffer(1)) / 1000.0;
        const double rawTemp = static_cast<double>(g_modbus_wq.getResponseBuffer(2)) / 100.0;
        const double rawPh   = static_cast<double>(g_modbus_wq.getResponseBuffer(3)) / 100.0;
        const double rawEc   = static_cast<double>(g_modbus_wq.getResponseBuffer(4)) / 100.0;

        if (rawDo >= 0.0 && rawDo <= 25.0 &&
            rawNh3 >= 0.0 && rawNh3 <= 10.0 &&
            rawTemp >= 0.0 && rawTemp <= 50.0 &&
            rawPh >= 0.0 && rawPh <= 14.0 &&
            rawEc >= 0.0 && rawEc <= 100.0) {
            g_filter_do.push(rawDo);
            g_filter_nh3.push(rawNh3);
            g_filter_temp.push(rawTemp);
            g_filter_ph.push(rawPh);
            g_filter_ec.push(rawEc);

            g_telemetry.doMgL   = g_filter_do.value(rawDo);
            g_telemetry.nh3MgL  = g_filter_nh3.value(rawNh3);
            g_telemetry.tempC   = g_filter_temp.value(rawTemp);
            g_telemetry.ph      = g_filter_ph.value(rawPh);
            g_telemetry.ecMsCm  = g_filter_ec.value(rawEc);
            g_telemetry.wqFailStreak = 0;
            wqOk = true;
        }
    }

    if (!wqOk && g_telemetry.wqFailStreak < 255) {
        ++g_telemetry.wqFailStreak;
    }

    const uint8_t luxRes = g_modbus_lux.readHoldingRegisters(REG_LUX_VALUE, REG_LUX_COUNT);
    if (luxRes == g_modbus_lux.ku8MBSuccess) {
        const double rawLux = static_cast<double>(g_modbus_lux.getResponseBuffer(0));
        if (rawLux >= 0.0 && rawLux <= 150000.0) {
            g_filter_lux.push(rawLux);
            g_telemetry.lux = g_filter_lux.value(rawLux);
            g_telemetry.luxFailStreak = 0;
            luxOk = true;
        }
    }

    if (!luxOk && g_telemetry.luxFailStreak < 255) {
        ++g_telemetry.luxFailStreak;
    }

    // Sensor considered valid once water-quality probe has < 3 consecutive failures
    g_telemetry.sensorValid = (g_telemetry.wqFailStreak < 3) && (g_filter_do.count() > 0U);
}

// -----------------------------------------------------------------------------
// HX711 Load Cell Reader (Non-blocking ready check)
// -----------------------------------------------------------------------------
bool readHx711Raw(int32_t& rawOut) {
    if (digitalRead(cfg::PIN_LOADCELL_DOUT) != LOW) {
        return false;
    }

    uint32_t raw = 0;
    for (uint8_t i = 0; i < 24; ++i) {
        digitalWrite(cfg::PIN_LOADCELL_SCK, HIGH);
        delayMicroseconds(1);
        raw = (raw << 1) | (digitalRead(cfg::PIN_LOADCELL_DOUT) == HIGH ? 1U : 0U);
        digitalWrite(cfg::PIN_LOADCELL_SCK, LOW);
        delayMicroseconds(1);
    }

    // 25th pulse selects Channel A, gain 128
    digitalWrite(cfg::PIN_LOADCELL_SCK, HIGH);
    delayMicroseconds(1);
    digitalWrite(cfg::PIN_LOADCELL_SCK, LOW);
    delayMicroseconds(1);

    // Sign-extend 24-bit two's complement
    if ((raw & 0x00800000UL) != 0UL) {
        raw |= 0xFF000000UL;
    }
    rawOut = static_cast<int32_t>(raw);
    return true;
}

void pollLoadCellWeight() {
    int32_t rawCounts = 0;
    if (!readHx711Raw(rawCounts)) {
        return;
    }
    const double weightKg =
        static_cast<double>(rawCounts - HX711_TARE_OFFSET) / HX711_COUNTS_PER_KG;
    g_feeder.updateHopperWeight(std::max(0.0, weightKg));
}

// -----------------------------------------------------------------------------
// DS3231 RTC & NVS Boot Recovery Persistence
// -----------------------------------------------------------------------------
void saveBootCycleToNvs(const aqua::BootCycleState& st) {
    if (!g_prefs.begin(NVS_NAMESPACE, false)) {
        return;
    }
    g_prefs.putUInt("phase_start", st.cyclePhaseStartUnix);
    g_prefs.putBool("is_on", st.cycleIsOnPhase);
    g_prefs.putUInt("on_sec", st.onDurationSec);
    g_prefs.putUInt("off_sec", st.offDurationSec);
    g_prefs.putBool("init", st.initialized);
    g_prefs.end();
}

aqua::BootCycleState loadBootCycleFromNvs() {
    aqua::BootCycleState st{};
    st.onDurationSec  = cfg::CYCLE_DEFAULT_ON_SEC;
    st.offDurationSec = cfg::CYCLE_DEFAULT_OFF_SEC;
    st.initialized    = false;

    if (!g_prefs.begin(NVS_NAMESPACE, true)) {
        return st;
    }
    st.initialized         = g_prefs.getBool("init", false);
    st.cyclePhaseStartUnix = g_prefs.getUInt("phase_start", 0U);
    st.cycleIsOnPhase      = g_prefs.getBool("is_on", true);
    st.onDurationSec       = g_prefs.getUInt("on_sec", cfg::CYCLE_DEFAULT_ON_SEC);
    st.offDurationSec      = g_prefs.getUInt("off_sec", cfg::CYCLE_DEFAULT_OFF_SEC);
    g_prefs.end();
    return st;
}

uint32_t readCurrentClock(uint16_t& minuteOfDayOut) {
    if (g_rtc_available) {
        const DateTime now = g_rtc.now();
        minuteOfDayOut = static_cast<uint16_t>(now.hour() * 60U + now.minute());
        return now.unixtime();
    }
    const uint32_t uptimeSec = millis() / 1000U;
    minuteOfDayOut = static_cast<uint16_t>((uptimeSec / 60U) % 1440U);
    return uptimeSec;
}

void initRtcAndBootRecovery() {
    Wire.begin(cfg::PIN_I2C_SDA, cfg::PIN_I2C_SCL);
    g_rtc_available = g_rtc.begin();
    if (g_rtc_available && g_rtc.lostPower()) {
        // Seed compile timestamp on battery loss until NTP/MQTT sync arrives
        g_rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
    }

    const aqua::BootCycleState loaded = loadBootCycleFromNvs();
    g_boot_cycle.loadState(loaded);

    g_telemetry.currentUnix = readCurrentClock(g_telemetry.minuteOfDay);
    g_last_boot_result      = g_boot_cycle.recoverFromBoot(g_telemetry.currentUnix);

    if (g_last_boot_result.stateDirty) {
        saveBootCycleToNvs(g_boot_cycle.state());
    }
}

// -----------------------------------------------------------------------------
// Helper Conversions & Telemetry Serialization
// -----------------------------------------------------------------------------
const char* aeratorModeToStr(aqua::AeratorMode m) {
    switch (m) {
        case aqua::AeratorMode::MANUAL_CLASSIC: return "MANUAL_CLASSIC";
        case aqua::AeratorMode::MANUAL_SMART:   return "MANUAL_SMART";
        case aqua::AeratorMode::TIMER:          return "TIMER";
        case aqua::AeratorMode::LUX:            return "LUX";
        case aqua::AeratorMode::AUTO:           return "AUTO";
        default:                                return "AUTO";
    }
}

bool parseAeratorMode(const char* str, aqua::AeratorMode& out) {
    if (str == nullptr) {
        return false;
    }
    if (std::strcmp(str, "MANUAL_CLASSIC") == 0) { out = aqua::AeratorMode::MANUAL_CLASSIC; return true; }
    if (std::strcmp(str, "MANUAL_SMART")   == 0) { out = aqua::AeratorMode::MANUAL_SMART;   return true; }
    if (std::strcmp(str, "TIMER")          == 0) { out = aqua::AeratorMode::TIMER;          return true; }
    if (std::strcmp(str, "LUX")            == 0) { out = aqua::AeratorMode::LUX;            return true; }
    if (std::strcmp(str, "AUTO")           == 0) { out = aqua::AeratorMode::AUTO;           return true; }
    return false;
}

const char* feederStateToStr(aqua::FeederState s) {
    switch (s) {
        case aqua::FeederState::OFF:     return "OFF";
        case aqua::FeederState::ON:      return "ON";
        case aqua::FeederState::STOPPED: return "STOPPED";
        case aqua::FeederState::FAULT:   return "ERROR";
        default:                         return "OFF";
    }
}

const char* fertigationPhaseToStr(aqua::FertigationPhase p) {
    switch (p) {
        case aqua::FertigationPhase::IDLE:          return "IDLE";
        case aqua::FertigationPhase::EC_PULSING:    return "EC_PULSING";
        case aqua::FertigationPhase::PH_PULSING:    return "PH_PULSING";
        case aqua::FertigationPhase::COOLDOWN:      return "COOLDOWN";
        case aqua::FertigationPhase::SAFETY_CUTOFF: return "SAFETY_CUTOFF";
        default:                                    return "IDLE";
    }
}

bool readAcSensePin(uint8_t pin) {
    // Opto-isolated AC zero-cross/presence module pulls pin LOW when AC is present
    return digitalRead(pin) == LOW;
}

void buildTelemetryJson(JsonDocument& doc) {
    const bool ac1 = readAcSensePin(cfg::PIN_AC_SENSE_AERATOR_1);
    const bool ac2 = readAcSensePin(cfg::PIN_AC_SENSE_AERATOR_2);
    const auto& feeder = g_feeder.status();

    doc["device_id"]             = cfg::DEVICE_ID;
    doc["pond_id"]               = cfg::POND_ID;
    doc["timestamp_unix"]        = g_telemetry.currentUnix;
    doc["current_minute_of_day"] = g_telemetry.minuteOfDay;

    // Top-level fields aligned with backend TelemetryUpdateRequest
    doc["dissolved_oxygen_mg_l"] = g_telemetry.doMgL;
    doc["ammonia_mg_l"]          = g_telemetry.nh3MgL;
    doc["temperature_c"]         = g_telemetry.tempC;
    doc["ph"]                    = g_telemetry.ph;
    doc["ec_ms_cm"]              = g_telemetry.ecMsCm;
    doc["lux"]                   = g_telemetry.lux;
    doc["sensor_valid"]          = g_telemetry.sensorValid;
    doc["food_weight_kg"]        = feeder.hopperWeightKg;

    JsonObject acObj = doc["aerator_ac_detected"].to<JsonObject>();
    acObj["AER-1"]   = ac1;
    acObj["AER-2"]   = ac2;

    JsonObject relObj = doc["aerator_relay_on"].to<JsonObject>();
    relObj["AER-1"]   = g_dec1.relayOn;
    relObj["AER-2"]   = g_dec2.relayOn;

    // Detailed aerator diagnostics
    JsonObject aer1 = doc["aerators"]["AER-1"].to<JsonObject>();
    aer1["mode"]              = aeratorModeToStr(g_mode_aer1);
    aer1["active_mode"]       = aeratorModeToStr(g_dec1.activeMode);
    aer1["relay_on"]          = g_dec1.relayOn;
    aer1["ac_detected"]       = ac1;
    aer1["phase_loss_fault"]  = g_dec1.phaseLossFault;
    aer1["manual_elapsed_s"]  = g_dec1.manualElapsedSec;

    JsonObject aer2 = doc["aerators"]["AER-2"].to<JsonObject>();
    aer2["mode"]              = aeratorModeToStr(g_mode_aer2);
    aer2["active_mode"]       = aeratorModeToStr(g_dec2.activeMode);
    aer2["relay_on"]          = g_dec2.relayOn;
    aer2["ac_detected"]       = ac2;
    aer2["phase_loss_fault"]  = g_dec2.phaseLossFault;
    aer2["manual_elapsed_s"]  = g_dec2.manualElapsedSec;

    // Fertigation state
    JsonObject fert = doc["fertigation"].to<JsonObject>();
    fert["phase"]            = fertigationPhaseToStr(g_fert_out.phase);
    fert["ec_dosing_active"] = g_fert_out.ecRelayOn;
    fert["ph_dosing_active"] = g_fert_out.phDownRelayOn;
    fert["safety_cutoff"]    = g_fert_out.safetyCutoff;
    fert["cooldown_rem_ms"]  = g_fert_out.cooldownRemainingMs;
    fert["total_pulses"]     = g_fert_out.totalPulses;
    fert["early_aborts"]     = g_fert_out.earlyAbortCount;

    // Feeder state
    JsonObject feed = doc["feeder"].to<JsonObject>();
    feed["state"]              = feederStateToStr(feeder.state);
    feed["hopper_weight_kg"]   = feeder.hopperWeightKg;
    feed["low_hopper_warning"] = feeder.lowHopperWarning;
    feed["dispense_fault"]     = feeder.dispenseFault;
    feed["total_dispensed_kg"] = feeder.totalDispensedKg;

    // Boot recovery status
    JsonObject boot = doc["boot_recovery"].to<JsonObject>();
    boot["is_on_phase"]   = g_last_boot_result.isOnPhase;
    boot["remaining_sec"] = g_last_boot_result.remainingSec;
    boot["backward_clk"]  = g_last_boot_result.backwardClockDetected;
}

void publishAlert(const char* code, const char* severity, const char* message) {
    if (!g_mqtt_client.connected()) {
        return;
    }
    JsonDocument doc;
    doc["device_id"]      = cfg::DEVICE_ID;
    doc["pond_id"]        = cfg::POND_ID;
    doc["timestamp_unix"] = g_telemetry.currentUnix;
    doc["code"]           = code;
    doc["severity"]       = severity;
    doc["message"]        = message;

    char buf[320];
    const size_t n = serializeJson(doc, buf, sizeof(buf));
    if (n > 0) {
        g_mqtt_client.publish(cfg::MQTT_TOPIC_ALERT, buf, false);
    }
}

void publishTelemetry() {
    JsonDocument doc;
    buildTelemetryJson(doc);

    char payload[1024];
    const size_t len = serializeJson(doc, payload, sizeof(payload));
    if (len == 0) {
        return;
    }

    if (g_mqtt_client.connected()) {
        g_mqtt_client.publish(cfg::MQTT_TOPIC_TELEMETRY, payload, false);
        return;
    }

    // HTTP fallback when Wi-Fi is up but MQTT broker is unreachable
    if (WiFi.status() == WL_CONNECTED) {
        HTTPClient http;
        http.setTimeout(2500);
        if (http.begin(cfg::HTTP_TELEMETRY_URL)) {
            http.addHeader("Content-Type", "application/json");
            String auth = String("Bearer ") + cfg::API_AUTH_TOKEN;
            http.addHeader("Authorization", auth);
            http.POST(reinterpret_cast<uint8_t*>(payload), len);
            http.end();
        }
    }
}

// -----------------------------------------------------------------------------
// MQTT Command Handler
// -----------------------------------------------------------------------------
void handleMqttCommand(char* topic, byte* payload, unsigned int length) {
    if (std::strcmp(topic, cfg::MQTT_TOPIC_CMD) != 0) {
        return;
    }

    JsonDocument doc;
    if (deserializeJson(doc, payload, length) != DeserializationError::Ok) {
        return;
    }

    const char* action = doc["action"] | "";

    if (std::strcmp(action, "set_aerator_mode") == 0) {
        const char* aerId   = doc["aerator_id"] | "AER-1";
        const char* modeStr = doc["mode"] | "AUTO";
        aqua::AeratorMode parsedMode{};
        if (!parseAeratorMode(modeStr, parsedMode)) {
            return;
        }

        const bool cmdOn = doc["is_on"] | true;
        const bool isManual =
            (parsedMode == aqua::AeratorMode::MANUAL_CLASSIC ||
             parsedMode == aqua::AeratorMode::MANUAL_SMART);
        const bool wasManual =
            (g_mode_aer1 == aqua::AeratorMode::MANUAL_CLASSIC ||
             g_mode_aer1 == aqua::AeratorMode::MANUAL_SMART ||
             g_mode_aer2 == aqua::AeratorMode::MANUAL_CLASSIC ||
             g_mode_aer2 == aqua::AeratorMode::MANUAL_SMART);

        // Synchronize dual aerators when entering or exiting manual modes
        if (isManual || wasManual) {
            g_mode_aer1    = parsedMode;
            g_mode_aer2    = parsedMode;
            g_manual_cmd_1 = cmdOn;
            g_manual_cmd_2 = cmdOn;
            g_aerator1.resetManualTimer();
            g_aerator2.resetManualTimer();
        } else if (std::strcmp(aerId, "AER-2") == 0) {
            g_mode_aer2    = parsedMode;
            g_manual_cmd_2 = cmdOn;
        } else {
            g_mode_aer1    = parsedMode;
            g_manual_cmd_1 = cmdOn;
        }

        if (doc["timer_start_min"].is<uint16_t>() && doc["timer_end_min"].is<uint16_t>()) {
            aqua::AeratorConfig c1 = g_aerator1.config();
            c1.timerStartMin = doc["timer_start_min"].as<uint16_t>();
            c1.timerEndMin   = doc["timer_end_min"].as<uint16_t>();
            g_aerator1.setConfig(c1);
            g_aerator2.setConfig(c1);
        }
    } else if (std::strcmp(action, "dispense_feed") == 0) {
        const double targetKg      = doc["target_kg"] | 0.0;
        const bool manualOverride  = doc["manual_override"] | false;
        if (!g_feed_session.active && g_feeder.beginDispense(targetKg, manualOverride)) {
            g_feed_session.active        = true;
            g_feed_session.targetKg      = targetKg;
            g_feed_session.startWeightKg = g_feeder.status().hopperWeightKg;
            g_feed_session.startedAtMs   = millis();
            setRelayEmiGuarded(cfg::PIN_RELAY_FEEDER_AUGER, true, g_relay_shadow.feederAuger);
        }
    } else if (std::strcmp(action, "clear_faults") == 0) {
        g_aerator1.clearPhaseLossFault();
        g_aerator2.clearPhaseLossFault();
        g_feeder.clearFault();
    } else if (std::strcmp(action, "set_periodic_cycle") == 0) {
        g_periodic_cycle_enabled = doc["enabled"] | false;
    }
}

void ensureConnectivity(uint32_t nowMs) {
    if (WiFi.status() != WL_CONNECTED) {
        if ((nowMs - g_last_wifi_attempt) >= 10000U) {
            g_last_wifi_attempt = nowMs;
            WiFi.mode(WIFI_STA);
            WiFi.begin(cfg::WIFI_SSID, cfg::WIFI_PASSWORD);
        }
        return;
    }

    if (!g_mqtt_client.connected()) {
        if ((nowMs - g_last_mqtt_attempt) >= g_mqtt_backoff_ms) {
            g_last_mqtt_attempt = nowMs;
            const bool ok = g_mqtt_client.connect(
                cfg::DEVICE_ID,
                cfg::MQTT_USER,
                cfg::MQTT_PASSWORD,
                cfg::MQTT_TOPIC_STATUS,
                1,
                true,
                "{\"online\":false}"
            );
            if (ok) {
                g_mqtt_backoff_ms = 2000U;
                g_mqtt_client.publish(cfg::MQTT_TOPIC_STATUS, "{\"online\":true}", true);
                g_mqtt_client.subscribe(cfg::MQTT_TOPIC_CMD);
            } else {
                g_mqtt_backoff_ms = std::min<uint32_t>(g_mqtt_backoff_ms * 2U, 30000U);
            }
        }
    } else {
        g_mqtt_client.loop();
    }
}

// -----------------------------------------------------------------------------
// Control Loop Execution (500 ms Deterministic Step)
// -----------------------------------------------------------------------------
void runControlStep(uint32_t nowMs, double dtSec, uint32_t dtMs) {
    g_telemetry.currentUnix = readCurrentClock(g_telemetry.minuteOfDay);

    if (g_periodic_cycle_enabled) {
        g_last_boot_result = g_boot_cycle.tick(g_telemetry.currentUnix);
        if (g_last_boot_result.stateDirty) {
            saveBootCycleToNvs(g_boot_cycle.state());
        }
    }

    // 1. Evaluate Dual Aerator 5-Tier Priority Engines
    aqua::AeratorInputs in1{};
    in1.mode               = g_mode_aer1;
    in1.manualCommandOn    = g_manual_cmd_1;
    in1.timerEnabled       = g_timer_enabled || g_periodic_cycle_enabled;
    in1.luxEnabled         = g_lux_enabled;
    in1.currentMinuteOfDay = g_telemetry.minuteOfDay;
    in1.lux                = g_telemetry.lux;
    in1.dissolvedOxygenMgL = g_telemetry.doMgL;
    in1.ammoniaMgL         = g_telemetry.nh3MgL;
    in1.sensorValid        = g_telemetry.sensorValid;
    in1.acDetected         = readAcSensePin(cfg::PIN_AC_SENSE_AERATOR_1);
    in1.dtSeconds          = dtSec;

    aqua::AeratorInputs in2 = in1;
    in2.mode            = g_mode_aer2;
    in2.manualCommandOn = g_manual_cmd_2;
    in2.acDetected      = readAcSensePin(cfg::PIN_AC_SENSE_AERATOR_2);

    g_dec1 = g_aerator1.evaluate(in1);
    g_dec2 = g_aerator2.evaluate(in2);

    // Synchronize dual aerators if MANUAL_SMART expired on either channel
    if (g_dec1.manualTimedOut || g_dec2.manualTimedOut) {
        g_mode_aer1 = aqua::AeratorMode::AUTO;
        g_mode_aer2 = aqua::AeratorMode::AUTO;
    }

    setRelayEmiGuarded(cfg::PIN_RELAY_AERATOR_1, g_dec1.relayOn, g_relay_shadow.aerator1);
    setRelayEmiGuarded(cfg::PIN_RELAY_AERATOR_2, g_dec2.relayOn, g_relay_shadow.aerator2);

    // 2. Evaluate Fertigation EC / pH Down Pulse Controller
    aqua::FertigationInputs fertIn{};
    fertIn.ecMsCm      = g_telemetry.ecMsCm;
    fertIn.ph          = g_telemetry.ph;
    fertIn.sensorValid = g_telemetry.sensorValid;
    fertIn.dtMs        = dtMs;

    g_fert_out = g_fertigation.step(fertIn);
    const bool fertAuxOn = g_fert_out.ecRelayOn || g_fert_out.phDownRelayOn;
    setRelayEmiGuarded(cfg::PIN_RELAY_EC_DOSING, g_fert_out.ecRelayOn,     g_relay_shadow.ecDosing);
    setRelayEmiGuarded(cfg::PIN_RELAY_PH_DOWN,   g_fert_out.phDownRelayOn, g_relay_shadow.phDown);
    setRelayEmiGuarded(cfg::PIN_RELAY_FERT_AUX,  fertAuxOn,                g_relay_shadow.fertAux);

    // 3. Supervise Active Feeder Dispense Session & 90% Verification
    if (g_feed_session.active) {
        if ((nowMs - g_feed_session.startedAtMs) >= FEED_DISPENSE_TIMEOUT_MS) {
            setRelayEmiGuarded(cfg::PIN_RELAY_FEEDER_AUGER, false, g_relay_shadow.feederAuger);
            pollLoadCellWeight();
            const double dispensedKg =
                std::max(0.0, g_feed_session.startWeightKg - g_feeder.status().hopperWeightKg);
            g_feeder.verifyDispense(g_feed_session.targetKg, dispensedKg);
            g_feed_session.active = false;
        }
    }

    // 4. Edge-triggered MQTT Safety Alerts
    if (g_dec1.phaseLossFault && !g_prev_pl_fault_1) {
        publishAlert("PHASE_LOSS_FAULT", "CRITICAL", "AER-1 phase-loss fault (>15s no AC feedback)");
    }
    if (g_dec2.phaseLossFault && !g_prev_pl_fault_2) {
        publishAlert("PHASE_LOSS_FAULT", "CRITICAL", "AER-2 phase-loss fault (>15s no AC feedback)");
    }
    if (g_feeder.status().dispenseFault && !g_prev_feed_fault) {
        publishAlert("FEEDER_DISPENSE_FAULT", "CRITICAL", "Feeder dispensed <90% of target weight");
    }
    if (g_fert_out.safetyCutoff && !g_prev_fert_cutoff) {
        publishAlert("FERTIGATION_SENSOR_CUTOFF", "WARNING", "Fertigation interlocked due to invalid sensor");
    }

    g_prev_pl_fault_1  = g_dec1.phaseLossFault;
    g_prev_pl_fault_2  = g_dec2.phaseLossFault;
    g_prev_feed_fault  = g_feeder.status().dispenseFault;
    g_prev_fert_cutoff = g_fert_out.safetyCutoff;
}

// -----------------------------------------------------------------------------
// ST7920 128x64 GLCD Status Screen
// -----------------------------------------------------------------------------
void renderGlcdScreen() {
    g_glcd.clearBuffer();
    g_glcd.setFont(u8g2_font_5x8_tr);

    char line[40];
    std::snprintf(line, sizeof(line), "%s %s", cfg::POND_ID,
                  g_mqtt_client.connected() ? "MQTT:OK" : "LOCAL");
    g_glcd.drawStr(0, 8, line);

    std::snprintf(line, sizeof(line), "DO:%.2f NH3:%.3f", g_telemetry.doMgL, g_telemetry.nh3MgL);
    g_glcd.drawStr(0, 19, line);

    std::snprintf(line, sizeof(line), "pH:%.2f EC:%.2f", g_telemetry.ph, g_telemetry.ecMsCm);
    g_glcd.drawStr(0, 30, line);

    std::snprintf(line, sizeof(line), "A1:%s A2:%s",
                  g_dec1.relayOn ? "ON" : (g_dec1.phaseLossFault ? "FLT" : "OFF"),
                  g_dec2.relayOn ? "ON" : (g_dec2.phaseLossFault ? "FLT" : "OFF"));
    g_glcd.drawStr(0, 41, line);

    std::snprintf(line, sizeof(line), "FEED:%.0fkg %s",
                  g_feeder.status().hopperWeightKg,
                  g_feeder.status().lowHopperWarning ? "LOW" : "OK");
    g_glcd.drawStr(0, 52, line);

    std::snprintf(line, sizeof(line), "FERT:%s", fertigationPhaseToStr(g_fert_out.phase));
    g_glcd.drawStr(0, 62, line);

    g_glcd.sendBuffer();
}

} // namespace

// -----------------------------------------------------------------------------
// Arduino Setup & Main Super-Loop
// -----------------------------------------------------------------------------
void setup() {
    Serial.begin(115200);

    // 1. Safe GPIO initialization (GLCD CS & WDT & Relays first)
    pinMode(cfg::PIN_GLCD_CS, OUTPUT);
    digitalWrite(cfg::PIN_GLCD_CS, LOW);

    pinMode(cfg::PIN_WDT_555_PULSE, OUTPUT);
    digitalWrite(cfg::PIN_WDT_555_PULSE, LOW);

    pinMode(cfg::PIN_RELAY_AERATOR_1,    OUTPUT);
    pinMode(cfg::PIN_RELAY_AERATOR_2,    OUTPUT);
    pinMode(cfg::PIN_RELAY_FEEDER_AUGER, OUTPUT);
    pinMode(cfg::PIN_RELAY_EC_DOSING,    OUTPUT);
    pinMode(cfg::PIN_RELAY_PH_DOWN,      OUTPUT);
    pinMode(cfg::PIN_RELAY_FERT_AUX,     OUTPUT);
    forceAllRelaysSafeOff();

    pinMode(cfg::PIN_AC_SENSE_AERATOR_1, INPUT);
    pinMode(cfg::PIN_AC_SENSE_AERATOR_2, INPUT);

    pinMode(cfg::PIN_LOADCELL_DOUT, INPUT);
    pinMode(cfg::PIN_LOADCELL_SCK,  OUTPUT);
    digitalWrite(cfg::PIN_LOADCELL_SCK, LOW);

    // 2. Initialize ST7920 GLCD
    g_glcd.begin();

    // 3. Initialize DS3231 RTC & NVS Boot Recovery
    initRtcAndBootRecovery();

    // 4. Initialize RS485 Modbus RTU (Serial2)
    pinMode(cfg::PIN_RS485_DE_RE, OUTPUT);
    digitalWrite(cfg::PIN_RS485_DE_RE, LOW);
    Serial2.begin(cfg::RS485_BAUD_RATE, SERIAL_8N1, cfg::PIN_RS485_RX, cfg::PIN_RS485_TX);

    g_modbus_wq.begin(cfg::MODBUS_SLAVE_WQ, Serial2);
    g_modbus_wq.preTransmission(rs485PreTransmission);
    g_modbus_wq.postTransmission(rs485PostTransmission);

    g_modbus_lux.begin(cfg::MODBUS_SLAVE_LUX, Serial2);
    g_modbus_lux.preTransmission(rs485PreTransmission);
    g_modbus_lux.postTransmission(rs485PostTransmission);

    // 5. Configure Network & MQTT
    g_mqtt_client.setServer(cfg::MQTT_BROKER, cfg::MQTT_PORT);
    g_mqtt_client.setBufferSize(1024);
    g_mqtt_client.setCallback(handleMqttCommand);

    const uint32_t nowMs = millis();
    g_last_wdt_ms       = nowMs;
    g_last_poll_ms      = nowMs;
    g_last_control_ms   = nowMs;
    g_last_telemetry_ms = nowMs;
    g_last_glcd_ms      = nowMs;

    renderGlcdScreen();
}

void loop() {
    const uint32_t nowMs = millis();

    serviceWatchdogHeartbeat(nowMs);
    ensureConnectivity(nowMs);

    if ((nowMs - g_last_poll_ms) >= cfg::SENSOR_POLL_INTERVAL_MS) {
        g_last_poll_ms = nowMs;
        pollModbusSensors();
        pollLoadCellWeight();
    }

    if ((nowMs - g_last_control_ms) >= cfg::CONTROL_LOOP_INTERVAL_MS) {
        const uint32_t dtMs = nowMs - g_last_control_ms;
        g_last_control_ms   = nowMs;
        runControlStep(nowMs, static_cast<double>(dtMs) / 1000.0, dtMs);
    }

    if ((nowMs - g_last_glcd_ms) >= cfg::GLCD_REFRESH_INTERVAL_MS) {
        g_last_glcd_ms = nowMs;
        renderGlcdScreen();
    }

    if ((nowMs - g_last_telemetry_ms) >= cfg::TELEMETRY_PUBLISH_MS) {
        g_last_telemetry_ms = nowMs;
        publishTelemetry();
    }
}
