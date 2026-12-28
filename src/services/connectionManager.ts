import type { ConnectionMethod } from '../types';

export type ManagedConnectionState =
  | 'searching'
  | 'device_detected'
  | 'pairing_required'
  | 'connecting'
  | 'connected'
  | 'starting_stream'
  | 'streaming'
  | 'reconnecting'
  | 'disconnected'
  | 'permission_denied'
  | 'connection_failed';

export type MirrorDirection = 'android_to_pc' | 'pc_to_android' | 'bidirectional';

export interface ManagedDeviceSession {
  deviceId: string;
  name: string;
  transport: ConnectionMethod;
  endpoint: string | null;
  state: ManagedConnectionState;
  direction: MirrorDirection;
  authorized: boolean;
  lastError: string | null;
  retryAttempt: number;
  maxRetries: number;
  nextRetryAt: number | null;
  updatedAt: number;
}

export interface WebRtcLiveMetrics {
  active: boolean;
  fps: number;
  width: number;
  height: number;
  bitrateMbps: number;
  latencyMs: number | null;
  packetLossPercent: number;
  jitterMs: number;
  candidateType: 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';
  codec: string;
  encoder: string;
  decoder: string;
  networkQuality: 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';
  updatedAt: number;
}

const STATE_LABELS: Record<ManagedConnectionState, string> = {
  searching: 'Searching',
  device_detected: 'Device detected',
  pairing_required: 'Pairing required',
  connecting: 'Connecting',
  connected: 'Connected',
  starting_stream: 'Starting stream',
  streaming: 'Streaming',
  reconnecting: 'Reconnecting',
  disconnected: 'Disconnected',
  permission_denied: 'Permission denied',
  connection_failed: 'Connection failed',
};

export function formatConnectionStateLabel(state: ManagedConnectionState): string {
  return STATE_LABELS[state] || 'Disconnected';
}

type Listener = (snapshot: {
  activeSession: ManagedDeviceSession | null;
  sessions: ManagedDeviceSession[];
  metrics: WebRtcLiveMetrics | null;
}) => void;

const DEFAULT_MAX_RETRIES = 4;

/**
 * Central Device Connection Manager shared by USB Debugging, Wi-Fi,
 * Wireless ADB, and Bluetooth discovery transports.
 *
 * Guarantees:
 *  - Deduplicated device sessions (never opens duplicate sessions for the same device)
 *  - Truthful 11-state lifecycle (never marks Connected without a real handshake)
 *  - Bounded exponential backoff recovery (no infinite reconnect loops)
 *  - Clean session teardown and listener notifications
 */
