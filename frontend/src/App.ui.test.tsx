// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { setApiToken } from "./generated/client";

type Handler = (body: any, request?: RequestInit) => Response | Promise<Response>;

const cast = { id: 1, spell: "incendio", confidence: null, source: "web", created_at: "2026-01-01T00:00:00Z" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let routes: Record<string, Handler>;
let calls: { route: string; body: any }[];
const context = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() };

beforeEach(() => {
  calls = [];
  routes = {
    "GET /api/v1/recognitions": () => json({ items: [] }),
    "GET /api/v1/spells": () => json(["incendio", "reparo"]),
    "POST /api/v1/recognitions": () => json(cast, 201),
    "POST /api/v1/spells/train": () => json({ spell: "reparo", added: 1 }, 201),
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, request?: RequestInit) => {
    const route = `${request?.method ?? "GET"} ${url}`;
    const body = request?.body ? JSON.parse(String(request.body)) : undefined;
    calls.push({ route, body });
    return routes[route](body, request);
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  setApiToken("");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderApp() {
  render(<App />);
  await screen.findByRole("option", { name: "Create a new spell" });
  await act(async () => {});
}

const posts = (route: string) => calls.filter((call) => call.route === route);
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const png = (name = "wand.png") => new File(["x"], name, { type: "image/png" });
const choose = (label: string, ...files: File[]) => fireEvent.change(input(label), { target: { files } });
const selectSpell = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const imageLabel = "Or upload a trained wand image";
const trainingLabel = "Or upload wand path images";

async function saveTraining() {
  selectSpell("Spell to train", "reparo");
  choose(trainingLabel, png());
  press(/save training examples/i);
  await screen.findByText(/1 gesture example saved for reparo/);
}

describe("casting", () => {
  it("still sends the chosen image after training is saved", async () => {
    await renderApp();
    choose(imageLabel, png());
    await saveTraining();
    press(/cast spell/i);
    await waitFor(() => expect(posts("POST /api/v1/recognitions")).toHaveLength(1));
    expect(posts("POST /api/v1/recognitions")[0].body).toEqual({ image_base64: "data:image/png;base64,eA==" });
  });

  it("sends the image even when cast is pressed before any read could finish", async () => {
    await renderApp();
    choose(imageLabel, png());
    press(/cast spell/i);
    await waitFor(() => expect(posts("POST /api/v1/recognitions")).toHaveLength(1));
  });

  it("drops the image when the selection is emptied", async () => {
    await renderApp();
    choose(imageLabel, png());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    choose(imageLabel);
    press(/cast spell/i);
    expect((await screen.findByRole("alert")).textContent).toBe("Choose a spell or upload a wand image before casting.");
    expect(posts("POST /api/v1/recognitions")).toHaveLength(0);
  });

  it("replaces the file input when a spell is chosen", async () => {
    await renderApp();
    const before = input(imageLabel);
    choose(imageLabel, png());
    selectSpell("Spell", "incendio");
    expect(input(imageLabel)).not.toBe(before);
    press(/cast spell/i);
    await waitFor(() => expect(posts("POST /api/v1/recognitions")).toHaveLength(1));
    expect(posts("POST /api/v1/recognitions")[0].body).toEqual({ spell: "incendio" });
  });

  it.each([
    ["a GIF", new File(["x"], "wand.gif", { type: "image/gif" }), "Choose a PNG or JPEG image."],
    ["an image over 4 MB", new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }), "The image is too large. Keep it under 4 MB."],
  ])("rejects %s", async (_name, file, expected) => {
    await renderApp();
    choose(imageLabel, file);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    press(/cast spell/i);
    expect((await screen.findByRole("alert")).textContent).toBe(expected);
    expect(posts("POST /api/v1/recognitions")).toHaveLength(0);
  });

  it("says a 502 cast was saved and shows it in history", async () => {
    let saved = false;
    routes["GET /api/v1/recognitions"] = () => json({ items: saved ? [cast] : [] });
    routes["POST /api/v1/recognitions"] = () => { saved = true; return json({ message: "Home Assistant request failed." }, 502); };
    await renderApp();
    selectSpell("Spell", "incendio");
    press(/cast spell/i);
    expect((await screen.findByRole("alert")).textContent).toBe("Your cast was saved, but Home Assistant did not respond.");
    await screen.findByText("1 saved");
  });

  it("does not claim a save for a proxy's 502", async () => {
    routes["POST /api/v1/recognitions"] = () => new Response("<html>Bad Gateway</html>", { status: 502 });
    await renderApp();
    selectSpell("Spell", "incendio");
    press(/cast spell/i);
    expect((await screen.findByRole("alert")).textContent).toBe("Recognition failed.");
  });
});

describe("history", () => {
  it("shows loading, then the empty text only once history has loaded", async () => {
    let finish!: (response: Response) => void;
    routes["GET /api/v1/recognitions"] = () => new Promise<Response>((resolve) => { finish = resolve; });
    render(<App />);
    screen.getByText("Loading recent casts…");
    expect(screen.queryByText("Your first cast will appear here.")).toBeNull();
    await act(async () => finish(json({ items: [] })));
    await screen.findByText("Your first cast will appear here.");
  });

  it("reports a failed load and still shows a later cast", async () => {
    routes["GET /api/v1/recognitions"] = () => json({}, 500);
    await renderApp();
    await screen.findByText("History is unavailable right now.");
    expect(screen.queryByText("Your first cast will appear here.")).toBeNull();
    selectSpell("Spell", "incendio");
    press(/cast spell/i);
    await screen.findByRole("status");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    screen.getByText("History is unavailable right now.");
  });
});

describe("gesture pad", () => {
  const pad = () => screen.getByRole("img", { name: "Draw one wand gesture" });
  const main = { pointerId: 1, isPrimary: true, button: 0 };
  const other = { pointerId: 2, isPrimary: false, button: 0 };
  const samples = () => screen.queryAllByAltText(/Drawn example/);
  const stroke = (pointer: object) => {
    fireEvent.pointerDown(pad(), pointer);
    fireEvent.pointerMove(pad(), pointer);
    fireEvent.pointerUp(pad(), pointer);
  };

  it("records one example for a primary stroke", async () => {
    await renderApp();
    stroke(main);
    expect(samples()).toHaveLength(1);
  });

  it.each([["a secondary pointer", other], ["the right button", { ...main, button: 2 }]])("ignores %s", async (_name, pointer) => {
    await renderApp();
    stroke(pointer);
    expect(samples()).toHaveLength(0);
  });

  it("ignores other pointers during a stroke", async () => {
    await renderApp();
    fireEvent.pointerDown(pad(), main);
    fireEvent.pointerDown(pad(), { ...main, pointerId: 3 });
    fireEvent.pointerMove(pad(), other);
    fireEvent.pointerUp(pad(), other);
    fireEvent.pointerCancel(pad(), other);
    expect(samples()).toHaveLength(0);
    fireEvent.pointerMove(pad(), main);
    fireEvent.pointerUp(pad(), main);
    expect(samples()).toHaveLength(1);
  });

  it.each(["pointerCancel", "lostPointerCapture"] as const)("recovers after %s", async (event) => {
    await renderApp();
    fireEvent.pointerDown(pad(), main);
    fireEvent.pointerMove(pad(), main);
    fireEvent[event](pad(), main);
    fireEvent.pointerUp(pad(), main);
    expect(samples()).toHaveLength(0);
    stroke({ ...main, pointerId: 4 });
    expect(samples()).toHaveLength(1);
  });
});

describe("training", () => {
  it.each(["spell", "files", "drawing"])("clears the message when the %s changes", async (change) => {
    await renderApp();
    await saveTraining();
    if (change === "spell") selectSpell("Spell to train", "incendio");
    if (change === "files") choose(trainingLabel, png());
    if (change === "drawing") {
      const pad = screen.getByRole("img", { name: "Draw one wand gesture" });
      const pointer = { pointerId: 1, isPrimary: true, button: 0 };
      fireEvent.pointerDown(pad, pointer);
      fireEvent.pointerMove(pad, pointer);
      fireEvent.pointerUp(pad, pointer);
    }
    expect(screen.queryByText(/gesture example saved/)).toBeNull();
  });

  it("disables every control while saving", async () => {
    let finish!: (response: Response) => void;
    routes["POST /api/v1/spells/train"] = () => new Promise<Response>((resolve) => { finish = resolve; });
    await renderApp();
    choose(trainingLabel, png());
    fireEvent.change(screen.getByLabelText("New spell name"), { target: { value: "lumos" } });
    press(/save training examples/i);
    const controls = [input(trainingLabel), screen.getByLabelText("Spell to train"), screen.getByLabelText("New spell name"), screen.getByRole("button", { name: "Saving examples…" })];
    for (const control of controls) expect(control.matches(":disabled")).toBe(true);
    await waitFor(() => expect(finish).toBeDefined());
    await act(async () => finish(json({ spell: "lumos", added: 1 }, 201)));
    expect(input(trainingLabel).matches(":disabled")).toBe(false);
  });
});

describe("API token", () => {
  it("prompts on 401, rejects a wrong token, then accepts the right one", async () => {
    const guarded = (body: unknown): Handler => (_body, request) =>
      new Headers(request?.headers).get("Authorization") === "Bearer right" ? json(body) : json({}, 401);
    routes["GET /api/v1/recognitions"] = guarded({ items: [cast] });
    routes["GET /api/v1/spells"] = guarded(["incendio"]);
    render(<App />);
    const field = await screen.findByLabelText("PyPotter API token");
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(field, { target: { value: "wrong" } });
    press(/connect/i);
    expect((await screen.findByRole("alert")).textContent).toBe("Check your PyPotter API token and try again.");

    fireEvent.change(screen.getByLabelText("PyPotter API token"), { target: { value: " right " } });
    press(/connect/i);
    await screen.findByText("1 saved");
    expect(screen.queryByLabelText("PyPotter API token")).toBeNull();
  });
});
