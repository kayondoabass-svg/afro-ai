# Run KEYO on a server (headless)

For a Linux server without a desktop. KEYO serves one model at a time on your
CPU. This is an alpha: try it on a test server first.

**Size:** the starter model (Qwen2.5 0.5B) is about 1 GB on disk. Use at least
2 GB of RAM; 4 GB is more comfortable. CPU replies can be slow.

## Install with one command

```sh
curl -fsSL https://raw.githubusercontent.com/kayondoabass-svg/keyo-studio/main/deploy/install.sh \
  | sudo bash -s -- --accept-license apache-2.0
```

This downloads the current public `main` source over HTTPS and prints the pinned
commit SHA. For a higher-assurance install, download and inspect the script and
source archive first. The script installs a private Node.js (checksum verified),
KEYO, the starter model and a `keyo` systemd service that runs without root. Run
it again to update the app. It refuses to replace an unrelated `keyo` command or
systemd service. To remove: `sudo systemctl disable --now keyo`, then delete
`/etc/systemd/system/keyo.service`, `/usr/local/bin/keyo`, `/opt/keyo-studio`,
`/var/lib/keyo-studio` and `/etc/keyo-studio.env`.

## Or use Docker Compose

From the KEYO source folder:

```sh
export KEYO_API_TOKEN="$(openssl rand -hex 32)"
export KEYO_ACCEPT_LICENSE=apache-2.0
docker compose -f deploy/compose.yaml up -d --build
```

Save the token; you need it for every request.

## Call it

```sh
curl http://127.0.0.1:4317/v1/chat/completions \
  -H "Authorization: Bearer $KEYO_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Say hello"}],"max_tokens":32}'
```

OpenAI-style clients: base URL `http://127.0.0.1:4317/v1`, API key = your token.

Ollama-style routes: `/api/chat`, `/api/generate`, `/api/tags`, `/api/show`
and `/api/version`, served by KEYO's own engine. They still need the
`Authorization: Bearer` header, so clients that cannot send one will not work.
This is a small subset: no model pull, create or delete over HTTP, no
`format`, no images.

## Remote access

The server stays private by default. Do not publish port 4317 on the internet:
it has no encryption. Use an SSH tunnel:

```sh
ssh -L 4317:127.0.0.1:4317 you@your-server
```

Or put a TLS proxy such as Caddy in front and tell KEYO the name it is reached by
with `--allow-host ai.example.com` (Docker: `KEYO_ALLOWED_HOSTS`).

## Context presets

`--context 512` (default), `1024` or `2048`. A larger context holds longer
conversations and needs more memory and time. KEYO refuses to start a larger
preset when free memory is too low, and never exceeds what the model supports.
Replies stay limited to 128 tokens per request.

## Keyofile forks

A Keyofile gives a model its own instructions and defaults without copying it.
See `deploy/Keyofile.example`.

```sh
keyo create helper -f Keyofile
keyo serve helper
keyo forks
```

Instructions: `FROM` (a catalogue model ID or model path), `SYSTEM` (one line or
a `"""` block) and `PARAMETER` (`temperature`, `top_k`, `top_p`,
`repeat_penalty`, `seed`, `max_tokens`, `context`, `stop`).

To run a fork as the installed service, edit the `ExecStart` line in
`/etc/systemd/system/keyo.service`, then
`sudo systemctl daemon-reload && sudo systemctl restart keyo`.
