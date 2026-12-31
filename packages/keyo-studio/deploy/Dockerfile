# Build from the KEYO source folder: docker compose -f deploy/compose.yaml up -d --build
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/keyo
COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY native/build.mjs native/kernels.cc ./native/
RUN node native/build.mjs

FROM node:22-bookworm-slim
COPY --from=build /opt/keyo /opt/keyo
RUN mkdir /data && chown node:node /data
ENV HOME=/data
ENV KEYO_CPU_KERNEL=native
USER node
EXPOSE 4317
ENTRYPOINT ["node", "/opt/keyo/bin/keyo.mjs"]
