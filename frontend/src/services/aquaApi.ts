import type {
  AeratorId,
  AeratorModePayload,
  AquaSystemState,
  BackendHealthResponse,
  BackendWsCommand,
  CycleCostPayload,
  CycleStagePayload,
  FeederDispensePayload,
  PondId,
  SimulatorStepPayload,
  TelemetryPatchPayload,
} from '@/types/aqua';
import {
  adaptBackendSnapshotToSystemState,
  parseBackendWsMessage,
  toBackendAeratorModeRequest,
  toBackendCostCreateRequest,
  toBackendCycleStageRequest,
  toBackendFeederDispenseRequest,
  toBackendSimulatorStepRequest,
  toBackendTelemetryUpdateRequest,
  unwrapBackendOrSystemState,
} from '@/services/aquaAdapter';
import { AquaOfflineSimulator } from '@/services/aquaSimulator';

export interface IAquaApiClient {
  getHealth?(): Promise<BackendHealthResponse | null>;
  getState(): Promise<AquaSystemState>;
  setAeratorMode(
    pondId: PondId,
    aeratorId: AeratorId,
    payload: AeratorModePayload
  ): Promise<AquaSystemState>;
  dispenseFeeder(
    pondId: PondId,
    payload: FeederDispensePayload
  ): Promise<AquaSystemState>;
  patchTelemetry(
    pondId: PondId,
    payload: TelemetryPatchPayload
  ): Promise<AquaSystemState>;
  setCycleStage(payload: CycleStagePayload): Promise<AquaSystemState>;
  addCycleCost(payload: CycleCostPayload): Promise<AquaSystemState>;
  stepSimulator(payload?: SimulatorStepPayload): Promise<AquaSystemState>;
  resetOfflineSimulator(): AquaSystemState;
  connectWebSocket(
    onState: (state: AquaSystemState) => void,
    onError?: (detail: string) => void
  ): () => void;
}

const DEFAULT_API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:8000';

const DEFAULT_WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL?.replace(/\/$/, '') ||
  DEFAULT_API_BASE.replace(/^http/i, 'ws');

class ApiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiValidationError';
  }
}

export class AquaApiClient implements IAquaApiClient {
  private readonly baseUrl: string;
  private readonly wsBaseUrl: string;
  private readonly simulator: AquaOfflineSimulator;
  private offlineLocked = false;

  constructor(
    baseUrl = DEFAULT_API_BASE,
    wsBaseUrl = DEFAULT_WS_BASE,
    simulator = new AquaOfflineSimulator()
  ) {
    this.baseUrl = baseUrl;
    this.wsBaseUrl = wsBaseUrl;
    this.simulator = simulator;
  }

  private async requestWithFallback(
    path: string,
    init: RequestInit | undefined,
    fallback: () => AquaSystemState
  ): Promise<AquaSystemState> {
    if (this.offlineLocked || typeof fetch === 'undefined') {
      return fallback();
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          let detail = `HTTP ${response.status}`;
          try {
            const errBody = (await response.json()) as { detail?: string };
            if (typeof errBody?.detail === 'string' && errBody.detail.length > 0) {
              detail = errBody.detail;
            }
          } catch {
            // Keep default HTTP status message
          }
          throw new ApiValidationError(detail);
        }
        throw new Error(`HTTP ${response.status}`);
      }

