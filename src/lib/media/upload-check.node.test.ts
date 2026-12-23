import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  ALLOWED_UPLOAD_PREFIXES,
  checkUpload,
  formatMegabytes,
  MAX_UPLOAD_BYTES,
  problemFromResponse,
} from "./upload-check";

describe("checkUpload", () => {
  it("refuses files over the limit before upload", () => {
    expect(
      checkUpload({ size: MAX_UPLOAD_BYTES + 1, type: "image/png" }),
    ).toEqual({
      kind: "too_large",
      maxBytes: MAX_UPLOAD_BYTES,
    });
  });
  it("refuses types the server rejects, but lets unknown types through", () => {
    expect(checkUpload({ size: 10, type: "text/plain" })).toEqual({
      kind: "type",
      type: "text/plain",
    });
    expect(checkUpload({ size: 10, type: "" })).toBeNull();
    expect(checkUpload({ size: 10, type: "image/webp" })).toBeNull();
    expect(checkUpload({ size: 10, type: "application/pdf" })).toBeNull();
  });
});

describe("problemFromResponse", () => {
  it("never returns the raw JSON body", () => {
    expect(
      problemFromResponse(
        415,
        '{"message":"Unsupported content type: text/plain"}',
      ),
    ).toEqual({
      kind: "type",
      type: "text/plain",
    });
    expect(
      problemFromResponse(413, '{"message":"File exceeds 10485760 bytes"}'),
    ).toMatchObject({
      kind: "too_large",
    });
    expect(problemFromResponse(500, "<html>oops</html>")).toEqual({
      kind: "server",
      status: 500,
      message: null,
    });
  });
});

describe("limits mirror the upload endpoint", () => {
  const server = readFileSync(
    new URL("../../routes/api/media/+server.ts", import.meta.url),
    "utf8",
  );
  it("size", () => {
    expect(server).toMatch(/MAX_UPLOAD_BYTES = 10 \* 1024 \* 1024/);
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
    expect(formatMegabytes(MAX_UPLOAD_BYTES)).toBe("10 MB");
  });
  it("types", () => {
    for (const p of ALLOWED_UPLOAD_PREFIXES) expect(server).toContain(`"${p}"`);
  });
});
