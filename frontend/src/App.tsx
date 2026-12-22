import { FormEvent, PointerEvent, useEffect, useRef, useState } from "react";
import { history, recognize, Recognition, spells, trainSpell } from "./api";
import { ApiError, ApiTokenRequired, setApiToken } from "./generated/client";

export const trainedSpells = ["aguamenti", "alohomora", "incendio", "locomotor", "reparo", "revelio", "silencio", "specialis_revelio", "tarantallegra"];

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

const imageTypes = ["image/png", "image/jpeg"];
const maxImageBytes = 4 * 1024 * 1024;

function mergeCasts(current: Recognition[], incoming: Recognition[]): Recognition[] {
  const byId = new Map([...current, ...incoming].map((item) => [item.id, item]));
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 20);
}

function label(name: string): string { return name.replaceAll("_", " "); }

function GesturePad({ onSample, disabled }: { onSample: (image: string) => void; disabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activePointer = useRef<number | null>(null);
  const moved = useRef(false);

  function clear() {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  useEffect(clear, []);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * canvas.width / bounds.width, y: (event.clientY - bounds.top) * canvas.height / bounds.height };
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || activePointer.current !== null || !event.isPrimary || event.button !== 0) return;
    const context = event.currentTarget.getContext("2d");
    if (!context) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    clear();
    const { x, y } = point(event);
    context.beginPath(); context.moveTo(x, y);
    context.strokeStyle = "#fff"; context.lineWidth = 16;
    context.lineCap = "round"; context.lineJoin = "round";
    activePointer.current = event.pointerId; moved.current = false;
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== activePointer.current) return;
    const context = event.currentTarget.getContext("2d");
    if (!context) return;
    const { x, y } = point(event);
    context.lineTo(x, y); context.stroke();
    moved.current = true;
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== activePointer.current) return;
    activePointer.current = null;
    if (moved.current && !disabled) onSample(event.currentTarget.toDataURL("image/png"));
    clear();
  }

  // Also runs after a normal pointerup, by which time no stroke is active.
  function abandon(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== activePointer.current) return;
    activePointer.current = null;
    clear();
  }

  return <canvas ref={canvasRef} className="gesture-pad" width={300} height={300} role="img" aria-label="Draw one wand gesture" onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={abandon} onLostPointerCapture={abandon} />;
}

