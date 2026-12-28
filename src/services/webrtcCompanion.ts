import {
  sharedConnectionManager,
  type MirrorDirection,
  type WebRtcLiveMetrics,
} from './connectionManager';
import { appendVersionQueryToWsUrl, getRuntimeClientHeaders } from './updateClient';

export interface CompanionPhoneInfo {
  id?: string;
  name?: string;
  platform?: string;
  resolution?: string;
  batteryLevel?: number | null;
  localIp?: string | null;
}

export type CompanionConnectionPhase =
  | 'connecting'
  | 'waiting'
  | 'negotiating'
  | 'streaming'
  | 'reconnecting'
  | 'closed'
  | 'error';

export interface HostCompanionBridge {
  sendControlHint: (action: string, data?: Record<string, unknown>) => void;
  startReverseScreenShare: (options?: {
    targetFps?: number;
    maxBitrateMbps?: number;
    audio?: boolean;
  }) => Promise<boolean>;
  stopReverseScreenShare: () => void;
  setTargetBitrateMbps: (mbps: number) => Promise<void>;
  getLatestStats: () => WebRtcLiveMetrics | null;
  close: () => void;
}

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let cachedIceServers: RTCIceServer[] | null = null;
let iceConfigFetchedAt = 0;

/**
 * Fetches server-configured STUN/TURN ICE servers (zero hardcoded TURN secrets).
 * Direct LAN host candidates are always gathered and preferred first by ICE.
 */
export async function fetchConfiguredIceServers(): Promise<RTCIceServer[]> {
  if (cachedIceServers && Date.now() - iceConfigFetchedAt < 5 * 60_000) {
    return cachedIceServers;
  }
  try {
    const res = await fetch('/api/webrtc/ice-config', {
      credentials: 'include',
      headers: getRuntimeClientHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
        cachedIceServers = data.iceServers as RTCIceServer[];
        iceConfigFetchedAt = Date.now();
        return cachedIceServers;
      }
    }
  } catch {
    // Fallback to STUN only; direct LAN host candidates still work
  }
  return DEFAULT_STUN_SERVERS;
}

export function buildCompanionWsUrl(code: string, role: 'host' | 'phone'): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return appendVersionQueryToWsUrl(
    `${proto}//${window.location.host}/ws/companion?code=${encodeURIComponent(code)}&role=${role}`
  );
}

function preferH264Codec(transceiver: RTCRtpTransceiver): void {
  try {
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
      return;
    }
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps?.codecs?.length || typeof transceiver.setCodecPreferences !== 'function') return;
    const h264 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
    const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/h264');
    if (h264.length > 0) {
      transceiver.setCodecPreferences([...h264, ...rest]);
    }
  } catch {
    // Ignore browsers that reject codec preference reordering
  }
}

function classifyNetworkQuality(
  rttMs: number | null,
  lossPercent: number
): WebRtcLiveMetrics['networkQuality'] {
  if (rttMs === null) return 'unknown';
  if (rttMs <= 20 && lossPercent < 0.5) return 'excellent';
  if (rttMs <= 45 && lossPercent < 2) return 'good';
  if (rttMs <= 90 && lossPercent < 5) return 'fair';
  return 'poor';
}

