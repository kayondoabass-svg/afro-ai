import { deflateRawSync } from "node:zlib";

export const KEYO_UPLOAD_FILENAME = "keyo-studio-github-upload.zip";
export const KEYO_SPACE_UPLOAD_FILENAME = "keyo-studio-huggingface-upload.zip";
export const KEYO_GIT_EXTRAS: Record<string, string> = {
  ".gitignore": "node_modules/\nnative/generated/\ndist/\nmodels/\nweights/\n*.safetensors\n*.gguf\n!test/fixtures/**/*.gguf\n*.bin\n*.tgz\n*.tar.gz\n.env*\n**/api-token\n",
  ".github/workflows/tests.yml": `name: Runner checks
on: [push, pull_request]
permissions:
  contents: read
jobs:
  checks:
    strategy:
      matrix:
        node: [22, 24]
        os: [ubuntu-latest, windows-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - name: Run portable JS tests
        run: npm test
      - name: Build native CPU kernel (AVX2+FMA / ARM NEON / Windows MSVC)
        run: npm run build:native
      - name: Run full test suite with native SIMD parity
        run: npm test
`,
  ".github/workflows/desktop-release.yml": `name: Desktop release packages
on:
  workflow_dispatch:
    inputs:
      release_tag:
        description: "Optional existing GitHub Release tag to attach desktop files. Existing files are never replaced."
        required: false
        default: ""
  release:
    types: [published]
permissions:
  contents: read
jobs:
  build-desktop:
    strategy:
      fail-fast: false
      matrix:
        include:
          # An older Linux image keeps the native engine usable on older distributions.
          - id: linux-x64
            os: ubuntu-22.04
            pack_cmd: npm run pack:linux -- ./dist-desktop
            native_env: ""
          - id: win32-x64
            os: windows-latest
            pack_cmd: npm run pack:windows -- ./dist-desktop
            native_env: ""
          - id: darwin-arm64
            os: macos-latest
            pack_cmd: npm run pack:macos -- ./dist-desktop arm64
            native_env: ""
          - id: darwin-x64
            os: macos-latest
            pack_cmd: npm run pack:macos -- ./dist-desktop x64
            native_env: "KEYO_MACOS_ARCH=x86_64 KEYO_BUNDLE_NATIVE=1"
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Install Electron runtime
        run: npm install --no-audit --no-fund
      - name: Build native C++ CPU kernel
        shell: bash
        run: \${{ matrix.native_env }} npm run build:native
      - name: Run native SIMD & desktop controller tests
        if: matrix.id != 'darwin-x64'
        run: npm test
      - name: Ensure NSIS is available
        if: runner.os == 'Windows'
        shell: pwsh
        run: if (-not (Test-Path "\${env:ProgramFiles(x86)}\\NSIS\\makensis.exe")) { choco install nsis -y --no-progress }
      - name: Package desktop archive and installer
        shell: bash
        env:
          KEYO_REQUIRE_INSTALLER: "1"
          # Empty until the owner adds certificates; builds then stay unsigned.
          WINDOWS_CERT_PFX_BASE64: \${{ runner.os == 'Windows' && secrets.WINDOWS_CERT_PFX_BASE64 || '' }}
          WINDOWS_CERT_PASSWORD: \${{ runner.os == 'Windows' && secrets.WINDOWS_CERT_PASSWORD || '' }}
          APPLE_CERT_P12_BASE64: \${{ runner.os == 'macOS' && secrets.APPLE_CERT_P12_BASE64 || '' }}
          APPLE_CERT_PASSWORD: \${{ runner.os == 'macOS' && secrets.APPLE_CERT_PASSWORD || '' }}
          APPLE_SIGNING_IDENTITY: \${{ runner.os == 'macOS' && secrets.APPLE_SIGNING_IDENTITY || '' }}
          APPLE_ID: \${{ runner.os == 'macOS' && secrets.APPLE_ID || '' }}
          APPLE_TEAM_ID: \${{ runner.os == 'macOS' && secrets.APPLE_TEAM_ID || '' }}
          APPLE_APP_PASSWORD: \${{ runner.os == 'macOS' && secrets.APPLE_APP_PASSWORD || '' }}
        run: \${{ matrix.native_env }} \${{ matrix.pack_cmd }}
      - name: Install, open and load a model (Windows)
        if: runner.os == 'Windows'
        shell: pwsh
        run: |
          node test/smoke-model.mjs "\$env:RUNNER_TEMP\\fixture"
          \$setup = Get-ChildItem dist-desktop\\*-setup.exe
          Start-Process \$setup.FullName -ArgumentList '/S' -Wait
          \$dir = "\$env:LOCALAPPDATA\\Programs\\KEYO Studio"
          \$app = Start-Process "\$dir\\KEYO Studio.exe" -ArgumentList "--keyo-smoke-test=\$env:RUNNER_TEMP\\fixture","--keyo-smoke-out=\$env:RUNNER_TEMP\\smoke.json" -PassThru
          if (-not \$app.WaitForExit(240000)) { \$app.Kill(); throw 'The installed app did not finish.' }
          Get-Content "\$env:RUNNER_TEMP\\smoke.json"
          if (\$app.ExitCode -ne 0) { throw 'Smoke test failed.' }
          Start-Process "\$dir\\Uninstall KEYO Studio.exe" -ArgumentList '/S',"_?=\$dir" -Wait
          if (Test-Path "\$dir\\resources") { throw 'Uninstall left the application behind.' }
      - name: Mount, open and load a model (macOS)
        if: runner.os == 'macOS'
        run: |
          node test/smoke-model.mjs "\$RUNNER_TEMP/fixture"
          hdiutil attach dist-desktop/*.dmg -nobrowse -mountpoint "\$RUNNER_TEMP/volume"
          ditto "\$RUNNER_TEMP/volume/KEYO Studio.app" "\$RUNNER_TEMP/KEYO Studio.app"
          hdiutil detach "\$RUNNER_TEMP/volume"
          "\$RUNNER_TEMP/KEYO Studio.app/Contents/MacOS/Electron" "--keyo-smoke-test=\$RUNNER_TEMP/fixture" "--keyo-smoke-out=\$RUNNER_TEMP/smoke.json"
          cat "\$RUNNER_TEMP/smoke.json"
        timeout-minutes: 5
      - name: Open the AppImage and load a model (Linux)
        if: runner.os == 'Linux'
        run: |
          sudo apt-get update -qq && sudo apt-get install -y -qq xvfb libfuse2
          node test/smoke-model.mjs "\$RUNNER_TEMP/fixture"
          xvfb-run -a dist-desktop/*.AppImage "--keyo-smoke-test=\$RUNNER_TEMP/fixture" "--keyo-smoke-out=\$RUNNER_TEMP/smoke.json"
          cat "\$RUNNER_TEMP/smoke.json"
        timeout-minutes: 5
      - name: Require the native engine in the tested package
        shell: bash
        run: node -e "const r=require(process.argv[1]); if(!r.passed||r.kernel!=='native') process.exit(1)" "\$RUNNER_TEMP/smoke.json"
      - name: Upload platform desktop artifact
        uses: actions/upload-artifact@v4
        with:
          name: desktop-\${{ matrix.id }}
          path: |
            dist-desktop/KEYO-Studio-*.zip
            dist-desktop/KEYO-Studio-*.tar.gz
            dist-desktop/KEYO-Studio-*-setup.exe
            dist-desktop/KEYO-Studio-*.dmg
            dist-desktop/KEYO-Studio-*.AppImage
            dist-desktop/*release.json
  publish-desktop:
    needs: build-desktop
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          path: desktop-artifacts
          merge-multiple: true
      - name: Generate desktop SHA256SUMS
        run: |
          VERSION=\$(node -p "require('./package.json').version")
          cd desktop-artifacts
          sha256sum KEYO-Studio-*.{zip,tar.gz,exe,dmg,AppImage} > "KEYO-Studio-\${VERSION}-desktop-SHA256SUMS.txt"
          cat "KEYO-Studio-\${VERSION}-desktop-SHA256SUMS.txt"
      - name: Upload combined desktop bundle artifact
        uses: actions/upload-artifact@v4
        with:
          name: keyo-studio-desktop-release
          path: desktop-artifacts/
      - name: Attach desktop files to GitHub Release
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          TAG: \${{ inputs.release_tag || github.event.release.tag_name }}
        run: |
          if [ -z "\$TAG" ]; then
            echo "No release tag supplied; artifacts uploaded to the workflow run only."
            exit 0
          fi
          gh release upload "\$TAG" desktop-artifacts/KEYO-Studio-*
`,
};

