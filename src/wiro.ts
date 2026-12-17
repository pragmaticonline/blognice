// Minimal Wiro client for MiMo TTS and Grok Imagine images. Wiro runs every
// model through POST /v1/Run/{owner}/{model}; the /sync variant waits for
// the task and returns final Task Detail JSON (tasklist[0].pexit "0" means
// success, outputs[] carry CDN urls). Auth is x-api-key, plus an
// HMAC-SHA256 signature (key=API_KEY, message=API_SECRET+nonce) when the
// project uses signature auth and a secret is configured.
export type WiroCredentials = { apiKey: string; apiSecret?: string };
type FetchImpl = (input: string, init?: Record<string, unknown>) => Promise<Response>;

export const MIMO_TTS_MODEL_SLUG = "xiaomimimo/mimo-2-5-tts" as const;
// English built-in voices only; anything else fails closed to the default,
// mirroring selectTtsVoice for Aura.
export const MIMO_VOICES = ["Mia", "Chloe", "Milo", "Dean"] as const;
export const MIMO_DEFAULT_VOICE = "Mia" as const;
export function selectMimoVoice(stored: string | null | undefined): string {
  return (MIMO_VOICES as readonly string[]).includes(stored ?? "") ? (stored as string) : MIMO_DEFAULT_VOICE;
}

export type WiroTaskOutput = { url?: string; contenttype?: string; name?: string };
export type WiroSyncTask = { status?: string; pexit?: string; totalcost?: string; outputs?: WiroTaskOutput[] };

function liveFetch(input: string, init?: Record<string, unknown>): Promise<Response> {
  return globalThis.fetch(input, init as RequestInit);
}

async function wiroHeaders(credentials: WiroCredentials): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "content-type": "application/json", "x-api-key": credentials.apiKey };
  if (credentials.apiSecret) {
    const nonce = String(Math.floor(Date.now() / 1000));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(credentials.apiKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(credentials.apiSecret + nonce));
    headers["x-nonce"] = nonce;
    headers["x-signature"] = [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return headers;
}

type WiroRunBody = {
  result?: boolean;
  errors?: unknown[];
  taskid?: string;
  tasklist?: WiroSyncTask[];
};

function wiroErrorDetail(errors: unknown[]): string {
  return errors.map((error) => String((error as { message?: unknown })?.message ?? error)).join("; ");
}

function isConcurrencyLimit(errors: unknown[], detail: string): boolean {
  return errors.some((error) => (error as { code?: unknown })?.code === 96) || /concurrent task limit/i.test(detail);
}

const CONCURRENCY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];

// Submit a run, waiting out Wiro's concurrent-task limit (error code 96,
// raised when the prepaid balance only entitles a few parallel tasks)
// instead of failing the caller. Other failures throw immediately.
async function submitWiroRun(
  credentials: WiroCredentials,
  slug: string,
  params: Record<string, unknown>,
  fetchImpl: FetchImpl,
  sync: boolean,
  concurrencyWaitMs: number,
): Promise<WiroRunBody> {
  let waitedMs = 0;
  let attempt = 0;
  for (;;) {
    const response = await fetchImpl(`https://api.wiro.ai/v1/Run/${slug}${sync ? "/sync" : ""}`, {
      method: "POST",
      headers: await wiroHeaders(credentials),
      body: JSON.stringify(params),
    });
    const body = await response.json().catch(() => null) as WiroRunBody | null;
    if (sync && response.status === 504) {
      throw new Error(`Wiro model run outlasted the sync wait${body?.taskid ? ` (taskid ${body.taskid})` : ""}; the task keeps running on Wiro.`);
    }
    if (!response.ok) throw new Error(`Wiro request failed (${response.status}).`);
    const errors = Array.isArray(body?.errors) ? body.errors : [];
    const detail = wiroErrorDetail(errors);
    if (isConcurrencyLimit(errors, detail) && waitedMs < concurrencyWaitMs) {
      const delayMs = CONCURRENCY_DELAYS_MS[Math.min(attempt, CONCURRENCY_DELAYS_MS.length - 1)];
      attempt++;
      waitedMs += delayMs;
      console.warn(JSON.stringify({ message: "Wiro concurrent task limit reached; waiting to resubmit", slug, attempt, delayMs, waitedMs }));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }
    if (body?.result === false || errors.length) {
      throw new Error(detail || "Wiro model run was rejected.");
    }
    return body ?? {};
  }
}

