using System;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace ExclusiveMirror.Video
{
    /// <summary>
    /// Native .NET ClientWebSocket signaling client for the Exclusive Mirror /ws/companion
    /// protocol supporting bidirectional Android-to-PC and PC-to-Android WebRTC negotiation,
    /// ICE candidate relay, keepalives, telemetry stats, and bounded exponential backoff.
    /// </summary>
    public sealed class WebRtcSignalingClient : IAsyncDisposable
    {
        private readonly Uri _wsUri;
        private readonly int _maxReconnectAttempts;
        private ClientWebSocket? _socket;
        private CancellationTokenSource? _cts;
        private Task? _receiveLoop;
        private int _reconnectAttempt;

        public bool IsConnected => _socket?.State == WebSocketState.Open;

        public event Action<string, JsonElement>? MessageReceived;
        public event Action<string>? StateChanged;
        public event Action<string>? ErrorOccurred;

        public WebRtcSignalingClient(string serverBaseUrl, string pairingCode, string role = "host", int maxReconnectAttempts = 4)
        {
            if (string.IsNullOrWhiteSpace(serverBaseUrl))
                throw new ArgumentException("Signaling server URL is required.", nameof(serverBaseUrl));
            if (string.IsNullOrWhiteSpace(pairingCode))
                throw new ArgumentException("Pairing code is required.", nameof(pairingCode));

            var normalized = serverBaseUrl.TrimEnd('/')
                .Replace("https://", "wss://", StringComparison.OrdinalIgnoreCase)
                .Replace("http://", "ws://", StringComparison.OrdinalIgnoreCase);

            _wsUri = new Uri($"{normalized}/ws/companion?code={Uri.EscapeDataString(pairingCode)}&role={Uri.EscapeDataString(role)}");
            _maxReconnectAttempts = maxReconnectAttempts;
        }

        public async Task ConnectAsync(CancellationToken cancellationToken = default)
        {
            _cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            await OpenSocketAsync(_cts.Token).ConfigureAwait(false);
            _receiveLoop = Task.Run(() => ReceiveLoopAsync(_cts.Token), _cts.Token);
        }

        private async Task OpenSocketAsync(CancellationToken token)
        {
            _socket?.Dispose();
            _socket = new ClientWebSocket();
            _socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
            StateChanged?.Invoke(_reconnectAttempt > 0 ? "reconnecting" : "connecting");
            await _socket.ConnectAsync(_wsUri, token).ConfigureAwait(false);
            _reconnectAttempt = 0;
            StateChanged?.Invoke("connected");
        }

        public async Task SendAsync(object payload, CancellationToken cancellationToken = default)
        {
            if (_socket == null || _socket.State != WebSocketState.Open)
                return;
            var json = JsonSerializer.Serialize(payload);
            var bytes = Encoding.UTF8.GetBytes(json);
            await _socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, cancellationToken)
                .ConfigureAwait(false);
        }

        public Task SendOfferAsync(object sdp, bool reversePcStream = false, CancellationToken ct = default) =>
            SendAsync(new { type = reversePcStream ? "pc-stream-offer" : "offer", sdp }, ct);

        public Task SendAnswerAsync(object sdp, bool reversePcStream = false, CancellationToken ct = default) =>
            SendAsync(new { type = reversePcStream ? "pc-stream-answer" : "answer", sdp }, ct);

        public Task SendIceCandidateAsync(object candidate, CancellationToken ct = default) =>
            SendAsync(new { type = "ice-candidate", candidate }, ct);

        public Task SendStatsReportAsync(object metrics, CancellationToken ct = default) =>
            SendAsync(new { type = "stats-report", metrics }, ct);

        private async Task ReceiveLoopAsync(CancellationToken token)
        {
            var buffer = new byte[16 * 1024];
            var builder = new StringBuilder();

            while (!token.IsCancellationRequested)
            {
                try
                {
                    if (_socket == null || _socket.State != WebSocketState.Open)
                    {
                        if (!await TryReconnectAsync(token).ConfigureAwait(false))
                            return;
                    }

                    builder.Clear();
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await _socket!.ReceiveAsync(new ArraySegment<byte>(buffer), token).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            StateChanged?.Invoke("disconnected");
                            break;
                        }
                        builder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    }
                    while (!result.EndOfMessage);

                    if (builder.Length == 0) continue;

                    using var doc = JsonDocument.Parse(builder.ToString());
                    if (doc.RootElement.TryGetProperty("type", out var typeProp))
                    {
                        var type = typeProp.GetString() ?? string.Empty;
                        MessageReceived?.Invoke(type, doc.RootElement.Clone());
                    }
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (Exception ex)
                {
                    ErrorOccurred?.Invoke(ex.Message);
                    if (!await TryReconnectAsync(token).ConfigureAwait(false))
                        return;
                }
            }
        }

        private async Task<bool> TryReconnectAsync(CancellationToken token)
        {
            if (_reconnectAttempt >= _maxReconnectAttempts)
            {
                StateChanged?.Invoke("connection_failed");
                return false;
            }
            _reconnectAttempt++;
            var delay = TimeSpan.FromSeconds(Math.Min(12, Math.Pow(2, _reconnectAttempt - 1)));
            StateChanged?.Invoke("reconnecting");
            await Task.Delay(delay, token).ConfigureAwait(false);
            try
            {
                await OpenSocketAsync(token).ConfigureAwait(false);
                return true;
            }
            catch (Exception ex)
            {
                ErrorOccurred?.Invoke(ex.Message);
                return await TryReconnectAsync(token).ConfigureAwait(false);
            }
        }

        public async ValueTask DisposeAsync()
        {
            if (_cts != null)
            {
                try { _cts.Cancel(); } catch { }
            }
            if (_socket != null)
            {
                try
                {
                    if (_socket.State == WebSocketState.Open)
                        await _socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Client closed", CancellationToken.None).ConfigureAwait(false);
                }
                catch { }
                _socket.Dispose();
                _socket = null;
            }
            if (_receiveLoop != null)
            {
                try { await _receiveLoop.ConfigureAwait(false); } catch { }
            }
            _cts?.Dispose();
        }
    }
}
