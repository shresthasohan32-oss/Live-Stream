using System;
using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace ExclusiveMirror.Video
{
    public enum PerformanceProfileMode
    {
        LowLatency,
        Balanced,
        HighQuality
    }

    public sealed class ScrcpyLaunchConfig
    {
        public string? Serial { get; set; }
        public string Codec { get; set; } = "h264"; // h264 | h265
        public int MaxSize { get; set; } = 1920;
        public int MaxFps { get; set; } = 60;
        public int BitrateMbps { get; set; } = 12;
        public int VideoBufferMs { get; set; } = 0;
        public int AudioBufferMs { get; set; } = 20;
        public bool AudioEnabled { get; set; } = true;
        public bool TurnScreenOff { get; set; } = false;
        public bool StayAwake { get; set; } = true;
        public PerformanceProfileMode Profile { get; set; } = PerformanceProfileMode.LowLatency;
    }

    /// <summary>
    /// Native Windows scrcpy-backed hardware mirroring engine (Direct3D11 rendering,
    /// Android MediaCodec H.264/HEVC encoding, zero-copy GPU presentation, low-latency audio).
    /// Replaces legacy framebuffer/PNG polling for genuine 60–120 FPS playback.
    /// </summary>
    public sealed class ScrcpyEngine : IDisposable
    {
        private static readonly Regex SerialPattern = new(@"^[A-Za-z0-9.:_\-]{3,128}$", RegexOptions.Compiled);
        private Process? _process;
        private readonly object _gate = new();

        public bool IsRunning
        {
            get
            {
                lock (_gate)
                {
                    return _process != null && !_process.HasExited;
                }
            }
        }

        public event Action<string>? DiagnosticReceived;
        public event Action<int>? Exited;

        public static ScrcpyLaunchConfig BuildProfileConfig(
            PerformanceProfileMode mode,
            int safeMaxSize = 1920,
            int safeBitrateMbps = 14,
            int maxRefreshRate = 60,
            bool supportsHevc = false,
            bool isWireless = false)
        {
            var clampedSize = Math.Clamp(safeMaxSize, 640, 2560);
            var clampedFps = isWireless ? Math.Min(60, maxRefreshRate) : Math.Clamp(maxRefreshRate, 30, 120);

            return mode switch
            {
                PerformanceProfileMode.LowLatency => new ScrcpyLaunchConfig
                {
                    Profile = mode,
                    Codec = "h264",
                    MaxSize = isWireless ? Math.Min(1280, clampedSize) : Math.Min(1600, clampedSize),
                    MaxFps = Math.Min(60, clampedFps),
                    BitrateMbps = isWireless ? Math.Min(8, safeBitrateMbps) : Math.Min(12, safeBitrateMbps),
                    VideoBufferMs = 0,
                    AudioBufferMs = 20,
                    AudioEnabled = true,
                },
                PerformanceProfileMode.HighQuality => new ScrcpyLaunchConfig
                {
                    Profile = mode,
                    Codec = supportsHevc ? "h265" : "h264",
                    MaxSize = clampedSize,
                    MaxFps = clampedFps,
                    BitrateMbps = isWireless ? Math.Min(16, safeBitrateMbps) : Math.Clamp(safeBitrateMbps, 14, 30),
                    VideoBufferMs = 16,
                    AudioBufferMs = 28,
                    AudioEnabled = true,
                },
                _ => new ScrcpyLaunchConfig
                {
                    Profile = PerformanceProfileMode.Balanced,
                    Codec = "h264",
                    MaxSize = isWireless ? Math.Min(1600, clampedSize) : Math.Min(1920, clampedSize),
                    MaxFps = Math.Min(60, clampedFps),
                    BitrateMbps = isWireless ? Math.Min(10, safeBitrateMbps) : Math.Min(16, safeBitrateMbps),
                    VideoBufferMs = 8,
                    AudioBufferMs = 24,
                    AudioEnabled = true,
                },
            };
        }

        public async Task<(bool Ok, string Message)> StartAsync(
            ScrcpyLaunchConfig config,
            string scrcpyBinaryPath = "scrcpy",
            string? adbBinaryPath = null,
            CancellationToken ct = default)
        {
            if (!string.IsNullOrWhiteSpace(config.Serial) && !SerialPattern.IsMatch(config.Serial))
            {
                return (false, "Invalid ADB device serial format.");
            }

            Stop();

            var codec = string.Equals(config.Codec, "h265", StringComparison.OrdinalIgnoreCase) ? "h265" : "h264";
            var attempt = await TryLaunchOnceAsync(config, codec, scrcpyBinaryPath, adbBinaryPath, ct);
            if (!attempt.Ok && codec == "h265")
            {
                DiagnosticReceived?.Invoke("HEVC failed on this phone — falling back cleanly to hardware H.264.");
                return await TryLaunchOnceAsync(config, "h264", scrcpyBinaryPath, adbBinaryPath, ct);
            }
            return attempt;
        }

        private async Task<(bool Ok, string Message)> TryLaunchOnceAsync(
            ScrcpyLaunchConfig config,
            string codec,
            string scrcpyBinaryPath,
            string? adbBinaryPath,
            CancellationToken ct)
        {
            var psi = new ProcessStartInfo
            {
                FileName = scrcpyBinaryPath,
                UseShellExecute = false,
                RedirectStandardError = true,
                RedirectStandardOutput = true,
                CreateNoWindow = true,
            };

            if (!string.IsNullOrWhiteSpace(adbBinaryPath))
            {
                psi.Environment["ADB"] = adbBinaryPath;
            }

            if (!string.IsNullOrWhiteSpace(config.Serial))
            {
                psi.ArgumentList.Add("-s");
                psi.ArgumentList.Add(config.Serial);
            }

            psi.ArgumentList.Add($"--video-codec={codec}");
            psi.ArgumentList.Add($"--max-size={Math.Clamp(config.MaxSize, 480, 3840)}");
            psi.ArgumentList.Add($"--max-fps={Math.Clamp(config.MaxFps, 15, 120)}");
            psi.ArgumentList.Add($"--video-bit-rate={Math.Clamp(config.BitrateMbps, 1, 80)}M");
            psi.ArgumentList.Add($"--video-buffer={Math.Clamp(config.VideoBufferMs, 0, 60)}");
            psi.ArgumentList.Add("--render-driver=direct3d");
            psi.ArgumentList.Add("--window-title=Exclusive Mirror Native Engine");
            if (config.StayAwake) psi.ArgumentList.Add("--stay-awake");
            if (config.TurnScreenOff) psi.ArgumentList.Add("--turn-screen-off");
            if (config.AudioEnabled)
            {
                psi.ArgumentList.Add($"--audio-buffer={Math.Clamp(config.AudioBufferMs, 15, 100)}");
            }
            else
            {
                psi.ArgumentList.Add("--no-audio");
            }

            try
            {
                var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                string lastError = string.Empty;
                proc.ErrorDataReceived += (_, e) =>
                {
                    if (!string.IsNullOrWhiteSpace(e.Data))
                    {
                        lastError = e.Data;
                        DiagnosticReceived?.Invoke(e.Data);
                    }
                };
                proc.Exited += (_, _) => Exited?.Invoke(proc.HasExited ? proc.ExitCode : 0);

                if (!proc.Start())
                {
                    return (false, "Unable to launch native scrcpy process.");
                }
                proc.BeginErrorReadLine();
                proc.BeginOutputReadLine();

                lock (_gate)
                {
                    _process = proc;
                }

                await Task.Delay(500, ct);
                if (proc.HasExited && proc.ExitCode != 0)
                {
                    return (false, string.IsNullOrWhiteSpace(lastError) ? "scrcpy exited unexpectedly." : lastError);
                }

                return (true, $"scrcpy running ({codec.ToUpperInvariant()} · {config.MaxSize}px · {config.MaxFps} FPS · {config.BitrateMbps}M).");
            }
            catch (Exception ex)
            {
                return (false, $"Failed to start scrcpy: {ex.Message}");
            }
        }

        public void Stop()
        {
            Process? toStop;
            lock (_gate)
            {
                toStop = _process;
                _process = null;
            }
            if (toStop == null) return;
            try
            {
                if (!toStop.HasExited)
                {
                    toStop.Kill(entireProcessTree: true);
                }
            }
            catch
            {
                // ignore cleanup race
            }
            finally
            {
                toStop.Dispose();
            }
        }

        public void Dispose() => Stop();
    }
}
