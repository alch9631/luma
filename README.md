# Luma

A personal lighting app for iPhone and the web.

## Direct control from iPhone

The current iPhone source connects directly to lamps on the same home Wi-Fi. Open Luma, allow **Local Network** access, and discovery starts automatically. WiZ lights with **Allow local communication** enabled appear with power, brightness, color, and white-temperature controls. The iPhone stores its discovered lamps and authorized Tuya keys in device-only Keychain storage. It reconnects when you return to the app or your home Wi-Fi. Home Screen widgets also send native commands directly to saved lamps.

Tuya/Fitop discovery identifies devices but cannot grant access to them. Open Settings and select the discovered device to enter its valid local key once. Device information shows and copies a key already saved on this iPhone or, for the home owner, on the home server; it explains when no key is available. Discovery does not transmit the key. Luma checks that the device responds as a supported bulb before saving the connection. New lamps must already be connected to Wi-Fi using their manufacturer's setup. Discovery supports WiZ and Tuya, not every lighting protocol.

The native Wi-Fi path requires no Mac, Raspberry Pi, Home Assistant, server address, pairing code, or Tailscale. Its Swift networking and bulb protocols are bundled in the app. WiZ discovery uses a bounded unicast search as well as broadcasts. Apple approved **Multicast Networking** for Tuya's UDP broadcast discovery, and build **11** preserves the capability in its production signature and provisioning profile. Physical iPhone discovery and lamp control still need device verification.

Run `npm run test:native` for native protocol, credential, recovery, and widget checks on macOS. Set `LUMA_TINYTUYA_PYTHON` to a development Python with TinyTuya 1.20.0 to additionally exercise native TCP sessions against independent simulated bulbs on loopback. CI runs the shared package's XCTest suite, all twelve independent TCP scenarios, and WebKit checks of the iPhone interface at four viewport sizes. Browser and optional home-server instructions follow below.

Build **0.1.0 (11)** uploaded to internal TestFlight on **2026-11-04 at 17:20 UTC**, from cloud-verified source `d57321ac3c96943e9fcee30ee852f7ab74187eae`. It restores the iPhone main-page layout, supports owner-only display/copy of saved Tuya keys, and lets direct setup reuse a saved home-server key. The GitHub workflow passed **315 unit tests**, eleven independent Tuya TCP scenarios, four WebKit phone viewport checks, and arm64 iPhone archiving. The exact uploaded IPA passed production-signature, multicast, shared Keychain, provenance, and bundled-asset checks. Apple reports **Processing**; tester availability has not been verified. The Pi panel is deployed, and a read-only native-driver check verified the saved key against the actual Fitop bulb from the Mac. Physical iPhone control still requires verification after installing the beta. See [iPhone release notes](docs/ios.md).

## Run locally

Requires Node.js 22 or later.

```sh
cd panel
npm ci
npm run dev
```

Open the Local URL printed by Vite. To view it on an iPhone, connect the phone to the same Wi-Fi and open the printed Network URL in Safari. The dev server runs only while this command is running.

```sh
npm test
npm run build
npm run preview
```

## What works now

- Dark responsive overview, room filters, and scenes.
- On/off, brightness, white temperature, and color controls.
- Whole-home controls and four preset scenes.
- Custom scenes that save the current light state, including power, brightness, color, and temperature.
- Local display names and room overrides.
- Persistent demo state, scenes, and display preferences.
- Home-screen installation, app icons, and an offline interface after an initial production visit.
- A live Home Assistant adapter with authenticated WebSocket access, device capability detection, room lookup, state subscriptions, and service calls.

The home-bridge panel opens your real home directly and scans automatically. A hosted page without a bridge opens an explicitly labeled **demo home**. Sample WiZ and Fitop lights are examples, not discovered devices. Demo controls never send commands to physical lights. The browser remembers demo settings separately from real lights. Custom scenes only target their original device IDs.

## Simple home Wi-Fi setup

Use the existing Mac or Raspberry Pi home bridge. Luma uses that server's active home-network connection; there is no second Wi-Fi login in the panel.

