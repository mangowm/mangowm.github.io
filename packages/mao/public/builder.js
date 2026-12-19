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
const editorTitle = document.querySelector("#editor-title");
const editorDesc = document.querySelector("#editor-desc");
const endpointEl = document.querySelector("#endpoint");
const jsonEndpointEl = document.querySelector("#json-endpoint");
const panelSection = document.querySelector("#panel-section");
const forumSection = document.querySelector("#forum-section");
const forumPngInput = document.querySelector("#forumPng");
const forumPngClear = document.querySelector("#forumPngClear");
const attachmentsInput = document.querySelector("#attachments");
const attachmentsClear = document.querySelector("#attachmentsClear");
const attachmentsSection = document.querySelector("#attachments-section");
const attachmentsList = document.querySelector("#attachments-list");
const placeholderField = document.querySelector("#placeholder-field");
const layoutField = document.querySelector("#layout-field");
const roleRepliesEl = document.querySelector("#role-replies");
const panelDiscordHint = document.querySelector("#panel-discord-hint");
const panelFluxerHint = document.querySelector("#panel-fluxer-hint");
const messageField = document.querySelector("#message-field");
const platformNote = document.querySelector("#platform-note");
const previewContextEl = document.querySelector("#preview-context");
const editLastButton = document.querySelector("#edit-last");
const roleListEl = document.querySelector("#role-list");
const addRoleButton = document.querySelector("#add-role");

const DRAFT_KEY = "mao.embed.draft";
const SECRET_KEY = "mao.embed.secret";
const DEFAULT_COLOR = "#d97706";
const DEFAULT_PANEL_EMBED = { title: "Roles", description: "Choose your roles." };
const MAX_ROLES = 25;
const MAX_BUTTON_LABEL = 80;
const MAX_SELECT_LABEL = 100;
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_PNG = MAX_FILE_SIZE;
const MAX_FILES = 10;
const MAX_REQUEST_SIZE = 25 * 1024 * 1024;
const MAX_TOTAL_FILE_SIZE = MAX_REQUEST_SIZE - MAX_FILE_SIZE;
const DISCORD_ID = /^\d{17,20}$/;
const FLUXER_ID = /^\d{5,22}$/;
const TEXT_KEYS = [
  "channel",
  "message",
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
  "placeholder",
  "forumName",
  "forumTags",
  "roleReplyAdded",
  "roleReplyRemoved",
  "roleReplyAlready",
];

let lastMessage = null;
let forumPng = null;
let forumPngUrl = null;
let attachments = [];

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

const parseRoleInput = (value) => {
  const ids = [];
  const labels = {};

  for (const line of String(value ?? "").split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;

    const bar = text.indexOf("|");
    if (bar !== -1) {
      const id = text.slice(0, bar).trim();
      const label = text.slice(bar + 1).trim();
      if (!id) continue;
      ids.push(id);
      if (label) labels[id] = label;
      continue;
    }

    ids.push(
      ...text
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean),
    );
  }

  return { ids: [...new Set(ids)], labels };
};

