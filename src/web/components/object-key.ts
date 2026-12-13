const keys = new WeakMap<object, number>();
let next = 0;

/** A stable React key for an object without an id of its own, such as a result. */
export function objectKey(value: object): number {
  let key = keys.get(value);
  if (key === undefined) {
    key = ++next;
    keys.set(value, key);
  }
  return key;
}
