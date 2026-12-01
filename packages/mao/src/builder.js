const HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>mao embed builder</title>
<style>
@layer reset, base, layout, components;

@layer reset {
  *, *::before, *::after { box-sizing: border-box; }
  * { margin: 0; }
  html { tab-size: 4; }
  body { min-height: 100dvh; }
  img { max-width: 100%; }
  [hidden] { display: none !important; }
}

@layer base {
  :root {
    color-scheme: dark;
    --bg: #0d0f13;
    --panel: #161922;
    --panel-2: #1d212c;
    --line: #272c39;
    --line-strong: #343b4b;
    --text: #e7e9ee;
    --muted: #98a1b3;
    --accent: #d97706;
    --accent-soft: color-mix(in oklab, var(--accent) 18%, transparent);
    --ok: #3fb950;
    --bad: #f85149;
    --radius: 14px;
    --font-sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --font-mono: ui-monospace, "SFMono-Regular", Consolas, monospace;
  }

  body {
    background:
      radial-gradient(1100px 560px at 82% -12%, color-mix(in oklab, var(--accent) 9%, transparent), transparent 60%),
      var(--bg);
    color: var(--text);
    font: 15px/1.5 var(--font-sans);
    -webkit-font-smoothing: antialiased;
  }

  :where(input, textarea, button, a, dialog):focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  code, pre { font-family: var(--font-mono); }
}

@layer layout {
  .topbar {
    position: sticky;
    inset-block-start: 0;
    z-index: 10;
    border-block-end: 1px solid var(--line);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(14px);
  }

  .topbar-inner {
    max-inline-size: 1240px;
    margin-inline: auto;
    padding: 13px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 14px;
    font-weight: 650;
    letter-spacing: 0.01em;
  }

  .brand .dot {
    inline-size: 10px;
    block-size: 10px;
    border-radius: 50%;
    background: linear-gradient(135deg, #f59e0b, #d97706);
    box-shadow: 0 0 0 4px var(--accent-soft);
  }

  .brand small { color: var(--muted); font-weight: 500; font-size: 12px; }

  .actions { display: flex; gap: 8px; }

  .layout {
    max-inline-size: 1240px;
    margin-inline: auto;
    padding: 24px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(360px, 440px);
    gap: 24px;
    align-items: start;
  }

  .panel, .preview-panel {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .panel { padding: 20px; display: grid; gap: 22px; }

  .group {
    min-inline-size: 0;
    padding: 0;
    border: 0;
    display: grid;
    gap: 12px;
  }

  .group legend {
    padding: 0;
    margin-block-end: 2px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
  }

  .row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .row.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }

  .preview-panel {
    position: sticky;
    inset-block-start: 84px;
    padding: 16px;
  }

  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-block-end: 12px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--muted);
  }

  @media (max-width: 980px) {
    .layout { grid-template-columns: 1fr; }
    .preview-panel { position: static; order: -1; }
  }

  @media (max-width: 620px) {
    .topbar-inner { padding: 12px 16px; }
    .brand small { display: none; }
    .layout { padding: 16px; gap: 16px; }
    .panel { padding: 16px; }
    .row, .row.three { grid-template-columns: 1fr; }
  }
}

