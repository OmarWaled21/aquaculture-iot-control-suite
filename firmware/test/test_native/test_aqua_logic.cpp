#include <unity.h>

#include <cmath>
#include <limits>

#include "AquaControlLogic.h"
#include "Config.h.example"

using namespace aqua;

namespace {

void assertDoubleNear(double expected, double actual, double tol = 1e-6) {
    TEST_ASSERT_TRUE_MESSAGE(
        std::fabs(expected - actual) <= tol,
        "Double value outside expected tolerance"
    );
}

} // namespace

void setUp(void) {}
void tearDown(void) {}

// =============================================================================
// 1. Dual-Aerator 5-Tier Priority Engine Tests
// =============================================================================

void test_aerator_tier1_manual_classic_bypasses_fault_and_lower_tiers(void) {
    AeratorPriorityEngine engine;

    // First latch a 15s phase-loss fault in AUTO mode with low DO
    AeratorInputs faultIn{};
    faultIn.mode               = AeratorMode::AUTO;
    faultIn.dissolvedOxygenMgL = 3.0;
    faultIn.acDetected         = false;
    faultIn.dtSeconds          = 15.0;
    AeratorDecision faultDec   = engine.evaluate(faultIn);
    TEST_ASSERT_TRUE(faultDec.phaseLossFault);
    TEST_ASSERT_FALSE(faultDec.relayOn);

    // Tier 1 MANUAL_CLASSIC hardware override still commands relay directly
    AeratorInputs classicOn{};
    classicOn.mode               = AeratorMode::MANUAL_CLASSIC;
    classicOn.manualCommandOn    = true;
    classicOn.dissolvedOxygenMgL = 8.0; // AUTO would want OFF
    classicOn.dtSeconds          = 100.0;
    AeratorDecision decOn        = engine.evaluate(classicOn);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::MANUAL_CLASSIC),
                            static_cast<uint8_t>(decOn.activeMode));
    TEST_ASSERT_TRUE(decOn.relayOn);
    TEST_ASSERT_FALSE(decOn.manualTimedOut);
    assertDoubleNear(0.0, decOn.manualElapsedSec);

    AeratorInputs classicOff = classicOn;
    classicOff.manualCommandOn = false;
    AeratorDecision decOff     = engine.evaluate(classicOff);
    TEST_ASSERT_FALSE(decOff.relayOn);
}

void test_aerator_tier2_manual_smart_priority_and_120min_expiry(void) {
    AeratorPriorityEngine engine;

    AeratorInputs in{};
    in.mode               = AeratorMode::MANUAL_SMART;
    in.manualCommandOn    = true;
    in.timerEnabled       = false;
    in.luxEnabled         = false;
    in.dissolvedOxygenMgL = 7.5; // AUTO wants OFF
    in.ammoniaMgL         = 0.01;
    in.acDetected         = true;
    in.dtSeconds          = 7199.0;

    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::MANUAL_SMART),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);
    TEST_ASSERT_FALSE(dec.manualTimedOut);
    assertDoubleNear(7199.0, dec.manualElapsedSec);

    // Advance 1s -> hits 7200s (120 min) timeout and falls back to Tier 5 AUTO (OFF)
    in.dtSeconds = 1.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.manualTimedOut);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::AUTO),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_FALSE(dec.relayOn);

    // Resetting manual timer restores MANUAL_SMART control
    engine.resetManualTimer();
    in.dtSeconds = 10.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.manualTimedOut);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::MANUAL_SMART),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);

    // Commanding manual OFF resets elapsed timer
    in.manualCommandOn = false;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);
    assertDoubleNear(0.0, dec.manualElapsedSec);
}

void test_aerator_tier3_timer_midnight_wrap_around(void) {
    // 22:00 (1320) -> 05:00 (300)
    TEST_ASSERT_FALSE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 1319));
    TEST_ASSERT_TRUE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 1320));
    TEST_ASSERT_TRUE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 1439));
    TEST_ASSERT_TRUE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 0));
    TEST_ASSERT_TRUE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 299));
    TEST_ASSERT_FALSE(AeratorPriorityEngine::isWithinTimerWindow(1320, 300, 300));

    // Same-day window 06:00 (360) -> 12:00 (720) & equal start==end guard
    TEST_ASSERT_TRUE(AeratorPriorityEngine::isWithinTimerWindow(360, 720, 480));
    TEST_ASSERT_FALSE(AeratorPriorityEngine::isWithinTimerWindow(360, 720, 720));
    TEST_ASSERT_FALSE(AeratorPriorityEngine::isWithinTimerWindow(600, 600, 600));

    AeratorPriorityEngine engine;
    AeratorInputs in{};
    in.mode               = AeratorMode::TIMER;
    in.currentMinuteOfDay = 30; // 00:30 AM inside 22:00->05:00 wrap window
    in.dissolvedOxygenMgL = 7.5;
    in.acDetected         = true;

    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::TIMER),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);

    in.currentMinuteOfDay = 720; // 12:00 PM outside window
    dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::TIMER),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_FALSE(dec.relayOn);
}

