import React from 'react';
import {
  Camera,
  Circle,
  Download,
  Pause,
  Play,
  Trash2,
  Film,
  Image as ImageIcon,
} from 'lucide-react';
import type {
  AppPreferences,
  AudioSettings,
  CapturedRecording,
  FpsPreset,
  ResolutionPreset,
  StreamTelemetry,
  VideoQualitySettings,
} from '../types';
import { chooseRecordingMimeType, formatBytes, formatDuration } from '../lib/capabilities';

interface RecordingViewProps {
  stream: MediaStream | null;
  telemetry: StreamTelemetry;
  quality: VideoQualitySettings;
  audio: AudioSettings;
  preferences: AppPreferences;
  isRecording: boolean;
  isPaused: boolean;
  recordingDuration: number;
  recordingBytes: number;
  recordings: CapturedRecording[];
  onChangeQuality: (patch: Partial<VideoQualitySettings>) => void;
  onChangeAudio: (patch: Partial<AudioSettings>) => void;
  onChangePreferences: (patch: Partial<AppPreferences>) => void;
  onStartMirror: () => void;
  onToggleRecord: () => void;
  onTogglePauseRecord: () => void;
  onScreenshot: () => void;
  onDeleteRecording: (id: string) => void;
}

export const RecordingView: React.FC<RecordingViewProps> = ({
  stream,
  telemetry,
  quality,
  audio,
  preferences,
  isRecording,
  isPaused,
  recordingDuration,
  recordingBytes,
  recordings,
  onChangeQuality,
  onChangeAudio,
  onChangePreferences,
  onStartMirror,
  onToggleRecord,
  onTogglePauseRecord,
  onScreenshot,
  onDeleteRecording,
}) => {
  const negotiated = chooseRecordingMimeType(preferences.recordingFormat, quality.codec);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Controls */}
        <div className="xl:col-span-5 rounded-xl bg-[#081322] p-6 panel-border space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-white">Screen Recording Studio</h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Records live mirrored frames directly in your browser using MediaRecorder.
            </p>
          </div>

          <div className="rounded-lg bg-[#060F1E] p-4 panel-border grid grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] text-[#64748B]">Duration</p>
              <p className="mt-1 font-mono text-xl font-medium tabular-nums text-white">
                {formatDuration(recordingDuration)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B]">Recorded Size</p>
              <p className="mt-1 font-mono text-xl font-medium tabular-nums text-white">
                {formatBytes(recordingBytes)}
              </p>
            </div>
            <div className="col-span-2 pt-2 border-t border-white/8 flex items-center justify-between text-xs">
              <span className="text-[#64748B]">Negotiated Container</span>
              <span className="font-mono text-[#E2E8F0]">{negotiated.label}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="block text-[#94A3B8]">
              Format Preference
              <select
                value={preferences.recordingFormat}
                onChange={(e) =>
                  onChangePreferences({
                    recordingFormat: e.target.value as AppPreferences['recordingFormat'],
                  })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="auto">Automatic (best supported)</option>
                <option value="mp4">MP4 (H.264 / HEVC)</option>
                <option value="webm">WebM (VP9 / AV1)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Audio Source
              <select
                value={audio.source}
                onChange={(e) =>
                  onChangeAudio({ source: e.target.value as AudioSettings['source'] })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="stream">Captured Stream Audio</option>
                <option value="microphone">Microphone</option>
                <option value="none">No Audio (Video only)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Target Resolution
              <select
                value={quality.resolution}
                onChange={(e) =>
                  onChangeQuality({ resolution: e.target.value as ResolutionPreset })
                }
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value="auto">Match Live Stream</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="1440p">1440p</option>
                <option value="2160p">2160p (4K)</option>
              </select>
            </label>
            <label className="block text-[#94A3B8]">
              Target FPS
              <select
                value={quality.fps}
                onChange={(e) => onChangeQuality({ fps: Number(e.target.value) as FpsPreset })}
                className="mt-1.5 w-full rounded-lg bg-[#060F1E] px-3 py-2 text-xs text-white panel-border"
              >
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
                <option value={90}>90 FPS</option>
                <option value={120}>120 FPS</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            {!stream ? (
              <button
                type="button"
                onClick={onStartMirror}
                className="flex-1 rounded-lg bg-[#0EA5E9] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0284C7]"
              >
                Start Mirror to Record
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onToggleRecord}
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium text-white ${
                    isRecording
                      ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                      : 'bg-[#0EA5E9] hover:bg-[#0284C7]'
                  }`}
                >
                  <Circle className={`h-3.5 w-3.5 ${isRecording ? 'fill-current' : ''}`} />
                  {isRecording ? 'Stop & Save' : 'Start Recording'}
                </button>
                {isRecording && (
                  <button
                    type="button"
                    onClick={onTogglePauseRecord}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
                  >
                    {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    {isPaused ? 'Resume' : 'Pause'}
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onScreenshot}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#112540] px-4 py-2.5 text-xs font-medium text-white panel-border hover:bg-[#1E2940]"
            >
              <Camera className="h-3.5 w-3.5" />
              Screenshot
            </button>
          </div>

          <p className="text-[11px] text-[#64748B]">
            Save location: browser downloads ({preferences.recordingSaveLabel}). Active stream:{' '}
            {stream ? `${telemetry.width}×${telemetry.height} @ ${telemetry.currentFps} FPS` : 'Standby'}.
          </p>
        </div>

        {/* Recorded Library */}
        <div className="xl:col-span-7 rounded-xl bg-[#081322] p-6 panel-border">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-white">Session Captures</h3>
            <span className="text-xs font-mono tabular-nums text-[#64748B]">
              {recordings.length} items
            </span>
          </div>

          {recordings.length === 0 ? (
            <div className="mt-6 rounded-lg bg-[#060F1E] p-10 text-center panel-border">
              <p className="text-sm font-medium text-[#E2E8F0]">No recordings or screenshots yet</p>
              <p className="mt-1.5 text-xs text-[#64748B]">
                Start a live mirror session and capture a clip or PNG frame to preview and download it here.
              </p>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              {recordings.map((item) => (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-lg bg-[#0D1D34] panel-border flex flex-col"
                >
                  <div className="aspect-video bg-black overflow-hidden">
                    {item.kind === 'video' ? (
                      <video src={item.url} controls className="h-full w-full object-contain" />
                    ) : (
                      <img
                        src={item.url}
                        alt={item.name}
                        className="h-full w-full object-contain"
                      />
                    )}
                  </div>
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                          {item.kind === 'video' ? (
                            <Film className="h-3.5 w-3.5 text-[#5EEAD4] shrink-0" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                          )}
                          <span className="truncate">{item.name}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                          {formatBytes(item.sizeBytes)} · {item.resolution}
                          {item.kind === 'video' ? ` · ${formatDuration(item.durationSec)}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={item.url}
                          download={item.name}
                          className="rounded-md bg-[#1B2438] p-1.5 text-[#E2E8F0] hover:bg-[#263452]"
                          title="Download capture"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => onDeleteRecording(item.id)}
                          className="rounded-md p-1.5 text-[#94A3B8] hover:text-[#F87171]"
                          title="Delete capture"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
