#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>

// =============================================================================
// Aquaculture IoT Control Suite - Pure C++17 Domain Logic
// Hardware-independent module designed for host/PlatformIO native unit testing
// and direct inclusion in ESP32 Arduino/FreeRTOS firmware.
// =============================================================================

namespace aqua {

// -----------------------------------------------------------------------------
// 1. Dual-Aerator 5-Tier Priority Engine
//    Tier 1: MANUAL_CLASSIC (Highest - hardware override latch)
//    Tier 2: MANUAL_SMART   (120-min timeout + 15s AC phase-loss fault)
//    Tier 3: TIMER          (Minute-of-day schedule with midnight wrap-around)
//    Tier 4: LUX            (Ambient light hysteresis control)
//    Tier 5: AUTO           (Lowest - DO/NH3 hysteresis + sensor fail-safe)
// -----------------------------------------------------------------------------

enum class AeratorMode : uint8_t {
    MANUAL_CLASSIC = 0,
    MANUAL_SMART   = 1,
    TIMER          = 2,
    LUX            = 3,
    AUTO           = 4
};

struct AeratorConfig {
    double   manualTimeoutSec        = 7200.0; // 120 minutes
    double   phaseLossThresholdSec   = 15.0;   // 15 seconds AC loss cutoff
    uint16_t timerStartMin           = 1320;   // 22:00 (1320 min)
    uint16_t timerEndMin             = 300;    // 05:00 (300 min)
    double   luxOnThreshold          = 150.0;
    double   luxOffThreshold         = 300.0;
    double   doMinMgL                = 4.5;
    double   doTargetMgL             = 6.0;
    double   nh3MaxMgL               = 0.05;
    double   nh3SafeMgL              = 0.02;
    bool     failSafeOnInvalidSensor = true;
};

struct AeratorInputs {
    AeratorMode mode               = AeratorMode::AUTO;
    bool        manualCommandOn    = false;
    bool        timerEnabled       = false;
    bool        luxEnabled         = false;
    uint16_t    currentMinuteOfDay = 720;
    double      lux                = 450.0;
    double      dissolvedOxygenMgL = 6.2;
    double      ammoniaMgL         = 0.02;
    bool        sensorValid        = true;
    bool        acDetected         = false;
    double      dtSeconds          = 1.0;
};

struct AeratorDecision {
    AeratorMode activeMode          = AeratorMode::AUTO;
    bool        relayOn             = false;
    bool        phaseLossFault      = false;
    bool        manualTimedOut      = false;
    double      manualElapsedSec    = 0.0;
    double      phaseLossElapsedSec = 0.0;
};

class AeratorPriorityEngine {
public:
    explicit AeratorPriorityEngine(const AeratorConfig& config = AeratorConfig{})
        : config_(config) {}

    void setConfig(const AeratorConfig& config) { config_ = config; }
    const AeratorConfig& config() const { return config_; }

    void clearPhaseLossFault() {
        phaseLossFault_      = false;
        phaseLossElapsedSec_ = 0.0;
    }

    void resetManualTimer() {
        manualElapsedSec_ = 0.0;
        manualTimedOut_   = false;
    }

    bool isPhaseLossFault() const { return phaseLossFault_; }

    static bool isWithinTimerWindow(uint16_t startMin, uint16_t endMin, uint16_t currentMin) {
        const uint16_t s = static_cast<uint16_t>(startMin % 1440U);
        const uint16_t e = static_cast<uint16_t>(endMin % 1440U);
        const uint16_t c = static_cast<uint16_t>(currentMin % 1440U);

        if (s == e) {
            return false;
        }
        if (s < e) {
            return (c >= s) && (c < e);
        }
        // Midnight wrap-around window (e.g., 22:00 [1320] -> 05:00 [300])
        return (c >= s) || (c < e);
    }

