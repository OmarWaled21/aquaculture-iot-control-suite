'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AeratorId,
  AeratorMode,
  AquacultureSpecies,
  AquaSystemState,
  BiologicalStage,
  CostCategory,
  PondId,
  TelemetryPatchPayload,
} from '@/types/aqua';
import { AquaApiClient, type IAquaApiClient } from '@/services/aquaApi';
import { AquaOfflineSimulator } from '@/services/aquaSimulator';

export interface UseAquaSuiteResult {
  state: AquaSystemState;
  selectedPondId: PondId;
  setSelectedPondId: (pondId: PondId) => void;
  isBusy: boolean;
  lastError: string | null;
  setAeratorMode: (aeratorId: AeratorId, mode: AeratorMode) => Promise<void>;
  injectCondition: (payload: TelemetryPatchPayload) => Promise<void>;
  restoreNominalPond: () => Promise<void>;
  dispenseFeed: (requestedGrams: number, forceUnderDispense?: boolean) => Promise<void>;
  changeBiologicalStage: (
    species: AquacultureSpecies,
    stage: BiologicalStage
  ) => Promise<void>;
  addOperationalCost: (
    category: CostCategory,
    description: string,
    amountUsd: number
  ) => Promise<void>;
  stepSimulation: (minutes?: number) => Promise<void>;
  resetSimulation: () => void;
}

export function useAquaSuite(injectedClient?: IAquaApiClient): UseAquaSuiteResult {
  const client = useMemo(
    () => injectedClient ?? new AquaApiClient(),
    [injectedClient]
  );

  const [state, setState] = useState<AquaSystemState>(() =>
    new AquaOfflineSimulator().getState()
  );
  const [selectedPondId, setSelectedPondId] = useState<PondId>('POND-01');
  const [isBusy, setIsBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const mutationSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    const seqAtStart = mutationSeqRef.current;

    client
      .getState()
      .then((remoteState) => {
        if (active && mutationSeqRef.current === seqAtStart) {
          setState(remoteState);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLastError(err instanceof Error ? err.message : 'Telemetry sync failed');
        }
      });

    const disconnectWs = client.connectWebSocket(
      (wsState) => {
        if (active) {
          setState(wsState);
        }
      },
      (wsError) => {
        if (active) {
          setLastError(wsError);
        }
      }
    );

    return () => {
      active = false;
      disconnectWs();
    };
  }, [client]);

  const runMutation = useCallback(
    async (action: () => Promise<AquaSystemState>) => {
      mutationSeqRef.current += 1;
      setIsBusy(true);
      setLastError(null);
      try {
        const next = await action();
        setState(next);
      } catch (err: unknown) {
        setLastError(err instanceof Error ? err.message : 'Operation failed');
      } finally {
        setIsBusy(false);
      }
    },
    []
  );

  const setAeratorMode = useCallback(
    async (aeratorId: AeratorId, mode: AeratorMode) => {
      const isManual = mode === 'MANUAL_CLASSIC' || mode === 'MANUAL_SMART';
      const override_minutes = isManual ? 120 : undefined;
      await runMutation(() =>
        client.setAeratorMode(selectedPondId, aeratorId, {
          mode,
          override_minutes,
          is_on: isManual ? true : undefined,
        })
      );
    },
    [client, runMutation, selectedPondId]
  );

  const injectCondition = useCallback(
    async (payload: TelemetryPatchPayload) => {
      await runMutation(() => client.patchTelemetry(selectedPondId, payload));
    },
    [client, runMutation, selectedPondId]
  );

  const restoreNominalPond = useCallback(async () => {
    const targets = state.cycle.targets;
    const ecMid =
      targets.ec_min_ms_cm !== undefined && targets.ec_max_ms_cm !== undefined
        ? Number(((targets.ec_min_ms_cm + targets.ec_max_ms_cm) / 2).toFixed(2))
        : undefined;

    await runMutation(() =>
      client.patchTelemetry(selectedPondId, {
        temp_c: Number(((targets.temp_min_c + targets.temp_max_c) / 2).toFixed(1)),
        do_mg_l: Number((targets.do_target_mg_l + 0.4).toFixed(2)),
        nh3_mg_l: Number((targets.nh3_max_mg_l * 0.4).toFixed(3)),
        ph: Number(((targets.ph_min + targets.ph_max) / 2).toFixed(2)),
        salinity_ppt: Number(
          ((targets.salinity_min_ppt + targets.salinity_max_ppt) / 2).toFixed(1)
        ),
        ec_ms_cm: ecMid,
        lux: Math.max(targets.lux_threshold + 1800, 600),
        sensor_valid: true,
        phase_loss_detected: false,
        hopper_kg: 240,
      })
    );
  }, [client, runMutation, selectedPondId, state.cycle.targets]);

  const dispenseFeed = useCallback(
    async (requestedGrams: number, forceUnderDispense = false) => {
      await runMutation(() =>
        client.dispenseFeeder(selectedPondId, {
          requested_grams: requestedGrams,
          force_under_dispense: forceUnderDispense,
        })
      );
    },
    [client, runMutation, selectedPondId]
  );

  const changeBiologicalStage = useCallback(
    async (species: AquacultureSpecies, stage: BiologicalStage) => {
      await runMutation(() => client.setCycleStage({ species, stage }));
    },
    [client, runMutation]
  );

  const addOperationalCost = useCallback(
    async (category: CostCategory, description: string, amountUsd: number) => {
      await runMutation(() =>
        client.addCycleCost({ category, description, amount_usd: amountUsd })
      );
    },
    [client, runMutation]
  );

  const stepSimulation = useCallback(
    async (minutes = 15) => {
      await runMutation(() =>
        client.stepSimulator({ minutes, seconds: minutes * 60 })
      );
    },
    [client, runMutation]
  );

  const resetSimulation = useCallback(() => {
    mutationSeqRef.current += 1;
    setLastError(null);
    setState(client.resetOfflineSimulator());
  }, [client]);

  return {
    state,
    selectedPondId,
    setSelectedPondId,
    isBusy,
    lastError,
    setAeratorMode,
    injectCondition,
    restoreNominalPond,
    dispenseFeed,
    changeBiologicalStage,
    addOperationalCost,
    stepSimulation,
    resetSimulation,
  };
}