void test_aerator_tier4_lux_hysteresis(void) {
    AeratorPriorityEngine engine;
    AeratorInputs in{};
    in.mode       = AeratorMode::LUX;
    in.acDetected = true;

    // <= 150 lux triggers ON
    in.lux = 150.0;
    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::LUX),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);

    // Deadband (220 lux) maintains ON
    in.lux = 220.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);

    // >= 300 lux turns OFF
    in.lux = 300.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);

    // Deadband (220 lux) maintains OFF
    in.lux = 220.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);
}

void test_aerator_tier5_auto_do_nh3_hysteresis_and_sensor_failsafe(void) {
    AeratorPriorityEngine engine;
    AeratorInputs in{};
    in.mode               = AeratorMode::AUTO;
    in.dissolvedOxygenMgL = 6.2;
    in.ammoniaMgL         = 0.02;
    in.sensorValid        = true;
    in.acDetected         = true;

    // Healthy start -> OFF
    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);

    // DO drops to 4.5 mg/L -> ON
    in.dissolvedOxygenMgL = 4.5;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);

    // Hysteresis deadband (DO 5.5 mg/L, NH3 0.015) -> stays ON until DO >= 6.0
    in.dissolvedOxygenMgL = 5.5;
    in.ammoniaMgL         = 0.015;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);

    // DO recovers to 6.0 but NH3 is 0.03 (> 0.02 safe) -> stays ON
    in.dissolvedOxygenMgL = 6.0;
    in.ammoniaMgL         = 0.03;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);

    // Both DO >= 6.0 and NH3 <= 0.02 -> turns OFF
    in.ammoniaMgL = 0.02;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);

    // High ammonia (>= 0.05) triggers ON even with high DO
    in.dissolvedOxygenMgL = 7.0;
    in.ammoniaMgL         = 0.05;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);

    // Recover back OFF, then verify invalid sensor triggers fail-safe ON
    in.ammoniaMgL = 0.01;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.relayOn);

    in.sensorValid = false;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);
}

void test_aerator_15s_phase_loss_fault_latch_and_clear(void) {
    AeratorPriorityEngine engine;
    AeratorInputs in{};
    in.mode               = AeratorMode::AUTO;
    in.dissolvedOxygenMgL = 3.5;
    in.acDetected         = false;
    in.dtSeconds          = 14.0;

    // 14s without AC -> still commanded ON, no fault latch yet
    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.relayOn);
    TEST_ASSERT_FALSE(dec.phaseLossFault);
    assertDoubleNear(14.0, dec.phaseLossElapsedSec);

    // If AC returns before 15s, timer resets
    in.acDetected = true;
    in.dtSeconds  = 0.5;
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.phaseLossFault);
    assertDoubleNear(0.0, dec.phaseLossElapsedSec);

    // Now lose AC for full 15s -> fault latches and cuts relay OFF
    in.acDetected = false;
    in.dtSeconds  = 15.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.phaseLossFault);
    TEST_ASSERT_FALSE(dec.relayOn);

    // Fault remains latched even if AC returns or mode is MANUAL_SMART
    in.acDetected = true;
    in.mode       = AeratorMode::MANUAL_SMART;
    in.manualCommandOn = true;
    dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.phaseLossFault);
    TEST_ASSERT_FALSE(dec.relayOn);

    // Explicit clear allows operation again
    engine.clearPhaseLossFault();
    dec = engine.evaluate(in);
    TEST_ASSERT_FALSE(dec.phaseLossFault);
    TEST_ASSERT_TRUE(dec.relayOn);
}

// =============================================================================
// 2. DS3231 RTC + NVS Boot Recovery Tests
// =============================================================================