    AeratorDecision evaluate(const AeratorInputs& in) {
        const double dt = std::max(0.0, in.dtSeconds);
        AeratorDecision decision{};

        // Tier 1: MANUAL_CLASSIC (Hardware latch override; bypasses smart timeout & fault latch)
        if (in.mode == AeratorMode::MANUAL_CLASSIC) {
            manualElapsedSec_    = 0.0;
            manualTimedOut_      = false;
            phaseLossElapsedSec_ = 0.0;
            lastRelayOn_         = in.manualCommandOn;

            decision.activeMode          = AeratorMode::MANUAL_CLASSIC;
            decision.relayOn             = in.manualCommandOn;
            decision.phaseLossFault      = phaseLossFault_;
            decision.manualTimedOut      = false;
            decision.manualElapsedSec    = 0.0;
            decision.phaseLossElapsedSec = 0.0;
            return decision;
        }

        // Evaluate lower tiers (Tier 2 -> Tier 3 -> Tier 4 -> Tier 5)
        bool desiredOn = false;
        AeratorMode resolvedMode = in.mode;

        if (phaseLossFault_) {
            desiredOn = false;
        } else {
            bool handled = false;

            // Tier 2: MANUAL_SMART (120-minute timeout fallback to lower tiers)
            if (in.mode == AeratorMode::MANUAL_SMART) {
                if (in.manualCommandOn) {
                    if (!manualTimedOut_) {
                        manualElapsedSec_ += dt;
                        if (manualElapsedSec_ < config_.manualTimeoutSec) {
                            resolvedMode = AeratorMode::MANUAL_SMART;
                            desiredOn    = true;
                            handled      = true;
                        } else {
                            manualTimedOut_ = true;
                        }
                    }
                } else {
                    manualElapsedSec_ = 0.0;
                    manualTimedOut_   = false;
                    resolvedMode      = AeratorMode::MANUAL_SMART;
                    desiredOn         = false;
                    handled           = true;
                }
            } else {
                manualElapsedSec_ = 0.0;
                manualTimedOut_   = false;
            }

            // Tier 3: TIMER (Midnight wrap-around support)
            if (!handled && (in.mode == AeratorMode::TIMER || in.timerEnabled)) {
                const bool inWindow = isWithinTimerWindow(
                    config_.timerStartMin,
                    config_.timerEndMin,
                    in.currentMinuteOfDay
                );
                if (inWindow) {
                    resolvedMode = AeratorMode::TIMER;
                    desiredOn    = true;
                    handled      = true;
                } else if (in.mode == AeratorMode::TIMER && !in.luxEnabled) {
                    resolvedMode = AeratorMode::TIMER;
                    desiredOn    = false;
                    handled      = true;
                }
            }

            // Tier 4: LUX (Ambient light hysteresis)
            if (!handled && (in.mode == AeratorMode::LUX || in.luxEnabled)) {
                if (in.lux <= config_.luxOnThreshold) {
                    lastLuxOn_ = true;
                } else if (in.lux >= config_.luxOffThreshold) {
                    lastLuxOn_ = false;
                }
                if (in.mode == AeratorMode::LUX || lastLuxOn_) {
                    resolvedMode = AeratorMode::LUX;
                    desiredOn    = lastLuxOn_;
                    handled      = true;
                }
            }

            // Tier 5: AUTO (DO / NH3 hysteresis + sensor-invalid fail-safe)
            if (!handled) {
                resolvedMode = AeratorMode::AUTO;
                if (!in.sensorValid || std::isnan(in.dissolvedOxygenMgL) || std::isnan(in.ammoniaMgL)) {
                    lastAutoOn_ = config_.failSafeOnInvalidSensor;
                } else if (in.dissolvedOxygenMgL <= config_.doMinMgL ||
                           in.ammoniaMgL >= config_.nh3MaxMgL) {
                    lastAutoOn_ = true;
                } else if (in.dissolvedOxygenMgL >= config_.doTargetMgL &&
                           in.ammoniaMgL <= config_.nh3SafeMgL) {
                    lastAutoOn_ = false;
                }
                desiredOn = lastAutoOn_;
            }

            // 15-second AC Phase-Loss Interlock while relay is commanded ON
            if (desiredOn) {
                if (!in.acDetected) {
                    phaseLossElapsedSec_ += dt;
                    if (phaseLossElapsedSec_ >= config_.phaseLossThresholdSec) {
                        phaseLossFault_ = true;
                        desiredOn       = false;
                    }
                } else {
                    phaseLossElapsedSec_ = 0.0;
                }
            } else {
                phaseLossElapsedSec_ = 0.0;
            }
        }

        lastRelayOn_                 = desiredOn;
        decision.activeMode          = resolvedMode;
        decision.relayOn             = desiredOn;
        decision.phaseLossFault      = phaseLossFault_;
        decision.manualTimedOut      = manualTimedOut_;
        decision.manualElapsedSec    = manualElapsedSec_;
        decision.phaseLossElapsedSec = phaseLossElapsedSec_;
        return decision;
    }

private:
    AeratorConfig config_{};
    bool          lastRelayOn_         = false;
    bool          lastLuxOn_           = false;
    bool          lastAutoOn_          = false;
    bool          phaseLossFault_      = false;
    bool          manualTimedOut_      = false;
    double        manualElapsedSec_    = 0.0;
    double        phaseLossElapsedSec_ = 0.0;
};

// -----------------------------------------------------------------------------
// 2. NVS-Backed Periodic ON/OFF Boot-Recovery Cycle
//    Resumes remaining seconds after power loss without re-flooding,
//    with backward-clock protection and O(1) downtime fast-forward.
// -----------------------------------------------------------------------------

struct BootCycleState {
    uint32_t cyclePhaseStartUnix = 0;
    bool     cycleIsOnPhase      = true;
    uint32_t onDurationSec       = 1800;
    uint32_t offDurationSec      = 1800;
    bool     initialized         = false;
};

struct BootRecoveryResult {
    bool     isOnPhase                = false;
    uint32_t remainingSec             = 0;
    uint32_t elapsedInCurrentPhaseSec = 0;
    bool     backwardClockDetected    = false;
    bool     stateDirty               = false;
};

class BootRecoveryCycle {
public:
    explicit BootRecoveryCycle(const BootCycleState& initialState = BootCycleState{})
        : state_(initialState) {}