const parseGrantInput = (value) => [
  ...new Set(
    String(value ?? "")
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];

const readRoleEntries = () => {
  if (!roleListEl) return [];

  return $$(".role-row", roleListEl).flatMap((row) => {
    const id = $('[data-role-field="id"]', row).value.trim();
    const label = $('[data-role-field="label"]', row).value.trim();
    const grants = parseGrantInput($('[data-role-field="grants"]', row).value);
    if (!id && !label && grants.length === 0) return [];
    return [
      {
        id,
        ...(label ? { label } : {}),
        ...(grants.length ? { grants } : {}),
      },
    ];
  });
};

const roleLabelPlaceholder = () => (isFluxer() ? "Use role name" : "Use Discord role name");

const syncRoleLabelLimits = () => {
  if (!roleListEl) return;
  const maxLabel =
    !isFluxer() && field("layout").value === "select" ? MAX_SELECT_LABEL : MAX_BUTTON_LABEL;
  for (const input of $$('[data-role-field="label"]', roleListEl)) {
    input.maxLength = maxLabel;
    input.placeholder = roleLabelPlaceholder();
  }
  for (const input of $$('[data-role-field="id"]', roleListEl)) {
    input.placeholder = isFluxer() ? "12345" : "123456789012345678";
  }
};

const firstRoleField = (name = "id") => roleListEl?.querySelector(`[data-role-field="${name}"]`);

const createRoleRow = ({ id = "", label = "", grants = [] } = {}) => {
  const row = node("div", "role-row");

  const idField = node("label");
  const idCaption = node("span");
  idCaption.textContent = "Role ID";
  const idInput = node("input");
  idInput.type = "text";
  idInput.inputMode = "numeric";
  idInput.autocomplete = "off";
  idInput.spellcheck = false;
  idInput.placeholder = isFluxer() ? "12345" : "123456789012345678";
  idInput.dataset.roleField = "id";
  idInput.value = id;
  idInput.addEventListener("input", schedule);
  idField.append(idCaption, idInput);

  const labelField = node("label");
  const labelCaption = node("span");
  labelCaption.textContent = "Display name";
  const labelInput = node("input");
  labelInput.type = "text";
  labelInput.placeholder = roleLabelPlaceholder();
  labelInput.dataset.roleField = "label";
  labelInput.value = label;
  labelInput.addEventListener("input", schedule);
  labelField.append(labelCaption, labelInput);

  const grantsField = node("label");
  const grantsCaption = node("span");
  grantsCaption.textContent = "Also grants";
  const grantsInput = node("input");
  grantsInput.type = "text";
  grantsInput.autocomplete = "off";
  grantsInput.spellcheck = false;
  grantsInput.placeholder = "Optional role IDs";
  grantsInput.dataset.roleField = "grants";
  grantsInput.value = Array.isArray(grants) ? grants.join(" ") : "";
  grantsInput.addEventListener("input", schedule);
  grantsField.append(grantsCaption, grantsInput);

  const remove = node("button", "icon");
  remove.type = "button";
  remove.dataset.removeRole = "";
  remove.setAttribute("aria-label", "Remove role");
  remove.title = "Remove role";
  remove.textContent = "×";

  row.append(idField, labelField, grantsField, remove);
  return row;
};

const renderRoleRows = (entries = []) => {
  if (!roleListEl) return;
  const list = entries.length ? entries : [{}];
  roleListEl.replaceChildren(...list.map((entry) => createRoleRow(entry)));
  syncRoleLabelLimits();
};

const restoreRoles = (data) => {
  let entries = [];

  if (Array.isArray(data?.roles)) {
    entries = data.roles
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => ({
        id: typeof entry.id === "string" ? entry.id : "",
        ...(typeof entry.label === "string" && entry.label ? { label: entry.label } : {}),
        ...(Array.isArray(entry.grants) && entry.grants.length
          ? { grants: entry.grants.filter((id) => typeof id === "string" && id) }
          : {}),
      }));
  } else if (typeof data?.roles === "string") {
    const parsed = parseRoleInput(data.roles);
    entries = parsed.ids.map((id) => ({
      id,
      ...(parsed.labels[id] ? { label: parsed.labels[id] } : {}),
    }));
  }

  if (data?.roleDetails && typeof data.roleDetails === "object") {
    for (const entry of entries) {
      if (!entry.label && typeof data.roleDetails[entry.id] === "string") {
        entry.label = data.roleDetails[entry.id];
      }
    }
    if (!entries.length) {
      entries = Object.entries(data.roleDetails)
        .filter(([id]) => id)
        .map(([id, label]) => ({ id, ...(label ? { label } : {}) }));
    }
  }

  if (data?.grants && typeof data.grants === "object") {
    for (const entry of entries) {
      const extra = data.grants[entry.id];
      if (!Array.isArray(extra) || extra.length === 0) continue;
      entry.grants = extra.filter((id) => typeof id === "string" && id);
    }
  }

  renderRoleRows(entries);
};

const readTags = () =>
  field("forumTags")
    .value.split(/[\s,]+/)
    .map((value) => value.trim())
    .filter(Boolean);

