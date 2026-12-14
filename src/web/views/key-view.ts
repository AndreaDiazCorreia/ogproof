// What the key panel shows, without the DOM. A lasting key needs no attention;
// losing one, or having none, stays visible.
import type { DeviceKey } from "../device/key-store.ts";

export interface KeyView {
  readonly mode: DeviceKey["mode"] | "loading" | "error";
  readonly title: string;
  readonly warning: string;
  readonly note: string;
  readonly fingerprint: string;
}

export const KEY_LOADING: KeyView = {
  mode: "loading",
  title: "Preparing the signing key...",
  warning: "",
  note: "",
  fingerprint: "",
};

export function describeKey({ mode, fingerprint }: Pick<DeviceKey, "mode" | "fingerprint">): KeyView {
  if (mode === "session") {
    return {
      mode,
      title: "Session-only signing key",
      warning:
        "Browser storage is unavailable. This key will not survive: it is lost when you close or reload this page. Bundles you download still verify.",
      note: "",
      fingerprint,
    };
  }
  return {
    mode,
    title: "Signing key saved in this browser",
    warning: "",
    note: "It is reused after a reload. This app does not offer key export. Clearing this site's data deletes it for good. Downloaded bundles still verify.",
    fingerprint,
  };
}

export function describeKeyError(error: unknown): KeyView {
  const reason = error instanceof Error ? error.message : "Unknown error.";
  return {
    mode: "error",
    title: "Signing key unavailable",
    warning: `${reason} Choosing a photo tries again.`,
    note: "",
    fingerprint: "",
  };
}