    void loadState(const BootCycleState& state) { state_ = state; }
    const BootCycleState& state() const { return state_; }

    BootRecoveryResult recoverFromBoot(uint32_t nowUnix) {
        BootRecoveryResult res{};

        // Degenerate zero-period guard
        if (state_.onDurationSec == 0U && state_.offDurationSec == 0U) {
            state_.cyclePhaseStartUnix = nowUnix;
            state_.cycleIsOnPhase      = false;
            state_.initialized         = true;
            res.isOnPhase              = false;
            res.remainingSec           = 0U;
            res.stateDirty             = true;
            return res;
        }

        // First-ever boot initialization
        if (!state_.initialized) {
            state_.cyclePhaseStartUnix = nowUnix;
            state_.cycleIsOnPhase      = (state_.onDurationSec > 0U);
            state_.initialized         = true;
            res.isOnPhase              = state_.cycleIsOnPhase;
            res.remainingSec           = state_.cycleIsOnPhase ? state_.onDurationSec : state_.offDurationSec;
            res.stateDirty             = true;
            return res;
        }

        // Backward-clock guard (e.g., DS3231 battery brownout or NTP backwards jump)
        if (nowUnix < state_.cyclePhaseStartUnix) {
            state_.cyclePhaseStartUnix = nowUnix;
            res.backwardClockDetected  = true;
            res.isOnPhase              = state_.cycleIsOnPhase;
            res.remainingSec           = state_.cycleIsOnPhase ? state_.onDurationSec : state_.offDurationSec;
            res.elapsedInCurrentPhaseSec = 0U;
            res.stateDirty             = true;
            return res;
        }

        // Always-ON / Always-OFF single-phase degenerate schedules
        if (state_.offDurationSec == 0U) {
            state_.cycleIsOnPhase = true;
            res.isOnPhase         = true;
            res.remainingSec      = state_.onDurationSec;
            return res;
        }
        if (state_.onDurationSec == 0U) {
            state_.cycleIsOnPhase = false;
            res.isOnPhase         = false;
            res.remainingSec      = state_.offDurationSec;
            return res;
        }

        const uint64_t elapsed = static_cast<uint64_t>(nowUnix - state_.cyclePhaseStartUnix);
        const uint64_t onSec   = static_cast<uint64_t>(state_.onDurationSec);
        const uint64_t offSec  = static_cast<uint64_t>(state_.offDurationSec);
        const uint64_t period  = onSec + offSec;

        if (state_.cycleIsOnPhase) {
            if (elapsed < onSec) {
                // Power returned within the same ON phase -> resume remaining seconds only
                res.isOnPhase                = true;
                res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(elapsed);
                res.remainingSec             = static_cast<uint32_t>(onSec - elapsed);
                res.stateDirty               = false;
            } else {
                const uint64_t rem = (elapsed - onSec) % period;
                if (rem < offSec) {
                    state_.cycleIsOnPhase      = false;
                    state_.cyclePhaseStartUnix = nowUnix - static_cast<uint32_t>(rem);
                    res.isOnPhase              = false;
                    res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(rem);
                    res.remainingSec           = static_cast<uint32_t>(offSec - rem);
                } else {
                    const uint64_t remOn       = rem - offSec;
                    state_.cycleIsOnPhase      = true;
                    state_.cyclePhaseStartUnix = nowUnix - static_cast<uint32_t>(remOn);
                    res.isOnPhase              = true;
                    res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(remOn);
                    res.remainingSec           = static_cast<uint32_t>(onSec - remOn);
                }
                res.stateDirty = true;
            }
        } else {
            if (elapsed < offSec) {
                // Power returned within the same OFF phase
                res.isOnPhase                = false;
                res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(elapsed);
                res.remainingSec             = static_cast<uint32_t>(offSec - elapsed);
                res.stateDirty               = false;
            } else {
                const uint64_t rem = (elapsed - offSec) % period;
                if (rem < onSec) {
                    state_.cycleIsOnPhase      = true;
                    state_.cyclePhaseStartUnix = nowUnix - static_cast<uint32_t>(rem);
                    res.isOnPhase              = true;
                    res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(rem);
                    res.remainingSec           = static_cast<uint32_t>(onSec - rem);
                } else {
                    const uint64_t remOff      = rem - onSec;
                    state_.cycleIsOnPhase      = false;
                    state_.cyclePhaseStartUnix = nowUnix - static_cast<uint32_t>(remOff);
                    res.isOnPhase              = false;
                    res.elapsedInCurrentPhaseSec = static_cast<uint32_t>(remOff);
                    res.remainingSec           = static_cast<uint32_t>(offSec - remOff);
                }
                res.stateDirty = true;
            }
        }

        return res;
    }