1. Keep the home server and bulbs on the same home Wi-Fi, then open Luma's home panel.
2. WiZ lights with local communication enabled appear with controls automatically. Previously authorized Tuya bulbs reconnect using their saved credentials.
3. For a newly discovered Tuya device, tap **Connect** and approve access through a supported account. Luma fills in the discovered address, device ID, product ID, and protocol itself and verifies that the device is a supported bulb before adding controls.

**Scan for lights** repeats discovery without disconnecting existing lights. The empty home leads with discovery; scenes and home controls appear after a light is added. Home Assistant, Google commands, manual keys, and technical device details remain available in expandable sections. If the bridge is starting or temporarily offline on the first visit, the panel retries automatically. If the home network is disconnected, discovery explains this and resumes on the next automatic scan after it returns.

Discovery currently supports **WiZ and Tuya**, rather than every bulb protocol. A bulb in factory pairing mode is not yet on the home network: first connect it to Wi-Fi with its manufacturer's app. Direct BLE/SoftAP Wi-Fi provisioning and Matter commissioning are not implemented. Luma cannot retrieve a private Tuya device key from its public announcement; supported account approval or an authorized local key is still required. Devices paired in an unsupported OEM app may need a provider-supported connection.

Tuya LAN discovery now runs directly in Node.js using built-in UDP and crypto support. It listens for plaintext, AES-ECB, and AES-GCM discovery announcements and sends read-only discovery requests on selected home subnets. No Python environment is needed to **find** Tuya devices. Python support is still required to authorize and control them. Packet framing, checksums/authentication tags, sender address, subnet, and returned metadata are checked; discovery never sends control, reset, or Wi-Fi configuration commands. The packet implementation is checked against independently generated TinyTuya 1.20.0 fixtures.

## Direct WiZ connection (no Home Assistant required)

```sh
npm run build
npm run start:local
```

Open **http://localhost:5174** on this Mac. The panel automatically connects to the local bridge and displays discovered WiZ lights. Discovery reads device state without changing power, brightness, or colors. Enable **Allow local communication** in the WiZ app if a light is missing. Use **Settings → Scan for lights** to repeat discovery immediately. The same panel controls power, brightness, temperature, and color over the local network.

On the configured home Mac, Luma runs as the user LaunchAgent `com.luma.home-bridge`. It starts at login and restarts automatically if it exits; no terminal needs to stay open. The Mac must remain awake and connected to the home network. Do not also run `npm run start:local` while this service owns port 5174.

The installed runtime is in `~/Library/Application Support/Luma/`, outside the protected Desktop folder. The workspace's ignored `.luma` symlink points to its single live private data directory. Before deploying backend or frontend changes on this Mac, sync the source `server/` and built `dist/` into the runtime, then restart the LaunchAgent. Preserve the runtime's `.luma/` data. Service logs and installation metadata are stored there.

On macOS, the background service needs its own **Luma Bridge** app identity and Local Network permission. A bare Node LaunchAgent can discover broadcast replies while direct bulb reads fail with `EHOSTUNREACH`, leaving a light unavailable even after it returns. To update the existing service, run `npm run build`, then `npm run update:macos -- --prepare` to compile and inspect its app and LaunchAgent under `.output/macos-service/`. Run `npm run update:macos -- --install` to install them, copy the current server and panel, and restart the service. This requires Apple's command line developer tools. Allow **Luma Bridge** when macOS requests Local Network access, or enable it in **System Settings → Privacy & Security → Local Network**. The updater preserves the live `.luma/` directory and reuses an unchanged launcher to keep its consent identity stable. See [Apple's Local Network guidance for LaunchAgents](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy).

Luma now discovers **WiZ and Tuya devices automatically at startup and every minute** while the bridge runs. **Scan for lights** in Settings starts the same scan immediately. WiZ lights that permit local communication are added directly; Tuya bulbs with previously authorized keys reconnect automatically. An address or protocol change is saved only after a successful read using the existing device key.

Tuya discovery uses Node’s built-in UDP support for standard local discovery broadcasts on active private LAN interfaces. It does not poll unknown devices, guess keys, scan arbitrary TCP ports, reset bulbs, or change their state. Broadcast IDs identify Tuya devices, which may include appliances other than lights. A device is only promoted to a controllable bulb after authenticated state confirms a supported bulb layout. Device IDs update an existing candidate rather than creating duplicates; known names and MAC addresses survive scans, and missing metadata stays unknown.

