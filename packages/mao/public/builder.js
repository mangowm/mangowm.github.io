const form = document.querySelector("#form");
const fieldsEl = document.querySelector("#fields");
const previewEl = document.querySelector("#preview");
const statusEl = document.querySelector("#status");
const charsEl = document.querySelector("#chars");
const dialog = document.querySelector("#json-dialog");
const resetDialog = document.querySelector("#reset-dialog");
const jsonEl = document.querySelector("#json-output");
const sendButton = document.querySelector("#send");
const fieldTemplate = document.querySelector("#field-template");

const DRAFT_KEY = "mao.embed.draft";
const SECRET_KEY = "mao.embed.secret";
const DEFAULT_COLOR = "#d97706";
const TEXT_KEYS = [
  "channel",
  "title",
  "titleUrl",
  "description",
  "authorName",
  "authorUrl",
  "authorIcon",
  "footerText",
  "footerIcon",
  "image",
  "thumbnail",
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const field = (name) => form.elements.namedItem(name);
const invalidate = (name, invalid) => {
  const input = field(name);
  if (input) input.setAttribute("aria-invalid", String(invalid));
};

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
      inline: $('[data-k="inline"]', row).checked,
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
    embed.title ||
    embed.description ||
    embed.author ||
    embed.footer ||
    embed.image ||
    embed.thumbnail ||
    embed.fields?.length,
  );

const payload = () => ({ channelId: field("channel").value.trim(), embeds: [buildEmbed()] });

const embedLength = (embed) => {
  let total =
    (embed.title?.length ?? 0) +
    (embed.description?.length ?? 0) +
    (embed.author?.name.length ?? 0) +
    (embed.footer?.text.length ?? 0);
  for (const item of embed.fields ?? []) total += item.name.length + item.value.length;
  return total;
};

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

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
        : Object.assign(node("span"), { textContent: embed.author.name }),
    );
    content.append(author);
  }

  if (embed.title) {
    content.append(
      embed.url && isWebUrl(embed.url)
        ? Object.assign(link(embed.url, embed.title), { className: "title" })
        : Object.assign(node("div", "title"), { textContent: embed.title }),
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
    const title = node("strong");
    title.textContent = "Nothing to preview yet";
    const hint = node("span");
    hint.textContent = "Add a title, description, or field.";
    placeholder.append(title, hint);
    previewEl.append(placeholder);
  }

  const length = embedLength(embed);
  charsEl.textContent = length.toLocaleString("en-US") + " / 6,000";
  charsEl.classList.toggle("over", length > 6000);
};

const draft = () => {
  const data = {
    colorHex: field("colorHex").value,
    timestamp: field("timestamp").checked,
    fields: [],
  };
  for (const key of TEXT_KEYS) data[key] = field(key).value;
  for (const row of $$(".field-row", fieldsEl)) {
    data.fields.push({
      name: $('[data-k="name"]', row).value,
      value: $('[data-k="value"]', row).value,
      inline: $('[data-k="inline"]', row).checked,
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
    invalidate("channel", true);
    note("Enter a 17–20 digit channel ID.", "bad");
    field("channel").focus();
    return;
  }
  invalidate("channel", false);
  if (!hasContent(data.embeds[0])) {
    note("Add a title, description, or field first.", "bad");
    return;
  }
  if (embedLength(data.embeds[0]) > 6000) {
    note("The embed is over the 6,000 character limit.", "bad");
    return;
  }

  const secret = field("secret").value.trim();
  if (!secret) {
    invalidate("secret", true);
    note("Enter the gateway secret.", "bad");
    field("secret").focus();
    return;
  }
  invalidate("secret", false);

  const label = sendButton.textContent;
  sendButton.disabled = true;
  sendButton.setAttribute("aria-busy", "true");
  sendButton.textContent = "Sending…";
  note("Sending…");

  try {
    const response = await fetch("/send", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-secret": secret },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => null);
    if (response.ok) note("Sent to " + data.channelId + ".", "ok");
    else note(problem(result, response.status), "bad");
  } catch (error) {
    note(
      error?.name === "TimeoutError"
        ? "The request timed out."
        : "Network error. Check your connection.",
      "bad",
    );
  } finally {
    sendButton.disabled = false;
    sendButton.removeAttribute("aria-busy");
    sendButton.textContent = label;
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
  invalidate("channel", false);
  invalidate("secret", false);
  note();
  schedule();
  field("channel").focus();
};

form.addEventListener("input", (event) => {
  const id = event.target.id;
  if (id === "channel" || id === "secret") invalidate(id, false);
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
  void send();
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
document.querySelector("#reset-draft").addEventListener("click", () => {
  resetDialog.returnValue = "";
  resetDialog.showModal();
});
resetDialog.addEventListener("click", (event) => {
  const action = event.target.closest("[data-reset]");
  if (!action) return;
  resetDialog.close();
  if (action.dataset.reset === "discard") reset();
});
document.querySelector("#copy-json").addEventListener("click", () => {
  void copy(jsonEl.textContent, "JSON copied to the clipboard.");
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void send();
  }
});

restore();
