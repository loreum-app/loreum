/**
 * Keeps the local demo's images and imported files in memory. It answers the
 * three S3 requests that Loreum makes (put, get, and delete one object), on
 * this computer only, and doesn't check signatures.
 */
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { URL } from "node:url";

const NO_SUCH_KEY =
  '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>No such key</Message></Error>';

/** Starts the storage on a free port and returns that port. */
export async function startStorage() {
  const objects = new Map();

  async function answer(request, response) {
    const { pathname } = new URL(request.url, "http://storage");
    if (request.method === "PUT") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      objects.set(pathname, {
        body: Buffer.concat(chunks),
        type: request.headers["content-type"] ?? "application/octet-stream",
      });
      response.writeHead(200).end();
    } else if (request.method === "DELETE") {
      objects.delete(pathname);
      response.writeHead(204).end();
    } else if (request.method === "GET") {
      const object = objects.get(pathname);
      if (object) {
        response.writeHead(200, {
          "Content-Type": object.type,
          "Content-Length": object.body.byteLength,
        });
        response.end(object.body);
      } else {
        response.writeHead(404, { "Content-Type": "application/xml" });
        response.end(NO_SUCH_KEY);
      }
    } else {
      response.writeHead(501).end();
    }
  }

  const server = createServer((request, response) => {
    answer(request, response).catch((error) => response.destroy(error));
  });
  return new Promise((started, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", () => started(server.address().port));
  });
}