Settings reports the last scan, scan warnings, ready lights, and devices needing access. A detected Tuya candidate is marked **Found on network · Device access required**. Regular panel polling returns cached inventory immediately while state refresh runs in the background, so an unreachable bulb cannot stall the whole page. Failed WiZ identity reads are marked unavailable rather than shown as connected from stale readings.

If a bulb loses power or Wi-Fi, its saved identity stays in Luma and its controls become available again after a successful state read. Automatic discovery also updates a changed address. If the bridge is unavailable on the first visit, the panel retries every four seconds without a manual reconnect. If the browser temporarily loses contact with the Mac bridge, Luma keeps retrying every four seconds and restores its connection and controls when the bridge responds. It does not replay light commands sent before the outage.

For iPhone access:

1. Keep this Mac awake, with `npm run start:local` running.
2. On the Mac, open **Connections → Pair iPhone → Generate pairing code**.
3. Open the displayed home-network address on the iPhone in Safari, on the same Wi-Fi.
4. Enter the eight-digit code in Connections. Codes expire after five minutes and can be used once.

LAN browsers require pairing; the loopback Mac panel can control the bridge directly. Pairing creates an HttpOnly, SameSite cookie for that browser. The bridge stores only a hash of the session token in `.luma/`, which is excluded from source synchronization. Invalid hosts, cross-origin API requests, and public-network clients are rejected. Device commands target only previously discovered private-network WiZ addresses. No public tunnel or router forwarding is configured.

The hosted HTTPS panel cannot send UDP commands to local bulbs or directly use an HTTP bridge. Its Connections screen links to the separately running local panel. The local version is currently required for direct WiZ control. The iPhone's local HTTP panel needs the Mac online; offline service-worker installation is only available on secure origins (or localhost).

A real WiZ light was discovered and its state was successfully read through the local API during setup. Live discovery and validation did not send power/color changes. The imported Tuya candidate still needs its local device key before it can be connected.

## Raspberry Pi / Linux host

Luma's bridge also runs on Linux with Node.js 22 or later. Keep the host on the same home LAN as the bulbs. On a Raspberry Pi 4 or 5, use a 64-bit OS. The native macOS launcher is not used on Linux.

Clone this repository into its own directory (for example, `/home/pi/luma`), install dependencies, and build the panel:

```sh
npm ci
npm run build
npm run setup:linux -- --prepare
npm run setup:linux -- --install
```

The installer validates and installs `luma.service` under `~/.config/systemd/user/`, enables it, and starts the bridge on port 5174. It runs as the current user, restarts after failures, and keeps private files in the checkout's ignored `.luma/` directory. Set `LUMA_PORT` when installing to use another unprivileged port. Use `systemctl --user status luma.service` and `journalctl --user -u luma.service` for diagnostics. Enable lingering with `loginctl enable-linger <user>` if the service must start at boot without a login; some systems require an administrator for that step.

For a private Serve-only host, install with `LUMA_BIND_ADDRESS=127.0.0.1 npm run setup:linux -- --install`. Set `LUMA_LAN_INTERFACES=wlan0` as well to restrict discovery to the main home Wi-Fi interface on a host with other networks or a recovery hotspot. These settings are recorded in the service unit. The configured home Pi uses both settings, leaving its separate bulb-recovery interface alone.

For paired access directly from home Wi-Fi, also set `LUMA_LAN_LISTEN_INTERFACE=wlan0` when installing. Luma keeps its loopback listener for private HTTPS and adds a listener only on that selected interface's single private IPv4 address. It refuses missing or ambiguous interfaces. Home Wi-Fi browsers must enter a one-time pairing code before seeing or controlling lights. This route avoids Safari/Tailscale DNS issues without depending on the Mac. The configured Pi's home address is `http://192.168.178.44:5174/`.

On a Pi already running other applications, build `dist/` on the development computer and copy that directory into the Pi's checkout. The bridge itself only uses Node's built-in modules, so running the prebuilt panel does not require `node_modules/` on the Pi.