export function App() {
  const [tokenRequired, setTokenRequired] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenAttempt, setTokenAttempt] = useState(0);
  const [tokenMessage, setTokenMessage] = useState("");
  const [availableSpells, setAvailableSpells] = useState(trainedSpells);
  const [spell, setSpell] = useState("");
  const [imageFile, setImageFile] = useState<File | undefined>();
  const [imageInputKey, setImageInputKey] = useState(0);
  const [result, setResult] = useState<Recognition | null>(null);
  const [recent, setRecent] = useState<Recognition[]>([]);
  const [historyState, setHistoryState] = useState<"loading" | "error" | "ready">("loading");
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [trainingChoice, setTrainingChoice] = useState("__new__");
  const [newName, setNewName] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [drawnSamples, setDrawnSamples] = useState<string[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [trainingStatus, setTrainingStatus] = useState<"idle" | "loading" | "error" | "success">("idle");
  const [trainingMessage, setTrainingMessage] = useState("");

  useEffect(() => {
    let current = true;
    setHistoryState("loading");
    Promise.allSettled([history(), spells()]).then(([historyResult, spellsResult]) => {
      if (!current) return;
      const denied = [historyResult, spellsResult].some(
        (result) => result.status === "rejected" && result.reason instanceof ApiTokenRequired,
      );
      if (denied) {
        setTokenRequired(true);
        if (tokenAttempt > 0) setTokenMessage("Check your PyPotter API token and try again.");
        return;
      }
      if (historyResult.status === "fulfilled") {
        setRecent((items) => mergeCasts(items, historyResult.value));
        setHistoryState("ready");
      } else setHistoryState("error");
      if (spellsResult.status === "fulfilled") setAvailableSpells(spellsResult.value);
      else setTrainingMessage("Spell list is unavailable right now.");
      if (historyResult.status === "fulfilled" || spellsResult.status === "fulfilled") {
        setTokenRequired(false);
        setTokenInput("");
      } else if (tokenAttempt > 0) {
        setTokenMessage("PyPotter is unavailable. Try again when it is online.");
      }
    });
    return () => { current = false; };
  }, [tokenAttempt]);

  function requireToken() {
    // The token screen unmounts the file input, so drop its selection with it.
    setImageFile(undefined);
    setTokenRequired(true);
  }

  function resetTraining() {
    setTrainingStatus("idle");
    setTrainingMessage("");
  }

  function refreshHistory() {
    history().then((items) => {
      setRecent((current) => mergeCasts(current, items));
      setHistoryState("ready");
    }).catch((error) => { if (error instanceof ApiTokenRequired) requireToken(); });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const image = spell ? undefined : imageFile;
    if (!spell && !image) { setStatus("error"); setMessage("Choose a spell or upload a wand image before casting."); return; }
    if (image && !imageTypes.includes(image.type)) { setStatus("error"); setMessage("Choose a PNG or JPEG image."); return; }
    if (image && image.size > maxImageBytes) { setStatus("error"); setMessage("The image is too large. Keep it under 4 MB."); return; }
    setStatus("loading"); setMessage(""); setResult(null);
    try {
      const item = await recognize(image ? { image_base64: await readImage(image) } : { spell });
      setResult(item); setRecent((items) => mergeCasts(items, [item])); setStatus("idle");
    } catch (error) {
      setStatus("error");
      if (error instanceof ApiTokenRequired) { requireToken(); setMessage(error.message); return; }
      // The server saves a cast before it calls Home Assistant, so a failed request can still add history.
      // Match the message too: a proxy's own 502 does not mean the cast was saved.
      const savedWithoutHomeAssistant = error instanceof ApiError && error.status === 502 && error.message === "Home Assistant request failed.";
      setMessage(savedWithoutHomeAssistant ? "Your cast was saved, but Home Assistant did not respond." : error instanceof Error ? error.message : "Recognition failed.");
      refreshHistory();
    }
  }

  async function submitTraining(event: FormEvent) {
    event.preventDefault();
    const name = trainingChoice === "__new__" ? newName.trim() : trainingChoice;
    if (!name) { setTrainingStatus("error"); setTrainingMessage("Enter a name for your new spell."); return; }
    const count = files.length + drawnSamples.length;
    if (count < 1 || count > 5) { setTrainingStatus("error"); setTrainingMessage("Draw or choose 1 to 5 gesture examples."); return; }
    if (files.some((file) => !imageTypes.includes(file.type))) { setTrainingStatus("error"); setTrainingMessage("Choose PNG or JPEG images."); return; }
    if (files.some((file) => file.size > maxImageBytes) || files.reduce((total, file) => total + file.size, 0) > 5.5 * 1024 * 1024) {
      setTrainingStatus("error"); setTrainingMessage("Images are too large. Keep each under 4 MB and the group under 5.5 MB."); return;
    }
    setTrainingStatus("loading"); setTrainingMessage("");
    try {
      const images = [...drawnSamples, ...await Promise.all(files.map(readImage))];
      const saved = await trainSpell({ name, images });
      setAvailableSpells((items) => [...new Set([...items, saved.spell])].sort());
      setTrainingChoice(saved.spell); setNewName("");
      setFiles([]); setDrawnSamples([]); setFileInputKey((key) => key + 1);
      setTrainingStatus("success");
      setTrainingMessage(`${saved.added} gesture ${saved.added === 1 ? "example" : "examples"} saved for ${label(saved.spell)}. You can add more or test recognition with an image above.`);
    } catch (error) { if (error instanceof ApiTokenRequired) requireToken(); setTrainingStatus("error"); setTrainingMessage(error instanceof Error ? error.message : "Training failed."); }
  }

  if (tokenRequired) return <main className="shell">
    <section className="card" aria-labelledby="token-title">
      <h1 id="token-title">Connect to PyPotter</h1>
      <form onSubmit={(event) => {
        event.preventDefault();
        setTokenMessage("");
        setApiToken(tokenInput.trim());
        setTokenAttempt((attempt) => attempt + 1);
      }}>
        <label htmlFor="api-token">PyPotter API token</label>
        <input id="api-token" type="password" autoComplete="off" required value={tokenInput}
          onChange={(event) => setTokenInput(event.target.value)} />
        <button type="submit">Connect</button>
      </form>
      {tokenMessage && <p className="error" role="alert">{tokenMessage}</p>}
    </section>
  </main>;

  return <main className="shell">
    <section className="hero"><p className="eyebrow">PY POTTER / LOCAL MAGIC LAB</p><h1>Cast a spell.<br /><em>Change the room.</em></h1><p className="lede">Choose a trained gesture to send it through PyPotter and keep a local history of every cast.</p></section>
    <section className="card" aria-labelledby="cast-title"><div className="card-heading"><span className="orb" aria-hidden="true">✦</span><div><p className="eyebrow">READY WHEN YOU ARE</p><h2 id="cast-title">Start a cast</h2></div></div>
      <form onSubmit={submit}><label htmlFor="spell">Spell</label><select id="spell" value={spell} onChange={(event) => { setSpell(event.target.value); setImageFile(undefined); setImageInputKey((key) => key + 1); }}><option value="">Select a trained spell…</option>{availableSpells.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select><label htmlFor="image">Or upload a trained wand image</label><input key={imageInputKey} id="image" type="file" accept="image/png,image/jpeg" onChange={(event) => { const file = event.target.files?.[0]; setImageFile(file); if (file) setSpell(""); }} /><button disabled={status === "loading"}>{status === "loading" ? "Processing…" : "Cast spell"}<span aria-hidden="true">↗</span></button></form>
      {status === "error" && <p className="error" role="alert">{message}</p>}
      {result && <div className="result" role="status"><span className="check">✓</span><div><p className="eyebrow">RECOGNIZED</p><h3>{label(result.spell)}</h3><p>Saved to local history{result.confidence ? ` · ${Math.round(result.confidence * 100)}% confidence` : ""}.</p></div></div>}
    </section>
    <section className="training" aria-labelledby="training-title">
      <div className="section-heading"><div><h2 id="training-title">Train a gesture</h2><p className="training-intro">Add examples to a spell you know, or name a new one. Draw the wand path a few times or upload path images.</p></div></div>
      <form className="training-form" onSubmit={submitTraining}>
        <fieldset className="training-fields" disabled={trainingStatus === "loading"}>
        <label htmlFor="training-spell">Spell to train</label>
        <select id="training-spell" value={trainingChoice} onChange={(event) => { setTrainingChoice(event.target.value); resetTraining(); }}><option value="__new__">Create a new spell</option>{availableSpells.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select>
        {trainingChoice === "__new__" && <><label htmlFor="new-spell-name">New spell name</label><input id="new-spell-name" type="text" maxLength={48} value={newName} placeholder="e.g. Lumos Maxima" onChange={(event) => setNewName(event.target.value)} /><p className="field-help">Letters, numbers and spaces. Names start with a letter.</p></>}
        <p className="draw-label">Draw a wand path</p>
        <p className="field-help">Draw one gesture with a mouse or finger. Each stroke adds an example. Try a few natural variations.</p>
        <GesturePad disabled={drawnSamples.length + files.length >= 5 || trainingStatus === "loading"} onSample={(image) => { setDrawnSamples((samples) => [...samples, image]); resetTraining(); }} />
        {drawnSamples.length > 0 && <div className="sample-list" aria-label="Drawn examples">{drawnSamples.map((image, index) => <div className="sample" key={index}><img src={image} alt={`Drawn example ${index + 1}`} /><button type="button" onClick={() => setDrawnSamples((samples) => samples.filter((_, item) => item !== index))} aria-label={`Remove drawn example ${index + 1}`}>Remove</button></div>)}</div>}
        <label htmlFor="training-images">Or upload wand path images</label>
        <input key={fileInputKey} id="training-images" type="file" accept="image/png,image/jpeg" multiple onChange={(event) => { setFiles(Array.from(event.target.files ?? [])); resetTraining(); }} />
        <p className="field-help">PNG or JPEG. You can save up to 5 drawn and uploaded examples together.</p>
        {(files.length + drawnSamples.length) > 0 && <p className="selected-count">{files.length + drawnSamples.length} of 5 examples ready</p>}
        <button>{trainingStatus === "loading" ? "Saving examples…" : "Save training examples"}</button>
        </fieldset>
      </form>
      {trainingMessage && <p className={trainingStatus === "error" ? "error" : "training-message"} role={trainingStatus === "error" ? "alert" : "status"}>{trainingMessage}</p>}
    </section>
    <section className="history" aria-labelledby="history-title"><div className="section-heading"><div><p className="eyebrow">THE ARCHIVE</p><h2 id="history-title">Recent casts</h2></div>{historyState === "ready" && <span>{recent.length} saved</span>}</div>
      {historyState === "loading" && recent.length === 0 && <p className="empty">Loading recent casts…</p>}
      {historyState === "error" && <p className="error" role="alert">History is unavailable right now.</p>}
      {historyState === "ready" && recent.length === 0 && <p className="empty">Your first cast will appear here.</p>}
      {recent.length > 0 && <ul>{recent.map((item) => <li key={item.id}><span className="history-icon">✦</span><span><strong>{label(item.spell)}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span><span className="source">{item.source}</span></li>)}</ul>}
    </section>
    <footer>PyPotter 2.1 · single-user local mode</footer>
  </main>;
}
