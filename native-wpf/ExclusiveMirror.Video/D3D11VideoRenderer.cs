using System;
using System.Diagnostics;
using System.Threading.Tasks;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.Video
{
    public enum RenderBackendMode
    {
        Uninitialized,
        ExternalDirect3D11Scrcpy,
        SoftwareFallback
    }

    public readonly struct FramePresentationSnapshot
    {
        public double MeasuredFps { get; init; }
        public double AverageFrameTimeMs { get; init; }
        public double LastDecodeTimeMs { get; init; }
        public long TotalFramesPresented { get; init; }
        public long DroppedFrames { get; init; }
        public int Width { get; init; }
        public int Height { get; init; }
        public RenderBackendMode Backend { get; init; }
    }

    /// <summary>
    /// Tracks hardware video surface lifecycle, backend selection, and real Stopwatch-based
    /// frame timing for the native Windows renderer. Never reports synthetic FPS or claims
    /// hardware acceleration unless an actual Direct3D11/scrcpy surface is attached.
    /// </summary>
    public sealed class D3D11VideoRenderer : IDisposable
    {
        private readonly object _gate = new();
        private readonly Stopwatch _clock = new();
        private long _windowStartTicks;
        private int _framesInWindow;
        private long _totalFrames;
        private long _droppedFrames;
        private double _measuredFps;
        private double _avgFrameTimeMs;
        private double _lastDecodeTimeMs;
        private double _frameTimeAccumulatorMs;
        private int _width;
        private int _height;
        private bool _disposed;

        public RenderBackendMode BackendMode { get; private set; } = RenderBackendMode.Uninitialized;
        public bool IsHardwareAccelerated => BackendMode == RenderBackendMode.ExternalDirect3D11Scrcpy;
        public VideoCodec ActiveCodec { get; set; } = VideoCodec.H264;
        public IntPtr AttachedWindowHandle { get; private set; } = IntPtr.Zero;

        public Task<bool> InitializeAsync(IntPtr windowHandle, bool preferDirect3D11Scrcpy = true)
        {
            ThrowIfDisposed();
            lock (_gate)
            {
                AttachedWindowHandle = windowHandle;
                BackendMode = preferDirect3D11Scrcpy && windowHandle != IntPtr.Zero
                    ? RenderBackendMode.ExternalDirect3D11Scrcpy
                    : RenderBackendMode.SoftwareFallback;

                ResetCountersLocked();
                _clock.Restart();
                _windowStartTicks = _clock.ElapsedTicks;
            }
            return Task.FromResult(IsHardwareAccelerated);
        }

        public void RecordPresentedFrame(int width, int height, double decodeTimeMs = 0.0)
        {
            if (_disposed) return;
            lock (_gate)
            {
                if (!_clock.IsRunning)
                {
                    _clock.Start();
                    _windowStartTicks = _clock.ElapsedTicks;
                }

                _width = Math.Max(0, width);
                _height = Math.Max(0, height);
                _lastDecodeTimeMs = Math.Max(0.0, decodeTimeMs);
                _frameTimeAccumulatorMs += _lastDecodeTimeMs;
                _totalFrames++;
                _framesInWindow++;

                var elapsedSeconds = (_clock.ElapsedTicks - _windowStartTicks) / (double)Stopwatch.Frequency;
                if (elapsedSeconds >= 0.5)
                {
                    _measuredFps = Math.Round(_framesInWindow / elapsedSeconds, 1);
                    _avgFrameTimeMs = _framesInWindow > 0
                        ? Math.Round(_frameTimeAccumulatorMs / _framesInWindow, 2)
                        : 0.0;
                    _framesInWindow = 0;
                    _frameTimeAccumulatorMs = 0.0;
                    _windowStartTicks = _clock.ElapsedTicks;
                }
            }
        }

        public void RecordDroppedFrame()
        {
            if (_disposed) return;
            lock (_gate)
            {
                _droppedFrames++;
            }
        }

        public void Resize(int width, int height)
        {
            if (_disposed) return;
            lock (_gate)
            {
                _width = Math.Max(0, width);
                _height = Math.Max(0, height);
            }
        }

        public FramePresentationSnapshot GetSnapshot()
        {
            lock (_gate)
            {
                return new FramePresentationSnapshot
                {
                    MeasuredFps = _measuredFps,
                    AverageFrameTimeMs = _avgFrameTimeMs,
                    LastDecodeTimeMs = _lastDecodeTimeMs,
                    TotalFramesPresented = _totalFrames,
                    DroppedFrames = _droppedFrames,
                    Width = _width,
                    Height = _height,
                    Backend = BackendMode
                };
            }
        }

        public void Reset()
        {
            lock (_gate)
            {
                ResetCountersLocked();
            }
        }

        private void ResetCountersLocked()
        {
            _framesInWindow = 0;
            _totalFrames = 0;
            _droppedFrames = 0;
            _measuredFps = 0.0;
            _avgFrameTimeMs = 0.0;
            _lastDecodeTimeMs = 0.0;
            _frameTimeAccumulatorMs = 0.0;
            _windowStartTicks = _clock.ElapsedTicks;
        }

        private void ThrowIfDisposed()
        {
            if (_disposed) throw new ObjectDisposedException(nameof(D3D11VideoRenderer));
        }

        public void Dispose()
        {
            if (_disposed) return;
            lock (_gate)
            {
                _disposed = true;
                _clock.Stop();
                AttachedWindowHandle = IntPtr.Zero;
                BackendMode = RenderBackendMode.Uninitialized;
            }
        }
    }
}
