import { KEYO_PUBLIC_LINKS, KEYO_RELEASE_BUNDLE, KEYO_RELEASE_NOTES } from "../scripts/keyo-release-assets";
import { KEYO_VERSION as KEYO_SOURCE_VERSION, KEYO_DESKTOP_VERSION as KEYO_VERSION } from "../packages/keyo-studio/src/version.mjs";
import { escapeKeyoText, keyoLanguages, keyoText, localizeKeyoMarkup, validKeyoLanguage } from "./keyo-studio-i18n";
import { keyoTrackedHref } from "../shared/keyo-downloads";

// Decimal megabytes of the published v${KEYO_VERSION} desktop installers. Update with each desktop release.
const APP_SIZE = { windows: "116 MB", linux: "116 MB", macArm: "142 MB", macIntel: "150 MB" } as const;

export function keyoStudioPage(requestedLanguage = "en"): string {
  const language = validKeyoLanguage(requestedLanguage) ?? "en";
  const text = (value: string) => escapeKeyoText(keyoText(language, value));
  const asset = (suffix: string) => `${KEYO_PUBLIC_LINKS.github}/releases/download/v${KEYO_VERSION}/KEYO-Studio-${KEYO_VERSION}-${suffix}`;
  const size = (value: string) => `<p class="get-meta"><span>App size:</span> <b>${value}</b>. <span>Starter model: about 1 GB, downloaded separately.</span></p>`;
  const html = `<!doctype html>
<html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#eef0e7">
  <title>KEYO Studio — Local AI, open to inspection</title>
  <meta name="description" content="KEYO Studio is an open-source local LLM/SLM runner with our own JavaScript and native x86_64 AVX2+FMA GGUF CPU engine. No paid API. No telemetry.">
  <link rel="canonical" href="https://afroaigroup.com/keyo-studio">
  <meta property="og:title" content="KEYO Studio — Open-source local LLM/SLM runner">
  <meta property="og:description" content="Ugandan-built by KEYO Technologies. Independent JavaScript and native AVX2+FMA GGUF CPU engine, open-source on GitHub and portable preview on Hugging Face.">
  <meta property="og:url" content="https://afroaigroup.com/keyo-studio">
  <meta property="og:image" content="https://afroaigroup.com/keyo-logo.png">
  <link rel="icon" type="image/png" href="/keyo-logo.png">
  <link rel="apple-touch-icon" href="/keyo-logo.png">
  <style>
    :root {
      color-scheme: light;
      --paper: #eef0e7;
      --paper-bright: #f7f8f2;
      --ink: #202921;
      --muted: #647067;
      --line: #cbd2c6;
      --forest: #243c31;
      --forest-soft: #345444;
      --lime: #d5ed77;
      --orange: #db633d;
      --mono: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --serif: Georgia, "Times New Roman", serif;
    }
    :root[data-theme="dark"] { color-scheme:dark; --paper:#141b17; --paper-bright:#1d2921; --ink:#f0f4e9; --muted:#b7c3b7; --line:#3b4b3e; --forest:#456c55; --forest-soft:#b1d4b9; }
    [data-theme="dark"] .nav-links, [data-theme="dark"] .eyebrow, [data-theme="dark"] .hero-copy, [data-theme="dark"] .alpha-note, [data-theme="dark"] .work-card p, [data-theme="dark"] .model-copy p, [data-theme="dark"] .scope-row p, [data-theme="dark"] .install-side, [data-theme="dark"] .footer-inner, [data-theme="dark"] .mini-label, [data-theme="dark"] .section-kicker, [data-theme="dark"] .requirement small { color:var(--muted); }
    [data-theme="dark"] .ticker { background:var(--paper-bright); }
    [data-theme="dark"] .ticker-inner { color:var(--muted); }
    [data-theme="dark"] .file-tree, [data-theme="dark"] .boundary-note { background:var(--paper-bright); color:var(--muted); }
    [data-theme="dark"] .file-tree .required { color:var(--ink); }
    [data-theme="dark"] .release { color:#202921; }
    [data-theme="dark"] .button.secondary { color:var(--ink); border-color:var(--line); }
    .page-preferences { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:12px; padding-block:12px; }
    .page-preferences label { display:flex; align-items:center; gap:8px; font-size:12px; }
    .page-preferences select { max-width:170px; padding:8px; border:1px solid var(--line); border-radius:5px; background:var(--paper-bright); color:var(--ink); font:inherit; }
    [dir="rtl"] .home-link span { transform:rotate(180deg); }
    [dir="rtl"] pre, [dir="rtl"] code, [dir="rtl"] .file-tree { direction:ltr; text-align:left; }
    [dir="rtl"] .platform-table th, [dir="rtl"] .platform-table td { text-align:right; }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      color: var(--ink);
      background: var(--paper);
      font-family: var(--sans);
      -webkit-font-smoothing: antialiased;
    }
    a { color: inherit; }
    .platform-scroll { overflow-x:auto; }
    .platform-table { width:100%; min-width:560px; border-collapse:collapse; font-size:14px; line-height:1.6; }
    .platform-table th, .platform-table td { text-align:left; vertical-align:top; padding:16px; border-bottom:1px solid var(--line); }
    .platform-table th { background:var(--paper-bright); }
    a:focus-visible, button:focus-visible { outline: 3px solid var(--orange); outline-offset: 4px; }
    .wrap { width: min(1120px, calc(100% - 48px)); margin-inline: auto; min-width:0; }
    .wrap > *, .split > *, .install-layout > *, .model-box > * { min-width:0; }
    .button { max-width:100%; }
    .topbar { border-bottom: 1px solid var(--line); }
    .nav { display:flex; align-items:center; justify-content:space-between; min-height:76px; gap:24px; }
    .brand { display:inline-flex; align-items:center; gap:11px; text-decoration:none; font-weight:800; letter-spacing:-.055em; font-size:19px; }
    .brand-mark { width:34px; height:34px; display:block; }
    .nav-links { display:flex; align-items:center; gap:27px; font-size:13px; color:#46544a; }
    .nav-links a { text-decoration:none; }
    .nav-links a:hover, .text-link:hover { text-decoration:underline; text-underline-offset:4px; }
    .home-link { display:inline-flex; align-items:center; gap:7px; font-size:13px; font-weight:700; text-decoration:none; }
    .home-link span { font-size:18px; line-height:1; }
    .hero { padding:76px 0 82px; display:grid; grid-template-columns:minmax(0, 1.05fr) minmax(350px, .95fr); gap:56px; align-items:center; }
    .eyebrow { display:flex; align-items:center; gap:10px; color:#536259; font:700 11px var(--mono); letter-spacing:.12em; text-transform:uppercase; }
    .eyebrow::before { content:""; width:22px; height:2px; background:var(--orange); }
    h1 { margin:22px 0 20px; max-width:700px; font:400 clamp(52px, 7.1vw, 89px)/.97 var(--serif); letter-spacing:-.065em; }
    h1 em { color:var(--forest-soft); font-weight:400; }
    .hero-copy { max-width:550px; color:#4e5b52; font-size:17px; line-height:1.7; }
    .hero-copy strong { color:var(--ink); font-weight:650; }
    .actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-top:30px; }
    .button { display:inline-flex; min-height:48px; align-items:center; justify-content:center; gap:10px; padding:0 18px; border:1px solid var(--forest); border-radius:5px; background:var(--forest); color:#f4f5ed; font-size:13px; font-weight:750; text-decoration:none; transition:transform .18s ease, opacity .18s ease; }
    .button:hover { transform:translateY(-2px); }
    .button.secondary { background:transparent; color:var(--forest); }
    .button .arrow { font-size:17px; font-weight:400; }
    .alpha-note { margin-top:20px; padding-left:12px; border-left:2px solid var(--orange); color:#5c665d; font-size:12px; line-height:1.6; max-width:470px; }
    .hero-art { position:relative; min-height:390px; padding:24px; background:var(--forest); border-radius:11px 11px 11px 3px; color:#eaf0dc; overflow:hidden; box-shadow:0 22px 45px rgba(36,60,49,.13); }
    .hero-art::before { content:""; position:absolute; width:310px; height:310px; right:-110px; top:-130px; border:1px solid rgba(213,237,119,.28); border-radius:50%; box-shadow:0 0 0 32px rgba(213,237,119,.035),0 0 0 66px rgba(213,237,119,.035); }
    .art-head { position:relative; display:flex; justify-content:space-between; align-items:center; padding-bottom:19px; border-bottom:1px solid rgba(234,240,220,.18); font:11px var(--mono); color:#c1ccb8; }
    .alpha-tag { color:var(--lime); border:1px solid rgba(213,237,119,.5); padding:5px 8px; border-radius:3px; letter-spacing:.08em; text-transform:uppercase; font-size:9px; }
    .diagram { position:relative; min-height:255px; display:flex; align-items:center; justify-content:center; }
    .orbit { position:absolute; width:220px; height:220px; border:1px dashed rgba(213,237,119,.4); border-radius:50%; transform:rotate(-20deg) scaleY(.74); }
    .orbit::after { content:""; position:absolute; inset:22px; border:1px solid rgba(213,237,119,.24); border-radius:50%; }
    .core { position:relative; width:106px; height:106px; display:grid; place-items:center; border:1px solid rgba(213,237,119,.8); background:#2f4c3d; border-radius:50%; color:var(--lime); font:12px var(--mono); text-align:center; line-height:1.6; }
    .node { position:absolute; z-index:1; padding:8px 10px; border:1px solid rgba(234,240,220,.3); border-radius:3px; background:#2b4638; color:#e3e8db; font:10px var(--mono); }
    .node.n1 { top:25px; left:13%; }.node.n2 { top:53px; right:4%; }.node.n3 { bottom:34px; right:14%; }.node.n4 { bottom:24px; left:7%; }
    .art-foot { display:flex; justify-content:space-between; gap:14px; color:#b6c1b4; font:10px var(--mono); letter-spacing:.02em; }
    .art-foot b { color:var(--lime); font-weight:500; }
    .ticker { border-block:1px solid var(--line); background:rgba(247,248,242,.57); }
    .ticker-inner { min-height:60px; display:flex; justify-content:space-between; align-items:center; gap:18px; color:#59665b; font:10px var(--mono); text-transform:uppercase; letter-spacing:.09em; }
    .ticker-inner span { display:flex; align-items:center; gap:9px; }
    .ticker-inner span::before { content:""; width:5px; height:5px; background:var(--orange); border-radius:50%; }
    section { scroll-margin-top:28px; }
    .section { padding:88px 0; border-bottom:1px solid var(--line); }
    .section-head { display:grid; grid-template-columns:.72fr 1.28fr; gap:36px; align-items:start; margin-bottom:38px; }
    .section-kicker { padding-top:9px; color:#718074; font:11px var(--mono); letter-spacing:.1em; text-transform:uppercase; }
    h2 { margin:0; font:400 clamp(34px, 4.4vw, 52px)/1.06 var(--serif); letter-spacing:-.05em; }
    .section-intro { max-width:610px; margin:14px 0 0; color:var(--muted); line-height:1.7; font-size:15px; }
    .split { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
    .work-card { padding:25px; border:1px solid var(--line); background:var(--paper-bright); border-radius:5px; }
    .work-card h3 { margin:0 0 11px; font-size:16px; letter-spacing:-.02em; }
    .work-card p { margin:0; color:#5d685e; font-size:13px; line-height:1.75; }
    .mini-label { display:inline-block; margin-bottom:18px; color:#758176; font:10px var(--mono); letter-spacing:.09em; text-transform:uppercase; }
    .code-card { background:#1f3028; color:#e9eddf; border-radius:6px; overflow:hidden; }
    .code-top { display:flex; justify-content:space-between; align-items:center; padding:13px 17px; border-bottom:1px solid rgba(233,237,223,.15); color:#c1cbbb; font:10px var(--mono); }
    .copy-button { border:1px solid rgba(233,237,223,.3); background:transparent; color:#ecf0e5; padding:7px 10px; border-radius:3px; font:10px var(--mono); cursor:pointer; }
    .copy-button:hover { background:rgba(255,255,255,.08); }
    pre { margin:0; padding:21px 20px 24px; overflow:auto; font:12px/2 var(--mono); tab-size:2; }
    code .prompt { color:var(--lime); }.code-muted { color:#9baa9b; }
    .code-hint { padding:0 20px 18px; color:#9baa9b; font-size:11px; line-height:1.6; }
    .install-layout { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(240px,.8fr); gap:30px; align-items:start; }
    .install-side { padding:20px 0 0 20px; border-left:2px solid var(--orange); color:#58645a; font-size:13px; line-height:1.8; }
    .install-side strong { display:block; margin-bottom:7px; color:var(--ink); }
    .requirements { display:grid; grid-template-columns:repeat(3, 1fr); gap:1px; margin-top:20px; border:1px solid var(--line); background:var(--line); }
    .requirement { padding:17px; background:var(--paper-bright); }
    .requirement small { display:block; color:#778177; font:10px var(--mono); text-transform:uppercase; letter-spacing:.08em; }
    .requirement b { display:block; margin-top:9px; font-size:13px; }
    .model-box { display:grid; grid-template-columns:1fr .75fr; border:1px solid var(--line); background:var(--paper-bright); border-radius:5px; overflow:hidden; }
    .model-copy { padding:28px; }
    .model-copy h3 { margin:0 0 12px; font:400 25px var(--serif); letter-spacing:-.03em; }
    .model-copy p { color:#5d685e; font-size:13px; line-height:1.75; }
    .file-tree { padding:26px; background:#e5e9de; font:12px/2 var(--mono); color:#33463a; }
    .file-tree .tree-heading { margin-bottom:8px; color:#798479; font-size:10px; text-transform:uppercase; letter-spacing:.08em; }
    .file-tree .required { color:#214735; font-weight:700; }
    .file-tree .tree-note { margin-top:12px; color:#778177; font:10px/1.6 var(--sans); }
    .scope-grid { display:grid; grid-template-columns:1fr 1fr; gap:0 44px; border-top:1px solid var(--line); }
    .scope-row { display:grid; grid-template-columns:22px 1fr; gap:12px; padding:19px 0; border-bottom:1px solid var(--line); }
    .scope-icon { color:var(--forest-soft); font:16px var(--mono); }
    .scope-icon.no { color:var(--orange); }
    .scope-row strong { display:block; margin-bottom:5px; font-size:13px; }
    .scope-row p { margin:0; color:#637064; font-size:12px; line-height:1.6; }
    .boundary-note { margin-top:24px; padding:18px 20px; background:#e1e6db; color:#4e5d51; font-size:12px; line-height:1.7; border-radius:4px; }
    .boundary-note strong { color:var(--ink); }
    .release { display:flex; justify-content:space-between; align-items:center; gap:28px; padding:27px; background:var(--lime); border-radius:5px; }
    .release h3 { margin:0 0 7px; font:400 25px var(--serif); letter-spacing:-.03em; }
    .release p { margin:0; color:#4f5c3b; font-size:12px; line-height:1.7; }
    .release .button { flex:none; background:var(--forest); border-color:var(--forest); color:#f4f5ed; }
    .footer { padding:34px 0 42px; }
    .footer-inner { display:flex; justify-content:space-between; align-items:center; gap:18px; color:#6b766c; font-size:11px; }
    .footer-links { display:flex; flex-wrap:wrap; gap:20px; }
    .footer a { text-decoration:none; }.footer a:hover { text-decoration:underline; }
    .get { margin-top:30px; display:grid; gap:22px; justify-items:start; }
    .get-option > .button { min-height:56px; padding:0 26px; font-size:15px; }
    .platform-table .get-buttons { margin-bottom:8px; }
    .get-buttons { display:flex; flex-wrap:wrap; gap:12px; }
    button.button { cursor:pointer; font-family:var(--sans); }
    button.button[hidden] { display:none; }
    .get-meta { margin:9px 0; max-width:470px; font-size:13px; line-height:1.6; color:var(--muted); overflow-wrap:anywhere; }
    .get-meta:empty { display:none; }
    .get[data-show] .get-option { display:none; }
    .get[data-show="windows"] [data-os="windows"], .get[data-show="mac"] [data-os="mac"], .get[data-show="linux"] [data-os="linux"], .get[data-show="mobile"] [data-os="mobile"] { display:block; }
    .developers > summary { padding-block:28px; cursor:pointer; font-weight:750; border-bottom:1px solid var(--line); }
    @media (max-width:760px) {
      .platform-table { min-width:0; display:block; }
      .platform-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
      .platform-table tbody, .platform-table tr, .platform-table th, .platform-table td { display:block; width:100%; }
      .platform-table tr { margin-bottom:14px; border:1px solid var(--line); border-radius:5px; overflow:hidden; }
      .platform-table th, .platform-table td { padding:12px 16px; border-bottom:0; overflow-wrap:anywhere; }
      .wrap { width:min(calc(100% - 36px), 560px); }
      .nav { min-height:66px; }.nav-links { display:none; }
      .hero { grid-template-columns:minmax(0,1fr); padding:54px 0 55px; gap:34px; }
      .button { white-space:normal; text-align:center; overflow-wrap:anywhere; }
      .hero-copy, .alpha-note, .section-intro, .code-hint { overflow-wrap:anywhere; }
      h1 { font-size:clamp(54px, 15vw, 76px); }
      .hero-copy { font-size:15px; }
      .hero-art { min-height:340px; padding:19px; }
      .diagram { min-height:224px; }.orbit { width:190px; height:190px; }
      .ticker-inner { justify-content:flex-start; flex-wrap:wrap; min-height:55px; gap:10px 22px; padding-block:14px; }
      .section { padding:64px 0; }
      .section-head { grid-template-columns:minmax(0,1fr); gap:10px; margin-bottom:27px; }
      .section-kicker { padding:0; }
      .split, .install-layout, .model-box, .scope-grid { grid-template-columns:minmax(0,1fr); }
      .install-layout { gap:22px; }
      .install-side { padding:2px 0 2px 15px; }
      .requirements { grid-template-columns:1fr; }
      .requirement { display:flex; justify-content:space-between; align-items:center; gap:15px; }
      .requirement b { margin:0; text-align:right; }
      .file-tree { padding:20px; }
      .scope-grid { gap:0; }
      .release { align-items:flex-start; flex-direction:column; padding:22px; }
      .footer-inner { align-items:flex-start; flex-direction:column; }
    }
    @media (prefers-reduced-motion: reduce) { html { scroll-behavior:auto; } *, *::before, *::after { transition:none !important; } }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="wrap nav">
      <a class="brand" href="/" aria-label="Afro AI home"><img class="brand-mark" src="/keyo-logo.png" alt="" width="34" height="34"> KEYO Studio</a>
      <nav class="nav-links" aria-label="Main navigation">
        <a href="#platforms">Platforms</a><a href="#install-windows">Windows instructions</a><a href="#how-it-works">How it works</a><a href="#quickstart">Developer quickstart</a><a href="#release">Release</a>
      </nav>
      <a class="home-link" href="/"><span aria-hidden="true">←</span> Afro AI home</a>
    </div>
  </header>
  <div class="wrap page-preferences" role="group" aria-label="Page preferences">
    <label for="page-language">Language
      <select id="page-language" aria-label="Language">
        <option value="auto">${text("Automatic")}</option>
        ${keyoLanguages.map(([code, name]) => `<option value="${code}"${language === code ? " selected" : ""}>${name}</option>`).join("")}
      </select>
    </label>
    <label for="page-theme">Appearance
      <select id="page-theme" aria-label="Appearance">
        <option value="system">${text("System")}</option><option value="light">${text("Light")}</option><option value="dark">${text("Dark")}</option>
      </select>
    </label>
  </div>

  <main>
    <div class="wrap hero">
      <div>
        <div class="eyebrow">An open local AI workshop</div>
        <h1>Run it here.<br><em>See how.</em></h1>
        <p class="hero-copy"><strong>KEYO Studio is a local LLM/SLM runner for developers.</strong> Inspect and own model execution on your machine, powered by our own JavaScript and native AVX2+FMA GGUF CPU engine—not a wrapper around Ollama, llama.cpp, or vLLM.</p>
        <div class="get" id="download">
          <div class="get-option" data-os="windows">
            <a class="button" href="${asset("win32-x64-setup.exe")}">Download for Windows <span class="arrow" aria-hidden="true">↓</span></a>
            ${size(APP_SIZE.windows)}
            <p class="get-meta">Unsigned installer. If “Windows protected your PC” appears, choose More info, then Run anyway.</p>
            <a class="text-link" href="#install-windows">How to install</a> · <a class="text-link" href="${asset("win32-x64.zip")}">Portable version</a>
          </div>
          <div class="get-option" data-os="mac">
            <div class="get-buttons">
              <a class="button" href="${asset("darwin-arm64.dmg")}">Download for Mac — Apple Silicon <span class="arrow" aria-hidden="true">↓</span></a>
              <a class="button secondary" href="${asset("darwin-x64.dmg")}">Download for Mac — Intel <span class="arrow" aria-hidden="true">↓</span></a>
            </div>
            <p class="get-meta">Not sure? Apple menu → About This Mac shows your chip.</p>
            ${size(`${APP_SIZE.macArm} / ${APP_SIZE.macIntel}`)}
            <p class="get-meta">Unsigned. Drag to Applications, open once, then choose Open Anyway in System Settings → Privacy & Security.</p>
            <a class="text-link" href="#install-macos">How to install</a>
          </div>
          <div class="get-option" data-os="linux">
            <a class="button" href="${asset("linux-x64.AppImage")}">Download for Linux <span class="arrow" aria-hidden="true">↓</span></a>
            ${size(APP_SIZE.linux)}
            <p class="get-meta">Unsigned. Allow the file to run as a program, then open it.</p>
            <a class="text-link" href="#install-linux">How to install</a> · <a class="text-link" href="${asset("linux-x64.tar.gz")}">Portable version</a>
          </div>
          <div class="get-option" data-os="mobile">
            <div class="get-buttons">
              <a class="button" href="/keyo-studio/portable/">Open KEYO in your browser <span class="arrow" aria-hidden="true">→</span></a>
              <button class="button secondary" type="button" id="share-page" hidden>Send this page to my computer</button>
            </div>
            <p class="get-meta">Experimental. It needs free storage and may not work on every phone.</p>
            <p class="get-meta" id="share-status" aria-live="polite"></p>
          </div>
          <a class="text-link get-all" href="#platforms">All platforms</a>
        </div>
        <script>
          (function () {
            var ua = navigator.userAgent;
            var touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
            var os = /Android|iPhone|iPad|iPod|CrOS|aarch64|armv/i.test(ua) || touchMac ? "mobile"
              : /Windows/.test(ua) ? "windows" : /Macintosh/.test(ua) ? "mac" : /Linux/.test(ua) ? "linux" : "";
            if (os) document.getElementById("download").setAttribute("data-show", os);
            var share = document.getElementById("share-page");
            var status = document.getElementById("share-status");
            var link = "https://afroaigroup.com/keyo-studio";
            share.hidden = false;
            share.addEventListener("click", function () {
              function show() { status.textContent = link; }
              if (navigator.share) { navigator.share({ title: "KEYO Studio", url: link }).catch(function (error) { if (!error || error.name !== "AbortError") show(); }); }
              else if (navigator.clipboard) { navigator.clipboard.writeText(link).then(function () { status.textContent = ${JSON.stringify(keyoText(language, "Link copied"))}; }).catch(show); }
              else show();
            });
          }());
        </script>
        <p class="alpha-note">Early test version. The installers are unsigned, so your computer will warn you. Download only from this page and keep your security protections on.</p>
        <p class="alpha-note"><strong>Developer alpha ${KEYO_VERSION}.</strong> Ugandan-built by KEYO Technologies.</p>
      </div>
      <div class="hero-art" aria-label="Diagram showing a local model folder connected to a JavaScript CPU engine and localhost API">
        <div class="art-head"><span>KEYO / execution path</span><span class="alpha-tag">local · alpha</span></div>
        <div class="diagram" aria-hidden="true">
          <div class="orbit"></div>
          <span class="node n1">model files</span><span class="node n2">your prompt</span>
          <span class="node n3">localhost API</span><span class="node n4">CPU runtime</span>
          <div class="core">KEYO<br>JS ENGINE</div>
        </div>
        <div class="art-foot"><span>execution stays on your machine</span><b>NO TELEMETRY</b></div>
      </div>
    </div>

    <div class="ticker" aria-label="Product properties">
      <div class="wrap ticker-inner"><span>JavaScript CPU inference</span><span>Local model files</span><span>Versioned localhost API</span><span>No paid API</span><span>No telemetry</span></div>
    </div>

    <section class="section" id="platforms">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">Choose your platform</div><div><h2>Desktop and Android development alpha.</h2><p class="section-intro">KEYO's own local CPU engine. Models download separately. No native iPhone or iPad app is available.</p></div></div>
        <div class="platform-scroll">
          <table class="platform-table" aria-label="Desktop and mobile platform availability">
            <thead><tr><th scope="col">Platform</th><th scope="col">Download and instructions</th><th scope="col">Verification status</th></tr></thead>
            <tbody>
              <tr><th scope="row">Windows x64</th><td><div class="get-buttons"><a class="button" href="${asset("win32-x64-setup.exe")}">Download for Windows <span class="arrow" aria-hidden="true">↓</span></a></div><a href="#install-windows">Windows instructions</a></td><td>Tested in CI: installs, opens, loads a tiny test model and uninstalls. Unsigned.</td></tr>
              <tr><th scope="row">Linux x64 desktop</th><td><div class="get-buttons"><a class="button" href="${asset("linux-x64.AppImage")}">Download for Linux <span class="arrow" aria-hidden="true">↓</span></a></div><a href="#install-linux">Linux instructions</a>. <span>Requires a graphical desktop—not ARM or a headless VPS.</span></td><td>Tested in CI: opens and loads a tiny test model. Built on Ubuntu 22.04 (glibc 2.33 or newer). Unsigned; not every distribution is tested.</td></tr>
              <tr><th scope="row">macOS Apple Silicon / Intel</th><td><div class="get-buttons"><a class="button" href="${asset("darwin-arm64.dmg")}">Download for Mac — Apple Silicon <span class="arrow" aria-hidden="true">↓</span></a><a class="button secondary" href="${asset("darwin-x64.dmg")}">Download for Mac — Intel <span class="arrow" aria-hidden="true">↓</span></a></div><a href="#install-macos">Mac instructions</a></td><td>Tested in CI: opens and loads a tiny test model. Ad-hoc signed; not Developer ID signed or notarized.</td></tr>
              <tr><th scope="row">Android</th><td><div class="get-buttons"><a class="button" href="/keyo-studio/portable/">Open KEYO in your browser <span class="arrow" aria-hidden="true">→</span></a></div></td><td>No Android APK is published for this release. Use the browser app above. Physical-device inference, battery and speed not certified. Models are separate downloads.</td></tr>
              <tr><th scope="row">iOS iPhone / iPad</th><td><div class="get-buttons"><a class="button" href="/keyo-studio/portable/">Open KEYO in your browser <span class="arrow" aria-hidden="true">→</span></a></div><span>No native iOS application yet.</span></td><td>Desktop archives do not run on iOS. Browser runtime requires OPFS, Web Locks and sufficient local storage; Safari inference has not been certified.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="section" id="install-linux">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">Linux / x64 desktop</div><div><h2>Open the AppImage, then load a model.</h2><p class="section-intro"><a href="${asset("linux-x64.AppImage")}">Download the Linux AppImage</a> (${APP_SIZE.linux}). Open Terminal and run these commands as your normal user—not with sudo.</p></div></div>
        <pre style="overflow-x:auto; padding:20px; border:1px solid var(--line); border-radius:5px">cd ~/Downloads
chmod +x KEYO-Studio-${KEYO_VERSION}-linux-x64.AppImage
./KEYO-Studio-${KEYO_VERSION}-linux-x64.AppImage</pre>
        <p class="section-intro">The AppImage needs FUSE. If it does not start, use the <a href="${asset("linux-x64.tar.gz")}">portable tar.gz archive</a>: extract it and run ./keyo-studio.</p>
        <p class="section-intro">On first start choose Download and start, or in Model library select Qwen2.5 0.5B Instruct → Download model → accept the licence and bandwidth confirmation → wait for verification → Load downloaded model → create a conversation. Try “2+2=? Reply with just the number.” The model downloads separately (about 1 GB); afterwards, generation works offline without an account or AI API credits.</p>
        <p class="alpha-note">Missing library or sandbox error? Report the exact message and Linux distribution/version. Do not disable the sandbox or run as root to bypass an error.</p>
      </div>
    </section>

    <section class="section" id="install-macos">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">macOS / Developer preview</div><div><h2>Choose your Mac’s processor.</h2><p class="section-intro">macOS 13 or newer. Apple menu → About This Mac: an Apple M-series chip needs arm64; an Intel processor needs x64.</p></div></div>
        <div class="actions">
          <a class="button secondary" href="${asset("darwin-arm64.dmg")}">Mac Apple Silicon — developer preview</a>
          <a class="button secondary" href="${asset("darwin-x64.dmg")}">Mac Intel — developer preview</a>
        </div>
        <p class="section-intro">Open the .dmg file and drag KEYO Studio to Applications. Open it once; macOS will say it cannot verify the developer. Then open System Settings → Privacy & Security and choose Open Anyway for KEYO Studio.</p>
        <p class="alpha-note"><strong>Not a certified Mac release.</strong> Unsigned, not notarized by Apple, and not yet checked on a physical Mac. Keep Gatekeeper and your other protections on. If it will not open, report the exact message.</p>
      </div>
    </section>

    <section class="section" id="install-windows">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">Windows / First run</div><div><h2>Download, open, then try a model.</h2><p class="section-intro">Unsigned developer alpha for Windows x64; execution on every Windows computer is not yet certified. The installer adds Start menu and desktop shortcuts.</p></div></div>
        <div class="work-grid">
          <article class="work-card"><span class="mini-label">Step 1 / Get the app</span><h3>Download the setup file.</h3><p>Use the Windows download button above. The filename must be KEYO-Studio-${KEYO_VERSION}-win32-x64-setup.exe (about ${APP_SIZE.windows}). Source code and release-files ZIPs are for developers. Wait for the download to finish.</p></article>
          <article class="work-card"><span class="mini-label">Step 2 / Install</span><h3>Open the setup file.</h3><p>If “Windows protected your PC” appears, choose More info, check the file name, then choose Run anyway. Do this only for a file downloaded from this page. No separate Node.js installation is needed.</p></article>
          <article class="work-card"><span class="mini-label">Step 3 / Get a small model</span><h3>Choose Download and start.</h3><p>The first screen offers Qwen2.5 0.5B Instruct, about 1 GB, with its licence and your free disk space. Stay connected until downloading and checksum verification finish. If you skip it, use Model library later. Start with 0.5B; 7B and 14B operation is not certified.</p></article>
          <article class="work-card"><span class="mini-label">Step 4 / Load and chat</span><h3>Load downloaded model.</h3><p>Click Load downloaded model and wait for the loaded status. Create a new conversation, then send: “2+2=? Reply with just the number.” The expected answer is 4. CPU generation can be slow; allow it to finish or use the app’s cancellation control.</p></article>
          <article class="work-card"><span class="mini-label">Step 5 / Test offline</span><h3>Disconnect and ask again.</h3><p>After downloading and loading, disconnect Wi-Fi and ask another short question. Generation runs locally without an AI API key or inference credits. Close and reopen the app to check saved conversations; load the downloaded model again if needed. No account is required for these local tests.</p></article>
          <article class="work-card"><span class="mini-label">Troubleshooting / Stay safe</span><h3>Check the exact message.</h3><p>Slow download? Resume it in your browser when supported. Windows warning, missing DLL or launch failure? Keep the exact message and report it with your Windows version. Do not disable antivirus or other security protections. Compare SHA-256 with the release checksum file to verify the download.</p></article>
        </div>
      </div>
    </section>

    <details class="developers" id="developers">
      <summary class="wrap">For developers: source code, checksums and commands</summary>
    <section class="section" id="how-it-works">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">01 / What it is</div><div><h2>A runner you can look inside.</h2><p class="section-intro">KEYO loads a single GGUF file or a local Safetensors folder you provide, runs our transformer engine on your CPU (JavaScript or optional x86_64 AVX2+FMA native C++ kernels), and exposes an authenticated localhost API.</p></div></div>
        <div class="split">
          <article class="work-card"><span class="mini-label">Execution, not delegation</span><h3>Your model. Your machine.</h3><p>Prompts are processed locally. Explicit model downloads contact Hugging Face only after you accept the licence and bandwidth use. Downloads are pinned and checksum-verified; inference works offline afterwards. No paid inference API or telemetry is required.</p></article>
          <article class="work-card"><span class="mini-label">Verified vs synthetic scope</span><h3>Real checks on small models, clear edges on larger ones.</h3><p>Real-model verification covers Qwen2.5-0.5B-Instruct (GGUF Q4_K_M, Q8_0, and Safetensors — 5/5 top-5 vocab parity against the JS reference; 37–53 prefill and 9–11.7 decode tok/s on a 4-thread Intel Xeon Platinum 8581C Linux x86_64 host) and SmolLM2-135M (Safetensors). GPT-Neo, Llama 1/2/3, Qwen3 Dense &amp; MoE, Mistral, Phi3, and Gemma/Gemma2 are synthetic/unit-tested in code; real 7B/14B/30B certification is pending.</p></article>
        </div>
      </div>
    </section>

    <section class="section" id="quickstart">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">02 / Quickstart</div><div><h2>Run a GGUF file—or a Safetensors folder.</h2><p class="section-intro">CLI (${KEYO_SOURCE_VERSION}): install the source package, optionally build the x86_64 native AVX2+FMA kernels on Linux/macOS, and point KEYO at any supported .gguf file or Safetensors directory. Desktop (${KEYO_VERSION}): install the app and use Model library. Models are not bundled.</p></div></div>
        <div class="install-layout">
          <div>
            <div class="code-card">
              <div class="code-top"><span>TERMINAL / GGUF &amp; CLI commands to run locally</span><button class="copy-button" id="copy-commands" type="button" aria-label="Copy command examples">Copy commands</button></div>
              <pre><code><span class="code-muted"># Node.js 20 or newer (optional native AVX2+FMA build on Linux/macOS x86_64)</span>
<span class="prompt">$</span> npm install -g ./afro-ai-keyo-studio-${KEYO_SOURCE_VERSION}.tgz
<span class="prompt">$</span> npm run build:native
<span class="prompt">$</span> KEYO_CPU_KERNEL=native keyo chat /path/to/model.gguf --prompt "Hello"
<span class="prompt">$</span> node bin/benchmark.mjs /path/to/model.gguf --kernel native --parity
<span class="prompt">$</span> keyo serve /path/to/model.gguf</code></pre>
              <div class="code-hint" id="copy-status" aria-live="polite">These are usage examples, not a live terminal. Download the source package first and run commands from your own environment.</div>
            </div>
            <div class="requirements" aria-label="Requirements">
              <div class="requirement"><small>Runtime</small><b>Node.js ≥ 20</b></div>
              <div class="requirement"><small>Execution</small><b>JS + x86_64 AVX2</b></div>
              <div class="requirement"><small>Model source</small><b>GGUF or folder</b></div>
            </div>
          </div>
          <aside class="install-side"><strong>Model files are not bundled.</strong> Provide either a single supported <code>.gguf</code> file (v2/v3) or a Safetensors folder containing <code>config.json</code>, <code>tokenizer.json</code>, and <code>model.safetensors</code> (or indexed shards). Confirm you have the rights to use your chosen model and its files.</aside>
        </div>
      </div>
    </section>

    <section class="section" id="model-format">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">03 / Input contract</div><div><h2>Supported formats and explicit limits.</h2><p class="section-intro">In ${KEYO_SOURCE_VERSION}, KEYO loads either a single GGUF file or a local Safetensors directory. Unsupported tensor types or missing files fail explicitly.</p></div></div>
        <div class="model-box">
          <div class="model-copy"><h3>What you provide</h3><p><strong>GGUF (source &amp; CLI ${KEYO_SOURCE_VERSION}):</strong> Single .gguf file with embedded tokenizer and chat template. Supported tensor types: F32, F16, BF16, Q4_0, Q5_0, Q8_0, Q4_K, Q5_K, and Q6_K (mmap-streamed in native mode). MXFP4 has a reference dequantizer only. Q2_K, Q3_K, IQ4_NL, and IQ4_XS are recognized for inspection but cannot be executed yet.<br><strong>Safetensors (CLI &amp; desktop ${KEYO_VERSION}):</strong> Single checkpoint up to 4 GiB, or experimental indexed shards up to 32 GiB total (8 GiB per shard). Default context cap is 512 tokens (configurable via maxContext) and max output is 128 tokens. Physical GPU benchmarks and real 7B/14B/30B certification remain unfinished.</p></div>
          <div class="file-tree" aria-label="Supported local model inputs"><div class="tree-heading">Option A: single GGUF file</div><div>└── <span class="required">model.gguf</span> (Q4_K..Q8_0, F16/F32)</div><div class="tree-heading" style="margin-top:12px">Option B: Safetensors folder</div><div>├── <span class="required">config.json</span></div><div>├── <span class="required">tokenizer.json</span></div><div>└── <span class="required">model.safetensors</span></div><p class="tree-note">Local only · never bundled</p></div>
        </div>
      </div>
    </section>

    <section class="section" id="scope">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">04 / Scope & boundaries</div><div><h2>Know what this release does—and doesn’t.</h2><p class="section-intro">We’d rather name the edges clearly than imply broad compatibility. The alpha is a focused local execution engine for developers.</p></div></div>
        <div class="scope-grid">
          <div class="scope-row"><span class="scope-icon" aria-hidden="true">+</span><div><strong>In ${KEYO_SOURCE_VERSION} (source &amp; CLI)</strong><p>GGUF (F32/F16/BF16/Q4_0/Q5_0/Q8_0/Q2_K/Q3_K/Q4_K/Q5_K/Q6_K/IQ4_NL/IQ4_XS) and Safetensors loading (including experimental indexed shards); JavaScript CPU engine + optional native C++ SIMD kernels with 4-token tiled prefill (x86_64 AVX2+FMA on Linux/macOS/Windows MSVC and ARM NEON on Apple Silicon/ARM64); Qwen2/2.5, Qwen3 Dense &amp; MoE, Llama, Mistral, Phi3, Gemma/Gemma2, and GPT-Neo in engine code.</p></div></div>
          <div class="scope-row"><span class="scope-icon no" aria-hidden="true">−</span><div><strong>Not included: GPU benchmarks &amp; ARM/Windows tok/s measurements</strong><p>Native SIMD parity is verified in CI across Linux x86_64, macOS arm64 (ARM NEON), and Windows x64 (MSVC), but published real-model tok/s benchmarks are Linux x86_64 only. WebGPU shaders are unit-tested on CPU only, without physical GPU benchmarks.</p></div></div>
          <div class="scope-row"><span class="scope-icon" aria-hidden="true">+</span><div><strong>Authenticated localhost API</strong><p>Versioned localhost server with Bearer auth, bounded FIFO request queue (HTTP 503 when full), /v1/completions, /v1/chat/completions (with tool_call parsing), and /v1/embeddings.</p></div></div>
          <div class="scope-row"><span class="scope-icon no" aria-hidden="true">−</span><div><strong>Not included: 1-bit/ternary IQ1/TQ formats or 7B–30B certification</strong><p>Experimental 1-bit and ternary IQ1/TQ formats fail explicitly. Real-model verification currently covers 0.5B and 135M checkpoints; actual 7B/14B/30B real-host certification, multimodal input, and fine-tuning are not included.</p></div></div>
          <div class="scope-row"><span class="scope-icon" aria-hidden="true">+</span><div><strong>No paid API, no telemetry</strong><p>Execution stays local; there is no cloud prompt service or telemetry collection.</p></div></div>
          <div class="scope-row"><span class="scope-icon no" aria-hidden="true">−</span><div><strong>Desktop packages are unsigned developer alphas</strong><p>Windows setup, macOS disk images, Linux AppImage and portable archives (${KEYO_VERSION}) are built in CI with bundled native C++ addons, but are not Authenticode-signed or Apple Developer ID notarized. Never disable security protections to run a package.</p></div></div>
        </div>
        <div class="boundary-note"><strong>Alpha caution:</strong> Local execution does not automatically make every workflow secure or production-ready. Review the source, keep the authenticated API on localhost, and evaluate the model and its license before use.</div>
      </div>
    </section>

    <section class="section" id="release">
      <div class="wrap">
        <div class="section-head"><div class="section-kicker">05 / Get the alpha</div><div><h2>Choose the app or developer source.</h2><p class="section-intro">Download a ${KEYO_VERSION} desktop installer above (Windows, Linux, or macOS with bundled GGUF + native SIMD kernels), or use the ${KEYO_SOURCE_VERSION} developer source and CLI below (requires Node.js 20 or newer).</p></div></div>
        <div class="release">
          <div><h3>KEYO Studio ${KEYO_SOURCE_VERSION}</h3><p>GGUF &amp; AVX2+FMA developer alpha · Source package · Model weights not included</p></div>
          <div class="actions" style="margin:0">
            <a class="button" href="/downloads/keyo-studio/afro-ai-keyo-studio-${KEYO_SOURCE_VERSION}.tgz">Download source <span class="arrow" aria-hidden="true">↓</span></a>
            <a class="button secondary" href="/downloads/keyo-studio/${KEYO_RELEASE_BUNDLE}">Developer release files — not the Windows app</a>
            <a class="button secondary" href="${KEYO_PUBLIC_LINKS.githubRelease}" target="_blank" rel="noopener noreferrer">GitHub prerelease</a>
            <a class="button secondary" href="${KEYO_PUBLIC_LINKS.github}/releases/download/v${KEYO_VERSION}/KEYO-Studio-${KEYO_VERSION}-linux-x64.tar.gz">Linux desktop archive (${KEYO_VERSION})</a>
            <a class="button secondary" href="${asset("win32-x64.zip")}">Windows portable ZIP (${KEYO_VERSION})</a>
            <a class="button secondary" href="${asset("desktop-SHA256SUMS.txt")}">Desktop SHA-256 checksums</a>
            <a class="button secondary" href="${KEYO_PUBLIC_LINKS.github}/releases/tag/v${KEYO_VERSION}">All release files</a>
            <a class="button secondary" href="/api/keyo-studio/release">Release API <span class="arrow" aria-hidden="true">↗</span></a>
          </div>
        </div>
        <p class="section-intro" style="margin-top:24px">Published developer source: <a href="${KEYO_PUBLIC_LINKS.github}" target="_blank" rel="noopener noreferrer">GitHub — KEYO Studio</a> · <a href="${KEYO_PUBLIC_LINKS.github}/blob/main/docs/VERIFIED_MODELS.md" target="_blank" rel="noopener noreferrer">Verified models</a> · <a href="${KEYO_PUBLIC_LINKS.github}/blob/main/docs/ROADMAP.md" target="_blank" rel="noopener noreferrer">Roadmap</a>. Portable browser preview: <a href="${KEYO_PUBLIC_LINKS.huggingFace}" target="_blank" rel="noopener noreferrer">Hugging Face — KEYO Studio</a>.</p>
      </div>
    </section>
    </details>
  </main>
  <footer class="footer">
    <div class="wrap footer-inner">
      <a class="brand" href="/"><img class="brand-mark" src="/keyo-logo.png" alt="" width="34" height="34"> KEYO Studio</a>
      <div>Open local execution, one alpha at a time.</div>
      <div class="footer-links"><a href="/">Afro AI home</a><a href="/api/keyo-studio/release">Release details</a><a href="/downloads/keyo-studio/${KEYO_RELEASE_NOTES}">Release notes</a><a href="${KEYO_PUBLIC_LINKS.github}" target="_blank" rel="noopener noreferrer">GitHub source</a><a href="${KEYO_PUBLIC_LINKS.huggingFace}" target="_blank" rel="noopener noreferrer">Hugging Face preview</a></div>
    </div>
  </footer>
  <script>
    (function () {
      var developers = document.getElementById("developers");
      function reveal() {
        var target = location.hash && document.getElementById(location.hash.slice(1));
        if (target && developers.contains(target) && !developers.open) { developers.open = true; target.scrollIntoView(); }
      }
      window.addEventListener("hashchange", reveal);
      reveal();
    }());
    (function () {
      var current = ${JSON.stringify(language)};
      var languages = ${JSON.stringify(keyoLanguages.map(([code]) => code))};
      var languageSelect = document.getElementById("page-language");
      var themeSelect = document.getElementById("page-theme");
      var media = window.matchMedia("(prefers-color-scheme: dark)");
      function read(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
      function save(key, value) { try { if(value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (_) {} }
      function automaticLanguage() {
        var tags = navigator.languages || [navigator.language];
        for (var i = 0; i < tags.length; i++) {
          var code = tags[i].toLowerCase().split("-")[0];
          if (languages.indexOf(code) !== -1) return code;
        }
        return current;
      }
      function changeLanguage(code) {
        if (code === current) return;
        var url = new URL(location.href);
        url.searchParams.set("lang", code);
        location.replace(url.href);
      }
      var explicit = new URL(location.href).searchParams.get("lang");
      var saved = read("africa-ai-lang");
      var auto = read("keyo-page-language-auto") === "true";
      if (!explicit && !auto && languages.indexOf(saved) !== -1) changeLanguage(saved);
      if (auto) { languageSelect.value = "auto"; if (!explicit) changeLanguage(automaticLanguage()); }
      languageSelect.addEventListener("change", function () {
        var selected = languageSelect.value;
        if (selected === "auto") {
          save("keyo-page-language-auto", "true");
          save("africa-ai-lang", null);
          var url = new URL(location.href);
          url.searchParams.delete("lang");
          location.replace(url.href);
        } else {
          save("keyo-page-language-auto", null);
          save("africa-ai-lang", selected);
          changeLanguage(selected);
        }
      });
      var theme = read("keyo-page-theme") || read("africa-ai-theme") || "system";
      if (["system","light","dark"].indexOf(theme) === -1) theme = "system";
      function applyTheme() {
        document.documentElement.dataset.theme = theme === "system" ? (media.matches ? "dark" : "light") : theme;
        themeSelect.value = theme;
      }
      themeSelect.addEventListener("change", function () { theme = themeSelect.value; save("keyo-page-theme", theme); if(theme !== "system") save("africa-ai-theme", theme); applyTheme(); });
      media.addEventListener("change", function () { if(theme === "system") applyTheme(); });
      applyTheme();
    }());
    (function () {
      var button = document.getElementById("copy-commands");
      var status = document.getElementById("copy-status");
      var commands = "npm install -g ./afro-ai-keyo-studio-${KEYO_SOURCE_VERSION}.tgz\\nnpm run build:native\\nKEYO_CPU_KERNEL=native keyo chat /path/to/model.gguf --prompt \\"Hello\\"\\nnode bin/benchmark.mjs /path/to/model.gguf --kernel native --parity\\nkeyo serve /path/to/model.gguf";
      if (!button || !status) return;
      function fallbackCopy() {
        var field = document.createElement("textarea");
        field.value = commands;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.left = "-9999px";
        document.body.appendChild(field);
        field.select();
        var copied = false;
        try { copied = document.execCommand("copy"); } catch (error) { copied = false; }
        document.body.removeChild(field);
        return copied;
      }
      button.addEventListener("click", function () {
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(commands).then(function () {
            status.textContent = ${JSON.stringify(keyoText(language, "Commands copied. Run them in your own terminal after downloading the package."))};
            button.textContent = ${JSON.stringify(keyoText(language, "Copied"))};
          }).catch(function () {
            var copied = fallbackCopy();
            status.textContent = copied ? ${JSON.stringify(keyoText(language, "Commands copied. Run them in your own terminal after downloading the package."))} : ${JSON.stringify(keyoText(language, "Copy was unavailable. Select the commands above to copy them manually."))};
            button.textContent = copied ? ${JSON.stringify(keyoText(language, "Copied"))} : ${JSON.stringify(keyoText(language, "Select to copy"))};
          });
          return;
        }
        var copied = fallbackCopy();
        status.textContent = copied ? ${JSON.stringify(keyoText(language, "Commands copied. Run them in your own terminal after downloading the package."))} : ${JSON.stringify(keyoText(language, "Copy was unavailable. Select the commands above to copy them manually."))};
        button.textContent = copied ? ${JSON.stringify(keyoText(language, "Copied"))} : ${JSON.stringify(keyoText(language, "Select to copy"))};
      });
    }());
  </script>
</body>
</html>`;
  const linked = html.replace(/\bhref="([^"]+)"/g, (attribute, href: string) => {
    for (const destination of ["github", "hugging-face"] as const) {
      const root=destination==="github"?KEYO_PUBLIC_LINKS.github:KEYO_PUBLIC_LINKS.huggingFace;
      if (href===root) return `href="${keyoTrackedHref(destination)}" data-public-destination="${href}"`;
      const prefix=destination==="github"?`${root}/releases/download/v${KEYO_VERSION}/`:`${root}/resolve/main/`;
      if(href.startsWith(prefix)){
        const asset=href.slice(prefix.length).split("?")[0];
        if(/^[A-Za-z0-9_.-]+$/.test(asset)) return `href="${keyoTrackedHref(destination,asset)}" data-public-destination="${href}"`;
      }
    }
    return attribute;
  });
  return localizeKeyoMarkup(linked, language);
}
