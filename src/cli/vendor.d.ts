// pngjs ships no types; only the synchronous calls used by the CLI are declared.
declare module "pngjs" {
  interface PngData {
    width: number;
    height: number;
    data: Buffer;
  }
  class PNG implements PngData {
    constructor(options?: { width?: number; height?: number });
    width: number;
    height: number;
    data: Buffer;
    static sync: {
      read(buffer: Buffer): PngData;
      write(png: PngData): Buffer;
    };
  }
  const pngjs: { PNG: typeof PNG };
  export default pngjs;
}