function collectPeerStats(
  peer: RTCPeerConnection,
  prev: { bytes: number; ts: number; packetsLost: number; packetsReceived: number }
): Promise<{
  metrics: WebRtcLiveMetrics;
  nextState: { bytes: number; ts: number; packetsLost: number; packetsReceived: number };
}> {
  return peer.getStats().then((report) => {
    let fps = 0;
    let width = 0;
    let height = 0;
    let bytes = prev.bytes;
    let packetsLost = prev.packetsLost;
    let packetsReceived = prev.packetsReceived;
    let jitterMs = 0;
    let rttMs: number | null = null;
    let candidateType: WebRtcLiveMetrics['candidateType'] = 'unknown';
    let codec = 'H.264';
    let encoder = 'Auto';
    let decoder = 'Auto';
    let codecId: string | null = null;
    let localCandidateId: string | null = null;
    const ts = Date.now();

    report.forEach((stat) => {
      if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
        fps = typeof stat.framesPerSecond === 'number' ? Math.round(stat.framesPerSecond) : fps;
        width = typeof stat.frameWidth === 'number' ? stat.frameWidth : width;
        height = typeof stat.frameHeight === 'number' ? stat.frameHeight : height;
        if (typeof stat.bytesReceived === 'number') bytes = stat.bytesReceived;
        if (typeof stat.packetsLost === 'number') packetsLost = stat.packetsLost;
        if (typeof stat.packetsReceived === 'number') packetsReceived = stat.packetsReceived;
        if (typeof stat.jitter === 'number') jitterMs = Math.round(stat.jitter * 1000 * 10) / 10;
        if (typeof stat.codecId === 'string') codecId = stat.codecId;
        if (typeof stat.decoderImplementation === 'string' && stat.decoderImplementation) {
          decoder = stat.decoderImplementation;
        }
      }
      if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
        if (!fps && typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);
        if (!width && typeof stat.frameWidth === 'number') width = stat.frameWidth;
        if (!height && typeof stat.frameHeight === 'number') height = stat.frameHeight;
        if (!bytes && typeof stat.bytesSent === 'number') bytes = stat.bytesSent;
        if (typeof stat.encoderImplementation === 'string' && stat.encoderImplementation) {
          encoder = stat.encoderImplementation;
        }
        if (!codecId && typeof stat.codecId === 'string') codecId = stat.codecId;
      }
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && stat.nominated) {
        if (typeof stat.currentRoundTripTime === 'number') {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
        if (typeof stat.localCandidateId === 'string') {
          localCandidateId = stat.localCandidateId;
        }
      }
    });

    if (codecId) {
      const codecStat = report.get(codecId) as { mimeType?: string } | undefined;
      if (codecStat?.mimeType) {
        codec = codecStat.mimeType.replace(/^video\//i, '').toUpperCase();
      }
    }
    if (localCandidateId) {
      const candStat = report.get(localCandidateId) as { candidateType?: string } | undefined;
      const t = candStat?.candidateType;
      if (t === 'host' || t === 'srflx' || t === 'prflx' || t === 'relay') {
        candidateType = t;
      }
    }

    const dtSec = Math.max(0.25, (ts - prev.ts) / 1000);
    const deltaBytes = Math.max(0, bytes - prev.bytes);
    const bitrateMbps = prev.ts > 0 ? Math.round(((deltaBytes * 8) / dtSec / 1_000_000) * 100) / 100 : 0;

    const deltaLost = Math.max(0, packetsLost - prev.packetsLost);
    const deltaRecv = Math.max(0, packetsReceived - prev.packetsReceived);
    const totalDelta = deltaLost + deltaRecv;
    const packetLossPercent =
      totalDelta > 0 ? Math.round((deltaLost / totalDelta) * 1000) / 10 : 0;

    return {
      metrics: {
        active: fps > 0 || width > 0 || bitrateMbps > 0,
        fps,
        width,
        height,
        bitrateMbps,
        latencyMs: rttMs,
        packetLossPercent,
        jitterMs,
        candidateType,
        codec,
        encoder,
        decoder,
        networkQuality: classifyNetworkQuality(rttMs, packetLossPercent),
        updatedAt: ts,
      },
      nextState: { bytes, ts, packetsLost, packetsReceived },
    };
  });
}