For optional Tuya support without `uv`, create the Linux environment with `python3 -m venv .luma/tuya-env`, then install `server/requirements-tuya.txt` using `.luma/tuya-env/bin/python -m pip install -r server/requirements-tuya.txt`. Recreate Python environments on the Pi rather than copying the Mac's environments. Migrate saved connection JSON together with its corresponding master key, preserving owner-only permissions. Copy selected private data files; the Mac workspace's `.luma` symlink points to a Mac-specific path and must not be copied as the Pi's data directory.

For private phone access, configure `.luma/network.json` with the Pi's own `tailscaleOrigin` and the existing approved `tailscaleOwnerLogin`, then restart `luma.service`. Add a dedicated **Serve** HTTPS port without replacing existing routes or enabling Funnel. The configured home Pi uses `https://home-pi.example.ts.net:8452`, proxying to `http://127.0.0.1:5174`. Owner access uses the same Tailscale account; other browsers still need a pairing code. Initial loopback-only setup can be reached from a computer using an SSH tunnel to port 5174. Google OAuth additionally requires forwarding its temporary loopback callback port, or a browser on the server itself.

## Import a bulb inventory

With the local bridge running:

```sh
npm run import:bulbs -- /path/to/bulbs.json
```

The importer accepts `bulbs` and `additional_candidates` arrays in the supplied discovery format. WiZ entries are matched by normalized MAC address, so re-importing updates the existing bulb rather than duplicating it. Module, firmware, white-temperature range, and recorded Matter discovery remain available in the local API.

Historical power/brightness readings are never treated as a live connection. Luma reads the WiZ bulb again and verifies its MAC before enabling a connection or sending commands. Importing does not send power, color, reset, or pairing commands.

Tuya candidates are persisted separately under **Settings → Devices needing access**. Their device ID, product ID, protocol, IP address, MAC address if known, and last discovery timestamp can be viewed in the panel. Unknown brand, model, and current state remain unknown. Open a candidate to authorize its connection. Candidates without an authorized connection are excluded from scenes and whole-home actions. Existing Fitop pairing is preserved.

The inventory API can be called only through the direct loopback Mac panel. Its data is saved under ignored `.luma/` files with owner-only permissions, and is not bundled into the hosted website. Refresh the panel after updating its application code; inventory updates then appear through normal local polling.

## Authorize a Tuya bulb

Install the Mac's local driver once (requires Python 3 and [uv](https://docs.astral.sh/uv/)):

```sh
npm run setup:tuya
npm run build
npm run start:local
```

On the local Mac panel or a device signed into the approved owner's Tailscale account, open the Tuya card under **Settings → Devices needing access**. **Connect with QR code** is available for an account that already contains this device in a supported app:

1. In Smart Life or Tuya Smart, find **Me → Settings → Account and Security → User Code**. Enter the code exactly, including case, directly in Luma. A User Code or QR scanner alone does not prove an OEM app supports this integration.
2. Select **Create authorization QR code**. Display it on a Mac or tablet and scan it with the same app that supplied the code on the iPhone. Alternatively, save the PNG image and use the app's Photos scanner if supported.
3. Confirm access in the app. This uses Tuya's Home Assistant sharing authorization client, also used by Tuya Local, so the approval screen may identify the integration as **Home Assistant**. A QR scanner or User Code alone does not prove that an OEM account is accepted by this service. An unsupported account is shown as an error, not a connected bulb.
4. Luma checks approval automatically, requests details only for the selected inventory device ID, and verifies its local key through a read-only bulb status request. Only after verification does the setup card become a normal light card. If the local connection fails, close Fitop and retry the check; authorization remains in memory briefly so the scan need not be repeated.

The user's Fitop account rejected this authorization with **“Please use the designated APP to scan the code to log in”**, including after Confirm login. The live Tuya broadcast identifies the device at protocol 3.4, which requires its local device key for encrypted access. Removing panel checks or generating another QR code does not supply that credential or change the provider's app permissions. Keeping the current Fitop pairing requires a provider-supported integration or an authorized local key. Compatibility of this exact bulb with a different pairing app has not been verified. Do not reset or re-pair it automatically.