const isPanel = () => field("type").value === "panel";
const isForum = () => field("type").value === "forum";
const isEdit = () => field("action").value === "edit";
const platformValue = () => (field("platform").value === "fluxer" ? "fluxer" : "discord");
const isFluxer = () => platformValue() === "fluxer";
const platformLabel = () => (isFluxer() ? "Fluxer" : "Discord");
const platformId = () => (isFluxer() ? FLUXER_ID : DISCORD_ID);
const idRange = () => (isFluxer() ? "5 to 22" : "17 to 20");

const panelPayload = () => {
  const entries = readRoleEntries();
  const labels = Object.fromEntries(
    entries.filter((entry) => entry.id && entry.label).map((entry) => [entry.id, entry.label]),
  );
  const grants = {};
  for (const entry of entries) {
    if (!entry.id || !Array.isArray(entry.grants) || entry.grants.length === 0) continue;
    const extra = entry.grants.filter((id) => id && id !== entry.id);
    if (extra.length > 0) grants[entry.id] = extra;
  }
  const fluxer = isFluxer();
  const replies = {};
  if (!fluxer) {
    for (const [kind, id] of Object.entries({
      added: "roleReplyAdded",
      removed: "roleReplyRemoved",
      already: "roleReplyAlready",
    })) {
      const text = field(id).value.trim();
      if (text) replies[kind] = text;
    }
  }
  const data = {
    channelId: field("channel").value.trim(),
    roles: entries.map((entry) => entry.id),
    ...(Object.keys(labels).length ? { labels } : {}),
    ...(Object.keys(replies).length ? { replies } : {}),
    ...(Object.keys(grants).length ? { grants } : {}),
    mode: field("mode").value,
    ...(fluxer ? {} : { layout: field("layout").value }),
  };

  const embed = buildEmbed();
  if (hasContent(embed)) {
    data.embeds = [embed];
  } else {
    const color = colorNumber(field("colorHex").value);
    data.embeds = [color === null ? DEFAULT_PANEL_EMBED : { ...DEFAULT_PANEL_EMBED, color }];
  }

  if (!fluxer && data.layout === "select") {
    const placeholder = field("placeholder").value.trim();
    if (placeholder) data.placeholder = placeholder;
  }

  return data;
};

const forumPayload = () => {
  const data = {
    channelId: field("channel").value.trim(),
    name: field("forumName").value.trim(),
  };

  const embed = buildEmbed();
  if (hasContent(embed)) data.embeds = [embed];

  const tags = readTags();
  if (tags.length) data.tags = tags;

  return data;
};

const payload = () => {
  const data = isPanel()
    ? panelPayload()
    : isForum()
      ? forumPayload()
      : { channelId: field("channel").value.trim(), embeds: [buildEmbed()] };

  data.platform = platformValue();
  if (isEdit() && !isForum()) data.messageId = field("message").value.trim();
  return data;
};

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

const syncMode = () => {
  const fluxer = isFluxer();
  platformNote.hidden = !fluxer;

  const panel = isPanel();
  const forum = isForum();
  field("action").querySelector('option[value="edit"]').disabled = forum;
  if (forum && isEdit()) field("action").value = "send";

  const editing = !forum && isEdit();
  panelSection.hidden = !panel;
  forumSection.hidden = !forum;
  attachmentsSection.hidden = panel || forum || editing;
  roleRepliesEl.hidden = fluxer;
  layoutField.hidden = fluxer;
  panelDiscordHint.hidden = fluxer;
  panelFluxerHint.hidden = !fluxer;
  placeholderField.hidden = !panel || fluxer || field("layout").value !== "select";
  messageField.hidden = !editing;
  editLastButton.hidden = !lastMessage || lastMessage.platform !== platformValue();

  const idPattern = fluxer ? "[0-9]{5,22}" : "[0-9]{17,20}";
  field("channel").pattern = idPattern;
  field("message").pattern = idPattern;
  previewContextEl.textContent = platformLabel() + " · dark";
  syncRoleLabelLimits();

  if (forum) {
    editorTitle.textContent = "Forum post builder";
    editorDesc.textContent =
      "Compose the embed, add a post title, then create a " +
      (fluxer ? "Fluxer " : "") +
      "forum post.";
  } else if (editing) {
    editorTitle.textContent = panel ? "Edit role panel" : "Edit embed";
    editorDesc.textContent = panel
      ? fluxer
        ? "Update the panel embed, roles and reactions on an existing message."
        : "Update the panel embed and components on an existing message."
      : "Update an existing embed on a message you sent.";
  } else {
    editorTitle.textContent = panel ? "Role panel builder" : "Embed builder";
    editorDesc.textContent = panel
      ? fluxer
        ? "Compose the panel embed, list the roles, then post the reaction panel to a channel."
        : "Compose the panel embed, list the roles, then post it to a channel."
      : "Compose a " + platformLabel() + " embed, check the preview, then send it to a channel.";
  }

  const method = editing ? "PATCH" : "POST";
  const path = panel ? "/roles/panel" : forum ? "/forum/posts" : editing ? "/messages" : "/send";
  const endpoint = method + " " + path;
  endpointEl.textContent = endpoint;
  jsonEndpointEl.textContent = endpoint;

  const label = editing
    ? "Save changes"
    : panel
      ? "Send role panel"
      : forum
        ? "Create forum post"
        : "Send embed";
  sendButton.textContent = label;
  sendButton.title = label + " (Ctrl or ⌘ + Enter)";
};