void test_boot_recovery_first_boot_and_resume_without_reflooding(void) {
    BootCycleState st{};
    st.onDurationSec  = 1800;
    st.offDurationSec = 1800;
    st.initialized    = false;

    BootRecoveryCycle cycle(st);
    const uint32_t t0 = 1700000000U;

    BootRecoveryResult r0 = cycle.recoverFromBoot(t0);
    TEST_ASSERT_TRUE(r0.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(1800U, r0.remainingSec);
    TEST_ASSERT_TRUE(r0.stateDirty);
    TEST_ASSERT_FALSE(r0.backwardClockDetected);

    // Power outage of 600s during ON phase -> resumes remaining 1200s (no reset to 1800s)
    BootRecoveryResult r1 = cycle.recoverFromBoot(t0 + 600U);
    TEST_ASSERT_TRUE(r1.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(600U, r1.elapsedInCurrentPhaseSec);
    TEST_ASSERT_EQUAL_UINT32(1200U, r1.remainingSec);
    TEST_ASSERT_FALSE(r1.stateDirty);
}

void test_boot_recovery_off_phase_and_o1_multicycle_fast_forward(void) {
    BootCycleState st{};
    st.cyclePhaseStartUnix = 1700000000U;
    st.cycleIsOnPhase      = true;
    st.onDurationSec       = 1800U;
    st.offDurationSec      = 1800U;
    st.initialized         = true;

    BootRecoveryCycle cycle(st);

    // Advance 10,000s = 2 full 3600s periods (7200s) + 2800s -> 1800s ON + 1000s into OFF
    BootRecoveryResult rOff = cycle.recoverFromBoot(1700000000U + 10000U);
    TEST_ASSERT_FALSE(rOff.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(1000U, rOff.elapsedInCurrentPhaseSec);
    TEST_ASSERT_EQUAL_UINT32(800U, rOff.remainingSec);
    TEST_ASSERT_TRUE(rOff.stateDirty);

    // Advance another 1000s (total 11,000s -> 200s into next ON phase)
    BootRecoveryResult rOn = cycle.recoverFromBoot(1700000000U + 11000U);
    TEST_ASSERT_TRUE(rOn.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(200U, rOn.elapsedInCurrentPhaseSec);
    TEST_ASSERT_EQUAL_UINT32(1600U, rOn.remainingSec);
    TEST_ASSERT_TRUE(rOn.stateDirty);
}

void test_boot_recovery_backward_clock_and_degenerate_schedules(void) {
    BootCycleState st{};
    st.cyclePhaseStartUnix = 1700005000U;
    st.cycleIsOnPhase      = false;
    st.onDurationSec       = 1800U;
    st.offDurationSec      = 1800U;
    st.initialized         = true;

    BootRecoveryCycle cycle(st);
    BootRecoveryResult rBack = cycle.recoverFromBoot(1700001000U);
    TEST_ASSERT_TRUE(rBack.backwardClockDetected);
    TEST_ASSERT_FALSE(rBack.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(1800U, rBack.remainingSec);
    TEST_ASSERT_TRUE(rBack.stateDirty);

    // Degenerate zero-period (0, 0)
    BootCycleState zeroSt{1700000000U, true, 0U, 0U, true};
    BootRecoveryCycle zeroCycle(zeroSt);
    BootRecoveryResult rZero = zeroCycle.recoverFromBoot(1700000100U);
    TEST_ASSERT_FALSE(rZero.isOnPhase);
    TEST_ASSERT_EQUAL_UINT32(0U, rZero.remainingSec);

    // Always-ON (1800, 0)
    BootCycleState alwaysOn{1700000000U, true, 1800U, 0U, true};
    BootRecoveryCycle alwaysOnCycle(alwaysOn);
    TEST_ASSERT_TRUE(alwaysOnCycle.recoverFromBoot(1700009999U).isOnPhase);
}

// =============================================================================
// 3. 7-Sample Median Filter Tests
// =============================================================================

void test_median_filter7_spike_rejection_and_rolling_eviction(void) {
    MedianFilter7 filter;
    TEST_ASSERT_FALSE(filter.isPrimed());
    assertDoubleNear(5.5, filter.value(5.5));

    const double samples[7] = {6.1, 6.2, 99.9, 6.3, 6.0, -50.0, 6.2};
    for (int i = 0; i < 7; ++i) {
        TEST_ASSERT_TRUE(filter.push(samples[i]));
    }
    TEST_ASSERT_TRUE(filter.isPrimed());
    TEST_ASSERT_EQUAL_UINT32(7U, static_cast<uint32_t>(filter.count()));
    // Sorted: [-50.0, 6.0, 6.1, 6.2, 6.2, 6.3, 99.9] -> median 6.2
    assertDoubleNear(6.2, filter.value());

    // Push more normal samples to evict outliers
    for (int i = 0; i < 7; ++i) {
        filter.push(6.4 + 0.01 * i);
    }
    // Sorted: [6.40, 6.41, 6.42, 6.43, 6.44, 6.45, 6.46] -> median 6.43
    assertDoubleNear(6.43, filter.value());
}

void test_median_filter7_partial_even_odd_and_nan_rejection(void) {
    MedianFilter7 filter;
    TEST_ASSERT_FALSE(filter.push(std::numeric_limits<double>::quiet_NaN()));
    TEST_ASSERT_FALSE(filter.push(std::numeric_limits<double>::infinity()));
    TEST_ASSERT_FALSE(filter.push(-std::numeric_limits<double>::infinity()));
    TEST_ASSERT_EQUAL_UINT32(0U, static_cast<uint32_t>(filter.count()));

    TEST_ASSERT_TRUE(filter.push(10.0));
    assertDoubleNear(10.0, filter.value());

    TEST_ASSERT_TRUE(filter.push(20.0));
    // Even count (2) -> average of 10.0 and 20.0 = 15.0
    assertDoubleNear(15.0, filter.value());

    filter.reset();
    TEST_ASSERT_EQUAL_UINT32(0U, static_cast<uint32_t>(filter.count()));
    TEST_ASSERT_FALSE(filter.isPrimed());
}

// =============================================================================
// 4. Fertigation Pulse & Cooldown Tests
// =============================================================================

void test_fertigation_ec_pulse_and_30s_cooldown(void) {
    FertigationPulseController ctrl;
    FertigationInputs in{};
    in.ecMsCm      = 0.8; // Below 1.0 min
    in.ph          = 7.4;
    in.sensorValid = true;
    in.dtMs        = 1000;

    // Step 1: Starts EC_PULSING
    FertigationOutput out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::EC_PULSING),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_TRUE(out.ecRelayOn);
    TEST_ASSERT_FALSE(out.phDownRelayOn);

    // Run 4000 ms (still pulsing until 5000 ms accumulated)
    for (int i = 0; i < 4; ++i) {
        out = ctrl.step(in);
        TEST_ASSERT_TRUE(out.ecRelayOn);
    }

    // At 5000 ms accumulated -> completes pulse & enters 30,000 ms cooldown
    out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::COOLDOWN),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_FALSE(out.ecRelayOn);
    TEST_ASSERT_EQUAL_UINT32(30000U, out.cooldownRemainingMs);
    TEST_ASSERT_EQUAL_UINT32(1U, out.totalPulses);

    // After 29,000 ms cooldown -> still locked out even though EC is low
    in.dtMs = 29000U;
    out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::COOLDOWN),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_EQUAL_UINT32(1000U, out.cooldownRemainingMs);
    TEST_ASSERT_FALSE(out.ecRelayOn);

    // Final 1000 ms clears cooldown and permits new EC pulse
    in.dtMs = 1000U;
    out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::EC_PULSING),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_TRUE(out.ecRelayOn);
}

void test_fertigation_early_abort_ec_and_ph(void) {
    FertigationPulseController ctrl;
    FertigationInputs in{};
    in.ecMsCm      = 0.8;
    in.ph          = 7.4;
    in.sensorValid = true;
    in.dtMs        = 500;

    // Start EC pulse
    FertigationOutput out = ctrl.step(in);
    TEST_ASSERT_TRUE(out.ecRelayOn);

    // Sudden EC spike >= 2.5 triggers immediate early abort + 30s cooldown
    in.ecMsCm = 2.5;
    out = ctrl.step(in);
    TEST_ASSERT_TRUE(out.earlyAborted);
    TEST_ASSERT_FALSE(out.ecRelayOn);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::COOLDOWN),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_EQUAL_UINT32(30000U, out.cooldownRemainingMs);
    TEST_ASSERT_EQUAL_UINT32(1U, out.earlyAbortCount);
    TEST_ASSERT_EQUAL_UINT32(0U, out.totalPulses);

    // Drain cooldown, then test pH Down pulse (> 8.0) and early abort (<= 6.8)
    in.ecMsCm = 1.5;
    in.ph     = 8.4;
    in.dtMs   = 30000U;
    out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::PH_PULSING),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_TRUE(out.phDownRelayOn);
    TEST_ASSERT_FALSE(out.ecRelayOn);

    in.ph   = 6.8;
    in.dtMs = 500U;
    out = ctrl.step(in);
    TEST_ASSERT_TRUE(out.earlyAborted);
    TEST_ASSERT_FALSE(out.phDownRelayOn);
    TEST_ASSERT_EQUAL_UINT32(2U, out.earlyAbortCount);
}

