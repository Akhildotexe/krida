// The Node modules /api uses beyond fetch. The api tsconfig leaves out @types/node, whose globals would clash with
// the DOM's, so this names only what server/telemetry.ts and server/thumb.ts call.
declare module "node:child_process" {
  type Pipe = { on(event: "data", listener: (chunk: Uint8Array) => void): void };
  export function spawn(file: string, args: string[]): {
    stdin: { end(data: Uint8Array): void; on(event: "error", listener: () => void): void };
    stdout: Pipe;
    stderr: Pipe;
    kill(signal: string): void;
    on(event: "error", listener: (error: Error) => void): void;
    on(event: "close", listener: () => void): void;
  };
}
declare module "ffmpeg-static" {
  /** Where the ffmpeg binary for this machine is, or null where the package has none. */
  const path: string | null;
  export default path;
}
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
  }
}