export async function runWiroModelSync(
  credentials: WiroCredentials,
  slug: string,
  params: Record<string, unknown>,
  fetchImpl: FetchImpl = liveFetch,
  concurrencyWaitMs = 180_000,
): Promise<WiroSyncTask> {
  const body = await submitWiroRun(credentials, slug, params, fetchImpl, true, concurrencyWaitMs);
  const task = body.tasklist?.[0];
  if (!task) throw new Error("Wiro returned no task.");
  if (String(task.pexit) !== "0") throw new Error("Wiro model run failed.");
  return task;
}

// Async variant for models whose runs can outlast a single HTTP request
// (the /sync wait dies at the proxy with 524): submit, then poll
// Task/Detail until task_postprocess_end. Polls immediately first so fast
// models do not pay the interval.
export async function runWiroModelAsync(
  credentials: WiroCredentials,
  slug: string,
  params: Record<string, unknown>,
  fetchImpl: FetchImpl = liveFetch,
  timeoutMs = 300_000,
  concurrencyWaitMs = 180_000,
): Promise<WiroSyncTask> {
  const submitted = await submitWiroRun(credentials, slug, params, fetchImpl, false, concurrencyWaitMs);
  const taskid = submitted.taskid;
  if (!taskid) throw new Error("Wiro returned no task id.");
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const poll = await fetchImpl("https://api.wiro.ai/v1/Task/Detail", {
      method: "POST",
      headers: await wiroHeaders(credentials),
      body: JSON.stringify({ taskid }),
    });
    const body = await poll.json().catch(() => null) as { tasklist?: WiroSyncTask[] } | null;
    if (!poll.ok) throw new Error(`Wiro task poll failed (${poll.status}).`);
    const task = body?.tasklist?.[0];
    if (!task) throw new Error("Wiro returned no task.");
    if (task.status === "task_postprocess_end") {
      if (String(task.pexit) !== "0") throw new Error("Wiro model run failed.");
      return task;
    }
    if (task.status === "task_cancel") throw new Error("Wiro model run was cancelled.");
    if (Date.now() > deadline) throw new Error(`Wiro model run timed out (taskid ${taskid}).`);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

export const GROK_IMAGINE_MODEL_SLUG = "xai/grok-imagine-image-v2" as const;

async function downloadTaskOutput(task: WiroSyncTask, fetchImpl: FetchImpl, emptyMessage: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const output = (task.outputs || []).find((entry) => entry.url);
  if (!output?.url) throw new Error(emptyMessage);
  const download = await fetchImpl(output.url, {});
  if (!download.ok) throw new Error(`Wiro output download failed (${download.status}).`);
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (!bytes.length) throw new Error(emptyMessage);
  return { bytes, contentType: output.contenttype || download.headers.get("content-type") || "application/octet-stream" };
}

export async function generateMimoSpeech(
  credentials: WiroCredentials,
  text: string,
  voice: string,
  fetchImpl: FetchImpl = liveFetch,
): Promise<{ bytes: Uint8Array; contentType: string; totalCost: string | null }> {
  const task = await runWiroModelSync(credentials, MIMO_TTS_MODEL_SLUG, {
    prompt: text,
    voice: selectMimoVoice(voice),
    outputFormat: "wav",
  }, fetchImpl);
  const downloaded = await downloadTaskOutput(task, fetchImpl, "Wiro returned no audio.");
  return {
    bytes: downloaded.bytes,
    contentType: downloaded.contentType === "application/octet-stream" ? "audio/wav" : downloaded.contentType,
    totalCost: task.totalcost ?? null,
  };
}

// Grok Imagine Image v2 at 1K, 16:9 — the editorial thumbnail shape. Runs
// async+poll: generation time varies enough that a single sync request can
// die at the proxy before the task finishes.
export async function generateGrokImage(
  credentials: WiroCredentials,
  prompt: string,
  fetchImpl: FetchImpl = liveFetch,
): Promise<{ bytes: Uint8Array; contentType: string; totalCost: string | null }> {
  const task = await runWiroModelAsync(credentials, GROK_IMAGINE_MODEL_SLUG, {
    prompt,
    samples: 1,
    aspectRatio: "16:9",
    resolution: "1k",
    quality: "low",
  }, fetchImpl);
  const downloaded = await downloadTaskOutput(task, fetchImpl, "Wiro returned no image.");
  return {
    bytes: downloaded.bytes,
    contentType: downloaded.contentType === "application/octet-stream" ? "image/jpeg" : downloaded.contentType,
    totalCost: task.totalcost ?? null,
  };
}