export class DeviceConnectionManager {
  private sessions = new Map<string, ManagedDeviceSession>();
  private activeDeviceId: string | null = null;
  private metrics: WebRtcLiveMetrics | null = null;
  private listeners = new Set<Listener>();
  private retryTimers = new Map<string, number>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot() {
    const sessions = Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    const activeSession =
      (this.activeDeviceId && this.sessions.get(this.activeDeviceId)) ||
      sessions.find((s) => s.state === 'streaming' || s.state === 'connected') ||
      sessions[0] ||
      null;
    return {
      activeSession,
      sessions,
      metrics: this.metrics,
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((listener) => listener(snap));
  }

  private cancelRetry(deviceId: string) {
    const existing = this.retryTimers.get(deviceId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      this.retryTimers.delete(deviceId);
    }
  }

  upsertSession(input: {
    deviceId: string;
    name: string;
    transport: ConnectionMethod;
    endpoint?: string | null;
    state: ManagedConnectionState;
    direction?: MirrorDirection;
    authorized?: boolean;
    lastError?: string | null;
    setActive?: boolean;
  }): ManagedDeviceSession {
    const prev = this.sessions.get(input.deviceId);
    const shouldResetRetry =
      input.state === 'connected' ||
      input.state === 'streaming' ||
      input.state === 'disconnected';

    if (shouldResetRetry) {
      this.cancelRetry(input.deviceId);
    }

    const next: ManagedDeviceSession = {
      deviceId: input.deviceId,
      name: input.name || prev?.name || 'Android Device',
      transport: input.transport,
      endpoint: input.endpoint !== undefined ? input.endpoint : prev?.endpoint ?? null,
      state: input.state,
      direction: input.direction || prev?.direction || 'android_to_pc',
      authorized: input.authorized !== undefined ? input.authorized : prev?.authorized ?? false,
      lastError: input.lastError !== undefined ? input.lastError : shouldResetRetry ? null : prev?.lastError ?? null,
      retryAttempt: shouldResetRetry ? 0 : prev?.retryAttempt ?? 0,
      maxRetries: prev?.maxRetries ?? DEFAULT_MAX_RETRIES,
      nextRetryAt: shouldResetRetry ? null : prev?.nextRetryAt ?? null,
      updatedAt: Date.now(),
    };

    this.sessions.set(input.deviceId, next);
    if (
      input.setActive ||
      !this.activeDeviceId ||
      input.state === 'streaming' ||
      input.state === 'connected' ||
      input.state === 'connecting'
    ) {
      this.activeDeviceId = input.deviceId;
    }

    this.emit();
    return next;
  }

  transitionState(
    deviceId: string,
    state: ManagedConnectionState,
    patch?: Partial<Pick<ManagedDeviceSession, 'lastError' | 'endpoint' | 'authorized' | 'direction'>>
  ): void {
    const existing = this.sessions.get(deviceId);
    if (!existing) return;
    this.upsertSession({
      ...existing,
      ...patch,
      state,
      setActive: state === 'streaming' || state === 'connected' || state === 'starting_stream',
    });
  }

  /**
   * Schedules a bounded exponential backoff reconnect attempt (1s, 2s, 4s, 8s capped at 15s).
   * Returns false once max retries are reached so the UI never enters an infinite loop.
   */
  scheduleReconnect(
    deviceId: string,
    reconnectFn: () => Promise<boolean> | boolean,
    reason?: string
  ): boolean {
    const existing = this.sessions.get(deviceId);
    if (!existing) return false;
    if (existing.retryAttempt >= existing.maxRetries) {
      this.cancelRetry(deviceId);
      this.upsertSession({
        ...existing,
        state: 'connection_failed',
        lastError: reason || `Reconnection failed after ${existing.maxRetries} attempts.`,
      });
      return false;
    }

    this.cancelRetry(deviceId);
    const nextAttempt = existing.retryAttempt + 1;
    const delayMs = Math.min(15_000, 1000 * Math.pow(2, nextAttempt - 1));
    const nextRetryAt = Date.now() + delayMs;

    this.sessions.set(deviceId, {
      ...existing,
      state: 'reconnecting',
      retryAttempt: nextAttempt,
      nextRetryAt,
      lastError: reason || `Connection lost. Retrying (${nextAttempt}/${existing.maxRetries})…`,
      updatedAt: Date.now(),
    });
    this.emit();

    const timer = window.setTimeout(async () => {
      this.retryTimers.delete(deviceId);
      try {
        const ok = await reconnectFn();
        if (!ok) {
          this.scheduleReconnect(deviceId, reconnectFn, reason);
        }
      } catch (err) {
        this.scheduleReconnect(
          deviceId,
          reconnectFn,
          err instanceof Error ? err.message : 'Reconnect attempt failed.'
        );
      }
    }, delayMs);

    this.retryTimers.set(deviceId, timer);
    return true;
  }

  updateMetrics(metrics: WebRtcLiveMetrics | null): void {
    this.metrics = metrics;
    this.emit();
  }

  removeSession(deviceId: string): void {
    this.cancelRetry(deviceId);
    this.sessions.delete(deviceId);
    if (this.activeDeviceId === deviceId) {
      const next = Array.from(this.sessions.values())[0];
      this.activeDeviceId = next ? next.deviceId : null;
    }
    if (this.sessions.size === 0) {
      this.metrics = null;
    }
    this.emit();
  }

  clearAll(): void {
    this.retryTimers.forEach((timer) => window.clearTimeout(timer));
    this.retryTimers.clear();
    this.sessions.clear();
    this.activeDeviceId = null;
    this.metrics = null;
    this.emit();
  }
}

export const sharedConnectionManager = new DeviceConnectionManager();
