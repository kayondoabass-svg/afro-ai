#!/usr/bin/env bash
# KEYO Studio headless installer for a Linux x64 or arm64 server with systemd.
#   curl -fsSL https://raw.githubusercontent.com/kayondoabass-svg/keyo-studio/main/deploy/install.sh | sudo bash -s -- --accept-license apache-2.0
#   sudo bash install.sh --accept-license apache-2.0 [--context 512|1024|2048] [--source DIR]
set -euo pipefail

REPO=kayondoabass-svg/keyo-studio
NODE_VERSION=v22.12.0
PREFIX=/opt/keyo-studio
DATA=/var/lib/keyo-studio
ENV_FILE=/etc/keyo-studio.env
MODEL=qwen25-05b-instruct
CONTEXT=512
LICENSE_ACCEPTED=""
SOURCE=""

die() { echo "keyo install: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || die "missing value for $1"
  case "$1" in
    --accept-license) LICENSE_ACCEPTED="$2" ;;
    --context) CONTEXT="$2" ;;
    --source) SOURCE="$2" ;;
    *) die "unknown option $1" ;;
  esac
  shift 2
done
[ "$(id -u)" = 0 ] || die "run with sudo"
[ "$LICENSE_ACCEPTED" = apache-2.0 ] || die "read the model licence, then add --accept-license apache-2.0 (about 1 GB download)"
case "$CONTEXT" in 512|1024|2048) ;; *) die "--context must be 512, 1024 or 2048" ;; esac
command -v systemctl >/dev/null || die "systemd is required; use Docker Compose instead"
for tool in curl tar sha256sum; do command -v "$tool" >/dev/null || die "$tool is required"; done
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "unsupported processor" ;; esac
if ! command -v g++ >/dev/null && command -v apt-get >/dev/null; then
  apt-get update -qq && apt-get install -y -qq g++ xz-utils
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$PREFIX"

# A private, checksum-verified Node.js. The system Node.js is left alone.
if [ ! -x "$PREFIX/node/bin/node" ]; then
  NAME="node-$NODE_VERSION-linux-$ARCH"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$NAME.tar.gz" -o "$WORK/$NAME.tar.gz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$WORK/SHASUMS256.txt"
  (cd "$WORK" && grep "  $NAME.tar.gz$" SHASUMS256.txt | sha256sum -c -)
  mkdir -p "$PREFIX/node"
  tar -xzf "$WORK/$NAME.tar.gz" -C "$PREFIX/node" --strip-components=1
fi
NODE="$PREFIX/node/bin/node"

if [ -z "$SOURCE" ]; then
  # Install the reviewed public main source: the last tagged desktop alpha may
  # predate the VPS feature. Pin the archive to a GitHub commit SHA for this run.
  COMMIT="$(curl -fsSL "https://api.github.com/repos/$REPO/commits/main" | "$NODE" -p 'JSON.parse(require("fs").readFileSync(0)).sha')"
  [[ "$COMMIT" =~ ^[a-f0-9]{40}$ ]] || die "could not verify the public main commit"
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$COMMIT" -o "$WORK/keyo-main.tar.gz"
  mkdir "$WORK/src" && tar -xzf "$WORK/keyo-main.tar.gz" -C "$WORK/src" --strip-components=1
  echo "Installing KEYO source from public commit $COMMIT."
  SOURCE="$WORK/src"
fi
[ -f "$SOURCE/src/keyofile.mjs" ] || die "this release has no server support; choose a newer KEYO_VERSION"

if [ -e /usr/local/bin/keyo ] && ! grep -q "Runs KEYO as the service account" /usr/local/bin/keyo; then
  die "/usr/local/bin/keyo already exists and is not managed by this installer; move it aside first."
fi
if [ -e /etc/systemd/system/keyo.service ] && ! grep -q "Description=KEYO Studio local model server" /etc/systemd/system/keyo.service; then
  die "keyo.service already exists and is not managed by this installer; move it aside first."
fi
rm -rf "$PREFIX/app"
mkdir -p "$PREFIX/app/native"
cp -R "$SOURCE/bin" "$SOURCE/src" "$SOURCE/package.json" "$PREFIX/app/"
cp "$SOURCE/native/build.mjs" "$SOURCE/native/kernels.cc" "$PREFIX/app/native/"
KERNEL=javascript
if command -v g++ >/dev/null; then
  if (cd "$PREFIX/app" && "$NODE" native/build.mjs); then
    KERNEL=native
  else
    echo "Native kernel build failed; the JavaScript engine will be used."
  fi
else
  echo "No g++ found; the slower JavaScript engine will be used."
fi
chmod -R a+rX,go-w "$PREFIX"

id keyo >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin keyo
install -d -o keyo -g keyo -m 700 "$DATA"
if [ ! -f "$ENV_FILE" ]; then
  (umask 077; echo "KEYO_API_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > "$ENV_FILE")
fi

cat > /usr/local/bin/keyo <<EOF
#!/bin/sh
# Runs KEYO as the service account so models and forks are shared with the service.
exec runuser -u keyo -- env HOME=$DATA $NODE $PREFIX/app/bin/keyo.mjs "\$@"
EOF
chmod 755 /usr/local/bin/keyo

/usr/local/bin/keyo models >/dev/null
if [ ! -d "$DATA/.keyo-studio/models/$MODEL" ]; then
  /usr/local/bin/keyo download "$MODEL" --accept-license apache-2.0
fi

cat > /etc/systemd/system/keyo.service <<EOF
[Unit]
Description=KEYO Studio local model server
After=network.target

[Service]
User=keyo
Group=keyo
Environment=HOME=$DATA
EnvironmentFile=$ENV_FILE
Environment=KEYO_CPU_KERNEL=$KERNEL
ExecStart=$NODE $PREFIX/app/bin/keyo.mjs serve $MODEL --port 4317 --context $CONTEXT
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable keyo >/dev/null 2>&1
systemctl restart keyo

echo "KEYO is starting on http://127.0.0.1:4317 (this server only)."
echo "API token: sudo cat $ENV_FILE    Logs: journalctl -u keyo -f"
