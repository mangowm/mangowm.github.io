import { post, postFiles } from "./discord.js";
import { buildEmbeds } from "./embed.js";
import { json } from "./responses.js";

const CHANNEL = /^\d{17,20}$/;
const MAX_FILES = 10;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_TOTAL_FILE_SIZE = 25 * 1024 * 1024;

export async function sendMessage(request, env) {
  const parsed = await readRequest(request);
  if (parsed.error) return bad(parsed.error);

  const { body, files } = parsed;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return bad("expected an object");
  }

  const { channelId, embeds } = body;
  if (typeof channelId !== "string" || !CHANNEL.test(channelId)) {
    return bad("invalid channelId");
  }

  const unknown = Object.keys(body).filter((key) => key !== "channelId" && key !== "embeds");
  if (unknown.length > 0) {
    return bad(`unsupported fields: ${unknown.join(", ")}`);
  }

  const built = buildEmbeds(embeds);
  if (built.error) return bad(built.error);

  let response;
  try {
    const payload = {
      embeds: built.embeds,
      ...(files.length > 0
        ? { attachments: files.map((file, id) => ({ id, filename: file.filename })) }
        : {}),
    };
    response =
      files.length > 0
        ? await postFiles(env, channelId, payload, files)
        : await post(env, channelId, payload);
  } catch (error) {
    console.error("send failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}

async function readRequest(request) {
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    try {
      return { body: await request.json(), files: [] };
    } catch {
      return { error: "invalid json" };
    }
  }

  let data;
  try {
    data = await request.formData();
  } catch {
    return { error: "invalid form data" };
  }

  const payload = data.get("payload_json");
  if (typeof payload !== "string") return { error: "missing payload_json" };

  let body;
  try {
    body = JSON.parse(payload);
  } catch {
    return { error: "invalid payload_json" };
  }

  const fileIndexes = [...data.keys()]
    .filter((key) => key !== "payload_json")
    .map((key) => {
      const match = /^files\[(\d+)\]$/.exec(key);
      return match ? Number(match[1]) : NaN;
    });
  if (fileIndexes.some((index) => !Number.isInteger(index))) {
    return { error: "file fields must use files[n] names" };
  }
  if (fileIndexes.length > MAX_FILES) return { error: `at most ${MAX_FILES} files are supported` };
  if (new Set(fileIndexes).size !== fileIndexes.length) return { error: "duplicate file index" };

  const files = [];
  let totalSize = 0;
  for (const index of fileIndexes.sort((a, b) => a - b)) {
    const upload = data.get(`files[${index}]`);
    if (!upload || typeof upload === "string" || typeof upload.arrayBuffer !== "function") {
      return { error: "invalid file" };
    }
    if (upload.size === 0) return { error: "file is empty" };
    if (upload.size > MAX_FILE_SIZE) return { error: "each file must be 10 MiB or smaller" };

    const filename = upload.name.trim();
    if (!filename) return { error: "file must have a filename" };

    totalSize += upload.size;
    if (totalSize > MAX_TOTAL_FILE_SIZE)
      return { error: "total file size must be 25 MiB or smaller" };

    files.push({
      data: new Uint8Array(await upload.arrayBuffer()),
      type: upload.type || "application/octet-stream",
      filename,
    });
  }

  return { body, files };
}

function bad(error) {
  return json({ error }, 400);
}
