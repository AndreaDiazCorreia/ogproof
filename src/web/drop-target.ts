// Drag and drop of one file onto a zone. Files dropped anywhere else are ignored
// instead of being opened by the browser, which would leave the page.

export function bindDrop(
  zone: EventTarget,
  /** The window, for drops that miss the zone. */
  page: EventTarget,
  receive: (file: File) => void,
  highlight: (active: boolean) => void,
): void {
  /** Null for drags of text or links, which are left to the browser. */
  const transferOf = (event: Event) => {
    const { dataTransfer } = event as DragEvent;
    return dataTransfer?.types.includes("Files") ? dataTransfer : null;
  };
  const over = (event: Event) => {
    const transfer = transferOf(event);
    if (!transfer) return;
    event.preventDefault();
    transfer.dropEffect = "copy";
    highlight(true);
  };
  zone.addEventListener("dragenter", over);
  zone.addEventListener("dragover", over);
  zone.addEventListener("dragleave", (event) => {
    // Moving between children of the zone is not leaving it.
    const next = (event as DragEvent).relatedTarget;
    if (next && (zone as Partial<Node>).contains?.(next as Node)) return;
    highlight(false);
  });
  zone.addEventListener("drop", (event) => {
    const transfer = transferOf(event);
    if (!transfer) return;
    event.preventDefault();
    highlight(false);
    const file = transfer.files[0];
    if (file) receive(file);
  });
  page.addEventListener("dragover", (event) => {
    const transfer = transferOf(event);
    if (!transfer || event.defaultPrevented) return;
    event.preventDefault();
    transfer.dropEffect = "none";
  });
  page.addEventListener("drop", (event) => {
    if (transferOf(event)) event.preventDefault();
  });
}
