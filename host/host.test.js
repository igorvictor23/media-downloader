const assert = require("node:assert/strict");
const test = require("node:test");

const {
  encodeFrame,
  NativeMessageDecoder,
  createPongMessage,
  routeMessage,
} = require("./host.js");

function pingFrame() {
  return encodeFrame({ type: "ping" });
}

test("decodifica um quadro simples de ping", () => {
  const decoder = new NativeMessageDecoder();
  assert.deepEqual(decoder.push(pingFrame()), [{ type: "ping" }]);
});

test("acumula cabeçalho fragmentado em quatro chunks", () => {
  const frame = pingFrame();
  const decoder = new NativeMessageDecoder();
  const chunks = [
    frame.subarray(0, 1),
    frame.subarray(1, 2),
    frame.subarray(2, 3),
    frame.subarray(3),
  ];

  const messages = chunks.flatMap((chunk) => decoder.push(chunk));
  assert.deepEqual(messages, [{ type: "ping" }]);
});

test("acumula corpo fragmentado em limites diferentes", () => {
  const frame = encodeFrame({ type: "ping", accent: "ação" });
  const decoder = new NativeMessageDecoder();
  const splitPoints = [2, 5, 11, frame.length];
  let start = 0;
  let messages = [];

  for (const end of splitPoints) {
    messages = messages.concat(decoder.push(frame.subarray(start, end)));
    start = end;
  }

  assert.deepEqual(messages, [{ type: "ping", accent: "ação" }]);
});

test("decodifica duas mensagens concatenadas", () => {
  const decoder = new NativeMessageDecoder();
  const combined = Buffer.concat([
    pingFrame(),
    encodeFrame({ type: "ping", accent: "pingação" }),
  ]);

  assert.deepEqual(decoder.push(combined), [
    { type: "ping" },
    { type: "ping", accent: "pingação" },
  ]);
});

test("mede o tamanho do JSON em bytes UTF-8", () => {
  const frame = encodeFrame({ type: "ping", text: "áç🚀" });
  const json = JSON.stringify({ type: "ping", text: "áç🚀" });

  assert.equal(frame.readUInt32LE(0), Buffer.byteLength(json, "utf8"));
  assert.equal(frame.subarray(4).toString("utf8"), json);
});

test("cada ping gera exatamente um pong", () => {
  const first = routeMessage({ type: "ping" });
  const second = routeMessage({ type: "ping" });

  assert.equal(first.type, "pong");
  assert.equal(second.type, "pong");
  assert.equal(Object.keys(first).filter((key) => first[key]?.type === "pong").length, 0);
});

test("ping resolve dependencias pelo mesmo resolver do downloader", () => {
  const resolved = [];
  const executions = [];
  const response = createPongMessage({
    binDir: "host bin",
    resolve: (name, options) => {
      resolved.push([name, options.binDir]);
      return name === "ytDlp" ? "system/yt-dlp" : "local/ffmpeg";
    },
    runProcess: (file, args, options) => {
      executions.push({ file, args, shell: options.shell });
      return file === "system/yt-dlp"
        ? { status: 0, stdout: "2026.01\n" }
        : { status: 0, stdout: "ffmpeg version test\n" };
    },
  });

  assert.deepEqual(resolved, [
    ["ytDlp", "host bin"],
    ["ffmpeg", "host bin"],
  ]);
  assert.deepEqual(executions, [
    { file: "system/yt-dlp", args: ["--version"], shell: false },
    { file: "local/ffmpeg", args: ["-version"], shell: false },
  ]);
  assert.equal(response.ytDlpVersion, "2026.01");
  assert.equal(response.ffmpegOk, true);
  assert.equal(response.type, "pong");
});

test("ping informa dependencias ausentes sem falhar o Native Messaging", () => {
  const response = createPongMessage({
    resolve: () => null,
    runProcess: () => {
      throw new Error("nao deve executar sem binarios resolvidos");
    },
  });

  assert.equal(response.type, "pong");
  assert.equal(response.ytDlpVersion, null);
  assert.equal(response.ffmpegOk, false);
});
