const DEFAULT_MAX_FILES = 10;
const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024;
const DEFAULT_MAX_REQUEST_SIZE = 25 * 1024 * 1024;

export type UploadFile = {
  data: Uint8Array;
  type: string;
  filename: string;
};

export type MultipartResult =
  | { body: unknown; files: UploadFile[]; error?: undefined }
  | { error: string; body?: undefined; files?: undefined };

export type MultipartOptions = {
  maxFiles?: number;
  maxFileSize?: number;
  maxRequestSize?: number;
  fileLabel?: string;
};

export async function readMultipartRequest(
  request: Request,
  {
    maxFiles = DEFAULT_MAX_FILES,
    maxFileSize = DEFAULT_MAX_FILE_SIZE,
    maxRequestSize = DEFAULT_MAX_REQUEST_SIZE,
    fileLabel = "file",
  }: MultipartOptions = {},
): Promise<MultipartResult> {
  const contentType = request.headers.get("content-type") ?? "";
  const isMultipart = /^multipart\/form-data(?:\s*;|$)/i.test(contentType);
  if (!isMultipart) {
    try {
      return { body: await request.json(), files: [] };
    } catch {
      return { error: "invalid json" };
    }
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) return { error: "invalid content-length" };
    const length = Number(contentLength);
    if (!Number.isSafeInteger(length)) return { error: "invalid content-length" };
    if (length > maxRequestSize) return { error: requestSizeError(maxRequestSize) };
  }

  const boundary = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!boundary || !(boundary[1] ?? boundary[2])) return { error: "invalid form data" };

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { error: "invalid form data" };
  }

  const payloadEntries = form.getAll("payload_json");
  if (payloadEntries.length !== 1) {
    return {
      error: payloadEntries.length === 0 ? "missing payload_json" : "payload_json must appear once",
    };
  }

  const [payload] = payloadEntries;
  if (typeof payload !== "string") return { error: "invalid payload_json" };

  let body: unknown;
  try {
    body = JSON.parse(payload);
  } catch {
    return { error: "invalid payload_json" };
  }

  const parts = [...form.entries()].filter(([name]) => name !== "payload_json");
  const files: { index: number; upload: File }[] = [];
  const seenIndexes = new Set<number>();
  for (const [name, value] of parts) {
    const match = /^files\[(0|[1-9]\d*)\]$/.exec(name);
    if (!match) return { error: "file fields must use files[n] names" };
    const index = Number(match[1]);
    if (!Number.isSafeInteger(index)) return { error: "invalid file index" };
    if (seenIndexes.has(index)) return { error: "duplicate file index" };
    seenIndexes.add(index);
    if (typeof value === "string" || typeof value.arrayBuffer !== "function") {
      return { error: `invalid ${fileLabel}` };
    }
    files.push({ index, upload: value });
  }

  if (files.length > maxFiles) {
    const label = maxFiles === 1 ? "file is" : "files are";
    return { error: `at most ${maxFiles} ${label} supported` };
  }
  files.sort((a, b) => a.index - b.index);

  const normalized: UploadFile[] = [];
  let totalFileSize = 0;
  for (const { upload } of files) {
    if (upload.size === 0) return { error: `${fileLabel} is empty` };
    if (upload.size > maxFileSize) {
      return { error: `each ${fileLabel} must be ${formatMiB(maxFileSize)} MiB or smaller` };
    }

    const filename = upload.name.trim();
    if (!filename) return { error: `${fileLabel} must have a filename` };

    totalFileSize += upload.size;
    if (contentLength === null && totalFileSize > maxRequestSize) {
      return { error: requestSizeError(maxRequestSize) };
    }

    normalized.push({
      data: new Uint8Array(await upload.arrayBuffer()),
      type: upload.type || "application/octet-stream",
      filename,
    });
  }

  return { body, files: normalized };
}

function requestSizeError(bytes: number): string {
  return `multipart request must be ${formatMiB(bytes)} MiB or smaller`;
}

function formatMiB(bytes: number): number {
  return bytes / (1024 * 1024);
}
