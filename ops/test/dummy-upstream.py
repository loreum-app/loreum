"""Stand-in for one slot's API or web process in ops/test/deploy-test.sh.

GET /v1/ready answers 200, or 503 while /tmp/unhealthy-<slot> exists.
GET /v1/health answers like the API, with queueWorkers derived from the
live-slot file the way QueueWorkerGate derives it, or "pausing" while
/tmp/pausing-<slot> exists (a job from before the last switch still runs).
GET /echo-headers returns the request headers as JSON; GET /slow answers
after 300 ms; anything else answers 200.
"""

import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, slot, role, live_slot_file = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]


def worker_state():
    if os.path.exists(f"/tmp/pausing-{slot}"):
        return "pausing"
    try:
        with open(live_slot_file, encoding="utf-8") as f:
            return "running" if f.read().strip() == slot else "paused"
    except FileNotFoundError:
        return "paused"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        code = 200
        unhealthy = os.path.exists(f"/tmp/unhealthy-{slot}")
        if self.path == "/v1/ready" and role == "api":
            code = 503 if unhealthy else 200
            body = {"status": "unavailable" if unhealthy else "ready"}
        elif self.path == "/v1/health" and role == "api":
            status = "degraded" if unhealthy else "healthy"
            body = {"status": status, "checks": {"database": "ok"}, "queueWorkers": worker_state()}
        elif self.path == "/echo-headers":
            body = {k.lower(): v for k, v in self.headers.items()}
        else:
            if self.path == "/slow":
                time.sleep(0.3)
            body = {"slot": slot, "role": role}
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
