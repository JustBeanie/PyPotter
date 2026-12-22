/* Hand-written API client. Nothing generates this file: update it when the backend contract changes. */
import type { Recognition } from "../api";


export class ApiTokenRequired extends Error {}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

let apiToken = "";

export function setApiToken(value: string) {
  apiToken = value;
}

async function apiFetch(url: string, request?: RequestInit): Promise<Response> {
  const headers = new Headers(request?.headers);
  if (apiToken) headers.set("Authorization", "Bearer " + apiToken);
  const response = await fetch(url, { ...request, headers });
  if (response.status === 401) throw new ApiTokenRequired("Enter your PyPotter API token.");
  return response;
}

async function readResult<T>(response: Response, fallback: string): Promise<T> {
  // A proxy or crashed server can answer with plain text or HTML.
  const body: unknown = await response.json().catch(() => null);
  if (response.ok && body !== null) return body as T;
  if (response.status === 413) throw new ApiError("The upload is too large. Choose smaller images.", 413);
  const { message, detail } = (body ?? {}) as { message?: unknown; detail?: unknown };
  const text = typeof message === "string" ? message : typeof detail === "string" ? detail : fallback;
  throw new ApiError(text, response.status);
}

export async function postRecognition(payload: { spell?: string; image_base64?: string }): Promise<Recognition> {
  const response = await apiFetch("/api/v1/recognitions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return readResult<Recognition>(response, "Recognition failed.");
}

export async function getRecognitions(): Promise<Recognition[]> {
  const response = await apiFetch("/api/v1/recognitions");
  if (!response.ok) throw new Error("History could not be loaded.");
  return ((await response.json()) as { items: Recognition[] }).items;
}

export async function getSpells(): Promise<string[]> {
  const response = await apiFetch("/api/v1/spells");
  if (!response.ok) throw new Error("Spells could not be loaded.");
  return (await response.json()) as string[];
}

export async function postTraining(payload: { name: string; images: string[] }): Promise<{ spell: string; added: number }> {
  const response = await apiFetch("/api/v1/spells/train", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return readResult<{ spell: string; added: number }>(response, "Training failed.");
}
