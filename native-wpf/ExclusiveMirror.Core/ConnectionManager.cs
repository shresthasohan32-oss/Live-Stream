using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ExclusiveMirror.Core.Models;

namespace ExclusiveMirror.Core.Services
{
    /// <summary>
    /// Thread-safe central Device Connection Manager shared by USB ADB, Wi-Fi WebRTC,
    /// Android 11+ Wireless ADB, and Bluetooth discovery transports.
    /// Guarantees session deduplication, truthful 11-state transitions, trusted-device
    /// persistence, and bounded exponential backoff recovery.
    /// </summary>
    public sealed class ConnectionManager : IDisposable
    {
        private readonly ConcurrentDictionary<string, ManagedDeviceSession> _sessions = new();
        private readonly ConcurrentDictionary<string, CancellationTokenSource> _retryTokens = new();
        private readonly string _trustedDevicesPath;
        private readonly object _fileLock = new();
        private string? _activeDeviceId;
        private StreamMetrics? _metrics;
        private bool _disposed;

        public event Action<ManagedDeviceSession?, IReadOnlyList<ManagedDeviceSession>, StreamMetrics?>? StateChanged;

        public ConnectionManager(string? storageDirectory = null)
        {
            var baseDir = storageDirectory
                ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ExclusiveMirror");
            Directory.CreateDirectory(baseDir);
            _trustedDevicesPath = Path.Combine(baseDir, "trusted-devices.json");
        }

        public ManagedDeviceSession? ActiveSession
        {
            get
            {
                if (_activeDeviceId != null && _sessions.TryGetValue(_activeDeviceId, out var active))
                    return active;
                return _sessions.Values
                    .OrderByDescending(s => s.State == ConnectionState.Streaming)
                    .ThenByDescending(s => s.State == ConnectionState.Connected)
                    .ThenByDescending(s => s.UpdatedAt)
                    .FirstOrDefault();
            }
        }

        public IReadOnlyList<ManagedDeviceSession> Sessions =>
            _sessions.Values.OrderByDescending(s => s.UpdatedAt).ToList();

        public StreamMetrics? LatestMetrics => _metrics;

        public ManagedDeviceSession UpsertSession(
            string deviceId,
            string name,
            ConnectionMethod transport,
            ConnectionState state,
            string? endpoint = null,
            MirrorDirection direction = MirrorDirection.AndroidToPc,
            bool? authorized = null,
            string? lastError = null,
            bool setActive = false)
        {
            if (string.IsNullOrWhiteSpace(deviceId))
                throw new ArgumentException("Device ID is required.", nameof(deviceId));

            var shouldResetRetry = state is ConnectionState.Connected
                or ConnectionState.Streaming
                or ConnectionState.Disconnected;

            if (shouldResetRetry)
                CancelRetry(deviceId);

            var session = _sessions.AddOrUpdate(
                deviceId,
                _ => new ManagedDeviceSession
                {
                    DeviceId = deviceId,
                    Name = string.IsNullOrWhiteSpace(name) ? "Android Device" : name,
                    Transport = transport,
                    Endpoint = endpoint,
                    State = state,
                    Direction = direction,
                    Authorized = authorized ?? (state is ConnectionState.Connected or ConnectionState.Streaming),
                    LastError = lastError,
                    RetryAttempt = 0,
                    MaxRetries = 4,
                    UpdatedAt = DateTimeOffset.UtcNow
                },
                (_, prev) => new ManagedDeviceSession
                {
                    DeviceId = deviceId,
                    Name = string.IsNullOrWhiteSpace(name) ? prev.Name : name,
                    Transport = transport,
                    Endpoint = endpoint ?? prev.Endpoint,
                    State = state,
                    Direction = direction,
                    Authorized = authorized ?? prev.Authorized,
                    LastError = lastError ?? (shouldResetRetry ? null : prev.LastError),
                    RetryAttempt = shouldResetRetry ? 0 : prev.RetryAttempt,
                    MaxRetries = prev.MaxRetries,
                    NextRetryAt = shouldResetRetry ? null : prev.NextRetryAt,
                    UpdatedAt = DateTimeOffset.UtcNow
                });

            if (setActive || _activeDeviceId == null || state is ConnectionState.Streaming or ConnectionState.Connected)
                _activeDeviceId = deviceId;

            EmitState();
            return session;
        }

