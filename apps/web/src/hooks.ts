import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/** Fetch with optional polling while `poll` returns true for the current data. */
export function useApi<T = any>(path: string | null, poll?: (d: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!data || !poll || !poll(data)) return;
    const t = setTimeout(load, 1000);
    return () => clearTimeout(t);
  }, [data, poll, load]);
  return { data, error, reload: load };
}

export const when = (s: string) =>
  new Date(s).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" });