void test_fertigation_mutual_exclusivity_and_sensor_cutoff(void) {
    FertigationPulseController ctrl;
    FertigationInputs in{};
    in.ecMsCm      = 0.7; // Needs EC
    in.ph          = 8.5; // Also needs pH Down
    in.sensorValid = true;
    in.dtMs        = 500;

    // Relays must be mutually exclusive
    FertigationOutput out = ctrl.step(in);
    TEST_ASSERT_TRUE(out.ecRelayOn);
    TEST_ASSERT_FALSE(out.phDownRelayOn);

    // Sensor invalid immediately forces SAFETY_CUTOFF
    in.sensorValid = false;
    out = ctrl.step(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::SAFETY_CUTOFF),
                            static_cast<uint8_t>(out.phase));
    TEST_ASSERT_TRUE(out.safetyCutoff);
    TEST_ASSERT_FALSE(out.ecRelayOn);
    TEST_ASSERT_FALSE(out.phDownRelayOn);

    // Recover when sensor becomes valid again
    in.sensorValid = true;
    in.ecMsCm      = 1.5;
    in.ph          = 7.3;
    out = ctrl.step(in);
    TEST_ASSERT_FALSE(out.safetyCutoff);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FertigationPhase::IDLE),
                            static_cast<uint8_t>(out.phase));
}

