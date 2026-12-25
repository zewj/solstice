// Requests to solstice-watch.exe on 127.0.0.1. Port and token are written in front of this bundle by the patcher.
export type BridgeInfo = { port: number; token: string };
export const bridgeInfo = (): BridgeInfo | undefined => (window as any).solsticeBridge;

/** `kind`: "missing" = nothing answered, "conflict" = the file is not what we last saw, "refused" = anything else. */
export class BridgeError extends Error {
  constructor(public kind: "missing" | "conflict" | "refused", message: string) {
    super(message);
  }
}

const NOT_RUNNING =
  "Solstice's background watcher isn't answering, so files and folders can't be reached. Switch it on in Windows Settings > Apps > Startup > Solstice and sign in again, or run `solstice install`.";

export async function bridge(path: string, body?: unknown): Promise<any> {
  const info = bridgeInfo();
  if (!info) throw new BridgeError("missing", "Files and folders need Solstice's background watcher. Run `solstice install`, then restart Spotify.");
  const json = body && JSON.stringify(body);
  // The watcher refuses more, in a way the page can't tell from "not running".
  if (json && new Blob([json]).size > 1024 * 1024) throw new BridgeError("refused", "The file is larger than 1 MB.");
  let r: Response;
  try {
    r = await fetch(`http://127.0.0.1:${info.port}${path}`, {
      method: json ? "POST" : "GET",
      headers: { "X-Solstice-Token": info.token, ...(json ? { "Content-Type": "application/json" } : {}) },
      body: json || undefined,
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new BridgeError("missing", NOT_RUNNING);
  }
  if (r.status === 404) throw new BridgeError("missing", "The background watcher is older than this version of Solstice. Run `solstice install` again.");
  if (r.ok) return r.status === 204 ? null : r.json();
  const text = await r.text().catch(() => "");
  let why = text;
  try {
    why = JSON.parse(text).error;
  } catch {} // some answers are plain text
  throw new BridgeError(r.status === 409 ? "conflict" : "refused", why || `The watcher answered ${r.status}.`);
}
