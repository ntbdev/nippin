# The Linux x86_64 build environment of the two programs (scripts/build-linux.sh builds and runs it).
# Why: the hashes in docs/binaries.sha are Linux x86_64 builds, and platform-tools for another host
# (macOS on Apple silicon, measured) lays the same instructions out in another order — other bytes, another hash.
# Everything that decides the bytes is pinned by its sha256: the base image, the Agave release, platform-tools.
# The packages apt installs and the host cargo (it only reads the package metadata) do not reach the bytes.
FROM --platform=linux/amd64 ubuntu@sha256:9a04f13b3f80ef056361e30868593b1cfd2279fe19e4081cb93a90bf56819d6a
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl bzip2 gcc libc6-dev && rm -rf /var/lib/apt/lists/*
ENV HOME=/root RUSTUP_HOME=/root/.rustup CARGO_HOME=/root/.cargo
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.97.0
RUN curl -sSfL -o /tmp/solana.tar.bz2 https://github.com/anza-xyz/agave/releases/download/v4.4.0/solana-release-x86_64-unknown-linux-gnu.tar.bz2 \
 && echo "3363f4728fe786ac7036e342a20df928aa2e3e43f807fbdce67814840538c574  /tmp/solana.tar.bz2" | sha256sum -c - \
 && tar -xjf /tmp/solana.tar.bz2 -C /opt && rm /tmp/solana.tar.bz2
RUN curl -sSfL -o /tmp/platform-tools.tar.bz2 https://github.com/anza-xyz/platform-tools/releases/download/v1.57/platform-tools-linux-x86_64.tar.bz2 \
 && echo "b0f7af104adf726fff2a6a09ea2eb2f2d2965c92295f4d7388c08d140e0c2b00  /tmp/platform-tools.tar.bz2" | sha256sum -c - \
 && mkdir -p /root/.cache/solana/v1.57/platform-tools && tar -xjf /tmp/platform-tools.tar.bz2 -C /root/.cache/solana/v1.57/platform-tools && rm /tmp/platform-tools.tar.bz2
ENV PATH=/opt/solana-release/bin:/root/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
COPY inside.sh /usr/local/bin/nippin-build
ENTRYPOINT ["bash", "/usr/local/bin/nippin-build"]