// =============================================================================
// 5. Feeder Safety & Dispense Verification Tests
// =============================================================================

void test_feeder_low_hopper_under_100kg_blocks_unless_override(void) {
    FeederSafetyMonitor feeder;

    feeder.updateHopperWeight(100.0);
    TEST_ASSERT_FALSE(feeder.status().lowHopperWarning);
    TEST_ASSERT_TRUE(feeder.canStartFeed(false));

    feeder.updateHopperWeight(99.9);
    TEST_ASSERT_TRUE(feeder.status().lowHopperWarning);
    TEST_ASSERT_FALSE(feeder.canStartFeed(false));
    TEST_ASSERT_FALSE(feeder.beginDispense(5.0, false));

    // Manual override permits feed when no dispense fault is latched
    TEST_ASSERT_TRUE(feeder.canStartFeed(true));
    TEST_ASSERT_TRUE(feeder.beginDispense(5.0, true));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FeederState::ON),
                            static_cast<uint8_t>(feeder.status().state));
}

void test_feeder_90_percent_dispense_verification_and_fault_latch(void) {
    FeederSafetyMonitor feeder;
    feeder.updateHopperWeight(250.0);

    // Exactly 90% (9.0 / 10.0) passes
    TEST_ASSERT_TRUE(feeder.beginDispense(10.0));
    TEST_ASSERT_TRUE(feeder.verifyDispense(10.0, 9.0));
    TEST_ASSERT_FALSE(feeder.status().dispenseFault);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FeederState::STOPPED),
                            static_cast<uint8_t>(feeder.status().state));

    // Below 90% (8.9 / 10.0 = 89%) latches FAULT
    TEST_ASSERT_TRUE(feeder.beginDispense(10.0));
    TEST_ASSERT_FALSE(feeder.verifyDispense(10.0, 8.9));
    TEST_ASSERT_TRUE(feeder.status().dispenseFault);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FeederState::FAULT),
                            static_cast<uint8_t>(feeder.status().state));

    // Latched fault blocks even with manual override until clearFault()
    TEST_ASSERT_FALSE(feeder.canStartFeed(true));
    feeder.clearFault();
    TEST_ASSERT_FALSE(feeder.status().dispenseFault);
    TEST_ASSERT_TRUE(feeder.canStartFeed(false));

    // Invalid target or NaN latches dispense fault
    TEST_ASSERT_FALSE(feeder.beginDispense(0.0, false));
    TEST_ASSERT_FALSE(feeder.verifyDispense(10.0, std::numeric_limits<double>::quiet_NaN()));
    TEST_ASSERT_TRUE(feeder.status().dispenseFault);
}

