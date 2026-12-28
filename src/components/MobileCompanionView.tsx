import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  MonitorSmartphone,
  Square,
  Wifi,
} from 'lucide-react';
import {
  buildCompanionWsUrl,
  fetchConfiguredIceServers,
} from '../services/webrtcCompanion';
import { getRuntimeClientHeaders } from '../services/updateClient';
import { toFriendlyMessage } from '../lib/friendlyMessage';

interface MobileCompanionViewProps {
  code: string;
}

export const MobileCompanionView: React.FC<MobileCompanionViewProps> = ({ code }) => {
  const [validating, setValidating] = useState(true);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [hostConnected, setHostConnected] = useState(false);
  const [streamingMode, setStreamingMode] = useState<'idle' | 'screen' | 'camera'>('idle');
  const [receivingPcStream, setReceivingPcStream] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Ready to connect to Exclusive Mirror');
  const [elapsedSec, setElapsedSec] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const incomingPcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const statsTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const isInsecureOrigin = typeof window !== 'undefined' && !window.isSecureContext;
  const screenShareSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const stopStatsLoop = useCallback(() => {
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
  }, []);

  const stopIncomingPcStream = useCallback(() => {
    if (incomingPcRef.current) {
      try {
        incomingPcRef.current.close();
      } catch {
        // ignore
      }
      incomingPcRef.current = null;
    }
    if (pcVideoRef.current) {
      pcVideoRef.current.srcObject = null;
    }
    setReceivingPcStream(false);
  }, []);

  const stopStream = useCallback(
    (notifyHost = true) => {
      stopStatsLoop();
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
    },
    [stopStatsLoop]
  );

  useEffect(() => {
    if (streamingMode === 'idle') return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [streamingMode]);

  useEffect(() => {
    let active = true;

    const handlePcStreamOffer = async (
      sdp: RTCSessionDescriptionInit,
      ws: WebSocket
    ) => {
      stopIncomingPcStream();
      const iceServers = await fetchConfiguredIceServers();
      const peer = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
        iceCandidatePoolSize: 2,
      });
      incomingPcRef.current = peer;

      const remoteStream = new MediaStream();
      peer.ontrack = (ev) => {
        try {
          const receiver = ev.receiver as RTCRtpReceiver & { playoutDelayHint?: number };
          if (receiver && 'playoutDelayHint' in receiver) {
            receiver.playoutDelayHint = 0;
          }
        } catch {
          // ignore unsupported hint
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
        if (pcVideoRef.current) {
          pcVideoRef.current.srcObject = remoteStream;
        }
        setReceivingPcStream(true);
        setStatusMessage('Receiving live PC screen stream');
      };

      peer.onicecandidate = (ev) => {
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'ice-candidate',
              candidate: ev.candidate.toJSON(),
            })
          );
        }
      };

      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'closed' || peer.connectionState === 'failed') {
          stopIncomingPcStream();
        }
      };

      await peer.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      ws.send(JSON.stringify({ type: 'pc-stream-answer', sdp: peer.localDescription }));
    };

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
        let cleanName = modelMatch?.[1]?.split('Build/')[0]?.trim() || '';
        if (!cleanName || cleanName.length <= 2) {
          try {
            const uaData = (navigator as Navigator & {
              userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }> };
            }).userAgentData;
            if (uaData?.getHighEntropyValues) {
              const info = await uaData.getHighEntropyValues(['model']);
              if (info?.model && info.model.trim().length > 2) cleanName = info.model.trim();
            }
          } catch {
            // ignore
          }
        }
        if (!cleanName || cleanName.length <= 2) cleanName = 'Android Phone';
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
          stopIncomingPcStream();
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
        } else if (type === 'pc-stream-offer' && msg.sdp) {
          try {
            await handlePcStreamOffer(msg.sdp as RTCSessionDescriptionInit, ws);
          } catch (err) {
            setStatusMessage(toFriendlyMessage(err, 'Unable to receive PC stream.'));
          }
        } else if (type === 'pc-stream-stop') {
          stopIncomingPcStream();
          setStatusMessage('PC screen share ended.');
        } else if (type === 'ice-candidate' && msg.candidate) {
          const cand = msg.candidate as RTCIceCandidateInit;
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else if (incomingPcRef.current && incomingPcRef.current.remoteDescription) {
            await incomingPcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingCandidatesRef.current.push(cand);
          }
        } else if (type === 'error' && typeof msg.message === 'string') {
          setRoomError(msg.message);
        }
      };

      ws.onclose = (ev) => {
        if (!active) return;
        setWsConnected(false);
        if (ev.code === 4426) {
          setRoomError('A newer version of Exclusive Mirror is required. Refresh this page or update the desktop host.');
          return;
        }
        if (reconnectAttemptsRef.current < 4) {
          const attempt = reconnectAttemptsRef.current;
          reconnectAttemptsRef.current += 1;
          setStatusMessage(`Connection interrupted. Reconnecting (${attempt + 1}/4)…`);
          const delayMs = Math.min(12_000, 1000 * Math.pow(2, attempt));
          reconnectTimerRef.current = window.setTimeout(openSocket, delayMs);
        }
      };
    };

    const boot = async () => {
      try {
        const res = await fetch(`/api/companion/session/${encodeURIComponent(code)}`, {
          headers: getRuntimeClientHeaders(),
        });
        const data = await res.json();
        if (!active) return;
        if (res.status === 426) {
          setRoomError(data.error || 'Exclusive Mirror requires a mandatory update before pairing.');
          setValidating(false);
          return;
        }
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
      stopIncomingPcStream();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [code, stopStream, stopIncomingPcStream]);

  const startCapture = async (mode: 'screen' | 'camera') => {
    setCaptureError(null);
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

      const iceServers = await fetchConfiguredIceServers();
      const peer = new RTCPeerConnection({
        iceServers,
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
        if (peer.connectionState === 'connected') {
          stopStatsLoop();
          let prevBytes = 0;
          let prevTs = Date.now();
          statsTimerRef.current = window.setInterval(() => {
            if (pcRef.current !== peer) return;
            peer
              .getStats()
              .then((report) => {
                let fps = 0;
                let width = 0;
                let height = 0;
                let bytes = prevBytes;
                report.forEach((s) => {
                  if (s.type === 'outbound-rtp' && s.kind === 'video') {
                    if (typeof s.framesPerSecond === 'number') fps = Math.round(s.framesPerSecond);
                    if (typeof s.frameWidth === 'number') width = s.frameWidth;
                    if (typeof s.frameHeight === 'number') height = s.frameHeight;
                    if (typeof s.bytesSent === 'number') bytes = s.bytesSent;
                  }
                });
                const now = Date.now();
                const dt = Math.max(0.25, (now - prevTs) / 1000);
                const bitrateMbps = Math.round((((bytes - prevBytes) * 8) / dt / 1_000_000) * 100) / 100;
                prevBytes = bytes;
                prevTs = now;
                if (wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(
                    JSON.stringify({
                      type: 'stats-report',
                      metrics: { fps, width, height, bitrateMbps },
                    })
                  );
                }
              })
              .catch(() => {});
          }, 1500);
        } else if (peer.connectionState === 'failed' && typeof peer.restartIce === 'function') {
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
      const friendly = toFriendlyMessage(err, 'Unable to start wireless capture right now.');
      setCaptureError(friendly);
      setStatusMessage('Tap Phone Camera below, or use USB/native app for full screen mirroring.');
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'capture-error', message: friendly }));
      }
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
                  streamingMode !== 'idle' || receivingPcStream
                    ? 'text-[#4ADE80]'
                    : 'text-[#38BDF8]'
                }`}
              />
              <span className="flex-1">{statusMessage}</span>
              {streamingMode !== 'idle' && (
                <span className="font-mono tabular-nums text-white">
                  {mm}:{ss}
                </span>
              )}
            </div>

            {receivingPcStream && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#38BDF8]">PC Screen Share (Live)</p>
                <div className="overflow-hidden rounded-xl bg-black panel-border aspect-video w-full flex items-center justify-center">
                  <video
                    ref={pcVideoRef}
                    autoPlay
                    playsInline
                    className="h-full w-full object-contain"
                  />
                </div>
              </div>
            )}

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

            {!screenShareSupported && streamingMode === 'idle' && (
              <div className="rounded-xl bg-[#2A1D0D] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#FDE68A] panel-border space-y-1">
                <p className="font-semibold text-[#FCD34D]">Full phone screen capture is blocked by mobile browsers</p>
                <p>
                  Android Chrome/Edge do not support web <code className="font-mono">getDisplayMedia</code>.
                  You can stream your phone camera wirelessly below right now, or use <strong>USB Debugging</strong> / the installed Exclusive Mirror Android app for full-screen Android mirroring.
                </p>
              </div>
            )}

            {captureError && (
              <div className="rounded-xl bg-[#2A141A] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#FCA5A5] border border-rose-500/30 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{captureError}</span>
              </div>
            )}

            {streamingMode === 'idle' ? (
              <div className="space-y-3">
                {screenShareSupported ? (
                  <>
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
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startCapture('camera')}
                      disabled={!wsConnected}
                      className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0EA5E9] px-4 py-3.5 text-sm font-medium text-white hover:bg-[#0284C7] disabled:opacity-50"
                    >
                      <Camera className="h-4 w-4" />
                      Stream Phone Camera (Works Here)
                    </button>
                    <button
                      type="button"
                      disabled
                      className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0A1628] px-4 py-3 text-xs font-medium text-[#64748B] border border-white/10 cursor-not-allowed"
                    >
                      <MonitorSmartphone className="h-4 w-4" />
                      Screen Share Unavailable on Mobile Browser
                    </button>
                  </>
                )}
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
              Direct peer-to-peer bidirectional WebRTC stream. Uses configured STUN/TURN servers and prefers direct LAN.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