@layer components {
  label { display: grid; gap: 6px; min-inline-size: 0; }
  label > span { font-size: 12px; font-weight: 500; color: var(--muted); }

  input[type="text"],
  input[type="url"],
  input[type="password"],
  textarea {
    inline-size: 100%;
    padding: 10px 12px;
    color: var(--text);
    background: #0f1218;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    font: inherit;
    transition: border-color 0.15s, box-shadow 0.15s;
  }

  textarea { min-block-size: 96px; resize: vertical; field-sizing: content; }
  input::placeholder, textarea::placeholder { color: #6b7486; }

  :where(input, textarea):focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .color-row {
    display: grid;
    grid-template-columns: 54px minmax(0, 1fr);
    gap: 10px;
    align-items: end;
  }

  input[type="color"] {
    inline-size: 54px;
    block-size: 40px;
    padding: 4px;
    background: #0f1218;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    cursor: pointer;
  }

  .check {
    display: flex;
    align-items: center;
    gap: 9px;
    align-self: end;
    padding: 9px 12px;
    background: #0f1218;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    cursor: pointer;
  }

  .check span { font-size: 13px; color: var(--text); }
  .check input { inline-size: 16px; block-size: 16px; margin: 0; accent-color: var(--accent); }

  .hint { color: var(--muted); font-size: 12px; }

  button {
    border: 0;
    border-radius: 10px;
    font: inherit;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s, opacity 0.15s, transform 0.1s;
  }

  button:active:not(:disabled) { transform: translateY(1px); }
  button:disabled { opacity: 0.55; cursor: progress; }

  .primary {
    padding: 9px 18px;
    background: var(--accent);
    color: #1b1203;
    font-weight: 650;
  }

  .primary:hover:not(:disabled) { background: color-mix(in oklab, var(--accent) 88%, white); }

  .ghost {
    padding: 9px 14px;
    background: transparent;
    color: var(--text);
    border: 1px solid var(--line-strong);
  }

  .ghost:hover { background: var(--panel-2); }

  .icon {
    inline-size: 36px;
    block-size: 36px;
    display: grid;
    place-items: center;
    background: transparent;
    color: var(--muted);
    border: 1px solid transparent;
    font-size: 18px;
    line-height: 1;
  }

  .icon:hover {
    color: var(--bad);
    background: color-mix(in oklab, var(--bad) 8%, transparent);
    border-color: color-mix(in oklab, var(--bad) 25%, transparent);
  }

  .fields-editor { display: grid; gap: 10px; }

  .field-row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: end;
    padding: 12px;
    background: var(--panel-2);
    border: 1px solid var(--line);
    border-radius: 12px;
  }

  .field-row label.name { flex: 1 1 150px; }
  .field-row label.value { flex: 2 1 220px; }
  .field-row .check { flex: 0 0 auto; }
  .field-row textarea { min-block-size: 40px; }

  .chars { font-variant-numeric: tabular-nums; letter-spacing: 0; text-transform: none; }
  .chars.over { color: var(--bad); }

  .preview-stage {
    container-type: inline-size;
    container-name: stage;
    min-block-size: 240px;
    padding: 16px;
    border-radius: 12px;
    background: #313338;
  }

  #preview { inline-size: 100%; }

  .embed {
    position: relative;
    display: flex;
    inline-size: 100%;
    max-inline-size: 520px;
    overflow: hidden;
    background: #2b2d31;
    border-radius: 4px;
  }

  .embed .bar { flex: 0 0 4px; background: var(--accent); }

  .embed .content {
    position: relative;
    flex: 1;
    min-inline-size: 0;
    padding: 14px 16px;
    display: grid;
    gap: 8px;
  }

  .embed.has-thumb .content { padding-inline-end: 96px; }

  .embed .thumb {
    position: absolute;
    inset-block-start: 14px;
    inset-inline-end: 16px;
    inline-size: 80px;
    block-size: 80px;
    border-radius: 4px;
    object-fit: cover;
  }

  .embed .author {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    font-weight: 600;
    color: #dbdee1;
  }

  .embed .author img { inline-size: 20px; block-size: 20px; border-radius: 50%; object-fit: cover; }
  .embed .author a { color: #dbdee1; text-decoration: none; }

  .embed .title { font-size: 16px; font-weight: 700; line-height: 1.3; color: #f2f3f5; }
  .embed .title a { color: #00a8fc; text-decoration: none; }
  .embed .title a:hover { text-decoration: underline; }

  .embed .description {
    font-size: 14px;
    color: #dbdee1;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .embed .fields {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 18px;
  }

  .embed .field { min-inline-size: 0; }
  .embed .field:not(.inline) { grid-column: 1 / -1; }
  .embed .field-name { margin-block-end: 2px; font-size: 13px; font-weight: 650; color: #f2f3f5; }
  .embed .field-value { font-size: 13px; color: #dbdee1; white-space: pre-wrap; overflow-wrap: anywhere; }

  .embed .image {
    inline-size: 100%;
    max-block-size: 300px;
    border-radius: 4px;
    object-fit: cover;
  }

  .embed .footer {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-block-start: 2px;
    font-size: 12px;
    color: #b5bac1;
  }

  .embed .footer img { inline-size: 20px; block-size: 20px; border-radius: 50%; object-fit: cover; }

  .placeholder {
    display: grid;
    place-items: center;
    min-block-size: 220px;
    padding: 24px;
    border: 1px dashed #4a4f5c;
    border-radius: 8px;
    color: #949ba4;
    font-size: 14px;
    text-align: center;
  }

  .status {
    display: block;
    min-block-size: 20px;
    margin-block-start: 12px;
    margin-inline: 2px;
    font-size: 13px;
    color: var(--muted);
    overflow-wrap: anywhere;
  }

  .status[data-state="ok"] { color: var(--ok); }
  .status[data-state="bad"] { color: var(--bad); }

  @container stage (max-width: 460px) {
    .embed.has-thumb .content { padding-inline-end: 16px; }
    .embed .thumb { position: static; inline-size: 100%; block-size: auto; max-block-size: 180px; }
    .embed .fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }

  @container stage (max-width: 330px) {
    .embed .fields { grid-template-columns: 1fr; }
  }

  dialog {
    inline-size: min(720px, calc(100% - 32px));
    max-block-size: min(80dvh, 720px);
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    color: var(--text);
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.7);
    opacity: 0;
    scale: 0.98;
    transition:
      opacity 0.18s,
      scale 0.18s,
      display 0.18s allow-discrete,
      overlay 0.18s allow-discrete;
  }

  dialog[open] { opacity: 1; scale: 1; }
  dialog::backdrop { background: rgb(0 0 0 / 0.6); backdrop-filter: blur(4px); }
  dialog:modal { overscroll-behavior: contain; }

  dialog > header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px;
    border-block-end: 1px solid var(--line);
  }

  dialog > header h2 { margin: 0; font-size: 14px; }

  dialog pre {
    margin: 0;
    padding: 16px 20px;
    max-block-size: 50dvh;
    overflow: auto;
    font-size: 12px;
    line-height: 1.6;
    color: #c9d1d9;
  }

  dialog footer { display: flex; justify-content: flex-end; padding: 12px 20px 20px; }

  @starting-style {
    dialog[open] { opacity: 0; scale: 0.98; }
  }

  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
    dialog { opacity: 1; scale: 1; }
  }
}
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand"><span class="dot"></span> mao embed builder <small>POST /send</small></div>
    <div class="actions">
      <button id="reset" class="ghost" type="button">Reset</button>
      <button id="json" class="ghost" type="button">JSON</button>
      <button id="send" class="primary" type="submit" form="form">Send</button>
    </div>
  </div>
</header>

<main class="layout">
  <form id="form" class="panel" autocomplete="off" novalidate>
    <fieldset class="group">
      <legend>Destination</legend>
      <div class="row">
        <label><span>Channel ID</span><input id="channel" name="channel" type="text" inputmode="numeric" pattern="[0-9]{17,20}" placeholder="123456789012345678"></label>
        <label><span>Gateway secret</span><input id="secret" name="secret" type="password" autocomplete="off" aria-describedby="secret-hint" placeholder="x-gateway-secret"></label>
      </div>
      <p id="secret-hint" class="hint">The secret stays in this browser tab and is sent as the <code>x-gateway-secret</code> header.</p>
    </fieldset>

    <fieldset class="group">
      <legend>Embed</legend>
      <div class="row">
        <label><span>Title</span><input id="title" name="title" type="text" maxlength="256" placeholder="Release 0.19.0"></label>
        <label><span>Title URL</span><input id="titleUrl" name="titleUrl" type="url" placeholder="https://github.com/mangowm/mango"></label>
      </div>
      <label><span>Description</span><textarea id="description" name="description" maxlength="4096" placeholder="What happened?"></textarea></label>
      <div class="color-row">
        <input id="color" name="color" type="color" value="#d97706" aria-label="Embed colour">
        <label><span>Colour</span><input id="colorHex" name="colorHex" type="text" value="#d97706" spellcheck="false"></label>
      </div>
    </fieldset>

    <fieldset class="group">
      <legend>Author and footer</legend>
      <div class="row three">
        <label><span>Author name</span><input id="authorName" name="authorName" type="text" maxlength="256"></label>
        <label><span>Author URL</span><input id="authorUrl" name="authorUrl" type="url" placeholder="https://…"></label>
        <label><span>Author icon</span><input id="authorIcon" name="authorIcon" type="url" placeholder="https://…"></label>
      </div>
      <div class="row three">
        <label><span>Footer text</span><input id="footerText" name="footerText" type="text" maxlength="2048"></label>
        <label><span>Footer icon</span><input id="footerIcon" name="footerIcon" type="url" placeholder="https://…"></label>
        <label class="check"><input id="timestamp" name="timestamp" type="checkbox"><span>Timestamp</span></label>
      </div>
    </fieldset>

    <fieldset class="group">
      <legend>Media</legend>
      <div class="row">
        <label><span>Image URL</span><input id="image" name="image" type="url" placeholder="https://…"></label>
        <label><span>Thumbnail URL</span><input id="thumbnail" name="thumbnail" type="url" placeholder="https://…"></label>
      </div>
    </fieldset>

    <fieldset class="group">
      <legend>Fields</legend>
      <div id="fields" class="fields-editor"></div>
      <div><button id="add-field" class="ghost" type="button">Add field</button></div>
    </fieldset>
  </form>

  <aside class="preview-panel" aria-label="Embed preview">
    <div class="preview-head"><span>Preview</span><span id="chars" class="chars">0 / 6000</span></div>
    <div class="preview-stage"><div id="preview"></div></div>
    <output id="status" class="status" aria-live="polite"></output>
  </aside>
</main>

<dialog id="json-dialog" closedby="any" aria-labelledby="json-title">
  <header>
    <h2 id="json-title">Payload</h2>
    <form method="dialog"><button class="ghost" type="submit">Close</button></form>
  </header>
  <pre><code id="json-output"></code></pre>
  <footer><button id="copy-json" class="primary" type="button">Copy JSON</button></footer>
</dialog>

<template id="field-template">
  <div class="field-row">
    <label class="name"><span>Name</span><input data-k="name" type="text" maxlength="256" placeholder="Name"></label>
    <label class="value"><span>Value</span><textarea data-k="value" maxlength="1024" rows="1" placeholder="Value"></textarea></label>
    <label class="check"><input data-k="inline" type="checkbox"><span>Inline</span></label>
    <button class="icon" type="button" data-remove aria-label="Remove field" title="Remove field">×</button>
  </div>
</template>

<script type="module" src="/builder.js"></script>
</body>
</html>
`;

const SCRIPT = String.raw`const form = document.querySelector("#form");
const fieldsEl = document.querySelector("#fields");
const previewEl = document.querySelector("#preview");
const statusEl = document.querySelector("#status");
const charsEl = document.querySelector("#chars");
const dialog = document.querySelector("#json-dialog");
const jsonEl = document.querySelector("#json-output");
const sendButton = document.querySelector("#send");
const fieldTemplate = document.querySelector("#field-template");

const DRAFT_KEY = "mao.embed.draft";
const SECRET_KEY = "mao.embed.secret";
const DEFAULT_COLOR = "#d97706";
const TEXT_KEYS = [
  "channel", "title", "titleUrl", "description", "authorName", "authorUrl",
  "authorIcon", "footerText", "footerIcon", "image", "thumbnail"
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const field = (name) => form.elements.namedItem(name);

const node = (tag, className) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};

const normalizeHex = (value) => {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  return match ? "#" + match[1].toLowerCase() : null;
};

const colorNumber = (value) => {
  const color = normalizeHex(value);
  return color ? Number.parseInt(color.slice(1), 16) : null;
};

const isWebUrl = (value) => {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === "http:" || protocol === "https:";
};

const note = (message = "", state = "") => {
  statusEl.textContent = message;
  if (state) statusEl.dataset.state = state;
  else delete statusEl.dataset.state;
};

const addField = (value = {}) => {
  const row = fieldTemplate.content.firstElementChild.cloneNode(true);
  $('[data-k="name"]', row).value = value.name ?? "";
  $('[data-k="value"]', row).value = value.value ?? "";
  $('[data-k="inline"]', row).checked = Boolean(value.inline);
  fieldsEl.append(row);
};

const readFields = () =>
  $$(".field-row", fieldsEl)
    .map((row) => ({
      name: $('[data-k="name"]', row).value.trim(),
      value: $('[data-k="value"]', row).value.trim(),
      inline: $('[data-k="inline"]', row).checked
    }))
    .filter(({ name, value }) => name && value);

const buildEmbed = () => {
  const value = (name) => field(name).value.trim();
  const embed = {};

  if (value("title")) embed.title = value("title");
  if (value("titleUrl")) embed.url = value("titleUrl");
  if (value("description")) embed.description = value("description");

  const color = colorNumber(value("colorHex"));
  if (color !== null) embed.color = color;

  if (value("authorName")) {
    embed.author = { name: value("authorName") };
    if (value("authorUrl")) embed.author.url = value("authorUrl");
    if (value("authorIcon")) embed.author.icon_url = value("authorIcon");
  }

  if (value("footerText")) {
    embed.footer = { text: value("footerText") };
    if (value("footerIcon")) embed.footer.icon_url = value("footerIcon");
  }

  if (field("timestamp").checked) embed.timestamp = new Date().toISOString();
  if (value("image")) embed.image = { url: value("image") };
  if (value("thumbnail")) embed.thumbnail = { url: value("thumbnail") };

  const fields = readFields();
  if (fields.length) embed.fields = fields;

  return embed;
};

const hasContent = (embed) =>
  Boolean(
    embed.title || embed.description || embed.author || embed.footer ||
    embed.image || embed.thumbnail || embed.fields?.length
  );

const payload = () => ({ channelId: field("channel").value.trim(), embeds: [buildEmbed()] });

const embedLength = (embed) => {
  let total = (embed.title?.length ?? 0) + (embed.description?.length ?? 0) +
    (embed.author?.name.length ?? 0) + (embed.footer?.text.length ?? 0);
  for (const item of embed.fields ?? []) total += item.name.length + item.value.length;
  return total;
};

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });

const formatDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = timeFormat.format(date);
  return date.toDateString() === new Date().toDateString()
    ? "Today at " + time
    : dateFormat.format(date) + " " + time;
};

const media = (src, className) => {
  const image = node("img", className);
  image.src = src;
  image.alt = "";
  image.loading = "lazy";
  image.addEventListener("error", () => image.remove(), { once: true });
  return image;
};

const link = (href, text) => {
  const anchor = node("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noreferrer";
  anchor.textContent = text;
  return anchor;
};

const embedNode = (embed, color) => {
  const card = node("div", "embed");
  card.style.setProperty("--accent", color);
  card.append(node("div", "bar"));

  const content = node("div", "content");

  if (embed.author) {
    const author = node("div", "author");
    if (embed.author.icon_url && isWebUrl(embed.author.icon_url)) {
      author.append(media(embed.author.icon_url, ""));
    }
    author.append(
      embed.author.url && isWebUrl(embed.author.url)
        ? link(embed.author.url, embed.author.name)
        : Object.assign(node("span"), { textContent: embed.author.name })
    );
    content.append(author);
  }

  if (embed.title) {
    content.append(
      embed.url && isWebUrl(embed.url)
        ? Object.assign(link(embed.url, embed.title), { className: "title" })
        : Object.assign(node("div", "title"), { textContent: embed.title })
    );
  }

  if (embed.description) {
    const description = node("div", "description");
    description.textContent = embed.description;
    content.append(description);
  }

  if (embed.fields?.length) {
    const grid = node("div", "fields");
    for (const item of embed.fields) {
      const cell = node("div", item.inline ? "field inline" : "field");
      const name = node("div", "field-name");
      const value = node("div", "field-value");
      name.textContent = item.name;
      value.textContent = item.value;
      cell.append(name, value);
      grid.append(cell);
    }
    content.append(grid);
  }

  if (embed.image && isWebUrl(embed.image.url)) {
    content.append(media(embed.image.url, "image"));
  }

  if (embed.thumbnail && isWebUrl(embed.thumbnail.url)) {
    const thumb = media(embed.thumbnail.url, "thumb");
    thumb.addEventListener("error", () => card.classList.remove("has-thumb"), { once: true });
    card.classList.add("has-thumb");
    content.append(thumb);
  }

  if (embed.footer || embed.timestamp) {
    const footer = node("div", "footer");
    if (embed.footer?.icon_url && isWebUrl(embed.footer.icon_url)) {
      footer.append(media(embed.footer.icon_url, ""));
    }
    if (embed.footer) {
      footer.append(Object.assign(node("span"), { textContent: embed.footer.text }));
    }
    if (embed.timestamp) {
      const time = node("time");
      time.dateTime = embed.timestamp;
      time.textContent = formatDate(embed.timestamp);
      footer.append(time);
    }
    content.append(footer);
  }

  card.append(content);
  return card;
};

const render = () => {
  const embed = buildEmbed();
  const color = normalizeHex(field("colorHex").value) || DEFAULT_COLOR;

  previewEl.replaceChildren();
  if (hasContent(embed)) {
    previewEl.append(embedNode(embed, color));
  } else {
    const placeholder = node("div", "placeholder");
    placeholder.textContent = "Start typing to see the embed.";
    previewEl.append(placeholder);
  }

  const length = embedLength(embed);
  charsEl.textContent = length + " / 6000";
  charsEl.classList.toggle("over", length > 6000);
};

const draft = () => {
  const data = { colorHex: field("colorHex").value, timestamp: field("timestamp").checked, fields: [] };
  for (const key of TEXT_KEYS) data[key] = field(key).value;
  for (const row of $$(".field-row", fieldsEl)) {
    data.fields.push({
      name: $('[data-k="name"]', row).value,
      value: $('[data-k="value"]', row).value,
      inline: $('[data-k="inline"]', row).checked
    });
  }
  return data;
};

let saveTimer = 0;
let frame = 0;

const saveDraft = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft()));
    } catch {}
  }, 250);
};