    BootRecoveryResult tick(uint32_t nowUnix) {
        return recoverFromBoot(nowUnix);
    }

private:
    BootCycleState state_{};
};

// -----------------------------------------------------------------------------
// 3. Sliding-Window Median Filter (7-Sample Default for RS485 Modbus Sensors)
// -----------------------------------------------------------------------------

template <std::size_t WindowSize = 7>
class MedianFilter {
    static_assert(WindowSize > 0, "MedianFilter WindowSize must be > 0");

public:
    bool push(double sample) {
        if (std::isnan(sample) || std::isinf(sample)) {
            return false;
        }
        buffer_[head_] = sample;
        head_ = (head_ + 1U) % WindowSize;
        if (count_ < WindowSize) {
            ++count_;
        }
        return true;
    }

    double value(double fallback = 0.0) const {
        if (count_ == 0U) {
            return fallback;
        }
        std::array<double, WindowSize> sorted = buffer_;
        std::sort(sorted.begin(), sorted.begin() + static_cast<std::ptrdiff_t>(count_));
        if ((count_ % 2U) == 1U) {
            return sorted[count_ / 2U];
        }
        return 0.5 * (sorted[(count_ / 2U) - 1U] + sorted[count_ / 2U]);
    }

    bool isPrimed() const { return count_ >= WindowSize; }
    std::size_t count() const { return count_; }

