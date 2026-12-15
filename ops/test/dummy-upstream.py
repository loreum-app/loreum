"""Stand-in for one slot's API or web process in ops/test/deploy-test.sh.

GET /v1/health answers like the API: "healthy" unless /tmp/unhealthy-<slot>
exists, and queueWorkers derived from the live-slot file the way
QueueWorkerGate derives it. GET /echo-headers returns the request headers as
JSON; GET /slow answers after 300 ms; anything else answers 200.
"""

import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, slot, role, live_slot_file = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]


def worker_state():
    try:
        with open(live_slot_file, encoding="utf-8") as f:
            return "running" if f.read().strip() == slot else "paused"
    except FileNotFoundError:
        return "running"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        if self.path == "/v1/health" and role == "api":
            status = "degraded" if os.path.exists(f"/tmp/unhealthy-{slot}") else "healthy"
            body = {"status": status, "checks": {"database": "ok"}, "queueWorkers": worker_state()}
        elif self.path == "/echo-headers":
            body = {k.lower(): v for k, v in self.headers.items()}
        else:
            if self.path == "/slow":
                time.sleep(0.3)
            body = {"slot": slot, "role": role}
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
