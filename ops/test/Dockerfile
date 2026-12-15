# Linux environment for ops/test/run.sh: the tools the server runs (bash,
# curl, age, rclone, Caddy, the Docker CLI) plus shellcheck and Python for the
# stand-in upstreams. Build and run it with ops/test/run.sh.
FROM caddy:2 AS caddy
FROM rclone/rclone:1 AS rclone
FROM koalaman/shellcheck:stable AS shellcheck
FROM docker:cli AS docker

FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    age bash ca-certificates curl git openssh-client procps python3 util-linux \
  && rm -rf /var/lib/apt/lists/*
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY --from=shellcheck /bin/shellcheck /usr/local/bin/shellcheck
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
