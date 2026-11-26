# Luma for iPhone

Luma uses Capacitor 8 to package its React interface. Build **11** restores the iPhone main page and adds visible, copyable saved Tuya keys plus owner-authorized home-server key recovery for direct Wi-Fi setup. The app identifier is `com.almohab.luma`, version `0.1.0`. Build **0.1.0 (11)** uploaded to internal TestFlight on **2026-11-04 at 17:20 UTC**. Xcode confirms **Upload succeeded** and **Uploaded package is processing**. Tester availability and physical iPhone control are not yet verified.

## Direct Wi-Fi source and release status

Build **11** uses cloud-verified source `d57321ac3c96943e9fcee30ee852f7ab74187eae` on `codex/repair-tuya-home`. Its [GitHub workflow](https://github.com/alch9631/luma/actions/runs/41873591631) passed **253 JavaScript/React tests, 39 Python tests, and 23 Swift tests (315 total)**, plus **164 native assertions, eleven independent Tuya TCP scenarios, and WebKit checks at four phone viewport sizes**. The workflow compiled the arm64 iPhone archive and verified its embedded widget. Local signing preserved all compiled web assets. The signed archive, production export, and exact uploaded IPA passed multicast, shared Keychain, profile, signature, source, and build-identity checks.

The repair uses Tuya 3.4/3.5's standard read-only status query (16), with compatibility refresh (18) for both supported bulb layouts. It also supports the legacy 3.3 query variant and honors the complete response deadline. The iPhone main page keeps discovery and authorization in Settings, with a compact link for pending lights. Device information shows saved keys with a native Copy key action, including full readability on small phones.

The home Pi already has the Fitop lamp's authorized key. Its panel is updated, the owner-only key endpoint works through private HTTPS, and its existing security customization and private vault are preserved. A read-only check using Luma's native driver on the Mac verified that saved key and the actual Tuya 3.4 bulb state without changing any light settings. This is not a physical iPhone control test.

To connect the iPhone, open the light's **Device information** in the owner-authorized home panel and choose **Copy key**, then paste it into direct Wi-Fi setup. An iPhone that retains an owner-authorized home-server connection can instead choose **Use saved home-server key**. The iPhone verifies the bulb before saving the key in its Keychain. Device IDs and product IDs cannot replace that key. Paired guest clients cannot export keys; home-server export requires the local owner or the approved Tailscale owner.

The archive is `.output/ios/Luma-0.1.0-11-signed.xcarchive`, and the exact uploaded IPA is `.output/ios/Luma-0.1.0-11-uploaded.ipa`. The release receipt is `.output/ios/testflight-upload-build-11.json`; signing verification is `.output/ios/Luma-build-11-distribution-verification.json`. Apple accepted the upload; Processing is the last confirmed state, and tester availability remains unverified.

Build **0.1.0 (10)** uses source `ac3a484e7ea7a74e7f61a3f0623f43f1dcaee546` on `codex/fix-multicast-light-discovery`, with the native app and widget build numbers advanced together to 10. Its local release checks passed **249 JavaScript/React tests, 39 Python tests, and 23 Swift tests (311 total)**. The first unrestricted parallel JavaScript run hit a five-second test timeout; the complete rerun with the repository's CI limit of two workers passed. Xcode 26.3 compiled and signed the arm64 archive. Embedded-widget, provenance, all 13 bundled web assets, deep strict signatures, provisioning profiles, shared Keychain, and multicast checks passed for the signed archive, production export, and exact uploaded IPA. App Store Connect confirms **Processing**. Physical iPhone discovery and control remain unverified.

The build 10 archive is `.output/ios/Luma-0.1.0-10-signed.xcarchive`; the exact uploaded IPA is `.output/ios/Luma-0.1.0-10-uploaded.ipa`. Its verification record is `.output/ios/Luma-build-10-distribution-verification.json`, and its upload receipt is `.output/ios/testflight-upload-build-10.json`.

Build **0.1.0 (9)** uses source `fcc71b58fcef3b395dc28ff649a77bb2bd755dca`. Its [cloud source check](https://github.com/alch9631/luma/actions/runs/41427538200) passed **242 JavaScript/React tests, 39 Python tests, and 23 Swift tests (304 total)**, arm64 archiving, and embedded-widget verification. After the user reported Apple's Multicast Networking approval on 2026-11-03, Xcode refreshed Luma's profile and archived it with signing enabled. The development-signed archive, production export, and exact package accepted by Apple all passed deep strict signature checks, matching identity/build checks, shared Keychain checks for both targets, and multicast checks against the app's signature and provisioning profile. Physical iPhone discovery and control remain unverified.

The signed archive is `.output/ios/Luma-0.1.0-9-signed.xcarchive`; the exact uploaded IPA is `.output/ios/Luma-0.1.0-9-uploaded.ipa`. Its verification record is `.output/ios/Luma-build-9-distribution-verification.json`, and the upload receipt is `.output/ios/testflight-upload-build-9.json`. Xcode reports **Upload succeeded** and **Uploaded package is processing**. Safari also confirms build 9 is **Processing** in App Store Connect.

Build **0.1.0 (8)** compiled successfully with the installed **Xcode 26.3** on **2026-11-02**. Its source is `4b5eb03f38c3863f34136b8867bfcb2e9091265a`; the matching unsigned archive is `.output/ios/Luma-0.1.0-8-4b5eb03.xcarchive`. Embedded-widget, matching-build, bundled-interface, and privacy checks passed. The [cloud check](https://github.com/alch9631/luma/actions/runs/41423997031) passed **232 JavaScript/React tests, 39 Python tests, and 23 Swift tests** and compiled the arm64 archive. Seven independent simulated Tuya TCP sessions also passed during implementation.

**Build 8 was uploaded and then expired.** Xcode's command-line export accepted the unsigned archive and uploaded it at **2026-11-02 09:54:35 UTC**, but omitted both targets' shared Keychain entitlements and the app's Multicast Networking entitlement. A successful upload therefore did not prove the app was usable. Post-upload signature checks caught the missing capabilities; the user approved expiration, and App Store Connect confirmed **Expired** with no installs recorded. Build 7 remains **Testing**. The uploaded IPA is preserved at `.output/ios/Luma-0.1.0-8-uploaded.ipa` for regression checks.

**Apple's approved capability is included in build 9.** The request was submitted on 2026-11-02 and reported approved on 2026-11-03. Always archive with proper signatures and provisioning profiles; do not export an unsigned archive directly to upload. `npm run ios:signing:check -- /path/to/signed.xcarchive` checks the required capabilities against both targets' profiles. `npm run ios:upload -- /path/to/signed.xcarchive` validates that archive, exports a production IPA to disk, validates its signatures/capabilities, and only then submits it to internal TestFlight. Use `--check-only` to validate without exporting or uploading. The TestFlight workflow uses this guarded path and archives with signing enabled before calling it.

Join the same Wi-Fi as your lamps, open Luma, and allow Local Network access. The app scans automatically, refreshes lamp state while visible, pauses polling when hidden, and scans again when resumed. Power, dimming, white temperature, colors, scenes, and widget power commands use native networking. Failed commands are never replayed automatically. A saved WiZ MAC is checked before control; Tuya uses its verified device key. Discovered candidates never become controllable based on announcement state.

WiZ requires local communication to be enabled. Tuya/Fitop requires a valid device key entered once on the phone; the key stays in native Keychain storage. Routine inventory/plugin responses, browser storage, and widget timelines exclude it. Starting with build 11, opening Device information explicitly retrieves the saved key for display and copying. If the bulb is already authorized on the home server, the iPhone can use that saved key through its existing owner-authorized connection and verify it locally before saving it in Keychain. An unapproved device with no saved server key has no key to reveal; Wi-Fi discovery provides only its identifiers and network details. Cloud QR authorization and Google command routes remain features of the optional browser/home-server mode. They are not shown in the direct iPhone setup. Manufacturer Wi-Fi provisioning, Matter commissioning, and arbitrary bulb protocols are outside the native implementation.

Apple requires the restricted `com.apple.developer.networking.multicast` entitlement for UDP broadcast discovery on physical iPhones. It is enabled for `com.almohab.luma` and verified in build 9's development and distribution profiles. Future profiles must preserve it. See Apple's [managed capability provisioning guidance](https://developer.apple.com/help/account/reference/provisioning-with-managed-capabilities). WiZ also uses bounded unicast discovery, and widgets only contact already saved lamps, so the widget target does not request multicast access.

Native driver tests live in `ios/WidgetSupport/Tests/LumaWidgetSupportTests/DirectLightsTests.swift`. They verify independent TinyTuya 1.20.0 packet fixtures for versions 3.1–3.5, integrity failures, bulb mappings, identity checks, credential isolation, reconnect behavior, and direct widget commands. `npm run test:native` runs the same checks on Macs with only Command Line Tools. Full iOS compilation requires Xcode 26+, and hardware discovery/control still needs a correctly signed build on an iPhone.

Build 3, from GitHub main commit `2f70b04a37b2de7bc73e9951a00704c3510c2f3b`, corrected the older local source and was uploaded on 2026-10-31 at 03:01:16 UTC. Builds 1 and 2 were uploaded from that older checkout and are superseded.

Build **5** adds interactive Home Screen widgets. Its final [cloud compilation](https://github.com/alch9631/luma/actions/runs/41320814101) passed, including a check that the WidgetKit extension is embedded in the iPhone archive. Xcode Organizer confirmed **App 0.1.0 (5) uploaded**, and its distribution log records **Upload succeeded for archive App**. The uploaded package contains the widget extension; both production signatures, provisioning profiles, and shared Keychain entitlements passed verification. Physical iPhone widget testing is pending. Build 4 changed cloud compilation and release setup; it contains no widgets.

## Home Screen widgets

Widgets require **iOS 17 or later**, even though the main app still supports iOS 15+. The small **Luma Light** widget controls one light; the medium **Luma Lights** widget controls two. Build **7** shows only a power symbol, the light's name, and its status. Each entire light tile is one power button; the medium widget places two tiles side by side. Each tap sends an explicit On or Off App Intent, with authentication required before a command runs. Room names remain available to VoiceOver and in widget configuration. Build 6 uses separate circular controls; build 5 uses separate On and Off buttons.

The widgets support iOS's Clear and tinted appearances, with a removable background and accent-aware power symbols. Full color uses a flat dark surface and a muted green symbol for lights last reported on. WidgetKit supplies the system Liquid Glass background when the Home Screen uses Clear appearance. Room labels, bulb icons, button circles, borders, dividers, and decorative gradients are removed in build 7. Connection errors use short visible status labels; VoiceOver retains the full error message.

1. In build 9, open Luma on the same Wi-Fi as the lamps, allow Local Network access, and connect the discovered lights. Older builds require a home server connection.
2. Long-press an empty part of the iPhone Home Screen, choose **Edit → Add Widget** (or the **+** button on older iOS versions), and search for **Luma**.
3. Add **Luma Light** or **Luma Lights**. Long-press the widget and choose **Edit Widget** to select the lights. With no selection, it uses the first available inventory entries.
4. Tap anywhere on a **light tile** to switch it on or off. The app does not need to be open. Direct Wi-Fi widgets need the iPhone and saved lamps on the same network. Optional bridge widgets require a reachable home server; a private HTTPS server also requires Tailscale on the iPhone.

Local bridge lights show their last reported power state; the power button requests the opposite state. Google Home command lights show **On requested** or **Off requested** after a submission acknowledgement; Google does not return reliable physical power state. Their button requests On initially, then the opposite of the last acknowledged request. A failed or timed-out command is marked unconfirmed and leaves the button's next action unchanged; it is never automatically replayed. Widget background refresh timing is controlled by iOS, so a cached state can lag changes made elsewhere.

The app includes setup instructions under **Settings → Home Screen widgets** and introduces them after the first native bridge connection. Demo mode and direct Home Assistant connections do not supply widget lights. An expired pairing session requires reconnecting in Luma. Moving to another home connection or demo mode clears or replaces the shared widget connection.

The app and extension share saved Wi-Fi devices, native device keys, and light display metadata through the device-only Keychain access group `$(AppIdentifierPrefix)com.almohab.luma.widgets`. Optional bridge connections also share the home address and pairing session there. Native code reads keys and HttpOnly cookies. Cookies never cross the JavaScript bridge; build 11 retrieves a device key only for an explicit Device information or saved-key setup request. WidgetKit timeline entries contain display information without credentials. Both targets must be signed for the same team and shared Keychain group. No App Group container is used.

## Source version

The checkout used for builds 1 and 2 was nine commits behind GitHub main (`43c38fd` versus `2f70b04`). Build 3 starts from the fetched GitHub main and retains its current dark interface, green artwork, color controls, and mobile viewport fixes. Native HTTP/pairing integration and the existing local bridge fixes are applied here. The original local checkout and its uncommitted changes were preserved separately.

`ios:prepare` records the source commit, upstream commit, source digest, artwork digest, version, and native build number in bundled `ios-build.json`. It refuses a checkout known to be behind `origin/main`, and `ios:check` verifies the bundled provenance against this checkout. The core layout, slider/color controls, and viewport files match GitHub main.

## Prepare and run

### Cloud builds and physical iPhone testing

#### GitHub-hosted compilation check

`.github/workflows/ios-cloud-check.yml` provides a cloud compilation path that
does not depend on Xcode's desktop workflow assistant. It runs on GitHub's
`macos-26` runner with Node.js 22 and Python 3.12, executes the automated tests,
prepares the Capacitor interface, and compiles the Release archive for an iOS
device. Its token has read-only repository access, and it uses no signing
credentials. Source provenance identifies the environment as `github-actions`.

The test step also runs the shared native widget client's Swift package tests.
After compilation, `scripts/check-ios-archive.mjs` verifies the embedded widget's
identity, arm64 executable, WidgetKit extension point, shared Keychain group,
privacy manifest, and matching app/widget build numbers. A missing extension
fails the cloud build before an artifact is published.

The workflow runs for relevant code pushes to `main` and `codex/**` branches,
cancelling superseded runs. It also supports manual dispatch once it is available
on the repository's default branch. The Actions run retains its unsigned archive
and source identity for seven days, with Xcode diagnostics on an archive failure.

This archive validates compilation; it cannot be installed through TestFlight
until it is signed and distributed. Do not treat a green compilation check as
confirmation that TestFlight distribution is active.

The first [cloud run](https://github.com/alch9631/luma/actions/runs/41259840074)
succeeded on 2026-11-01 for source `486b880bb975d04faaf9d1ebf8e499f34ee8ee28`.
All JavaScript and Python tests, interface preparation, and native archiving
passed. Its downloaded artifact was verified as `com.almohab.luma`, version
0.1.0 (3), targeting `iphoneos` with an arm64 executable. Provenance identifies
the correct commit and GitHub Actions environment, with upstream ancestry verified.

#### Upload a cloud archive with the existing Xcode account

The cloud archive can also be signed and uploaded on this Mac using the Apple
account already signed in to Xcode. Compilation and automated tests still run
on GitHub's Mac; the local Mac only packages, signs, and uploads the result.
This path does not require an App Store Connect API key in GitHub.

Before uploading, verify that the completed cloud run passed, its artifact and
bundled `public/ios-build.json` identify the intended source commit, and the
native app has an unused build number. Extract the archive into `.output/ios/`.

For the direct Wi-Fi version, the app's signature and profile must include Multicast Networking, and both targets' signatures must include the shared Keychain group. The historical build 4–7 signing examples below predate the new network capability and are insufficient by themselves. Run the signing gate and use `npm run ios:upload` with a properly signed archive. Never call an upload-destination export on an unsigned archive: that caused the expired build 8 to lose its capabilities.

Organizer requires a development-signed archive. For build 4, the existing Luma
development certificate and profile from build 3 were validated for the correct
team, app identifier, certificate, and expiration. Both embedded frameworks and
the app were signed locally without compilation. Archive metadata records the
same team and signing identity. Deep signature verification passed, and every
bundled interface asset remained unchanged. The resulting archive is
`.output/ios/Luma-0.1.0-4-signed.xcarchive`.

For build 5 and later, the embedded `LumaWidgets.appex` also needs a valid
signature and provisioning for `com.almohab.luma.widgets`. Verify both targets'
shared Keychain entitlements and sign nested code before the containing app.
The parent app's exact-match provisioning profile cannot provision the extension.
The existing development profile used for build 5 is a valid team wildcard,
which authorizes both bundle IDs and their shared Keychain group. Both
signatures passed deep strict verification, and the bundled web assets and
cloud provenance were preserved. The prepared archive is
`.output/ios/Luma-0.1.0-5-signed.xcarchive`. After Apple account sign-in,
Organizer uploaded it successfully. Its distributed IPA is preserved under
`.output/ios/Luma-0.1.0-5-TestFlight/`. Both app and widget have valid production
signatures, exact-match distribution profiles, and the correct shared Keychain
group. Both have `get-task-allow = false`. Every bundled web asset and the
cloud source provenance remained unchanged.

Open that signed archive in Xcode, then choose **Distribute App → TestFlight
Internal Only → Distribute**. Xcode uses its signed-in Apple account for the
distribution signing and upload. Adding a team to unsigned archive metadata
alone is insufficient; the app must have a valid signature as well.

Keep the Mac unlocked and remote screen sharing connected until Organizer
confirms **Uploaded to Apple**. A keep-awake assertion prevents idle display
sleep but does not prevent a separate direct screen lock. Command-line upload
with the saved Xcode account reported **Failed to Use Accounts** in this
session, so the Organizer route is used. An unsigned cloud archive alone cannot
be installed on the iPhone.

Build **0.1.0 (7)** completed this route on **2026-11-01 at 20:37:02 UTC**.
The [cloud run](https://github.com/alch9631/luma/actions/runs/41347378391)
passed 278 tests, native archiving, and the embedded-widget check. Organizer and
the distribution log confirm upload. Both production signatures, exact-match
profiles, and the shared Keychain group were verified. The receipt is
`.output/ios/testflight-upload-build-7.json`; the signed archive is
`.output/ios/Luma-0.1.0-7-signed.xcarchive` and the uploaded IPA is preserved
under `.output/ios/Luma-0.1.0-7-TestFlight/`.

Build **0.1.0 (6)** completed this route on **2026-11-01 at 20:15:36 UTC**.
The [cloud run](https://github.com/alch9631/luma/actions/runs/41345510706)
passed 278 tests and verified the embedded widget. Organizer's completion sheet,
archive status, and distribution log all confirm upload. Both production
signatures, exact-match profiles, and the shared Keychain group were verified.
The receipt is `.output/ios/testflight-upload-build-6.json`; the signed archive
is `.output/ios/Luma-0.1.0-6-signed.xcarchive` and the uploaded IPA is preserved
under `.output/ios/Luma-0.1.0-6-TestFlight/`.

Build **0.1.0 (5)** completed this route on **2026-11-01 at 19:42:08 UTC**.
The [cloud run](https://github.com/alch9631/luma/actions/runs/41320814101)
passed 276 tests and verified the embedded widget. Organizer's completion sheet,
archive status, and distribution log all confirm upload. The local receipt is
`.output/ios/testflight-upload-build-5.json`.

Build **0.1.0 (4)** completed this route on **2026-11-01 at 03:30:17 UTC**.
The [cloud run](https://github.com/alch9631/luma/actions/runs/41265586635)
passed 215 JavaScript tests, 39 Python tests, interface preparation, and native
archiving. Xcode's distribution log confirms **Upload succeeded for archive App**.
The local receipt is `.output/ios/testflight-upload-build-4.json`.

#### TestFlight uploads from GitHub

`.github/workflows/ios-testflight.yml` prepares manual beta uploads using Apple's
automatic cloud signing. It checks for credentials before building, runs the
tests, assigns the next build number, compiles on a hosted Mac, and uses
`xcodebuild -exportArchive` to sign and upload an internal TestFlight build.
It does not submit an App Store review or invite testers. Apple must process
the upload, and the build must be available to your internal tester account
before it can be installed on the iPhone.

This workflow is prepared but has not been run with Apple credentials. The
repository currently has no Actions secrets. A suitably authorized App Store
Connect team API key is needed for automatic signing and upload. Apple documents
cloud-signing access for Account Holders and Admins; other access may require
additional permissions. See [Apple's cloud-signing guide](https://developer.apple.com/videos/play/wwdc2021/10204/).

One-time activation:

1. Use the reviewed source branch. The build setup is merged into `main`, and
   GitHub now offers the manual workflow.
2. Create a dedicated team API key in App Store Connect. Download its `.p8` file
   securely; do not paste the key into chat or commit it to Git.
3. After explicit approval to store this key in `alch9631/luma`, configure
   the encrypted Actions secrets `APP_STORE_CONNECT_KEY_ID`,
   `APP_STORE_CONNECT_ISSUER_ID`, and `APP_STORE_CONNECT_PRIVATE_KEY` (the PEM
   contents of the downloaded `.p8` file). The key permits Apple account actions,
   so choose its role and access intentionally and revoke it when no longer needed.
4. In GitHub Actions, select **iOS TestFlight → Run workflow** on the reviewed
   source branch. The default build number adds the workflow run number to the
   tracked native build. If that number was already used by another upload,
   provide a higher unused number using the optional input. Re-running the same
   run keeps its number.
5. Wait for Apple's processing and check the build in TestFlight on the iPhone.

The private API key is exposed only to the credential preflight and upload steps,
written to an owner-readable temporary file for `xcodebuild`, then removed.
Distribution signing is delegated to Apple; this route does not require copying
the Mac's distribution certificate private key into GitHub. Actual signing and
upload still require a successful credentialed run before they are verified.

#### Xcode Cloud and TestFlight delivery

The repository includes a shared `App` scheme and the executable
`ios/App/ci_scripts/ci_post_clone.sh` hook. On an Xcode Cloud Mac, the hook installs
Node.js 22 and librsvg, installs the locked npm dependencies, runs the JavaScript
and Python tests plus the shared widget client's Swift tests, then renders the icons, builds the web interface, syncs
Capacitor, and checks the bundled source identity. Xcode Cloud handles Swift
package resolution, compilation, signing, and archiving afterward. No local
simulator or native compilation is needed for this workflow.

One-time setup (requires the Apple and GitHub accounts that own Luma):

1. Make these files available on the repository branch used for cloud builds.
2. Open `ios/App/App.xcodeproj` in Xcode. Choose **Integrate → Create Workflow**
   (in the Xcode Cloud section) and select the existing **Luma Home Lights** app, scheme **App**, and
   project **ios/App/App.xcodeproj**. Authorize access to **alch9631/luma**.
3. Create a workflow named **Luma iPhone Beta**, using a supported stable Xcode
   26.3+ environment. Add an **Archive** action for **Any iOS Device**, Release
   configuration, with **TestFlight Internal Testing** distribution. The shared
   scheme has no native test target; `npm test` already runs in the hook.
4. Add a **TestFlight Internal Testing** post-action for your existing internal
   tester group. Avoid external testing or public App Store release actions.
5. Before the first distribution, go to **App Store Connect → Luma Home Lights →
   Xcode Cloud → Settings → Build Number** and choose a number above both the
   tracked `CURRENT_PROJECT_VERSION` and every previously uploaded build. The
   hook rejects a cloud number at or below the tracked local build number, and
   bundled `ios-build.json` records the cloud build number.
6. Start the first build manually on the reviewed branch. After validation, set
   its start condition to changes on `main`, cancel superseded builds, and build
   only when preparing an iPhone beta to keep cloud usage low.

Cloud checkouts may have shallow history or omit `origin/main`. Their provenance
always records the exact checked-out commit and explicitly marks unavailable
upstream ancestry. Local preparation still requires the normal upstream check,
and complete cloud checkouts still reject known-stale source.

For each beta, open **TestFlight** on the physical iPhone and install the build.
Test pairing, light controls, app relaunch, Wi-Fi/Tailscale access, and connection
recovery. For build 5 and later, add both widget sizes, select local and Google
lights, and test explicit On/Off commands with Luma closed. Check an unreachable
server and expired pairing as well as normal Wi-Fi and Tailscale access.

Cloud setup is only complete once App Store Connect shows a successful build
and TestFlight makes it available. Committed scripts alone do not activate it.
Editing source can remain on this Mac with Xcode closed. Existing home-bridge
operation continues on the home Mac/Pi; cloud CI does not need bulb credentials
or access to the home network.

See Apple's [first workflow setup](https://developer.apple.com/documentation/xcode/configuring-your-first-xcode-cloud-workflow),
[dependency installation](https://developer.apple.com/documentation/xcode/making-dependencies-available-to-xcode-cloud),
and [cloud build numbering](https://developer.apple.com/documentation/xcode/setting-the-next-build-number-for-xcode-cloud-builds/).

Requirements: a Mac, Node.js 22+, full Xcode 26+, and an iPhone or simulator running iOS 15+. Capacitor’s [iOS requirements](https://capacitorjs.com/docs/ios) and [environment setup](https://capacitorjs.com/docs/getting-started/environment-setup) describe the supported toolchain. Dependencies use Swift Package Manager; CocoaPods is unnecessary for this project.

From the repository root:

```sh
npm ci
npm test
npm run ios:prepare
npm run ios:open
```

The project is already generated. `ios:prepare` regenerates the icons from `public/icon.svg`, builds the web interface, syncs it and Capacitor configuration into iOS, and validates the app identity, bundle, permission files, icon, and privacy manifest. Icon generation requires `rsvg-convert` from librsvg, which is installed on the configured Mac. Run `npm run icons:build` to regenerate icons separately. Every PNG size is rendered directly from the SVG with an opaque background; the 1024-pixel iOS icon is never enlarged from an older PNG. Run `ios:prepare` after web changes. Use `ios:check` to repeat configuration checks without rebuilding.

Install Xcode from Apple, launch it to finish installing components, and select **Xcode → Settings → Locations → Command Line Tools**. Confirm `xcodebuild -version` reports Xcode 26 or later. If Xcode is installed outside `/Applications`, prefix build commands with `env DEVELOPER_DIR="/path/to/Xcode.app/Contents/Developer"`. The project is configured for automatic signing with the existing Apple Developer team; choose your own team when building for another account.

Open `ios/App/App.xcodeproj`. In the **App** target, choose your signing team in **Signing & Capabilities**. Select the connected iPhone or an installed simulator and run. For CLI device selection:

```sh
npm run ios:run
```

## Connect your home

Upgrades preserve a saved home-server connection so previously authorized lights remain available. **Connections** also offers **Direct home Wi-Fi** and **Home server**, and remembers an explicit change between them. New installations start with direct Wi-Fi discovery. A Tuya key saved on the bridge stays there; using that bulb directly from the phone requires authorizing it in the iPhone's Keychain once.

The discovery repair after build 9 accepts Tuya announcements received on the discovery sockets even when the bulb sends from an ephemeral source port. The home Fitop was observed sending from port 59727 to port 6667; requiring those ports to match discarded its valid announcements. The native scan also listens for six seconds to cover a full five-second announcement cycle. Subnet, advertised address, framing, checksum/tag, and device metadata validation remain in place. Finding a Tuya device still does not authorize control.

In build 9, connect the iPhone to the lamps' home Wi-Fi and allow Local Network access when Luma opens. Discovery starts automatically. WiZ requires local communication to be enabled; Tuya/Fitop requires a valid local device key entered once in the discovered device's setup. The phone stores the credentials in native Keychain storage and sends lamp commands directly. No home server is needed.

### Legacy bridge connection

The following instructions apply to older iPhone builds and the optional browser/home-server mode.

1. Keep the existing Luma bridge running on your home server. For initial LAN setup, connect the iPhone and server to the same home network.
2. On the home server, open its localhost panel and choose **Connections → Pair iPhone → Generate pairing code**. Copy one of the displayed Wi-Fi or HTTPS Tailscale addresses.
3. In the iPhone app, enter that **Home server address**. Use a private IPv4 address including its port (for example, `http://192.168.1.20:5174`) or the server’s HTTPS `*.ts.net` address. Do not enter `localhost`: on the phone that means the phone itself.
4. Enter the eight-digit code and tap **Connect home server**. The app loads your real inventory after the server accepts pairing. Codes expire after five minutes and can be used once.
5. Approve Local Network access if iOS prompts. For a Tailscale address, enable Tailscale on this iPhone first. If the bridge recognizes its configured owner’s Tailscale identity, the pairing code can remain blank.

The app remembers the server address in its web preferences. The native bridge saves the existing 30-day HttpOnly pairing session in the iPhone’s Keychain, scoped to the exact server address and port. On relaunch it reuses that session until it expires or the server stops accepting it. Existing valid widget sessions for the same address are reused on upgrade. The session stays in native code. Safari uses its own cookie store and may need separate pairing.

The connection form does not ask for a Wi-Fi name or password. Use the HTTPS Tailscale address or private Wi-Fi address shown by your own bridge. For Tailscale access, enable Tailscale on the iPhone with the bridge's approved owner account. If iOS asks for Local Network permission, choose Allow.

Change the server address through **Settings → Manage connection**. The old connection stops before connecting to a new server. A missing or unreachable server stays disconnected; demo mode requires an explicit choice. Polling retries temporary outages without replaying earlier commands.

Owner-only tasks retain their existing restrictions. LAN pairing grants device control; Tuya authorization and Google configuration require the direct home-server panel or the approved Tailscale owner. Google OAuth still starts in the server’s own browser because its callback is server loopback. Home Assistant remains available under **Other ways to connect**, with a session-only token and a trusted HTTPS endpoint.

## Native configuration

- `Info.plist` describes Local Network use and enables `NSAllowsLocalNetworking` for local HTTP. There is no blanket ATS bypass. TLS certificate validation stays enabled. The app declares `ITSAppUsesNonExemptEncryption = NO`.
- Direct Wi-Fi commands use the native `LumaLAN` plugin, system UDP/TCP sockets, and CryptoKit/CommonCrypto for supported Tuya protocols. Device keys stay in native Keychain storage. Optional bridge requests use CapacitorHttp, with redirects disabled and without browser fetch patching, cross-origin cookies, or server CORS changes.
- The native UI uses system fonts, handles safe areas, and does not register the browser service worker. The browser panel retains its existing fonts and offline shell.
- The app has the current green Luma icon, a dark launch screen and appearance, and an app privacy manifest. Capacitor supplies its own SDK manifest. Update privacy declarations if the app’s data use or native dependencies change.

The network permission configuration follows [Apple’s local-network guidance](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy) and [local ATS exception](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking). The app manifest follows [Capacitor’s privacy manifest guidance](https://capacitorjs.com/docs/ios/privacy-manifest).

## Validation status

Build 11 passed the complete GitHub workflow and exact-package signing/capability checks. The deployed Pi panel and owner-only saved-key route are verified. Apple accepted the package on 2026-11-04 at 17:20 UTC. See the current release section above for the hardware-test limits and artifact locations.

Build 10 passed all 311 local automated tests, iOS preparation, Xcode 26.3 archiving, embedded-widget checks, and signing checks for the archive, production export, and exact uploaded IPA. All 13 bundled interface assets match the prepared production build. Apple accepted the package on **2026-11-03 at 14:58:39 UTC**; App Store Connect shows **Processing**. Tester availability and physical iPhone lamp discovery/control remain unverified.

Build 9's cloud source check passed 304 automated tests and native compilation. Local Xcode 26.3 compilation, iOS preparation, embedded-widget checks, signed-archive checks, production-export checks, and verification of the exact uploaded IPA passed. Apple accepted the package on 2026-11-03 at 10:07:44 UTC, and App Store Connect shows **Processing**. Tester availability and physical iPhone lamp discovery/control remain unverified.

Build 7's [cloud run](https://github.com/alch9631/luma/actions/runs/41347378391), from `31805813aa32b25964d47763121c21267d21cfc1`, passed **223 JavaScript/React tests, 39 Python tests, and 16 Swift tests (278 total)**, native arm64 archiving, and the embedded-widget check. Native SwiftUI layout renders were inspected for both widget sizes, a 146-point small layout, long names, Google acknowledgements, setup, unavailable lights, and an unreachable server. The preview is `.output/ios/minimal-widgets-build-7.png`. Organizer and the distribution log confirm upload at **20:37:02 UTC on 2026-11-01**. The submitted app and widget production signatures, exact-match profiles, shared Keychain group, bundled web assets, and source identity passed verification. Apple processing, tester availability, physical iPhone behavior, and system glass rendering on a device remain unverified.

Build 6's [cloud run](https://github.com/alch9631/luma/actions/runs/41345510706), from `bcb038c65e1574f4bee9c0dc13517a7800cca4b2` on current main `40e11ff`, passed **223 JavaScript/React tests, 39 Python tests, and 16 Swift tests (278 total)**. Native arm64 archiving and the embedded-widget gate passed. The additional native tests verify the single power control's local state changes and Google's next action across refreshes and failed requests without inventing physical state. Native SwiftUI layout renders were inspected for both widget sizes, long names, Google acknowledgements, and an unreachable server. Organizer and the distribution log confirm upload at **20:15:36 UTC on 2026-11-01**. The submitted IPA's app and widget production signatures, exact-match profiles, and shared Keychain group passed verification. Every bundled web asset and the cloud provenance remained unchanged. Apple processing, tester availability, physical iPhone behavior, and system glass rendering on a device remain unverified.

The final build 5 [cloud run](https://github.com/alch9631/luma/actions/runs/41320814101), from `8b686560ca6ff1e50d5fb19e72c404935a983e3f`, passed **223 JavaScript/React tests, 39 Python tests, and 14 Swift tests (276 total)**. Native arm64 archiving and the embedded-widget gate passed. The native tests cover explicit On/Off requests, Google acknowledgements without invented state, expired sessions, redirects, malformed replies, changed home connections, and preserving an unconfirmed command after a timeout and read-only refresh. Local app and widget development signatures passed deep strict verification using the existing authorized team wildcard profile. Xcode Organizer uploaded the build at **19:42:08 UTC on 2026-11-01**. The uploaded distribution IPA contains `LumaWidgets.appex`; both production signatures and profiles passed deep strict verification with the shared Keychain group preserved. All bundled interface assets and cloud provenance remained unchanged. Apple processing, tester availability, and physical iPhone widget behavior remain unverified.

Build **0.1.0 (4)** passed **215 JavaScript/React tests and 39 Python tests (254 total)** on GitHub's hosted Mac. Interface preparation, provenance checks, and arm64 iPhone archiving passed there as well. The downloaded archive and bundled source metadata both identify `ad9f0b5618983575869cd60a064bdc7f51cf4e82`, with upstream `159a567` verified. Local development signing passed deep signature verification and preserved every bundled interface asset. Xcode Organizer uploaded the build for internal TestFlight testing on **2026-11-01 at 03:30:17 UTC**; the distribution log confirms **Upload succeeded for archive App**. Apple processing and physical iPhone behavior remain unverified.

Build 3 passed **201 JavaScript/React tests and 39 Python tests (240 total)**, including the UI, viewport, color controls, offline-icon, Tuya runtime, discovery, and native pairing regressions. Its web build and iOS provenance checks passed. Build **0.1.0 (3)** archived successfully, passed deep signature verification, and was uploaded on **2026-10-31 at 03:01:16 UTC**. Xcode Organizer showed **Uploaded to Apple**, and the distribution log confirmed **Upload succeeded for archive App**. Every archived web asset matched the production build; bundled provenance matched GitHub main `2f70b04`. The compiled icon extracted from that archive was visually verified as the current green bulb artwork.

Web build and automated tests cover native address validation, JSON transport, redirect prevention, first-launch setup, pairing failures, inventory loading, native light commands, and outage recovery. The existing web and bridge regression suites also run. These tests simulate the native HTTP boundary; they do not prove iOS networking or physical bulb behavior.

The 2026-10-31 release check passed all 158 JavaScript/React tests and 30 Python tests. Xcode 26.3 successfully built and signed the release archive for version **0.1.0 (1)**. The archive passed Xcode's store validation and a separate deep code-signature verification. Its bundled UI matches the production web build, and its app privacy manifest is included.

Version **0.1.0 (1)** was successfully uploaded through Xcode Organizer on **2026-10-31 at 01:45:52 UTC**. Organizer confirms **Uploaded to Apple**, and its distribution log confirms **Upload succeeded for archive App**. The user-approved App Store Connect record is **Luma Home Lights**, app ID `6829099588`, bundle ID `com.almohab.luma`. The installed app display name remains **Luma**.

Build **0.1.0 (2)** was successfully uploaded on **2026-10-31 at 02:45:34 UTC**, rendering the older checkout's icon directly from its SVG and clarifying the home connection form. All 188 tests, iOS preparation checks, signed archive validation, and deep signature verification passed for that update. Its artwork and interface were still from the stale checkout; build 3 corrects the source version.

[Open the app’s TestFlight page](https://appstoreconnect.apple.com/apps/6829099588/testflight/ios). Build 11 is the latest confirmed upload. It repairs the iPhone main page and saved-key setup; Apple reports **Processing**. Build 9 is **Testing**, and build 8 is expired. Build 7 introduced the minimal widgets, and build 5 first introduced widgets. The corrected interface and green artwork require build 3 or later.

The latest signed archive is `.output/ios/Luma-0.1.0-11-signed.xcarchive`, compiled and checked by GitHub then signed locally. The exact uploaded distribution IPA is `.output/ios/Luma-0.1.0-11-uploaded.ipa`; its verification record is `.output/ios/Luma-build-11-distribution-verification.json`. Prior archives remain here and in `../panel/.output/ios/`. The latest confirmed upload receipt is `.output/ios/testflight-upload.json`; individual build receipts are also preserved. Build 11's guarded command-line upload succeeded with the signed-in Xcode account.

The tracked `ios/TestFlightExportOptions.plist` requests internal TestFlight upload while preserving the prepared build number. It does not submit an App Store review. Native package resolution uses `-packageAuthorizationProvider netrc -scmProvider system` to download the public Capacitor frameworks without requesting private Keychain credentials.

Validate the beta on a physical iPhone:

- Build and install with the intended signing team; verify the icon, launch screen, notch, home indicator, landscape layout, and keyboard.
- Pair over Wi-Fi, terminate and relaunch, and confirm the saved server and session still work.
- Deny then restore Local Network permission and verify the connection message and recovery.
- Verify the private HTTPS route with Tailscale enabled, including away from home and with Tailscale disabled.
- Read the real inventory, then deliberately test a light command and scene. Check server outages, bulb outages, and foregrounding after backgrounding.

The release archive, code signing, and upload to Apple are verified. Physical iPhone behavior remains unverified. No public App Store release has been submitted.
