#!/usr/bin/env bash
# A disposable emulator for local UI development or the test suite.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache
jar="$PWD/.cache/cloud-firestore-emulator-v1.19.8.jar"
if [[ ! -f "$jar" ]]; then
  curl -fsSL --retry 3 "https://storage.googleapis.com/firebase-preview-drop/emulator/cloud-firestore-emulator-v1.19.8.jar" -o "$jar.part"
  mv "$jar.part" "$jar"
fi
echo "9d43599ed6151199e8d604dc87fac51218e49e5f3a48519b1ae560bbe5e3382d  $jar" | sha256sum -c -
export GCLOUD_PROJECT=demo-pharmarx
export FIRESTORE_EMULATOR_HOST=127.0.0.1:8180
export NO_PROXY=localhost,127.0.0.1
export no_proxy="$NO_PROXY"
if [[ "$1" == dev ]]; then
  export VITE_APP_MODE=showcase PHARMARX_EMULATOR_JAR="$jar"
  export VITE_API_BASE_URL=""
  exec npm run dev
fi

java -jar "$jar" --host 127.0.0.1 --port 8180 --project_id demo-pharmarx --rules firestore.rules >.cache/emulator.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..60}; do
  kill -0 "$pid" || { cat .cache/emulator.log; exit 1; }
  if grep -q 'Dev App Server is now running' .cache/emulator.log && curl -fsS http://127.0.0.1:8180 >/dev/null; then
    node --test --test-timeout=60000 server/tests/emulator.mjs
    exit 0
  fi
  sleep .5
done
cat .cache/emulator.log
exit 1
