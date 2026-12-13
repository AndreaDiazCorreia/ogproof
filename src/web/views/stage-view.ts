// Words for the photo stage before there is a photo, without the DOM.
import type { QueryState, VerifySource } from "../flows/verify-flow.ts";

export type StatusTone = "idle" | "working" | "done" | "error";

export interface EmptyStage {
  readonly title: string;
  readonly message: string;
  /** The one primary action, if any: which file to ask for. */
  readonly action: "photo" | "bundle" | null;
  readonly actionLabel: string;
  readonly formats: string;
}

const PHOTO_FORMATS = "JPEG, PNG, still WebP or HEIC, same framing as the reference";

export function describeEmptyStage(
  status: QueryState["status"],
  source: VerifySource,
  { canSearch }: { readonly canSearch: boolean },
): EmptyStage {
  const photo = { action: "photo", actionLabel: "Choose a photo", formats: PHOTO_FORMATS } as const;
  // What a search sends is explained beside the reference source, not repeated here.
  const local = "Your photo stays on this device.";
  switch (status) {
    case "locked":
      return {
        title: "Start with a reference bundle",
        message: canSearch
          ? "Import the bundle (JSON) saved when the photo was registered. Then choose the copy to check."
          : "This standalone file has no network access, so it cannot search an index. Import the bundle (JSON) saved when the photo was registered, then choose the copy to check.",
        action: "bundle",
        actionLabel: "Import a bundle",
        formats: "",
      };
    case "working":
    case "searching":
      return { title: "Reading the photo...", message: "", action: null, actionLabel: "", formats: "" };
    case "error":
      return { ...photo, title: "No photo to show", message: "Choose another file." };
    default:
      return { ...photo, title: source === "search" ? "Drop a photo to check" : "Drop the copy to check", message: local };
  }
}

/** The line above the Check stage. A comparison replaces it with the verdict. */
export function describeQueryStatus(
  state: QueryState,
  /** Candidates that passed the local checks in the search on screen. */
  found: number,
): { readonly tone: StatusTone; readonly message: string } {
  switch (state.status) {
    case "locked":
      return {
        tone: "idle",
        message: state.image ? "Import a reference bundle to compare this photo." : "Import a reference bundle to start.",
      };
    case "ready":
      return { tone: "idle", message: "Choose the copy to check." };
    case "search-ready":
      return { tone: "idle", message: state.image ? "Not searched yet." : "Choose a photo to search for." };
    case "working":
      return { tone: "working", message: "Fingerprinting and comparing on this device..." };
    case "searching":
      return { tone: "working", message: "Fingerprinting on this device and searching the index..." };
    case "searched":
      return {
        tone: "done",
        message: found > 0 ? "Search finished. Choose a reference to compare." : "Search finished: no match found.",
      };
    case "error":
      return { tone: "error", message: state.message };
    case "compared":
      return { tone: "done", message: "" };
  }
}
