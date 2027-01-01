import { extname, resolve } from "node:path";
import { Worker } from "node:worker_threads";

const SOURCE = extname(__filename);
/** Tests run from source, so a thread finds the workspace's packages there too. */
const FROM_SOURCE = `
require("tsx/cjs/api").register();
const Module = require("node:module");
const find = Module._resolveFilename;
Module._resolveFilename = function (name, ...rest) {
  const own = /^@loreum\\/(references|types)$/.exec(name);
  return find.call(this, own ? ${JSON.stringify(resolve(__dirname, "../../../../packages"))} + "/" + own[1] + "/src/index.ts" : name, ...rest);
};
`;

/**
 * Starts a file, given by its path without the extension, in a thread of its
 * own that can use at most `heapMb` of JavaScript memory.
 */
export function startThread(
  file: string,
  { heapMb, workerData }: { heapMb: number; workerData?: unknown },
): Worker {
  const path = `${file}${SOURCE}`;
  const options = {
    workerData,
    resourceLimits: { maxOldGenerationSizeMb: heapMb },
  };
  return SOURCE === ".ts"
    ? new Worker(`${FROM_SOURCE} require(${JSON.stringify(path)});`, {
        ...options,
        eval: true,
      })
    : // The thread needs none of the API's secrets.
      new Worker(path, { ...options, env: {} });
}

/** Whether a thread ended because it used up its memory. */
export const ranOutOfMemory = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === "ERR_WORKER_OUT_OF_MEMORY";