const panelComponentsPreview = () => {
  const entries = readRoleEntries();
  const wrap = node("div", "panel-components");

  if (entries.length === 0) {
    const empty = node("div", "panel-empty");
    empty.textContent = "Add a role to preview the components.";
    wrap.append(empty);
    return wrap;
  }

  if (isFluxer()) {
    const grid = node("div", "panel-reactions");
    const mode = field("mode").value;
    const variant = mode === "add" ? " add" : mode === "unique" ? " unique" : "";
    entries.forEach((entry, index) => {
      const reaction = node("div", `panel-reaction${variant}`);
      reaction.textContent = entry.label || entry.id || `Role ${index + 1}`;
      reaction.title = entry.id;
      grid.append(reaction);
    });
    const note = node("div", "panel-reaction-note");
    note.textContent = "Matches server emojis by role or display name on send.";
    wrap.append(grid, note);
    return wrap;
  }

  if (field("layout").value === "select") {
    const select = node("div", "panel-select");
    const label = node("span");
    label.textContent = field("placeholder").value.trim() || "Choose a role";
    const chevron = node("span", "panel-chevron");
    chevron.textContent = "⌄";
    select.append(label, chevron);
    wrap.append(select);
    return wrap;
  }

  const grid = node("div", "panel-buttons");
  const mode = field("mode").value;
  const variant = mode === "add" ? " add" : mode === "unique" ? " unique" : "";
  entries.forEach((entry, index) => {
    const button = node("div", `panel-button${variant}`);
    button.textContent = entry.label || entry.id || `Role ${index + 1}`;
    button.title = entry.id;
    grid.append(button);
  });
  wrap.append(grid);
  return wrap;
};

const render = () => {
  const embed = buildEmbed();
  const color = normalizeHex(field("colorHex").value) || DEFAULT_COLOR;
  const panel = isPanel();
  const forum = isForum();
  const shown = panel && !hasContent(embed) ? DEFAULT_PANEL_EMBED : embed;

  previewEl.replaceChildren();

  if (forum) {
    const name = field("forumName").value.trim();
    const title = node("div", "forum-name");
    title.textContent = name || "Forum post title";
    title.classList.toggle("empty", !name);
    previewEl.append(title);

    if (forumPngUrl) {
      const image = node("img", "forum-image");
      image.src = forumPngUrl;
      image.alt = forumPng?.name ?? "Attached PNG";
      previewEl.append(image);
    }
  }

  if (hasContent(shown)) {
    previewEl.append(embedNode(shown, color));
  } else if (!forum || !forumPngUrl) {
    const placeholder = node("div", "placeholder");
    const title = node("strong");
    title.textContent = "Nothing to preview yet";
    const hint = node("span");
    hint.textContent = "Add a title, description, or field.";
    placeholder.append(title, hint);
    previewEl.append(placeholder);
  }

  if (panel) previewEl.append(panelComponentsPreview());

  const length = embedLength(shown);
  charsEl.textContent = length.toLocaleString("en-US") + " / 6,000";
  charsEl.classList.toggle("over", length > 6000);
};

