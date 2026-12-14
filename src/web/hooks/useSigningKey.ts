import { useCallback, useEffect, useState } from "react";
import { describeKey, describeKeyError, KEY_LOADING } from "../views/key-view.ts";
import type { KeyView } from "../views/key-view.ts";
import { loadKey } from "../services.ts";

/** The key panel. Refresh after a registration, since a retried load may change the key. */
export function useSigningKey(): readonly [KeyView, () => void] {
  const [view, setView] = useState(KEY_LOADING);
  const refresh = useCallback(() => {
    loadKey().then(
      (key) => setView(describeKey(key)),
      (error: unknown) => {
        console.error(error);
        setView(describeKeyError(error));
      },
    );
  }, []);
  useEffect(refresh, [refresh]);
  return [view, refresh];
}