        public bool ScheduleReconnect(
            string deviceId,
            Func<CancellationToken, Task<bool>> reconnectFunc,
            string? reason = null)
        {
            if (_disposed || !_sessions.TryGetValue(deviceId, out var existing))
                return false;

            if (existing.RetryAttempt >= existing.MaxRetries)
            {
                CancelRetry(deviceId);
                UpsertSession(
                    deviceId,
                    existing.Name,
                    existing.Transport,
                    ConnectionState.ConnectionFailed,
                    existing.Endpoint,
                    existing.Direction,
                    existing.Authorized,
                    reason ?? $"Reconnect failed after {existing.MaxRetries} attempts.");
                return false;
            }

            CancelRetry(deviceId);
            var nextAttempt = existing.RetryAttempt + 1;
            var delay = TimeSpan.FromSeconds(Math.Min(15, Math.Pow(2, nextAttempt - 1)));
            var cts = new CancellationTokenSource();
            _retryTokens[deviceId] = cts;

            existing.State = ConnectionState.Reconnecting;
            existing.RetryAttempt = nextAttempt;
            existing.NextRetryAt = DateTimeOffset.UtcNow.Add(delay);
            existing.LastError = reason ?? $"Connection lost. Retrying ({nextAttempt}/{existing.MaxRetries})...";
            existing.UpdatedAt = DateTimeOffset.UtcNow;
            EmitState();

            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(delay, cts.Token).ConfigureAwait(false);
                    var ok = await reconnectFunc(cts.Token).ConfigureAwait(false);
                    if (!ok && !cts.IsCancellationRequested)
                        ScheduleReconnect(deviceId, reconnectFunc, reason);
                }
                catch (OperationCanceledException)
                {
                    // Expected on manual stop/reset
                }
                catch (Exception ex)
                {
                    if (!cts.IsCancellationRequested)
                        ScheduleReconnect(deviceId, reconnectFunc, ex.Message);
                }
            }, cts.Token);

            return true;
        }

        public void UpdateMetrics(StreamMetrics? metrics)
        {
            _metrics = metrics;
            EmitState();
        }

        public void RemoveSession(string deviceId)
        {
            CancelRetry(deviceId);
            _sessions.TryRemove(deviceId, out _);
            if (_activeDeviceId == deviceId)
                _activeDeviceId = _sessions.Keys.FirstOrDefault();
            if (_sessions.IsEmpty)
                _metrics = null;
            EmitState();
        }

        public IReadOnlyList<TrustedDeviceRecord> LoadTrustedDevices()
        {
            lock (_fileLock)
            {
                if (!File.Exists(_trustedDevicesPath))
                    return Array.Empty<TrustedDeviceRecord>();
                try
                {
                    var json = File.ReadAllText(_trustedDevicesPath);
                    return JsonSerializer.Deserialize<List<TrustedDeviceRecord>>(json)
                        ?? new List<TrustedDeviceRecord>();
                }
                catch
                {
                    return Array.Empty<TrustedDeviceRecord>();
                }
            }
        }

        public void SaveTrustedDevice(TrustedDeviceRecord record)
        {
            lock (_fileLock)
            {
                var list = LoadTrustedDevices().ToList();
                var idx = list.FindIndex(d => string.Equals(d.DeviceId, record.DeviceId, StringComparison.OrdinalIgnoreCase));
                record.LastConnectedUtc = DateTime.UtcNow.ToString("O");
                if (idx >= 0) list[idx] = record;
                else list.Insert(0, record);

                var json = JsonSerializer.Serialize(list, new JsonSerializerOptions { WriteIndented = true });
                File.WriteAllText(_trustedDevicesPath, json);
            }
        }

        private void CancelRetry(string deviceId)
        {
            if (_retryTokens.TryRemove(deviceId, out var cts))
            {
                try { cts.Cancel(); } catch { }
                cts.Dispose();
            }
        }

        private void EmitState() => StateChanged?.Invoke(ActiveSession, Sessions, _metrics);

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            foreach (var key in _retryTokens.Keys.ToList())
                CancelRetry(key);
            _sessions.Clear();
            _metrics = null;
        }
    }
}
