import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  MonitorSmartphone,
  Square,
  Wifi,
  AlertCircle,
} from 'lucide-react';
import { buildCompanionWsUrl } from '../services/webrtcCompanion';
import { toFriendlyMessage } from '../lib/friendlyMessage';

interface MobileCompanionViewProps {
  code: string;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const MobileCompanionView: React.FC<MobileCompanionViewProps> = ({ code }) => {
  const [validating, setValidating] = useState(true);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [hostConnected, setHostConnected] = useState(false);
  const [streamingMode, setStreamingMode] = useState<'idle' | 'screen' | 'camera'>('idle');
  const [statusMessage, setStatusMessage] = useState('Ready to connect to Exclusive Mirror');
  const [elapsedSec, setElapsedSec] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const isInsecureOrigin = typeof window !== 'undefined' && !window.isSecureContext;

  const stopStream = useCallback((notifyHost = true) => {
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    pendingCandidatesRef.current = [];
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    if (notifyHost && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stream-stopped' }));
    }
    setStreamingMode('idle');
    setElapsedSec(0);
    setStatusMessage('Connected to desktop. Tap below to start mirroring.');
  }, []);

  useEffect(() => {
    if (streamingMode === 'idle') return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [streamingMode]);

  useEffect(() => {
    let active = true;

    const openSocket = () => {
      if (!active) return;
      const ws = new WebSocket(buildCompanionWsUrl(code, 'phone'));
      wsRef.current = ws;

      ws.onopen = async () => {
        if (!active) return;
        reconnectAttemptsRef.current = 0;
        setWsConnected(true);
        let batteryLevel: number | null = null;
        try {
          const nav = navigator as Navigator & {
            getBattery?: () => Promise<{ level: number }>;
          };
          const bat = nav.getBattery ? await nav.getBattery() : null;
          if (bat) batteryLevel = Math.round(bat.level * 100);
        } catch {
          // ignore
        }
        const ua = navigator.userAgent;
        const androidMatch = ua.match(/Android\s+([\d.]+)/i);
        const modelMatch = ua.match(/Android[^;]*;\s*([^)]+)\)/i);
        const cleanName = modelMatch?.[1]?.split('Build/')[0]?.trim() || 'Android Phone';
        ws.send(
          JSON.stringify({
            type: 'device-info',
            name: cleanName,
            platform: androidMatch ? `Android ${androidMatch[1]}` : 'Mobile Browser',
            resolution: `${window.screen.width}x${window.screen.height}`,
            batteryLevel,
          })
        );
      };

      ws.onmessage = async (ev) => {
        if (!active) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(msg.type || '');
        if (type === 'room-ready') {
          setHostConnected(Boolean(msg.hostConnected));
          setStatusMessage(
            msg.hostConnected
              ? 'Desktop paired! Tap Mirror Phone Screen below to begin.'
              : 'Paired room ready. Waiting for desktop app…'
          );
        } else if (type === 'host-joined') {
          setHostConnected(true);
          setStatusMessage('Desktop connected! Ready to mirror.');
        } else if (type === 'host-left') {
          setHostConnected(false);
          stopStream(false);
          setStatusMessage('Desktop disconnected.');
        } else if (type === 'answer' && msg.sdp && pcRef.current) {
          await pcRef.current.setRemoteDescription(
            new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit)
          );
          for (const c of pendingCandidatesRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          pendingCandidatesRef.current = [];
          setStatusMessage('Live mirroring active on desktop');
        } else if (type === 'ice-candidate' && msg.candidate) {
          const cand = msg.candidate as RTCIceCandidateInit;
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingCandidatesRef.current.push(cand);
          }
        } else if (type === 'error' && typeof msg.message === 'string') {
          setRoomError(msg.message);
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        if (reconnectAttemptsRef.current < 3) {
          const attempt = reconnectAttemptsRef.current;
          reconnectAttemptsRef.current += 1;
          setStatusMessage('Connection interrupted. Reconnecting…');
          reconnectTimerRef.current = window.setTimeout(openSocket, 1000 * (attempt + 1));
        }
      };
    };

    const boot = async () => {
      try {
        const res = await fetch(`/api/companion/session/${encodeURIComponent(code)}`);
        const data = await res.json();
        if (!active) return;
        if (!res.ok || !data.valid) {
          setRoomError(data.error || 'Pairing code expired. Generate a new QR code on your PC.');
          setValidating(false);
          return;
        }
        setValidating(false);
        openSocket();
      } catch {
        if (!active) return;
        setRoomError('Unable to reach Exclusive Mirror server.');
        setValidating(false);
      }
    };

    void boot();
    return () => {
      active = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      stopStream(false);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [code, stopStream]);

  const startCapture = async (mode: 'screen' | 'camera') => {
    setRoomError(null);
    stopStream(false);

    try {
      let media: MediaStream;
      if (mode === 'screen') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          throw new Error(
            isInsecureOrigin
              ? 'Mobile browsers require HTTPS for screen sharing. Use USB/Wireless ADB on your PC, or open this link over HTTPS.'
              : 'Screen sharing from this mobile browser is unavailable. Update Chrome on Android or try Phone Camera mode.'
          );
        }
        try {
          media = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 60 },
            },
            audio: true,
          });
        } catch (err) {
          if (
            err instanceof DOMException &&
            (err.name === 'NotAllowedError' || err.name === 'AbortError')
          ) {
            throw err;
          }
          // Retry video-only only if system audio capture itself is unsupported
          media = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 60 },
            },
            audio: false,
          });
        }
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(
            isInsecureOrigin
              ? 'Mobile browsers require HTTPS for camera capture. Open via HTTPS or use USB/Wireless ADB.'
              : 'Camera capture is unavailable in this browser.'
          );
        }
        try {
          media = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: true,
          });
        } catch (err) {
          if (
            err instanceof DOMException &&
            (err.name === 'NotAllowedError' || err.name === 'AbortError')
          ) {
            throw err;
          }
          media = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false,
          });
        }
      }

      localStreamRef.current = media;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = media;
      }

      const videoTrack = media.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.contentHint = mode === 'screen' ? 'motion' : 'detail';
        videoTrack.addEventListener('ended', () => {
          stopStream(true);
        });
      }

      const peer = new RTCPeerConnection({
        iceServers: ICE_SERVERS,
        bundlePolicy: 'max-bundle',
        iceCandidatePoolSize: 2,
      });
      pcRef.current = peer;
      pendingCandidatesRef.current = [];

      media.getTracks().forEach((track) => {
        const sender = peer.addTrack(track, media);
        if (track.kind === 'video') {
          try {
            const params = sender.getParameters();
            params.degradationPreference = 'maintain-framerate';
            if (params.encodings && params.encodings.length > 0) {
              params.encodings[0].maxBitrate = 12_000_000;
            }
            sender.setParameters(params).catch(() => {});
          } catch {
            // ignore unsupported sender parameter tuning
          }
        }
      });

      peer.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'ice-candidate',
              candidate: ev.candidate.toJSON(),
            })
          );
        }
      };

      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'failed' && typeof peer.restartIce === 'function') {
          peer.restartIce();
        }
      };

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      wsRef.current?.send(JSON.stringify({ type: 'offer', sdp: peer.localDescription }));

      setStreamingMode(mode);
      setStatusMessage(
        mode === 'screen'
          ? 'Streaming phone screen wirelessly…'
          : 'Streaming phone camera wirelessly…'
      );
    } catch (err) {
      if (
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'AbortError')
      ) {
        setStatusMessage('Permission cancelled. Tap below to try again.');
        return;
      }
      setRoomError(toFriendlyMessage(err, 'Unable to start wireless capture right now.'));
    }
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="min-h-screen bg-[#050B16] text-[#E6EBF5] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#081322] p-6 panel-border space-y-5">
        <div className="flex items-center justify-between gap-3 border-b border-white/8 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-[#121D33] flex items-center justify-center text-[#38BDF8] panel-border">
              <Wifi className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-white">Exclusive Mirror</h1>
              <p className="text-xs text-[#94A3B8] font-mono tabular-nums">Room {code}</p>
            </div>
          </div>
          <span
            className={`text-xs font-medium ${
              wsConnected && hostConnected ? 'text-[#4ADE80]' : 'text-[#FBBF24]'
            }`}
          >
            {wsConnected ? (hostConnected ? 'Desktop Ready' : 'Waiting for PC') : 'Connecting'}
          </span>
        </div>

        {validating ? (
          <div className="py-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
            <Loader2 className="h-5 w-5 animate-spin text-[#0EA5E9]" />
            <span>Verifying pairing room…</span>
          </div>
        ) : roomError ? (
          <div className="rounded-xl bg-[#111726]/95 px-4 py-3 text-xs text-[#E2E8F0] panel-border flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#FBBF24]" />
            <span>{toFriendlyMessage(roomError, 'Unable to connect right now.')}</span>
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-[#060F1E] p-3.5 panel-border flex items-center gap-2.5 text-xs text-[#CBD5E1]">
              <CheckCircle2
                className={`h-4 w-4 shrink-0 ${
                  streamingMode !== 'idle' ? 'text-[#4ADE80]' : 'text-[#38BDF8]'
                }`}
              />
              <span className="flex-1">{statusMessage}</span>
              {streamingMode !== 'idle' && (
                <span className="font-mono tabular-nums text-white">
                  {mm}:{ss}
                </span>
              )}
            </div>

            {streamingMode !== 'idle' && (
              <div className="overflow-hidden rounded-xl bg-black panel-border aspect-[9/16] max-h-64 w-full flex items-center justify-center">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-contain"
                />
              </div>
            )}

            {isInsecureOrigin && streamingMode === 'idle' && (
              <div className="rounded-xl bg-[#2A1D0D] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#FDE68A] panel-border">
                This connection is using plain HTTP. Mobile browsers block screen capture on HTTP—use USB/Wireless ADB on your PC, or open this pairing page over HTTPS.
              </div>
            )}

            {streamingMode === 'idle' ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => startCapture('screen')}
                  disabled={!wsConnected}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0EA5E9] px-4 py-3.5 text-sm font-medium text-white hover:bg-[#0284C7] disabled:opacity-50"
                >
                  <MonitorSmartphone className="h-4 w-4" />
                  Mirror Phone Screen
                </button>
                <button
                  type="button"
                  onClick={() => startCapture('camera')}
                  disabled={!wsConnected}
                  className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#112540] px-4 py-3 text-xs font-medium text-[#E2E8F0] panel-border hover:bg-[#1E2940] disabled:opacity-50"
                >
                  <Camera className="h-4 w-4" />
                  Stream Phone Camera Instead
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => stopStream(true)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#DC2626] px-4 py-3.5 text-sm font-medium text-white hover:bg-[#B91C1C]"
              >
                <Square className="h-4 w-4 fill-current" />
                Stop Wireless Mirroring
              </button>
            )}

            <p className="text-[11px] text-[#64748B] leading-relaxed text-center">
              Direct peer-to-peer WebRTC stream. No terminal commands, cables, or app downloads required.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
