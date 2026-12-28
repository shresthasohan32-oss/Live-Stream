# Exclusive Mirror — Native Windows & Android Setup Guide

This repository pairs the **Exclusive Mirror v2.0.5** control plane and bidirectional WebRTC signaling backend with genuine native **Windows (C#/.NET WPF)** and **Android (Kotlin + Stream WebRTC + MediaProjection)** applications.

## Environment Reality & Binary Build Status

This cloud workspace only ships Node.js/npm (`dotnet`, `javac`, `gradle`, `adb`, and `cargo` are not installed in this container). Therefore:
- The Node.js/TypeScript backend, React/Vite UI, and Electron bridge are compiled, linted, and tested directly in this environment.
- Native `.apk` and `.exe` binaries are **NOT** fabricated locally — use the included GitHub Actions CI workflows (or your local Windows/Android Studio toolchains) below to produce signed, installable binaries.

## Modules Added / Updated

- **Backend / Signaling**
  - `server/networkDiscovery.ts` — Real OS IPv4 adapter discovery, adapter classification (`wifi`/`ethernet`/`tether`/`vpn`/`virtual`/`loopback`), subnet verification, TCP reachability probe, diagnostic guidance.
  - `server/companionSignaling.ts` — Bidirectional WebRTC signaling (`/ws/companion`), `GET /api/network/interfaces`, `POST /api/network/verify-reachability`, `GET /api/webrtc/ice-config` (env-driven STUN/TURN, zero hardcoded TURN secrets).
  - `server.ts` — Reuses `discoverNetworkInterfaces()` in `GET /api/system/status`.
  - `desktop/main.cjs` & `desktop/preload.cjs` — Adds `em:network-interfaces` IPC and fixes missing `'bluetooth'` permission handlers.
- **Shared Frontend Connection Engine**
  - `src/services/connectionManager.ts` — 11-state `DeviceConnectionManager` with session deduplication, bounded exponential backoff, and live metrics store.
  - `src/services/webrtcCompanion.ts` — Env-driven ICE config, direct LAN preference, H.264 codec preference, bidirectional PC-to-Android screen sharing, live `getStats()` metrics, adaptive bitrate, bounded ICE/WS recovery.
  - `src/components/ConnectView.tsx` & `src/components/MobileCompanionView.tsx` — Status banner, live metrics readout, LAN diagnostics/remediation, `Check Reachability` button, Bluetooth availability & permission handling, neutral placeholders (zero hardcoded IPs), bidirectional PC stream playback.
- **Native Windows (C# / .NET 10)**
  - `native-wpf/ExclusiveMirror.Core/Models.cs` — 11-state `ConnectionState`, `MirrorDirection`, `NetworkInterfaceInfo`, `TrustedDeviceRecord`, extended `StreamMetrics`.
  - `native-wpf/ExclusiveMirror.Core/ConnectionManager.cs` — Thread-safe manager with trusted-device JSON persistence & bounded exponential backoff.
  - `native-wpf/ExclusiveMirror.Core/NetworkDiscoveryService.cs` — Native adapter classification, subnet match, TCP reachability check.
  - `native-wpf/ExclusiveMirror.ADB/AdbEngine.cs` — Safe `ArgumentList` execution with timeouts; mock virtual device & fake pairing success fallbacks removed.
  - `native-wpf/ExclusiveMirror.ADB/WirelessAdbService.cs` — Android 11+ dynamic `pair`, `connect`, `tcpip`, authorization verification, and version check.
  - `native-wpf/ExclusiveMirror.Video/WebRtcSignalingClient.cs` — Native `ClientWebSocket` bidirectional signaling client with exponential backoff.
  - `native-wpf/ExclusiveMirror.Desktop/Services/NativeBluetoothService.cs` — Native Windows Bluetooth discovery (control/discovery only; hands off video to Wi-Fi WebRTC).
- **Native Android (Kotlin)**
  - `android/` — Gradle project (`io.getstream:stream-webrtc-android:1.1.3`, OkHttp WebSocket, Coroutines, AndroidX).
  - `ConnectionManager.kt`, `NetworkDiscovery.kt` (LAN IPv4 + `NsdManager`), `BluetoothDiscoveryService.kt` (BLE scan + Wi-Fi handoff), `ScreenCaptureService.kt` (`MediaProjection` foreground service + `MediaCodec` H.264 helper), `WebRtcEngine.kt` (native WebRTC + `getStats()`), `MainActivity.kt` (dark gaming UI matching the 4 tabs).
- **CI Workflows**
  - `.github/workflows/android-apk.yml` — Builds `exclusive-mirror-android-debug-apk`.
  - `.github/workflows/windows-native.yml` — Builds `exclusive-mirror-windows-x64`.

## Optional Environment Variables (`.env`)

```env
WEBRTC_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
WEBRTC_TURN_URL=
WEBRTC_TURN_USERNAME=
WEBRTC_TURN_CREDENTIAL=
SIGNALING_PUBLIC_URL=
```

Never hardcode TURN credentials in client code; configure them server-side only.

## Building Native Binaries

### Option A — GitHub Actions (Recommended)
1. Push the repository to GitHub.
2. Open **Actions**:
   - Run **Build Android Companion APK** → download `exclusive-mirror-android-debug-apk`.
   - Run **Build Windows Native Desktop App** → download `exclusive-mirror-windows-x64`.

### Option B — Local Build
- **Android**: Open `android/` in Android Studio (JDK 17 + Android SDK 34) or run `gradle :app:assembleDebug` inside `android/`.
- **Windows**: Install .NET 10 SDK on Windows 10/11 and run:
  ```powershell
  dotnet publish native-wpf/ExclusiveMirror.Desktop/ExclusiveMirror.Desktop.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o dist/native-windows
  ```

## Pairing Guide (4 Methods)

1. **USB Debugging** — Enable Developer options → USB debugging, connect a data USB cable, accept the RSA prompt on the phone, then click **Scan Host ADB** or **Connect USB Phone**.
2. **Wi-Fi (QR / WebRTC)** — Connect both PC and Android to the same Wi-Fi network (disable VPN / router AP isolation). Click **Start Wi-Fi QR Pairing**, scan or enter the 6-digit code in the Android app or mobile companion page. High-speed H.264 video flows directly over LAN when permitted.
3. **Wireless ADB (Android 11+)** — Open Developer options → Wireless debugging on Android. Enter the Phone IP, dynamic **Pairing Port** + **6-digit code** (Step 1), and the **Connect Port** (Step 2). Use **Check Reachability** first to confirm same-subnet TCP reachability.
4. **Bluetooth** — Pair/discover via Bluetooth for device discovery and BLE battery telemetry only. Always hand off video mirroring to Wi-Fi WebRTC (Bluetooth bandwidth cannot sustain 60–120 FPS screen video).

## Security Safeguards

- Zero hardcoded TURN secrets or API keys (env-driven server-side `/api/webrtc/ice-config`).
- Server-side auth with scrypt password hashing, strict alphanumeric usernames + `@gmail.com` registration enforcement, and room-isolated WebSocket signaling.
- Safe `ArgumentList` execution for native ADB commands (no shell interpolation).

## 12-Item Hardware Verification Checklist

1. [ ] Backend starts and serves `/api/network/interfaces`, `/api/webrtc/ice-config`, `/api/system/status`.
2. [ ] `Check Reachability` detects invalid IPs, cross-subnet mismatches, and reachable TCP ports.
3. [ ] WebSocket `/ws/companion` relays `room-ready`, `phone-joined`, `device-info`, `offer`, `answer`, `ice-candidate`, `stats-report`, and `companion-ping/pong`.
4. [ ] USB Debugging detects authorized vs unauthorized Android device over real cable.
5. [ ] 1-click USB → Wireless ADB switches phone to TCP/IP mode.
6. [ ] Android 11+ Wireless ADB pairs with dynamic port + 6-digit code and connects on dynamic connect port.
7. [ ] Wi-Fi QR / Android app establishes direct LAN `host` candidate WebRTC stream.
8. [ ] Bidirectional PC-to-Android screen share displays live on Android.
9. [ ] Real FPS, resolution, bitrate, RTT, packet loss, jitter, and codec populate in the status bar.
10. [ ] Bluetooth detects adapter availability / denied permission cleanly and hands off to Wi-Fi WebRTC.
11. [ ] GitHub Actions `android-apk.yml` produces installable APK on real Android 10–15 device.
12. [ ] GitHub Actions `windows-native.yml` produces self-contained Windows `.exe` binary.
