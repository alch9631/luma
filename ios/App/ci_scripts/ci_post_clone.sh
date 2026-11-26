#!/bin/sh
set -eu

if [ "${CI_XCODE_CLOUD:-}" != "TRUE" ]; then
  echo "This hook runs on Xcode Cloud. No local dependencies were installed."
  exit 1
fi

LUMA_REPOSITORY_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)"
cd "$LUMA_REPOSITORY_ROOT"

# Install build tools on the cloud Mac, never on the developer's Mac.
export HOMEBREW_NO_AUTO_UPDATE=1
export HOMEBREW_NO_INSTALL_CLEANUP=1
brew install node@22 librsvg
export PATH="$(brew --prefix node@22)/bin:$PATH"

npm ci --no-audit --no-fund
npm test
swift test --package-path ios/WidgetSupport
npm run ios:prepare

# Xcode Cloud now resolves Swift packages, compiles, signs, and archives App.
