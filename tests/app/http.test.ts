import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, approveBodySchema, checkRequest, parseJsonBody, previewBodySchema, proposeBodySchema } from "../../src/app/services";

const ok = { contentType: "application/json", contentLength: "120", origin: "https://sauce.example", host: "sauce.example" };

describe("checkRequest", () => {
  it("lets a same-site JSON request through", () => {
    expect(checkRequest(ok)).toBeNull();
    expect(checkRequest({ ...ok, contentType: "application/json; charset=utf-8" })).toBeNull();
    expect(checkRequest({ ...ok, origin: "http://localhost:3000", host: "localhost:3000" })).toBeNull();
  });

  it("lets a request without an Origin through (not a browser, so it has no cookies to misuse)", () => {
    expect(checkRequest({ ...ok, origin: null })).toBeNull();
  });

  it("refuses a request from another site", () => {
    for (const origin of ["https://evil.example", "https://sauce.example.evil.example", "http://sauce.example:8080", "null", "not a url"]) {
      expect(checkRequest({ ...ok, origin }), origin).toMatchObject({ code: "forbidden" });
    }
    expect(checkRequest({ ...ok, host: null })).toMatchObject({ code: "forbidden" });
  });

  it("refuses anything that is not JSON, which is what a plain form from another site would send", () => {
    for (const contentType of [null, "", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonp"]) {
      expect(checkRequest({ ...ok, contentType }), String(contentType)).toMatchObject({ code: "invalid_input" });
    }
  });

  it("refuses a body that says it is too big", () => {
    expect(checkRequest({ ...ok, contentLength: String(MAX_BODY_BYTES) })).toBeNull();
    expect(checkRequest({ ...ok, contentLength: String(MAX_BODY_BYTES + 1) })).toMatchObject({ code: "invalid_input" });
    expect(checkRequest({ ...ok, contentLength: "lots" })).toMatchObject({ code: "invalid_input" });
    expect(checkRequest({ ...ok, contentLength: null })).toBeNull();
  });
});

describe("parseJsonBody", () => {
  it("reads the three request bodies", () => {
    expect(parseJsonBody('{"recipeId":"r1","versionId":"v1","prompt":"make it vegan"}', proposeBodySchema)).toEqual({ ok: true, value: { recipeId: "r1", versionId: "v1", prompt: "make it vegan" } });
    expect(parseJsonBody('{"proposalId":"p1","keep":[0,2]}', previewBodySchema)).toMatchObject({ ok: true });
    expect(parseJsonBody('{"proposalId":"p1","keep":[0],"name":"Mine"}', approveBodySchema)).toMatchObject({ ok: true });
  });

  it("refuses bodies that are broken, too big, or carry anything extra, with a plain message", () => {
    expect(parseJsonBody("{not json", proposeBodySchema)).toMatchObject({ ok: false, error: { code: "invalid_input", message: "That request was not valid JSON." } });
    expect(parseJsonBody(`{"recipeId":"r1","versionId":"v1","prompt":"${"x".repeat(MAX_BODY_BYTES)}"}`, proposeBodySchema)).toMatchObject({ ok: false, error: { message: "That request is too large." } });
    const extra = parseJsonBody('{"proposalId":"p1","keep":[0],"name":"Mine","ops":[{"type":"set_title","title":"HACKED"}]}', approveBodySchema);
    expect(extra).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(extra)).not.toContain("ops");
    for (const bad of ["null", "[]", '"text"', '{"recipeId":5,"versionId":"v1","prompt":"x"}', '{"recipeId":"","versionId":"v1","prompt":"x"}']) {
      expect(parseJsonBody(bad, proposeBodySchema).ok, bad).toBe(false);
    }
  });

  it("counts bytes, not characters, for the size limit", () => {
    const emoji = "🍝".repeat(Math.ceil(MAX_BODY_BYTES / 4) + 1); // 4 bytes each, fewer characters than the limit
    expect(emoji.length).toBeLessThan(MAX_BODY_BYTES);
    expect(parseJsonBody(JSON.stringify({ recipeId: "r", versionId: "v", prompt: emoji }), proposeBodySchema)).toMatchObject({ ok: false });
  });
});