      const json: unknown = await response.json();
      return unwrapBackendOrSystemState(json);
    } catch (err: unknown) {
      if (err instanceof ApiValidationError) {
        throw err;
      }
      this.offlineLocked = true;
      return fallback();
    } finally {
      clearTimeout(timeoutId);
    }
  }

  public async getHealth(): Promise<BackendHealthResponse | null> {
    if (this.offlineLocked || typeof fetch === 'undefined') {
      return null;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);

    try {
      const response = await fetch(`${this.baseUrl}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!response.ok) {
        return null;
      }
      return (await response.json()) as BackendHealthResponse;
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  public async getState(): Promise<AquaSystemState> {
    return this.requestWithFallback('/api/aqua/state', { method: 'GET' }, () =>
      this.simulator.getState()
    );
  }

  public async setAeratorMode(
    pondId: PondId,
    aeratorId: AeratorId,
    payload: AeratorModePayload
  ): Promise<AquaSystemState> {
    const backendPayload = toBackendAeratorModeRequest(payload);
    return this.requestWithFallback(
      `/api/aqua/ponds/${encodeURIComponent(pondId)}/aerators/${encodeURIComponent(aeratorId)}/mode`,
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () => this.simulator.setAeratorMode(pondId, aeratorId, payload)
    );
  }

  public async dispenseFeeder(
    pondId: PondId,
    payload: FeederDispensePayload
  ): Promise<AquaSystemState> {
    const backendPayload = toBackendFeederDispenseRequest(payload);
    return this.requestWithFallback(
      `/api/aqua/ponds/${encodeURIComponent(pondId)}/feeder/dispense`,
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () => this.simulator.dispenseFeeder(pondId, payload)
    );
  }

  public async patchTelemetry(
    pondId: PondId,
    payload: TelemetryPatchPayload
  ): Promise<AquaSystemState> {
    const backendPayload = toBackendTelemetryUpdateRequest(payload);
    return this.requestWithFallback(
      `/api/aqua/ponds/${encodeURIComponent(pondId)}/telemetry`,
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () => this.simulator.patchTelemetry(pondId, payload)
    );
  }

  public async setCycleStage(payload: CycleStagePayload): Promise<AquaSystemState> {
    const backendPayload = toBackendCycleStageRequest(payload);
    return this.requestWithFallback(
      '/api/aqua/cycle/stage',
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () => this.simulator.setCycleStage(payload)
    );
  }

  public async addCycleCost(payload: CycleCostPayload): Promise<AquaSystemState> {
    const backendPayload = toBackendCostCreateRequest(payload);
    return this.requestWithFallback(
      '/api/aqua/cycle/costs',
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () => this.simulator.addCycleCost(payload)
    );
  }

  public async stepSimulator(
    payload: SimulatorStepPayload = { minutes: 15 }
  ): Promise<AquaSystemState> {
    const backendPayload = toBackendSimulatorStepRequest(payload);
    return this.requestWithFallback(
      '/api/aqua/simulator/step',
      {
        method: 'POST',
        body: JSON.stringify(backendPayload),
      },
      () =>
        this.simulator.stepSimulator(
          payload.minutes ?? Math.max(1, Math.round(backendPayload.seconds / 60))
        )
    );
  }

  public resetOfflineSimulator(): AquaSystemState {
    return this.simulator.resetState();
  }

  public connectWebSocket(
    onState: (state: AquaSystemState) => void,
    onError?: (detail: string) => void
  ): () => void {
    if (this.offlineLocked || typeof WebSocket === 'undefined') {
      return () => {};
    }

    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(`${this.wsBaseUrl}/ws/aqua`);
      socket.onopen = () => {
        const snapshotCmd: BackendWsCommand = { action: 'snapshot' };
        try {
          socket?.send(JSON.stringify(snapshotCmd));
        } catch {
          // Ignore send race if socket closed immediately
        }
      };
      socket.onmessage = (event) => {
        try {
          const parsed: unknown = JSON.parse(String(event.data));
          const wsMsg = parseBackendWsMessage(parsed);
          if (wsMsg) {
            if (wsMsg.type === 'telemetry') {
              onState(adaptBackendSnapshotToSystemState(wsMsg.data));
            } else if (wsMsg.type === 'error' && onError) {
              onError(wsMsg.detail);
            }
            return;
          }
          onState(unwrapBackendOrSystemState(parsed));
        } catch {
          // Ignore malformed keepalive frames
        }
      };
      socket.onerror = () => {
        this.offlineLocked = true;
      };
    } catch {
      this.offlineLocked = true;
    }

    return () => {
      if (socket && socket.readyState <= WebSocket.OPEN) {
        socket.close();
      }
    };
  }
}

export const aquaApiClient = new AquaApiClient();
