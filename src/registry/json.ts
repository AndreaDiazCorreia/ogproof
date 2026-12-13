/** JSON.parse that also rejects duplicate object keys, which JSON.parse silently collapses. */
export function parseJsonStrict(text: string): unknown {
  const value: unknown = JSON.parse(text);
  assertNoDuplicateKeys(text);
  return value;
}

type Frame = { readonly keys: Set<string> | null; expectKey: boolean };

function assertNoDuplicateKeys(text: string): void {
  const stack: Frame[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      const end = endOfString(text, index);
      const frame = stack.at(-1);
      if (frame?.keys && frame.expectKey) {
        const key = JSON.parse(text.slice(index, end + 1)) as string;
        if (frame.keys.has(key)) throw new SyntaxError(`Duplicate JSON key "${key}"`);
        frame.keys.add(key);
        frame.expectKey = false;
      }
      index = end + 1;
      continue;
    }
    if (char === "{") stack.push({ keys: new Set(), expectKey: true });
    else if (char === "[") stack.push({ keys: null, expectKey: false });
    else if (char === "}" || char === "]") stack.pop();
    else if (char === ",") {
      const frame = stack.at(-1);
      if (frame?.keys) frame.expectKey = true;
    }
    index += 1;
  }
}

function endOfString(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") index += 2;
    else if (char === '"') return index;
    else index += 1;
  }
  throw new SyntaxError("Unterminated JSON string");
}
