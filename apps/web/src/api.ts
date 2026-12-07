const KEY = "theseus.token";

export function token(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
export function setToken(t: string | null) {
  try {
    if (t) sessionStorage.setItem(KEY, t);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: session lasts for this page only */
  }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Read-only demo for GitHub Pages (VITE_DEMO=true). Answers reads from responses
 * the real API recorded for the fictional sample bank (scripts/export-demo.ts).
 * Anything that would change data explains that it is a demo.
 */
export const DEMO = import.meta.env.VITE_DEMO === "true";
const DEMO_NOTE =
  "This is a read-only demo with fictional data. Run Theseus locally to upload code and make changes.";
let demoData:
  | Promise<{ users: any[]; responses: Record<string, unknown>; texts: Record<string, string> }>
  | undefined;
const loadDemo = () =>
  (demoData ??= fetch(`${import.meta.env.BASE_URL}demo.json`).then((r) => r.json()));

async function demoApi<T>(path: string, init: RequestInit): Promise<T> {
  const d = await loadDemo();
  if ((init.method ?? "GET") !== "GET") {
    if (path === "/auth/dev-login") {
      const { userId } = JSON.parse(String(init.body));
      const user = d.users.find((u: any) => u.id === userId);
      return { token: `demo.${userId}`, user: { ...user, orgId: "org_demo" } } as T;
    }
    throw new ApiError(403, DEMO_NOTE);
  }
  if (path === "/me") {
    const user = d.users.find((u: any) => `demo.${u.id}` === token());
    if (!user) throw new ApiError(401, "Sign in required");
    return { ...user, orgId: "org_demo" } as T;
  }
  if (path in d.responses) return d.responses[path] as T;
  throw new ApiError(404, "Not part of the demo recording. Run Theseus locally to see this.");
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  if (DEMO) return demoApi<T>(path, init);
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  const t = token();
  if (t) headers.authorization = `Bearer ${t}`;
  if (init.body && !(init.body instanceof FormData)) headers["content-type"] = "application/json";
  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  const isJson = res.headers.get("content-type")?.includes("json");
  const body = isJson ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (isJson && body?.error) || res.statusText);
  return body as T;
}

export const post = <T = any>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export async function download(path: string, filename: string) {
  if (DEMO) {
    const text = (await loadDemo()).texts[path];
    if (text === undefined) throw new ApiError(404, DEMO_NOTE);
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const res = await fetch(`/api/v1${path}`, { headers: { authorization: `Bearer ${token()}` } });
  if (!res.ok) throw new ApiError(res.status, "Download failed");
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