QR sessions are restricted to the home owner, bound to the selected bulb and authorization context, expire after five minutes or the provider's earlier expiry, and can be cancelled. User codes, cloud access tokens, and refresh tokens are never written to disk, browser storage, or source; cloud tokens and raw device keys are never returned by the QR API. A separate owner-only Device information request can reveal a saved key; it is never cached and is excluded from routine inventory responses. The Python worker receives credentials only over private stdin/stdout IPC, suppresses SDK logging, and limits outbound authorization endpoints to known Tuya HTTPS domains. After a successful connection, its transient cloud credentials are discarded and normal commands use the saved local connection. This does not reset or move the existing Fitop pairing.

**Advanced: connect with a local device key** remains available in a collapsed section. Enter the bulb's 16-character local key, check the IP/protocol/white-temperature range, and choose **Verify & connect**. A product ID, Fitop password, or Wi-Fi password is not a device key. The help links describe the developer-project route for users who already have access. Neither method derives a key from unauthenticated discovery.

The bridge uses pinned TinyTuya 1.20.0 and Tuya Device Sharing SDK 0.2.15 through private Python workers; qrcode 8.2 renders the authorization PNG locally. It supports the standard Tuya bulb DPS layouts 1–5 and 20–24 over protocols 3.1–3.5. Device-specific layouts may need an additional mapping. No reset or re-pairing commands are sent.

Protocol 3.4/3.5 bulbs use a read-only DPS refresh first, because some bulbs reject the ordinary status query. The bridge maintains one private Python worker and an authenticated TCP connection per bulb. It refreshes state every four seconds, including when no browser is open. Tuya 3.4 remembers which query the bulb accepts and uses it again after reconnecting. A 3.4 command is sent once, then verified with a state read even if reconnecting is needed. Luma combines edits waiting for the same lamp and keeps background polls out of its command queue. Workers close with the bridge or after 15 seconds without requests.

In direct Wi-Fi mode the iPhone reuses one Tuya 3.4 session per bulb while Luma is in the foreground. It releases those sessions when the app goes to the background or switches connection modes. Many Tuya bulbs accept only one local client at a time. Use the home-server mode for a bulb already managed by the bridge so the app and widgets share the bridge's session.

Keys travel to the Mac over the existing authenticated connection. They are never returned by the API or written to browser storage. After verification, an AES-256-GCM encrypted key is saved in `.luma/tuya-connections.json`; the separate random master key is `.luma/tuya-master.key`. Both files have owner-only permissions and are excluded from source and deployment. The master key lives on the same Mac, so this protects stored values rather than providing protection from someone with full access to that Mac. Keep both files for a restart or migration. Paired guest browsers can control existing lights but cannot authorize new devices.

Authorization, QR approval/expiry/cancellation, targeted key retrieval, encrypted storage, supported bulb mappings, owner permissions, and successful/error form flows have automated tests using simulated devices. The real SDK and PNG renderer were installed and inspected locally. No real Tuya connection is claimed until the user approves a valid QR session (or supplies a valid key) and the physical bulb responds.

## Google Home command bridge

The user confirmed that Google Home already controls their Fitop bulb, named **A60 Smart Bulb RGBCW WiFi**. Luma can use that existing authorized cloud connection through Google Assistant SDK commands. This route keeps the current Fitop pairing and does not need the bulb's local key, a phone backup, or a data export. It needs separate Google account authorization for Luma; working in the Google Home app does not automatically authorize this app.

Install the Mac runtime once:

```sh
npm run setup:google
npm run build
npm run start:local
```

The detected device's setup dialog offers **Connect through Google**. An existing mapping appears under **Through Google → Set up Google connection**. The owner can save the exact Google Home name and command language before completing account setup. A mapping alone does not enable commands or claim a live device connection.

Complete the one-time Google setup in **Safari or Chrome on this Mac**, with Luma opened at **http://localhost:5174/**:

