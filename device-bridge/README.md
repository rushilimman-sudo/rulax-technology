# Rulax Device Bridge

**Rulax Device Bridge** is the standalone local Windows companion service that connects your Windows computer to the Rulax AI web assistant.

## Security Architecture
- **Loopback Only**: Binds exclusively to `127.0.0.1:48795` (never exposed to LAN or the public internet).
- **Origin & Host Validation**: Rejects non-local `Host` headers and unauthorized `Origin` headers.
- **One-Time Pairing**: Uses a short-lived, single-use pairing code (`RULAX-XXXX-XXXX`) exchanged only with the Rulax backend.
- **Authenticated Signed Requests**: Every execution request requires a valid Bearer token, `X-Rulax-Device-Id`, `X-Rulax-Timestamp` (±60s window), unique `X-Rulax-Nonce` (anti-replay), and `HMAC-SHA256` signature.
- **Strict Action Allowlist**: No arbitrary shell or terminal execution (`cmd.exe`, `powershell.exe`, `regedit` are never exposed as freeform tools).
- **Explicit Approval Enforcement**: Sensitive actions (`modify_file`, `delete_file`, `system_setting`, `install_software`) are rejected with `403 APPROVAL_REQUIRED` unless `userApproved: true` is sent after explicit confirmation in Rulax AI.

## Requirements
- Windows 10 or Windows 11
- Node.js 18+ (verified on Node 20)

## Startup Instructions

### Option 1: Double-click launcher
Double-click `start-bridge.bat` inside `device-bridge/`.

### Option 2: Command line
```powershell
cd device-bridge
npm start
```

### Pairing with Rulax AI
1. Start `Rulax Device Bridge` — a one-time pairing code (`RULAX-XXXX-XXXX`) appears in the console.
2. Sign in to the Rulax AI website.
3. Click the **Device** indicator in the top header (or open **Control Center → Device Bridge**).
4. Enter the pairing code and click **Connect Device**.
5. To generate a new pairing code anytime, press `R` + Enter in the bridge console (or run `npm --prefix device-bridge run pair-code`).