void test_aerator_priority_chain_fallback_timer_lux_auto(void) {
    AeratorPriorityEngine engine;
    AeratorInputs in{};
    in.mode               = AeratorMode::MANUAL_SMART;
    in.manualCommandOn    = true;
    in.timerEnabled       = true;
    in.luxEnabled         = true;
    in.currentMinuteOfDay = 1380; // 23:00 inside 22:00->05:00 timer window
    in.lux                = 100.0;
    in.dissolvedOxygenMgL = 7.5;
    in.ammoniaMgL         = 0.01;
    in.acDetected         = true;
    in.dtSeconds          = 7200.0;

    // 120m manual expiry falls through to Tier 3 TIMER (active)
    AeratorDecision dec = engine.evaluate(in);
    TEST_ASSERT_TRUE(dec.manualTimedOut);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::TIMER),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);

    // Outside timer window -> falls through to Tier 4 LUX (lux 100 <= 150 -> ON)
    in.currentMinuteOfDay = 720; // 12:00
    dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::LUX),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_TRUE(dec.relayOn);

    // Lux rises >= 300 -> LUX turns OFF and falls through to Tier 5 AUTO (DO 7.5 -> OFF)
    in.lux = 400.0;
    dec = engine.evaluate(in);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AeratorMode::AUTO),
                            static_cast<uint8_t>(dec.activeMode));
    TEST_ASSERT_FALSE(dec.relayOn);
}

// =============================================================================
// 6. Config.h.example Alignment Test
// =============================================================================

void test_config_constants_aligned_with_domain_defaults(void) {
    assertDoubleNear(7200.0, aqua::config::AERATOR_MANUAL_TIMEOUT_SEC);
    assertDoubleNear(15.0,   aqua::config::AERATOR_PHASE_LOSS_SEC);
    TEST_ASSERT_EQUAL_UINT32(30000U, aqua::config::FERT_COOLDOWN_MS);
    assertDoubleNear(100.0,  aqua::config::FEEDER_LOW_WEIGHT_KG);
    assertDoubleNear(0.90,   aqua::config::FEEDER_MIN_DISPENSE_RATIO);
    TEST_ASSERT_EQUAL_UINT32(50U,    aqua::config::GLCD_CS_GUARD_PRE_US);
    TEST_ASSERT_EQUAL_UINT32(25U,    aqua::config::GLCD_EMI_SETTLE_MS);
    TEST_ASSERT_EQUAL_UINT8(4U,      aqua::config::PIN_WDT_555_PULSE);
}

int main(void) {
    UNITY_BEGIN();

    RUN_TEST(test_aerator_tier1_manual_classic_bypasses_fault_and_lower_tiers);
    RUN_TEST(test_aerator_tier2_manual_smart_priority_and_120min_expiry);
    RUN_TEST(test_aerator_tier3_timer_midnight_wrap_around);
    RUN_TEST(test_aerator_tier4_lux_hysteresis);
    RUN_TEST(test_aerator_tier5_auto_do_nh3_hysteresis_and_sensor_failsafe);
    RUN_TEST(test_aerator_15s_phase_loss_fault_latch_and_clear);
    RUN_TEST(test_aerator_priority_chain_fallback_timer_lux_auto);

    RUN_TEST(test_boot_recovery_first_boot_and_resume_without_reflooding);
    RUN_TEST(test_boot_recovery_off_phase_and_o1_multicycle_fast_forward);
    RUN_TEST(test_boot_recovery_backward_clock_and_degenerate_schedules);

    RUN_TEST(test_median_filter7_spike_rejection_and_rolling_eviction);
    RUN_TEST(test_median_filter7_partial_even_odd_and_nan_rejection);

    RUN_TEST(test_fertigation_ec_pulse_and_30s_cooldown);
    RUN_TEST(test_fertigation_early_abort_ec_and_ph);
    RUN_TEST(test_fertigation_mutual_exclusivity_and_sensor_cutoff);

    RUN_TEST(test_feeder_low_hopper_under_100kg_blocks_unless_override);
    RUN_TEST(test_feeder_90_percent_dispense_verification_and_fault_latch);

    RUN_TEST(test_config_constants_aligned_with_domain_defaults);

    return UNITY_END();
}
