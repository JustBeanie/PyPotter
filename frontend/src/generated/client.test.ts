import { afterEach, describe, expect, it, vi } from "vitest";
import { postRecognition, postTraining } from "./client";

function respond(status: number, body: string) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
}

const calls = [
  ["postRecognition", () => postRecognition({ spell: "incendio" }), "Recognition failed."],
  ["postTraining", () => postTraining({ name: "lumos", images: [] }), "Training failed."],
] as const;

afterEach(() => vi.unstubAllGlobals());

describe.each(calls)("%s errors", (_name, call, fallback) => {
  it("uses the fallback text for a plain-text 500", async () => {
    respond(500, "Internal Server Error");
    await expect(call()).rejects.toMatchObject({ message: fallback, status: 500 });
  });

  it("uses a string message or detail", async () => {
    respond(422, JSON.stringify({ message: "Unknown spell." }));
    await expect(call()).rejects.toThrow("Unknown spell.");
    respond(422, JSON.stringify({ detail: "Bad image." }));
    await expect(call()).rejects.toThrow("Bad image.");
  });

  it("ignores a detail that is not a string", async () => {
    respond(422, JSON.stringify({ detail: [{ msg: "nope" }] }));
    await expect(call()).rejects.toMatchObject({ message: fallback });
  });

  it("explains a 413", async () => {
    respond(413, JSON.stringify({ code: "body_too_large" }));
    await expect(call()).rejects.toThrow("The upload is too large. Choose smaller images.");
  });
});
