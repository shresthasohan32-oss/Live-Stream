export interface CompanionPhoneInfo {
  name?: string;
  platform?: string;
  resolution?: string;
  batteryLevel?: number | null;
}

export type CompanionConnectionPhase =
  | 'connecting'
  | 'waiting'
  | 'negotiating'
  | 'streaming'
  | 'closed'
  | 'error';

export interface HostCompanionBridge {
  sendControlHint: (action: string, data?: Record<string, unknown>) => void;
  close: () => void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function buildCompanionWsUrl(code: string, role: 'host' | 'phone'): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/companion?code=${encodeURIComponent(
    code
  )}&role=${role}`;
}

export function createHostCompanionBridge(opts: {
  code: string;
  onPhaseChange?: (phase: CompanionConnectionPhase) => void;
  onPhoneJoined?: () => void;
  onPhoneLeft?: () => void;
  onDeviceInfo?: (info: CompanionPhoneInfo) => void;
  onStream: (stream: MediaStream) => void;
  onStreamStopped?: () => void;
  onError?: (message: string) => void;
}): HostCompanionBridge {
  let closed = false;
  let ws: WebSocket | null = null;
  let pc: RTCPeerConnection | null = null;
  let pendingCandidates: RTCIceCandidateInit[] = [];
  let activeStream: MediaStream | null = null;
  let iceRestartAttempted = false;
  let keepaliveTimer: number | null = null;

  const setPhase = (phase: CompanionConnectionPhase) => {
    if (!closed) opts.onPhaseChange?.(phase);
  };

  const cleanupPeer = () => {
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
    if (activeStream) {
      activeStream = null;
    }
  };

  const sendWs = (payload: Record<string, unknown>) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const ensurePeer = () => {
    cleanupPeer();
    iceRestartAttempted = false;
    const peer = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      bundlePolicy: 'max-bundle',
      iceCandidatePoolSize: 2,
    });
    const remoteStream = new MediaStream();
    activeStream = remoteStream;
    let streamEmitted = false;

    peer.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) {
        const incoming = ev.streams[0];
        incoming.getTracks().forEach((track) => {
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
      if (peer.connectionState === 'failed') {
        if (!iceRestartAttempted && typeof peer.restartIce === 'function') {
          iceRestartAttempted = true;
          peer.restartIce();
          return;
        }
        setPhase('waiting');
        opts.onStreamStopped?.();
      } else if (peer.connectionState === 'closed') {
        setPhase('waiting');
        opts.onStreamStopped?.();
      } else if (peer.connectionState === 'connected') {
        iceRestartAttempted = false;
      }
    };

    pc = peer;
    return peer;
  };

  setPhase('connecting');
  ws = new WebSocket(buildCompanionWsUrl(opts.code, 'host'));
  ws.onopen = () => {
    if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer);
    keepaliveTimer = window.setInterval(() => {
      sendWs({ type: 'companion-ping', ts: Date.now() });
    }, 25_000);
  };

  ws.onmessage = async (event) => {
    if (closed) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(event.data)) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');
    if (type === 'room-ready') {
      if (msg.phoneInfo && typeof msg.phoneInfo === 'object') {
        opts.onDeviceInfo?.(msg.phoneInfo as CompanionPhoneInfo);
      }
      setPhase('waiting');
      if (msg.phoneConnected) {
        opts.onPhoneJoined?.();
      }
      return;
    }

    if (type === 'phone-joined') {
      setPhase('negotiating');
      opts.onPhoneJoined?.();
      return;
    }

    if (type === 'phone-left') {
      cleanupPeer();
      setPhase('waiting');
      opts.onPhoneLeft?.();
      return;
    }

    if (type === 'device-info') {
      opts.onDeviceInfo?.({
        name: typeof msg.name === 'string' ? msg.name : undefined,
        platform: typeof msg.platform === 'string' ? msg.platform : undefined,
        resolution: typeof msg.resolution === 'string' ? msg.resolution : undefined,
        batteryLevel: typeof msg.batteryLevel === 'number' ? msg.batteryLevel : null,
      });
      return;
    }

    if (type === 'offer' && msg.sdp) {
      try {
        setPhase('negotiating');
        const peer = ensurePeer();
        await peer.setRemoteDescription(
          new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit)
        );
        for (const cand of pendingCandidates) {
          await peer.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        pendingCandidates = [];
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        sendWs({ type: 'answer', sdp: peer.localDescription });
      } catch (err) {
        opts.onError?.(
          err instanceof Error ? err.message : 'Failed to negotiate wireless video stream.'
        );
      }
      return;
    }

    if (type === 'ice-candidate' && msg.candidate) {
      const cand = msg.candidate as RTCIceCandidateInit;
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      } else {
        pendingCandidates.push(cand);
      }
      return;
    }

    if (type === 'stream-stopped') {
      cleanupPeer();
      setPhase('waiting');
      opts.onStreamStopped?.();
      return;
    }

    if (type === 'error' && typeof msg.message === 'string') {
      setPhase('error');
      opts.onError?.(msg.message);
    }
  };

  ws.onerror = () => {
    setPhase('error');
    opts.onError?.('Companion signaling connection error.');
  };

  ws.onclose = () => {
    if (keepaliveTimer !== null) {
      window.clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
    cleanupPeer();
    if (!closed) setPhase('closed');
  };

  return {
    sendControlHint: (action, data = {}) => {
      sendWs({ type: 'control-hint', action, ...data });
    },
    close: () => {
      closed = true;
      if (keepaliveTimer !== null) {
        window.clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      cleanupPeer();
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      opts.onPhaseChange?.('closed');
    },
  };
}
