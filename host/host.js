"use strict";

const MAX_INBOUND_BYTES = 64 * 1024 * 1024;
const MAX_OUTBOUND_BYTES = 1024 * 1024;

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

function createPongMessage() {
  return {
    type: "pong",
    hostVersion: "0.1.0",
    ytDlpVersion: null,
    ffmpegOk: false,
    nodeVersion: process.version,
  };
}

function routeMessage(message) {
  if (message && message.type === "ping") {
    return createPongMessage();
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
      return;
    }

    for (const message of messages) {
      try {
        writeFrame(routeMessage(message));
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
