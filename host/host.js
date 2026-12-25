"use strict";

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { startDownload, resolveExecutable } = require("./downloader");

const MAX_INBOUND_BYTES = 64 * 1024 * 1024;
const MAX_OUTBOUND_BYTES = 1024 * 1024;
const activeDownloads = new Map();

function encodeFrame(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  if (payload.length > MAX_OUTBOUND_BYTES) {
    throw new RangeError("Payload excede o limite de 1 MB");
  }

  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

class NativeMessageDecoder {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = this.buffer.length === 0
      ? Buffer.from(chunk)
      : Buffer.concat([this.buffer, Buffer.from(chunk)]);

    const messages = [];

    while (this.buffer.length >= 4) {
      const messageLength = this.buffer.readUInt32LE(0);
      if (messageLength > MAX_INBOUND_BYTES) {
        throw new RangeError("Payload excede o limite de 64 MB");
      }

      const frameLength = 4 + messageLength;
      if (this.buffer.length < frameLength) break;

      const payload = this.buffer.subarray(4, frameLength);
      messages.push(JSON.parse(payload.toString("utf8")));
      this.buffer = this.buffer.subarray(frameLength);
    }

    return messages;
  }
}

function createPongMessage({
  binDir = path.join(__dirname, "bin"),
  resolve = resolveExecutable,
  runProcess = spawnSync,
} = {}) {
  const resolutionOptions = { binDir };
  const ytDlpPath = resolve("ytDlp", resolutionOptions);
  const ffmpegPath = resolve("ffmpeg", resolutionOptions);
  let ytDlpVersion = null;
  let ffmpegOk = false;

  if (ytDlpPath) {
    const result = runProcess(ytDlpPath, ["--version"], {
      encoding: "utf8",
      timeout: 5000,
      shell: false,
    });
    if (result.status === 0) ytDlpVersion = result.stdout.trim() || null;
  }

  if (ffmpegPath) {
    const result = runProcess(ffmpegPath, ["-version"], {
      encoding: "utf8",
      timeout: 5000,
      shell: false,
    });
    ffmpegOk = result.status === 0;
  }

  return {
    type: "pong",
    hostVersion: "0.1.0",
    ytDlpVersion,
    ffmpegOk,
    nodeVersion: process.version,
  };
}

function routeMessage(message, onMessage = () => {}) {
  if (message && message.type === "ping") {
    return createPongMessage();
  }

  if (message && message.type === "start") {
    if (activeDownloads.has(message.id)) {
      return {
        type: "error",
        id: message.id,
        code: "INTERNAL_ERROR",
        message: "Ja existe um download ativo.",
      };
    }

    try {
      const download = startDownload({
        id: message.id,
        url: message.url,
        preset: message.preset,
        onMessage: (response) => {
          if (response.type === "done" || response.type === "error") {
            activeDownloads.delete(message.id);
          }
          onMessage(response);
        },
      });
      activeDownloads.set(message.id, download);
      return null;
    } catch (error) {
      return {
        type: "error",
        id: message.id,
        code: error.code || "INTERNAL_ERROR",
        message: error.message,
      };
    }
  }

  if (message && message.type === "cancel") {
    const download = activeDownloads.get(message.id);
    if (!download) {
      return {
        type: "error",
        id: message.id,
        code: "CANCELLED",
        message: "Nao existe download ativo com este id.",
      };
    }
    download.cancel();
    return null;
  }

  return {
    type: "error",
    code: "INVALID_PROTOCOL",
    message: "Tipo de mensagem nao suportado nesta fase.",
  };
}

function writeFrame(message) {
  process.stdout.write(encodeFrame(message));
}

function startHost() {
  const decoder = new NativeMessageDecoder();

  process.stdin.on("data", (chunk) => {
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch (error) {
      console.error(`Falha ao decodificar Native Message: ${error.message}`);
      console.error(`HEX(${decoder.buffer.length}): ${decoder.buffer.subarray(0, 32).toString("hex")}`);
      return;
    }

    for (const message of messages) {
      try {
        const response = routeMessage(message, writeFrame);
        if (response) writeFrame(response);
      } catch (error) {
        console.error(`Falha ao enviar resposta: ${error.message}`);
      }
    }
  });

  process.stdin.on("end", () => {
    process.exit(0);
  });
}

if (require.main === module) {
  startHost();
}

module.exports = {
  encodeFrame,
  NativeMessageDecoder,
  createPongMessage,
  routeMessage,
};