const saveSecret = () => {
  try {
    sessionStorage.setItem(SECRET_KEY, field("secret").value);
  } catch {}
};

const schedule = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    render();
    saveDraft();
  });
};

const restore = () => {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      for (const key of TEXT_KEYS) {
        if (typeof data[key] === "string") field(key).value = data[key];
      }
      const color = normalizeHex(data.colorHex) || DEFAULT_COLOR;
      field("color").value = color;
      field("colorHex").value = color;
      field("timestamp").checked = Boolean(data.timestamp);
      if (Array.isArray(data.fields)) data.fields.forEach((entry) => addField(entry));
    }

    const secret = sessionStorage.getItem(SECRET_KEY);
    if (secret) field("secret").value = secret;
  } catch {}

  if (!fieldsEl.children.length) addField();
  render();
};

const problem = (result, status) => {
  if (result && typeof result === "object") {
    if (typeof result.error === "string") return result.error;
    if (typeof result.message === "string") {
      return result.code ? result.message + " (" + result.code + ")" : result.message;
    }
  }
  return "Request failed (" + status + ").";
};

const send = async () => {
  if (sendButton.disabled) return;

  const data = payload();
  if (!/^\d{17,20}$/.test(data.channelId)) {
    note("Enter a valid channel ID.", "bad");
    field("channel").focus();
    return;
  }
  if (!hasContent(data.embeds[0])) {
    note("Add something to the embed first.", "bad");
    return;
  }

  const secret = field("secret").value.trim();
  if (!secret) {
    note("Enter the gateway secret.", "bad");
    field("secret").focus();
    return;
  }

  sendButton.disabled = true;
  note("Sending…");

  try {
    const response = await fetch("/send", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-secret": secret },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000)
    });
    const result = await response.json().catch(() => null);
    if (response.ok) note("Sent to " + data.channelId + ".", "ok");
    else note(problem(result, response.status), "bad");
  } catch (error) {
    note(
      error?.name === "TimeoutError" ? "The request timed out." : "Network error. Check your connection.",
      "bad"
    );
  } finally {
    sendButton.disabled = false;
  }
};