    void reset() {
        head_  = 0U;
        count_ = 0U;
        buffer_.fill(0.0);
    }

private:
    std::array<double, WindowSize> buffer_{};
    std::size_t                    head_  = 0U;
    std::size_t                    count_ = 0U;
};

using MedianFilter7 = MedianFilter<7>;

// -----------------------------------------------------------------------------
// 4. Fertigation EC & pH Down Pulse Controller
//    - 30,000 ms inter-pulse cooldown
//    - Mutually exclusive EC / pH Down relays
//    - Immediate early hysteresis abort (EC >= maxEC / pH <= minPH)
//    - Immediate safety cutoff on sensorValid == false
// -----------------------------------------------------------------------------

enum class FertigationPhase : uint8_t {
    IDLE          = 0,
    EC_PULSING    = 1,
    PH_PULSING    = 2,
    COOLDOWN      = 3,
    SAFETY_CUTOFF = 4
};

struct FertigationConfig {
    uint32_t pulseDurationMs = 5000;
    uint32_t cooldownMs      = 30000;
    double   minEcMsCm       = 1.0;
    double   maxEcMsCm       = 2.5;
    double   minPh           = 6.8;
    double   maxPh           = 8.0;
};

struct FertigationInputs {
    double   ecMsCm      = 1.4;
    double   ph          = 7.4;
    bool     sensorValid = true;
    uint32_t dtMs        = 500;
};

struct FertigationOutput {
    FertigationPhase phase               = FertigationPhase::IDLE;
    bool             ecRelayOn           = false;
    bool             phDownRelayOn       = false;
    bool             safetyCutoff        = false;
    bool             earlyAborted        = false;
    uint32_t         pulseElapsedMs      = 0;
    uint32_t         cooldownRemainingMs = 0;
    uint32_t         totalPulses         = 0;
    uint32_t         earlyAbortCount     = 0;
};

class FertigationPulseController {
public:
    explicit FertigationPulseController(const FertigationConfig& config = FertigationConfig{})
        : config_(config) {}

    void setConfig(const FertigationConfig& config) { config_ = config; }
    const FertigationConfig& config() const { return config_; }

    FertigationOutput step(const FertigationInputs& in) {
        FertigationOutput out{};

        // Mandatory sensor validity interlock
        if (!in.sensorValid || std::isnan(in.ecMsCm) || std::isnan(in.ph)) {
            phase_          = FertigationPhase::SAFETY_CUTOFF;
            safetyCutoff_   = true;
            pulseElapsedMs_ = 0U;
            return buildOutput(false, false, false);
        }

        if (phase_ == FertigationPhase::SAFETY_CUTOFF) {
            safetyCutoff_ = false;
            phase_        = (cooldownRemainingMs_ > 0U)
                                ? FertigationPhase::COOLDOWN
                                : FertigationPhase::IDLE;
        }

        if (phase_ == FertigationPhase::EC_PULSING) {
            // Early hysteresis abort if EC meets or exceeds upper bound
            if (in.ecMsCm >= config_.maxEcMsCm) {
                ++earlyAbortCount_;
                pulseElapsedMs_      = 0U;
                cooldownRemainingMs_ = config_.cooldownMs;
                phase_               = FertigationPhase::COOLDOWN;
                return buildOutput(false, false, true);
            }
            pulseElapsedMs_ += in.dtMs;
            if (pulseElapsedMs_ >= config_.pulseDurationMs) {
                ++totalPulses_;
                pulseElapsedMs_      = 0U;
                cooldownRemainingMs_ = config_.cooldownMs;
                phase_               = FertigationPhase::COOLDOWN;
                return buildOutput(false, false, false);
            }
            return buildOutput(true, false, false);
        }

        if (phase_ == FertigationPhase::PH_PULSING) {
            // Early hysteresis abort if pH drops to or below lower bound
            if (in.ph <= config_.minPh) {
                ++earlyAbortCount_;
                pulseElapsedMs_      = 0U;
                cooldownRemainingMs_ = config_.cooldownMs;
                phase_               = FertigationPhase::COOLDOWN;
                return buildOutput(false, false, true);
            }
            pulseElapsedMs_ += in.dtMs;
            if (pulseElapsedMs_ >= config_.pulseDurationMs) {
                ++totalPulses_;
                pulseElapsedMs_      = 0U;
                cooldownRemainingMs_ = config_.cooldownMs;
                phase_               = FertigationPhase::COOLDOWN;
                return buildOutput(false, false, false);
            }
            return buildOutput(false, true, false);
        }

        if (phase_ == FertigationPhase::COOLDOWN) {
            if (in.dtMs >= cooldownRemainingMs_) {
                cooldownRemainingMs_ = 0U;
                phase_               = FertigationPhase::IDLE;
            } else {
                cooldownRemainingMs_ -= in.dtMs;
                return buildOutput(false, false, false);
            }
        }

        // IDLE evaluation: mutually exclusive EC / pH Down start
        if (phase_ == FertigationPhase::IDLE) {
            if (in.ecMsCm < config_.minEcMsCm && in.ecMsCm < config_.maxEcMsCm) {
                phase_          = FertigationPhase::EC_PULSING;
                pulseElapsedMs_ = 0U;
                return buildOutput(true, false, false);
            }
            if (in.ph > config_.maxPh && in.ph > config_.minPh) {
                phase_          = FertigationPhase::PH_PULSING;
                pulseElapsedMs_ = 0U;
                return buildOutput(false, true, false);
            }
        }

        out = buildOutput(false, false, false);
        return out;
    }

private:
    FertigationOutput buildOutput(bool ecOn, bool phOn, bool earlyAborted) const {
        FertigationOutput out{};
        out.phase               = phase_;
        out.ecRelayOn           = ecOn;
        out.phDownRelayOn       = phOn;
        out.safetyCutoff        = safetyCutoff_;
        out.earlyAborted        = earlyAborted;
        out.pulseElapsedMs      = pulseElapsedMs_;
        out.cooldownRemainingMs = cooldownRemainingMs_;
        out.totalPulses         = totalPulses_;
        out.earlyAbortCount     = earlyAbortCount_;
        return out;
    }

