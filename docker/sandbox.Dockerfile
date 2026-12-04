FROM node:22-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential ca-certificates curl git jq openssh-client procps python3 python3-pip python3-venv ripgrep unzip zip \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

# Dockerfile linter for the docker verification skill; pinned and verified.
ARG TARGETARCH
ARG HADOLINT_VERSION=2.12.0
ARG HADOLINT_SHA256_AMD64=56de6d5e5ec427e17b74fa48d51271c7fc0d61244bf5c90e828aab8362d55010
ARG HADOLINT_SHA256_ARM64=5798551bf19f33951881f15eb238f90aef023f11e7ec7e9f4c37961cb87c5df6
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) file=hadolint-Linux-x86_64; sum="$HADOLINT_SHA256_AMD64" ;; \
      arm64) file=hadolint-Linux-arm64; sum="$HADOLINT_SHA256_ARM64" ;; \
      *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /usr/local/bin/hadolint "https://github.com/hadolint/hadolint/releases/download/v${HADOLINT_VERSION}/${file}"; \
    echo "${sum}  /usr/local/bin/hadolint" | sha256sum -c -; \
    chmod 0755 /usr/local/bin/hadolint

RUN userdel -r node 2>/dev/null; useradd --create-home --uid 1000 --shell /bin/bash sandbox \
    && mkdir -p /workspace && chown sandbox:sandbox /workspace

USER sandbox
ENV HOME=/home/sandbox \
    GIT_TERMINAL_PROMPT=0 \
    CI=true
WORKDIR /workspace
CMD ["sleep", "infinity"]
