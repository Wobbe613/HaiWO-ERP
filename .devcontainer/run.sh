#!/bin/bash
set -eu
state=$1
: "${CODESPACE_NAME:?Missing Codespace name}"
export PORT=3100 ERP_DATA_DIR="$state/data" HAIWO_KEY_FILE="$state/shop.key"
# Only switch at cold start under the exclusive supervisor lock.
if [[ -d "$state/pending" ]]; then
  [[ -s "$HAIWO_KEY_FILE" && -s "$state/pending/erp.db" && -s "$state/pending/local-inventory.db" ]] || exit 1
  if [[ -d "$ERP_DATA_DIR" ]]; then
    previous=$(mktemp -d "$state/before-import.XXXXXX")
    cp "$HAIWO_KEY_FILE" "$previous/shop.key"
    mv "$ERP_DATA_DIR" "$previous/data"
    echo "原数据备份：$previous"
  fi
  mv "$state/pending" "$ERP_DATA_DIR"
fi
mkdir -p "$ERP_DATA_DIR"
if [[ ! -e $HAIWO_KEY_FILE ]]; then
  [[ -z $(ls -A "$ERP_DATA_DIR") ]] || { echo 'Restore missing shop.key'; exit 1; }
  node -e "require('fs').writeFileSync(process.env.HAIWO_KEY_FILE,require('crypto').randomBytes(32),{flag:'wx',mode:0o600})"
fi
pid=
stop() {
  if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; pid=; fi
}
trap stop EXIT
start() {
  node "$state/$1/server/src/index.js" &
  pid=$!
  for i in {1..90}; do
    kill -0 "$pid" 2>/dev/null || return 1
    if curl -fsS --max-time 2 http://127.0.0.1:3100/api/health >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
build() (
  set -eo pipefail
  stage=$(mktemp -d "$state/build.XXXXXX")
  trap 'rm -rf "$stage"' EXIT
  git archive "$1" | tar -x -C "$stage"
  for part in server web; do
    npm --prefix "$stage/$part" ci --replace-registry-host=always --registry=https://registry.npmjs.org --no-audit --no-fund
  done
  npm --prefix "$stage/web" run build
  mv "$stage" "$state/$1"
)
current=$(cat "$state/active" 2>/dev/null || true)
while true; do
  if [[ -n $current ]] && { [[ -z $pid ]] || ! kill -0 "$pid" 2>/dev/null; }; then
    start "$current" || stop
  fi
  if git fetch --quiet origin refs/heads/main; then
    rev=$(git rev-parse FETCH_HEAD)
  else
    rev=${current:-$(git rev-parse HEAD)}
  fi
  if [[ $rev != "$current" ]]; then
    if [[ ! -d $state/$rev ]]; then
      set +e
      build "$rev"
      result=$?
      set -e
      if (( result )); then sleep 60; continue; fi
    fi
    stop
    if start "$rev"; then
      echo "$rev" >"$state/active.tmp"
      mv "$state/active.tmp" "$state/active"
      echo "Ready: $rev"
      if [[ $current =~ ^[0-9a-f]{40}$ ]]; then rm -rf "$state/$current"; fi
      current=$rev
    else
      stop
      if [[ -n $current ]]; then start "$current" || stop; fi
    fi
  fi
  sleep 30
done