// Small deterministic source ZIP. No filesystem traversal or executable hooks.
export function sourceZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  if (files.length > 1000) throw new Error("Too many source files.");
  const local: Buffer[] = [], central: Buffer[] = [];
  const seen = new Set<string>();
  let offset = 0, total = 0;
  for (const file of files) {
    if (!file.name || file.name.startsWith("/") || file.name.includes("\\") ||
      file.name.split("/").some(segment => !segment || segment === ".." || segment === "." || segment === ".git") ||
      seen.has(file.name)) throw new Error("Unsafe or duplicate ZIP path.");
    seen.add(file.name);
    total += file.data.length;
    if (total > 4 * 1024 * 1024) throw new Error("Source ZIP size limit exceeded.");
    const name = Buffer.from(file.name), packed = deflateRawSync(file.data);
    if (name.length > 65535) throw new Error("ZIP filename too long.");
    let crc = 0xffffffff;
    for (const byte of file.data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const date = (46 << 9) | (1 << 5) | 1; // 2026-01-01, reproducible archive timestamp.
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(date, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(file.data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE((3 << 8) | 20, 4); entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(date, 14); entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(((["bin/keyo.mjs","bin/validate.mjs","mobile/android/gradlew"].includes(file.name) ? 0o100755 : 0o100644) << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
