const assert = require("node:assert/strict");
const test = require("node:test");

const {
  encodeFrame,
  NativeMessageDecoder,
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
