FROM node:22-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential ca-certificates curl git jq openssh-client procps python3 python3-pip python3-venv ripgrep unzip zip \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

RUN userdel -r node 2>/dev/null; useradd --create-home --uid 1000 --shell /bin/bash sandbox \
    && mkdir -p /workspace && chown sandbox:sandbox /workspace

USER sandbox
ENV HOME=/home/sandbox \
    GIT_TERMINAL_PROMPT=0 \
    CI=true
WORKDIR /workspace
CMD ["sleep", "infinity"]
