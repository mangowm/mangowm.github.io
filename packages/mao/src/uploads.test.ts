import { describe, expect, it } from "vite-plus/test";
import { readMultipartRequest, type MultipartResult } from "./uploads.ts";

const payload = { channelId: "123456789012345678", embeds: [{ title: "hello" }] };

function multipart(
  entries: [string, Blob, string][],
  {
    payloads = [JSON.stringify(payload)],
    headers = {},
  }: { payloads?: string[]; headers?: Record<string, string> } = {},
) {
  const form = new FormData();
  for (const value of payloads) form.append("payload_json", value);
  for (const [name, value, filename] of entries) {
    form.append(name, value, filename);
  }
  return new Request("https://worker.test/upload", {
    method: "POST",
    headers,
    body: form,
  });
}

function filesOf(result: MultipartResult) {
  if (result.error !== undefined) throw new Error(result.error);
  return result.files;
}

describe("readMultipartRequest", () => {
  it("parses JSON requests with no files", async () => {
    const request = new Request("https://worker.test/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

    await expect(readMultipartRequest(request)).resolves.toEqual({ body: payload, files: [] });
  });

  it("parses and normalizes indexed files", async () => {
    const request = multipart([
      ["files[1]", new Blob(["second"]), "second.txt"],
      ["files[0]", new Blob(["first"]), "first.txt"],
    ]);
    const result = await readMultipartRequest(request);

    expect(result.error).toBeUndefined();
    expect(filesOf(result).map(({ filename }) => filename)).toEqual(["first.txt", "second.txt"]);
    expect(new TextDecoder().decode(filesOf(result)[0].data)).toBe("first");
  });

  it("accepts unique sparse file indexes and returns files in index order", async () => {
    const result = await readMultipartRequest(
      multipart([
        ["files[42]", new Blob(["second"]), "second.txt"],
        ["files[7]", new Blob(["first"]), "first.txt"],
      ]),
    );

    expect(result.error).toBeUndefined();
    expect(filesOf(result).map(({ filename }) => filename)).toEqual(["first.txt", "second.txt"]);
  });

  it("requires exactly one valid payload_json", async () => {
    const duplicate = await readMultipartRequest(
      multipart([], { payloads: ["not json", JSON.stringify(payload)] }),
    );
    expect(duplicate.error).toBe("payload_json must appear once");

    const nonString = await readMultipartRequest(
      multipart([["payload_json", new Blob(["{}"]), "payload.json"]], { payloads: [] }),
    );
    expect(nonString.error).toBe("invalid payload_json");
  });

  it("rejects malformed or oversized declared multipart request lengths", async () => {
    const invalid = await readMultipartRequest(
      multipart([], { headers: { "content-length": "nope" } }),
    );
    expect(invalid.error).toBe("invalid content-length");

    const tooLarge = await readMultipartRequest(
      multipart([], { headers: { "content-length": String(26 * 1024 * 1024) } }),
    );
    expect(tooLarge.error).toBe("multipart request must be 25 MiB or smaller");
  });

  it("rejects duplicate indexes and unknown multipart fields", async () => {
    const duplicate = await readMultipartRequest(
      multipart([
        ["files[0]", new Blob(["a"]), "a.txt"],
        ["files[0]", new Blob(["b"]), "b.txt"],
      ]),
    );
    expect(duplicate.error).toBe("duplicate file index");

    const unknown = await readMultipartRequest(multipart([["file", new Blob(["a"]), "a.txt"]]));
    expect(unknown.error).toBe("file fields must use files[n] names");
  });

  it("enforces per-file limits", async () => {
    const tooLarge = await readMultipartRequest(
      multipart([["files[0]", new Blob([new Uint8Array(21 * 1024 * 1024)]), "large.bin"]]),
    );
    expect(tooLarge.error).toBe("each file must be 20 MiB or smaller");
  });

  it("rejects multipart bodies above the file-byte ceiling when length is unavailable", async () => {
    const request = multipart([
      ["files[0]", new Blob([new Uint8Array(20 * 1024 * 1024)]), "a.bin"],
      ["files[1]", new Blob([new Uint8Array(6 * 1024 * 1024)]), "b.bin"],
    ]);
    const result = await readMultipartRequest(request);

    expect(result.error).toBe("multipart request must be 25 MiB or smaller");
  });
});