const copy = async (text, message) => {
  try {
    await navigator.clipboard.writeText(text);
    note(message, "ok");
  } catch {
    const area = node("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    note(copied ? message : "Could not copy the JSON.", copied ? "ok" : "bad");
  }
};

const openJson = () => {
  jsonEl.textContent = JSON.stringify(payload(), null, 2);
  dialog.showModal();
};

const reset = () => {
  form.reset();
  fieldsEl.replaceChildren();
  field("color").value = DEFAULT_COLOR;
  field("colorHex").value = DEFAULT_COLOR;
  addField();
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {}
  note();
  schedule();
};

form.addEventListener("input", (event) => {
  const id = event.target.id;
  if (id === "color") field("colorHex").value = event.target.value;
  else if (id === "colorHex") {
    const color = normalizeHex(event.target.value);
    if (color) field("color").value = color;
  } else if (id === "secret") {
    saveSecret();
    return;
  }
  schedule();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  send();
});

fieldsEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  button.closest(".field-row").remove();
  schedule();
});

document.querySelector("#add-field").addEventListener("click", () => {
  addField();
  schedule();
});

document.querySelector("#json").addEventListener("click", openJson);
document.querySelector("#reset").addEventListener("click", reset);
document.querySelector("#copy-json").addEventListener("click", () => {
  copy(jsonEl.textContent, "JSON copied to the clipboard.");
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    send();
  }
});

restore();
`;

const SECURITY_HEADERS = {
  "content-security-policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src https: data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

export function builderPage() {
  return new Response(HTML, {
    headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8" },
  });
}

export function builderScript() {
  return new Response(SCRIPT, {
    headers: { ...SECURITY_HEADERS, "content-type": "text/javascript; charset=utf-8" },
  });
}