1. Create or select a project in [Google Cloud](https://console.cloud.google.com/).
2. Enable the [Google Assistant API](https://console.cloud.google.com/apis/library/embeddedassistant.googleapis.com), not the native Google Home API.
3. Configure Google Auth Platform branding as Luma. Keep the audience in Testing and add the Google account that already controls the bulb as a test user.
4. Create an OAuth client of type **Desktop app**, download its JSON, and upload it directly in Luma. Web and service-account credential files are rejected. Client-supplied service URLs are ignored.
5. Select **Start Google sign-in**, then **Continue to Google**. Review and approve Google's Assistant scope. This is broad Assistant account permission, rather than selected-device Home API permission; Luma's command endpoint accepts only fixed light actions for the owner's saved mappings.
6. Google redirects to a temporary loopback callback on this Mac. Return to Luma. Account status refreshes automatically. Testing credentials can require authorization again after seven days.
7. Use **On**, **Off**, brightness presets, or color presets on the bulb's Google card to test the real response. Google's spoken reply is available as in-memory MP3 audio when the API supplies it. No light commands are sent during setup or sign-in.

After signing in on the Mac, the same command controls work through the private Tailscale panel on the iPhone. Configuration and mapping changes require the home owner. Paired guest browsers may send only the preconfigured light commands. Google sign-in must start on the direct Mac panel because its callback is bound to Mac loopback.

**State limitation:** Google Assistant commands do not provide reliable structured power, brightness, color, or availability state. Google cards use explicit On/Off buttons and are labelled **Live state unavailable**. A command reply indicates submission, not a confirmed physical state. These cards are excluded from local scene snapshots, home-brightness averages, and whole-home power controls. Native [Google Home APIs for iOS](https://developers.home.google.com/apis/ios/overview) are a different integration, requiring an iPhone app and developer setup; they have not been added here.

The Google runtime uses pinned `gassist-text==0.1.0`, the SDK used by Home Assistant's Google Assistant SDK integration. Access tokens are passed only over private stdin to a short-lived Python worker. Raw SDK errors and HTML responses are discarded. Client configuration, account tokens, and light-name mappings are stored in ignored `.luma/google-assistant.json`, encrypted with AES-256-GCM using the separate owner-only `.luma/google-assistant.key`. Neither credentials nor tokens are returned by the API or saved in browser storage. Google authorization uses PKCE, a random expiring one-time state, a temporary listener bound to `127.0.0.1`, and fixed Google authorization/token endpoints. It does not change the existing local/Tailscale access boundary. The owner can remove an individual mapping or disconnect/revoke Luma's Google access in the setup dialog.

Tests cover credentials, encryption, OAuth state and PKCE, token refresh/revocation, owner permissions, fixed command generation, setup/upload UI, and command feedback without invented device state. The actual temporary callback was checked using a synthetic token provider. No real Google account has been authorized or physical Google command tested yet; the user must supply their own client configuration and approve Google sign-in.

## Private Tailscale access

Luma can be opened from a device connected to the same tailnet, including an iPhone away from home. The Mac must remain awake, connected to the home network and Tailscale, with the bridge running.

This setup uses **Tailscale Serve on HTTPS port 8443**, forwarding to `http://127.0.0.1:5174`. The existing Tailscale service on port 443 is preserved. Tailscale Serve runs in the background and uses the current tailnet access policy. No Funnel or public access is enabled.

The machine-specific HTTPS origin is saved in the ignored `.luma/network.json` as `tailscaleOrigin`. The bridge loads this when `npm run start:local` runs. It can also be set with `LUMA_TAILSCALE_ORIGIN`. Only a bare HTTPS `*.ts.net` origin is accepted.

```sh
# Set up only Luma's listener, preserving other Serve ports:
tailscale serve --bg --https=8443 http://127.0.0.1:5174

# Inspect private routes:
tailscale serve status

# Disable only Luma's private route:
tailscale serve --https=8443 off
```

The owner explicitly approved account-based sign-in for their Tailscale devices. The owner's login is configured only in the ignored `.luma/network.json` as `tailscaleOwnerLogin`. Serve overwrites client-supplied identity headers; Luma trusts the verified login only when it arrives from the configured loopback Serve proxy, with the matching forwarded HTTPS host and protocol. Devices signed into that same Tailscale account load the imported lights immediately, without a browser pairing code. Other tailnet users and unidentified/tagged clients still need a pairing cookie. No identity is inferred from a raw LAN or Tailscale source address.

For a guest browser or LAN access, on the Mac open `http://localhost:5174`, then **Connections → Pair iPhone → Generate pairing code**. Enable Tailscale on the iPhone when using the HTTPS link and enter the code. LAN and HTTPS cookies are separate because their hostnames differ.

The bridge accepts Serve forwarding headers only from a loopback connection for its explicitly configured HTTPS authority. Forwarded requests never inherit the local Mac's automatic authorization. They require either the explicitly approved Tailscale owner identity or the existing device pairing cookie; HTTPS pairing cookies also use `Secure`. Pairing codes can be generated only through the direct loopback Mac panel. Cross-origin requests, mismatched forwarded hosts/protocols, spoofed proxy headers from the LAN, and Funnel requests are rejected.

## Connect through Home Assistant

The web interface does not connect through the Google Home iPhone app. Use Home Assistant as the common device connection layer; Google Home can continue to be used separately.

1. Run [Home Assistant](https://www.home-assistant.io/installation/) on a device at home.
2. Add [WiZ](https://www.home-assistant.io/integrations/wiz/). Its integration supports local control; enable **Allow local communication** in the WiZ app.
3. Verify the exact Fitop model and original pairing app. Some Fitop bulbs may work with Smart Life / Tuya Smart and Home Assistant's [Tuya integration](https://www.home-assistant.io/integrations/tuya/). This is conditional; compatibility with bulbs paired in the Fitop app has not been verified. Do not reset or re-pair bulbs merely to try the panel.
4. Assign areas to your lights in Home Assistant. If registry access is available, Luma imports the rooms and manufacturer names. Lights without room metadata appear under “Home.” You may change their display names and rooms in Luma.
5. In your Home Assistant profile, open **Security → Long-lived access tokens** and create a token. Enter it in **Connect lights** with the Home Assistant address.

Connection details:

- Tokens are sent directly to the Home Assistant WebSocket endpoint. They are never stored in localStorage, deployed source, or a Luma backend. They are removed from the connection form when submitted. Refreshing or losing the connection requires reconnecting.
- Home Assistant permissions determine which devices and registries can be read and controlled. Registry failures fall back to basic light discovery.
- A hosted HTTPS panel needs an HTTPS Home Assistant endpoint with a trusted certificate. Local HTTP Home Assistant can be used with the locally served HTTP panel. Mobile browsers may also require local-network permission. Do not disable certificate checks or expose an unauthenticated endpoint.
- There is no automatic reconnection because the token is not persisted. The panel explicitly disables controls when a live connection drops.
- The offline cache contains only the panel's own interface assets. It does not cache Home Assistant traffic or authentication routes. Real control requires a working connection.

Home Assistant protocol tests use a simulated connection. WiZ mapping, commands, discovery persistence, and local access/pairing have automated tests. The local WiZ read path was also checked against the discovered physical light. Browser automation was disabled in the host's Work settings, so desktop and iPhone visual QA remains manual.

## iPhone app

The Capacitor iOS project is in `ios/App/App.xcodeproj`, using Swift Package Manager and the shared React interface. Build **9** defaults to native discovery and control on the iPhone's home Wi-Fi. Open Luma and allow Local Network access; WiZ and authorized Tuya lights are controlled directly. No bridge address or pairing code is needed for this path.

The optional browser/home-server mode retains native HTTP pairing, private LAN server addresses, and approved Tailscale owner access. Older iPhone builds use that connection flow.

Build **7** reduces the interactive Home Screen widgets for **iOS 17+** to a power symbol, the light's name, and its status. Tap anywhere on a light's tile to turn it on or off. **Luma Light** controls one light; **Luma Lights** places two lights side by side. The widgets keep the system's Clear and tinted appearances, with a flat dark surface in full color.

Discover and connect your lights in Luma, then long-press the iPhone Home Screen, choose **Edit → Add Widget**, and search for **Luma**. Long-press the added widget and choose **Edit Widget** to select its lights. Build 9's [source check](https://github.com/alch9631/luma/actions/runs/41427538200) passed **242 JavaScript/React tests, 39 Python tests, and 23 Swift tests**, native archiving, and the embedded-widget check. Its local signed archive and uploaded production IPA also passed capability verification. Build 5 introduced widgets with separate On and Off buttons; build 4 contains no widgets.

Build 9 widgets contact saved Wi-Fi lamps directly and read credentials from shared native Keychain storage. The optional bridge connection also supports its authorized Google Home command lights, which show **On requested** or **Off requested** because Google does not return live power state. Bridge widgets need a reachable home server; enable Tailscale for its private HTTPS address. Demo lights and direct Home Assistant sessions are not widget connections. Credentials stay out of JavaScript.

Web and iOS icons are rendered directly from `public/icon.svg` during `ios:prepare`. This requires `rsvg-convert` from librsvg, already installed on the configured Mac. Use `npm run icons:build` to regenerate all icon sizes separately.

For a lighter workflow on an Intel Mac, use [cloud builds and iPhone testing](docs/ios.md#cloud-builds-and-physical-iphone-testing). GitHub Actions runs the automated tests and compiles an iPhone archive on a hosted Mac. Build 9 was signed locally and uploaded through the guarded `npm run ios:upload` command using the existing Apple account. A separate GitHub TestFlight upload workflow is prepared; it requires approved Apple API credentials before it can sign and upload a beta. Xcode Cloud remains an optional alternative after its initial setup in Xcode.

For an optional local build, prepare the app from this directory:

```sh
npm run ios:prepare
npm run ios:open
```

Native builds require **Xcode 26+**, Node.js 22+, and iOS 15+. Xcode 26.3 is installed at `~/Downloads/Xcode.app` on the configured Mac. Its active developer-tools selection still points to the command-line tools; select Xcode in its Locations settings, or set `DEVELOPER_DIR` to the app’s `Contents/Developer` directory when running the commands. The project uses the configured Apple Developer team for automatic signing. Run `npm run ios:prepare` after changing the web interface; `ios:add` has already been done.

See [the iOS setup and testing guide](docs/ios.md) for direct Wi-Fi setup, permissions, optional bridge pairing, simulator commands, and remaining device validation. Direct iPhone WiZ/Tuya control is included in build 9. HomeKit/Matter commissioning and native Google Home APIs remain separate integrations.

## Structure

```text
src/App.tsx                  Screens and control interactions
src/components/Controls.tsx  Accessible dialogs, toggles, and sliders
src/lib/types.ts             Platform-independent light and adapter contracts
src/lib/demo.ts              Isolated, persistent demo provider
src/lib/home-assistant.ts    Home Assistant WebSocket provider
src/lib/local-bridge.ts      Local light bridge provider
server/                     WiZ/Tuya control, encrypted key storage, and pairing
src/lib/storage.ts           Non-secret preferences
src/styles.css               Responsive layouts and room illustration
public/                      Installable web manifest, icons, offline shell
capacitor.config.ts          Shared iPhone packaging configuration
ios/                         Native iOS app project and resources
src/lib/native-bridge.ts     Native HTTP transport and saved bridge address
src/lib/widgets.ts           Native widget setup and inventory synchronization
ios/App/LumaWidgets/         Interactive WidgetKit extension
ios/WidgetSupport/           Shared native storage, bridge client, and Swift tests
tests/home-assistant.test.ts Protocol, capability, error, and demo tests
```

The adapter contract separates device control from the UI. A native Google Home provider can be added later without replacing the screens. A local Node bridge supports WiZ discovery and authorized Tuya bulb control. No direct Fitop API or Google Home integration is claimed.

## Panel visibility checks

A failed home-bridge request is shown as a connection error rather than silently switching to sample bulbs. Non-owner Tailscale users see the sign-in/pairing explanation before device data is requested.

The regression suite renders the actual React panel with simulated bridge responses and checks the imported WiZ card, pending Tuya card/details, light-switch response, account-gated state, and network failure state. Security tests check owner identity matching and reject spoofed identity headers, other users without pairing, and Funnel traffic. The real HTTPS endpoint was also checked using the owner's Tailscale identity with no browser cookie.