export function createHostCompanionBridge(opts: {
  code: string;
  direction?: MirrorDirection;
  onPhaseChange?: (phase: CompanionConnectionPhase) => void;
  onPhoneJoined?: () => void;
  onPhoneLeft?: () => void;
  onDeviceInfo?: (info: CompanionPhoneInfo) => void;
  onStream: (stream: MediaStream) => void;
  onStreamStopped?: () => void;
  onStats?: (metrics: WebRtcLiveMetrics) => void;
  onError?: (message: string) => void;
}): HostCompanionBridge {
  let closed = false;
  let ws: WebSocket | null = null;
  let pc: RTCPeerConnection | null = null;
  let reverseStream: MediaStream | null = null;
  let pendingCandidates: RTCIceCandidateInit[] = [];
  let activeStream: MediaStream | null = null;
  let iceRestartAttempts = 0;
  let wsReconnectAttempts = 0;
  const MAX_ICE_RESTARTS = 3;
  const MAX_WS_RECONNECTS = 4;

  let keepaliveTimer: number | null = null;
  let statsTimer: number | null = null;
  let wsReconnectTimer: number | null = null;
  let latestStats: WebRtcLiveMetrics | null = null;
  let prevStats = { bytes: 0, ts: 0, packetsLost: 0, packetsReceived: 0 };
  const sessionDeviceId = `wifi:${opts.code}`;

  const setPhase = (phase: CompanionConnectionPhase) => {
    if (closed) return;
    opts.onPhaseChange?.(phase);
    const mapped =
      phase === 'connecting'
        ? 'connecting'
        : phase === 'waiting'
          ? 'pairing_required'
          : phase === 'negotiating'
            ? 'starting_stream'
            : phase === 'streaming'
              ? 'streaming'
              : phase === 'reconnecting'
                ? 'reconnecting'
                : phase === 'error'
                  ? 'connection_failed'
                  : 'disconnected';
    sharedConnectionManager.upsertSession({
      deviceId: sessionDeviceId,
      name: 'Wi-Fi Phone',
      transport: 'wifi',
      state: mapped,
      direction: opts.direction || 'android_to_pc',
      authorized: phase === 'streaming' || phase === 'negotiating',
    });
  };

  const stopStatsLoop = () => {
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
  };

  const startStatsLoop = (peer: RTCPeerConnection) => {
    stopStatsLoop();
    prevStats = { bytes: 0, ts: Date.now(), packetsLost: 0, packetsReceived: 0 };
    statsTimer = window.setInterval(() => {
      if (closed || pc !== peer) return;
      if (peer.connectionState !== 'connected' && peer.iceConnectionState !== 'connected') return;
      void collectPeerStats(peer, prevStats)
        .then(({ metrics, nextState }) => {
          prevStats = nextState;
          latestStats = metrics;
          sharedConnectionManager.updateMetrics(metrics);
          opts.onStats?.(metrics);
          sendWs({ type: 'stats-report', metrics });
        })
        .catch(() => {});
    }, 1000);
  };

  const cleanupPeer = () => {
    stopStatsLoop();
    if (pc) {
      try {
        pc.ontrack = null;
        pc.onicecandidate = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // ignore
      }
      pc = null;
    }
    pendingCandidates = [];
    activeStream = null;
    latestStats = null;
    sharedConnectionManager.updateMetrics(null);
  };

  const sendWs = (payload: Record<string, unknown>) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const ensurePeer = async () => {
    cleanupPeer();
    iceRestartAttempts = 0;
    const iceServers = await fetchConfiguredIceServers();
    const peer = new RTCPeerConnection({
      iceServers,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 2,
    });
    const remoteStream = new MediaStream();
    activeStream = remoteStream;
    let streamEmitted = false;

    peer.ontrack = (ev) => {
      // Minimize jitter buffer for real-time gaming latency
      try {
        const receiver = ev.receiver as RTCRtpReceiver & { playoutDelayHint?: number };
        if (receiver && 'playoutDelayHint' in receiver) {
          receiver.playoutDelayHint = 0;
        }
      } catch {
        // ignore unsupported browser hint
      }

      if (ev.streams && ev.streams[0]) {
        ev.streams[0].getTracks().forEach((track) => {
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
          }
        });
      } else if (!remoteStream.getTracks().some((t) => t.id === ev.track.id)) {
        remoteStream.addTrack(ev.track);
      }

      if (!streamEmitted && remoteStream.getVideoTracks().length > 0) {
        streamEmitted = true;
        setPhase('streaming');
        startStatsLoop(peer);
        opts.onStream(remoteStream);
      }
    };

    peer.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendWs({
          type: 'ice-candidate',
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') {
        iceRestartAttempts = 0;
        startStatsLoop(peer);
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
        if (iceRestartAttempts < MAX_ICE_RESTARTS && typeof peer.restartIce === 'function') {
          iceRestartAttempts += 1;
          setPhase('reconnecting');
          window.setTimeout(() => {
            if (!closed && pc === peer) {
              try {
                peer.restartIce();
              } catch {
                // ignore
              }
            }
          }, 800 * iceRestartAttempts);
          return;
        }
        stopStatsLoop();
        setPhase('waiting');
        opts.onStreamStopped?.();
      } else if (peer.connectionState === 'closed') {
        stopStatsLoop();
        setPhase('waiting');
        opts.onStreamStopped?.();
      }
    };

    pc = peer;
    return peer;
  };

  const applyTargetBitrate = async (mbps: number) => {
    if (!pc) return;
    const clampedBps = Math.round(Math.max(1, Math.min(30, mbps)) * 1_000_000);
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = clampedBps;
        await sender.setParameters(params);
      } catch {
        // ignore unsupported browser parameter updates
      }
    }
  };

  const stopReverseScreenShare = () => {
    if (reverseStream) {
      reverseStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      reverseStream = null;
    }
    sendWs({ type: 'pc-stream-stop' });
  };

  const startReverseScreenShare = async (options?: {
    targetFps?: number;
    maxBitrateMbps?: number;
    audio?: boolean;
  }): Promise<boolean> => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      opts.onError?.('PC screen capture is unavailable in this environment.');
      return false;
    }
    try {
      stopReverseScreenShare();
      const fps = options?.targetFps || 60;
      const capture = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: fps, max: Math.max(60, fps) },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: Boolean(options?.audio),
      });
      reverseStream = capture;

      const peer = pc || (await ensurePeer());
      capture.getTracks().forEach((track) => {
        const sender = peer.addTrack(track, capture);
        if (track.kind === 'video') {
          const transceiver = peer.getTransceivers().find((tr) => tr.sender === sender);
          if (transceiver) preferH264Codec(transceiver);
          track.onended = () => {
            stopReverseScreenShare();
          };
        }
      });

      if (options?.maxBitrateMbps) {
        await applyTargetBitrate(options.maxBitrateMbps);
      }

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      sendWs({ type: 'pc-stream-offer', sdp: offer });
      sendWs({ type: 'direction-change', direction: 'bidirectional' });
      startStatsLoop(peer);
      return true;
    } catch (err) {
      opts.onError?.(err instanceof Error ? err.message : 'Screen share permission denied.');
      return false;
    }
  };

  const connectWs = () => {
    if (closed) return;
    setPhase(wsReconnectAttempts > 0 ? 'reconnecting' : 'connecting');
    try {
      ws = new WebSocket(buildCompanionWsUrl(opts.code, 'host'));
    } catch {
      setPhase('error');
      opts.onError?.('Could not open wireless pairing socket.');
      return;
    }

    ws.onopen = () => {
      wsReconnectAttempts = 0;
      if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer);
      keepaliveTimer = window.setInterval(() => {
        sendWs({ type: 'companion-ping' });
      }, 20_000);
    };

    ws.onmessage = async (event) => {
      if (closed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (type === 'room-ready') {
        if (msg.phoneInfo) opts.onDeviceInfo?.(msg.phoneInfo as CompanionPhoneInfo);
        setPhase(msg.phoneConnected ? 'negotiating' : 'waiting');
        if (msg.phoneConnected) opts.onPhoneJoined?.();
        return;
      }

      if (type === 'phone-joined') {
        setPhase('negotiating');
        opts.onPhoneJoined?.();
        return;
      }

      if (type === 'device-info') {
        const rawName = typeof msg.name === 'string' ? msg.name.trim() : '';
        const cleanName = !rawName || rawName.length <= 2 ? 'Android Phone' : rawName;
        opts.onDeviceInfo?.({
          id: typeof msg.id === 'string' ? msg.id : undefined,
          name: cleanName,
          platform: typeof msg.platform === 'string' ? msg.platform : 'Android',
          resolution: typeof msg.resolution === 'string' ? msg.resolution : undefined,
          batteryLevel: typeof msg.batteryLevel === 'number' ? msg.batteryLevel : null,
          localIp: typeof msg.localIp === 'string' ? msg.localIp : null,
        });
        return;
      }

      if (type === 'capture-error') {
        opts.onError?.(
          typeof msg.message === 'string' && msg.message.trim()
            ? msg.message
            : 'Phone browser could not start screen capture.'
        );
        setPhase('waiting');
        return;
      }

      if (type === 'phone-left') {
        cleanupPeer();
        setPhase('waiting');
        opts.onStreamStopped?.();
        opts.onPhoneLeft?.();
        return;
      }

      if (type === 'offer' && msg.sdp) {
        try {
          setPhase('negotiating');
          const peer = await ensurePeer();
          await peer.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          sendWs({ type: 'answer', sdp: answer });
          while (pendingCandidates.length > 0) {
            const c = pendingCandidates.shift();
            if (c) await peer.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
        } catch (err) {
          opts.onError?.(err instanceof Error ? err.message : 'Failed to negotiate wireless stream.');
          setPhase('waiting');
        }
        return;
      }

      if (type === 'pc-stream-answer' && msg.sdp && pc) {
        await pc
          .setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit))
          .catch(() => {});
        return;
      }

      if (type === 'ice-candidate' && msg.candidate) {
        const init = msg.candidate as RTCIceCandidateInit;
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => {});
        } else {
          pendingCandidates.push(init);
        }
        return;
      }

      if (type === 'stream-stopped') {
        cleanupPeer();
        setPhase('waiting');
        opts.onStreamStopped?.();
        return;
      }

      if (type === 'error') {
        if (msg.code === 'UPDATE_REQUIRED' || msg.code === 'CLIENT_VERSION_HEADER_REQUIRED') {
          closed = true;
          window.dispatchEvent(new CustomEvent('em:update-required', { detail: msg }));
        }
        opts.onError?.(typeof msg.message === 'string' ? msg.message : 'Pairing session error.');
        setPhase('error');
      }
    };

    ws.onerror = () => {
      if (!closed) setPhase('error');
    };

    ws.onclose = (ev) => {
      if (keepaliveTimer !== null) {
        window.clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      if (ev.code === 4426) {
        closed = true;
        window.dispatchEvent(new CustomEvent('em:update-required'));
        setPhase('error');
        return;
      }
      if (closed) return;
      if (wsReconnectAttempts < MAX_WS_RECONNECTS) {
        wsReconnectAttempts += 1;
        setPhase('reconnecting');
        const delayMs = Math.min(12_000, 1000 * Math.pow(2, wsReconnectAttempts - 1));
        wsReconnectTimer = window.setTimeout(connectWs, delayMs);
      } else {
        setPhase('closed');
      }
    };
  };

  connectWs();

  return {
    sendControlHint: (action, data) => {
      sendWs({ type: 'control-hint', action, ...(data || {}) });
    },
    startReverseScreenShare,
    stopReverseScreenShare,
    setTargetBitrateMbps: applyTargetBitrate,
    getLatestStats: () => latestStats,
    close: () => {
      closed = true;
      if (wsReconnectTimer !== null) window.clearTimeout(wsReconnectTimer);
      if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer);
      stopReverseScreenShare();
      cleanupPeer();
      sharedConnectionManager.removeSession(sessionDeviceId);
      if (ws) {
        try {
          ws.close(1000, 'Host closed pairing');
        } catch {
          // ignore
        }
        ws = null;
      }
    },
  };
}