    FertigationConfig config_{};
    FertigationPhase  phase_               = FertigationPhase::IDLE;
    bool              safetyCutoff_        = false;
    uint32_t          pulseElapsedMs_      = 0;
    uint32_t          cooldownRemainingMs_ = 0;
    uint32_t          totalPulses_         = 0;
    uint32_t          earlyAbortCount_     = 0;
};

// -----------------------------------------------------------------------------
// 5. Feeder Safety & Dispense Verification Monitor
//    - Hopper low-weight interlock (< 100 kg)
//    - < 90% dispensed load-cell verification fault latch
// -----------------------------------------------------------------------------

enum class FeederState : uint8_t {
    OFF     = 0,
    ON      = 1,
    STOPPED = 2,
    FAULT   = 3
};

struct FeederConfig {
    double lowWeightThresholdKg = 100.0;
    double minDispenseRatio     = 0.90;
};

struct FeederStatus {
    FeederState state            = FeederState::OFF;
    double      hopperWeightKg   = 250.0;
    bool        lowHopperWarning = false;
    bool        dispenseFault    = false;
    double      lastTargetKg     = 0.0;
    double      lastActualKg     = 0.0;
    double      totalDispensedKg = 0.0;
};

class FeederSafetyMonitor {
public:
    explicit FeederSafetyMonitor(const FeederConfig& config = FeederConfig{})
        : config_(config) {}

    void setConfig(const FeederConfig& config) { config_ = config; }
    const FeederConfig& config() const { return config_; }
    const FeederStatus& status() const { return status_; }

    void updateHopperWeight(double weightKg) {
        status_.hopperWeightKg   = std::max(0.0, weightKg);
        status_.lowHopperWarning = (status_.hopperWeightKg < config_.lowWeightThresholdKg);
    }

    bool canStartFeed(bool manualOverride = false) const {
        if (status_.dispenseFault) {
            return false;
        }
        if (status_.lowHopperWarning && !manualOverride) {
            return false;
        }
        return true;
    }

    bool beginDispense(double targetKg, bool manualOverride = false) {
        if (targetKg <= 0.0 || !canStartFeed(manualOverride)) {
            return false;
        }
        status_.state        = FeederState::ON;
        status_.lastTargetKg = targetKg;
        return true;
    }

    bool verifyDispense(double targetKg, double actualKg) {
        if (targetKg <= 0.0 || std::isnan(targetKg) || std::isnan(actualKg)) {
            status_.dispenseFault = true;
            status_.state         = FeederState::FAULT;
            return false;
        }

        const double clampedActual = std::max(0.0, actualKg);
        status_.lastTargetKg       = targetKg;
        status_.lastActualKg       = clampedActual;
        status_.totalDispensedKg  += clampedActual;

        const double ratio = clampedActual / targetKg;
        if (ratio + 1e-9 < config_.minDispenseRatio) {
            status_.dispenseFault = true;
            status_.state         = FeederState::FAULT;
            return false;
        }

        status_.state = FeederState::STOPPED;
        return true;
    }

    void clearFault() {
        status_.dispenseFault = false;
        status_.state         = FeederState::OFF;
    }

private:
    FeederConfig config_{};
    FeederStatus status_{};
};

} // namespace aqua