const draft = () => {
  const data = {
    type: field("type").value,
    action: field("action").value,
    platform: field("platform").value,
    colorHex: field("colorHex").value,
    timestamp: field("timestamp").checked,
    mode: field("mode").value,
    layout: field("layout").value,
    fields: [],
  };
  for (const key of TEXT_KEYS) data[key] = field(key).value;
  data.roles = readRoleEntries();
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

const releaseForumPng = () => {
  if (forumPngUrl) URL.revokeObjectURL(forumPngUrl);
  forumPng = null;
  forumPngUrl = null;
  forumPngClear.hidden = true;
};

const clearForumPng = () => {
  releaseForumPng();
  forumPngInput.value = "";
};

const clearAttachments = () => {
  attachments = [];
  attachmentsInput.value = "";
  attachmentsList.replaceChildren();
  attachmentsClear.hidden = true;
};

const renderAttachments = () => {
  attachmentsList.replaceChildren();
  for (const file of attachments) {
    const item = document.createElement("li");
    item.textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MiB`;
    attachmentsList.append(item);
  }
  attachmentsClear.hidden = attachments.length === 0;
};

const schedule = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    render();
    saveDraft();
  });
};

const restore = () => {
  let data = null;

  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      data = JSON.parse(raw);
      for (const key of TEXT_KEYS) {
        if (typeof data[key] === "string") field(key).value = data[key];
      }
      const color = normalizeHex(data.colorHex) || DEFAULT_COLOR;
      field("color").value = color;
      field("colorHex").value = color;
      field("timestamp").checked = Boolean(data.timestamp);
      if (data.platform === "discord" || data.platform === "fluxer") {
        field("platform").value = data.platform;
      }
      if (data.type === "embed" || data.type === "panel" || data.type === "forum") {
        field("type").value = data.type;
      }
      if (data.action === "send" || data.action === "edit") field("action").value = data.action;
      if (data.mode === "toggle" || data.mode === "unique" || data.mode === "add") {
        field("mode").value = data.mode;
      }
      if (data.layout === "buttons" || data.layout === "select") {
        field("layout").value = data.layout;
      }
      if (Array.isArray(data.fields)) data.fields.forEach((entry) => addField(entry));
    }

    const secret = sessionStorage.getItem(SECRET_KEY);
    if (secret) field("secret").value = secret;
  } catch {}

  if (!fieldsEl.children.length) addField();
  restoreRoles(data);
  syncMode();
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

  const panel = isPanel();
  const forum = isForum();
  const editing = !forum && isEdit();
  const data = payload();
  if (!platformId().test(data.channelId)) {
    invalidate("channel", true);
    note("Enter a " + platformLabel() + " channel ID with " + idRange() + " digits.", "bad");
    field("channel").focus();
    return;
  }
  invalidate("channel", false);

  if (editing && !platformId().test(data.messageId)) {
    invalidate("message", true);
    note("Enter a " + platformLabel() + " message ID with " + idRange() + " digits.", "bad");
    field("message").focus();
    return;
  }
  invalidate("message", false);

  if (panel) {
    if (data.roles.length === 0) {
      note("Add at least one role ID.", "bad");
      firstRoleField()?.focus();
      return;
    }
    if (data.roles.length > MAX_ROLES) {
      note(`A panel can hold at most ${MAX_ROLES} roles.`, "bad");
      return;
    }
    if (new Set(data.roles).size !== data.roles.length) {
      note("Remove duplicate role IDs.", "bad");
      return;
    }
    if (!data.roles.every((role) => platformId().test(role))) {
      note(`Role IDs must have ${idRange()} digits.`, "bad");
      firstRoleField()?.focus();
      return;
    }
    const grants = data.grants ?? {};
    for (const [roleId, extra] of Object.entries(grants)) {
      if (!data.roles.includes(roleId)) {
        note("Each role grant must belong to a role on the panel.", "bad");
        return;
      }
      if (extra.includes(roleId)) {
        note("A role cannot grant itself.", "bad");
        return;
      }
      if (!extra.every((id) => platformId().test(id))) {
        note(`Grant role IDs must have ${idRange()} digits.`, "bad");
        return;
      }
    }
    if (data.mode === "unique" && Object.keys(grants).length > 0) {
      note("Grants are not supported with unique mode.", "bad");
      return;
    }
    const maxLabel = !isFluxer() && data.layout === "select" ? MAX_SELECT_LABEL : MAX_BUTTON_LABEL;
    if (Object.values(data.labels ?? {}).some((label) => label.length > maxLabel)) {
      note(`Labels must be ${maxLabel} characters or fewer.`, "bad");
      firstRoleField("label")?.focus();
      return;
    }
    if (data.embeds && embedLength(data.embeds[0]) > 6000) {
      note("The embed is over the 6,000 character limit.", "bad");
      return;
    }
  } else if (forum) {
    if (!data.name) {
      invalidate("forumName", true);
      note("Enter a post title.", "bad");
      field("forumName").focus();
      return;
    }
    invalidate("forumName", false);

    const tags = data.tags ?? [];
    if (tags.length > 5) {
      note("A forum post can have at most 5 tags.", "bad");
      field("forumTags").focus();
      return;
    }
    if (!tags.every((tag) => platformId().test(tag))) {
      note("Tag IDs must have " + idRange() + " digits.", "bad");
      field("forumTags").focus();
      return;
    }

    if (forumPng && forumPng.size > MAX_PNG) {
      note("PNG must be 20 MiB or smaller.", "bad");
      return;
    }
    if (!data.embeds?.[0] && !forumPng) {
      note("Add an embed or attach a PNG image first.", "bad");
      return;
    }
    if (data.embeds?.[0] && embedLength(data.embeds[0]) > 6000) {
      note("The embed is over the 6,000 character limit.", "bad");
      return;
    }
  } else {
    if (!hasContent(data.embeds[0])) {
      note("Add a title, description, or field first.", "bad");
      return;
    }
    if (embedLength(data.embeds[0]) > 6000) {
      note("The embed is over the 6,000 character limit.", "bad");
      return;
    }
    if (attachments.length > MAX_FILES) {
      note(`Choose at most ${MAX_FILES} files.`, "bad");
      return;
    }
    if (attachments.some((file) => file.size === 0)) {
      note("Remove empty files before sending.", "bad");
      return;
    }
    if (attachments.some((file) => file.size > MAX_FILE_SIZE)) {
      note("Each file must be 20 MiB or smaller.", "bad");
      return;
    }
    if (attachments.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_FILE_SIZE) {
      note("Combined file size must be 24 MiB or smaller.", "bad");
      return;
    }
  }

  const secret = field("secret").value.trim();
  if (!secret) {
    invalidate("secret", true);
    note("Enter the gateway secret.", "bad");
    field("secret").focus();
    return;
  }
  invalidate("secret", false);

  const path = panel ? "/roles/panel" : forum ? "/forum/posts" : editing ? "/messages" : "/send";
  sendButton.disabled = true;
  sendButton.setAttribute("aria-busy", "true");
  const busy = editing ? "Saving…" : forum ? "Creating…" : "Sending…";
  sendButton.textContent = busy;
  note(busy);

  const withImage = forum && forumPng;
  const withAttachments = !panel && !forum && !editing && attachments.length > 0;
  let headers = { "content-type": "application/json", "x-gateway-secret": secret };
  let requestBody = JSON.stringify(data);
  if (withImage || withAttachments) {
    const formData = new FormData();
    formData.set("payload_json", JSON.stringify(data));
    if (withImage) formData.append("files[0]", forumPng, forumPng.name || "image.png");
    if (withAttachments) {
      attachments.forEach((file, index) => formData.append(`files[${index}]`, file, file.name));
    }
    headers = { "x-gateway-secret": secret };
    requestBody = formData;
  }

  try {
    const response = await fetch(path, {
      method: editing ? "PATCH" : "POST",
      headers,
      body: requestBody,
      signal: AbortSignal.timeout(withImage || withAttachments ? 60000 : 15000),
    });
    const result = await response.json().catch(() => null);
    if (response.ok) {
      const platformPrefix = data.platform === "fluxer" ? "Fluxer " : "";
      if (forum) {
        const threadId = typeof result?.threadId === "string" ? result.threadId : null;
        note(
          "Created forum post in " +
            platformPrefix +
            data.channelId +
            (threadId ? ` (${threadId})` : "") +
            ".",
          "ok",
        );
      } else {
        let messageId = null;
        if (typeof result?.messageId === "string") messageId = result.messageId;
        else if (typeof result?.id === "string") messageId = result.id;

        if (messageId) {
          lastMessage = {
            id: messageId,
            type: panel ? "panel" : "embed",
            platform: data.platform === "fluxer" ? "fluxer" : "discord",
          };
          field("message").value = messageId;
          editLastButton.hidden = false;
          saveDraft();
        }

        if (editing) {
          note(
            `Updated ${panel ? "role panel" : "message"} ${messageId ?? data.messageId} in ${platformPrefix}${data.channelId}.`,
            "ok",
          );
        } else {
          note(
            (panel ? "Posted role panel to " : "Sent to ") +
              platformPrefix +
              data.channelId +
              (messageId ? ` (${messageId})` : "") +
              ".",
            "ok",
          );
        }
      }
    } else note(problem(result, response.status), "bad");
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
    syncMode();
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
  syncMode();
  jsonEl.textContent = JSON.stringify(payload(), null, 2);
  dialog.showModal();
};

const reset = () => {
  form.reset();
  clearForumPng();
  clearAttachments();
  fieldsEl.replaceChildren();
  field("color").value = DEFAULT_COLOR;
  field("colorHex").value = DEFAULT_COLOR;
  addField();
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {}
  invalidate("channel", false);
  invalidate("secret", false);
  invalidate("message", false);
  invalidate("forumName", false);
  lastMessage = null;
  editLastButton.hidden = true;
  note();
  renderRoleRows();
  syncMode();
  schedule();
  field("channel").focus();
};

form.addEventListener("input", (event) => {
  const id = event.target.id;
  if (id === "channel" || id === "secret" || id === "message" || id === "forumName") {
    invalidate(id, false);
  }
  if (id === "platform") {
    invalidate("channel", false);
    invalidate("message", false);
  }
  if (id === "type" || id === "layout" || id === "action" || id === "platform") syncMode();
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

if (addRoleButton && roleListEl) {
  addRoleButton.addEventListener("click", () => {
    const row = createRoleRow();
    roleListEl.append(row);
    syncRoleLabelLimits();
    row.querySelector('[data-role-field="id"]').focus();
    schedule();
  });

  roleListEl.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-role]");
    if (!button) return;
    button.closest(".role-row").remove();
    if (!roleListEl.children.length) {
      roleListEl.append(createRoleRow());
      syncRoleLabelLimits();
    }
    schedule();
  });
}

attachmentsInput.addEventListener("change", () => {
  attachments = Array.from(attachmentsInput.files ?? []);
  renderAttachments();
  schedule();
});

attachmentsClear.addEventListener("click", () => {
  clearAttachments();
  schedule();
});

forumPngInput.addEventListener("change", () => {
  const file = forumPngInput.files?.[0];
  releaseForumPng();
  if (!file) {
    schedule();
    return;
  }

  if (file.type !== "image/png" && !/\.png$/i.test(file.name)) {
    forumPngInput.value = "";
    note("Choose a PNG image.", "bad");
    schedule();
    return;
  }
  if (file.size > MAX_PNG) {
    forumPngInput.value = "";
    note("PNG must be 20 MiB or smaller.", "bad");
    schedule();
    return;
  }

  forumPng = file;
  forumPngUrl = URL.createObjectURL(file);
  forumPngClear.hidden = false;
  note("Attached " + file.name + ".", "ok");
  schedule();
});

forumPngClear.addEventListener("click", () => {
  clearForumPng();
  note();
  schedule();
});

document.querySelector("#json").addEventListener("click", openJson);
editLastButton.addEventListener("click", () => {
  if (!lastMessage) return;
  field("type").value = lastMessage.type;
  field("action").value = "edit";
  field("message").value = lastMessage.id;
  syncMode();
  schedule();
  note("Editing message " + lastMessage.id + ".", "ok");
});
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
