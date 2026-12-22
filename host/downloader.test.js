const assert = require("node:assert/strict");
const test = require("node:test");

const {
  validateInput,
  buildArgs,
  parseOutputLine,
  ProgressThrottle,
  formatDownloadError,
  resolveExecutableNames,
  buildChildEnvironment,
  createTaskkillInvocation,
} = require("./downloader.js");

test("aceita URLs HTTP e HTTPS", () => {
  assert.doesNotThrow(() => validateInput("http://example.com/video", "mp4_best"));
  assert.doesNotThrow(() => validateInput("https://example.com/video", "mp3"));
});

test("rejeita URL invalida e protocolo nao suportado", () => {
  assert.throws(
    () => validateInput("not a url", "mp4_best"),
    (error) => error.code === "INVALID_URL"
  );
  assert.throws(
    () => validateInput("ftp://example.com/video", "mp4_best"),
    (error) => error.code === "INVALID_URL"
  );
});

test("aceita os quatro presets e rejeita preset desconhecido", () => {
  for (const preset of ["mp4_best", "mp4_1080", "mp4_720", "mp3"]) {
    assert.doesNotThrow(() => validateInput("https://example.com/video", preset));
  }

  assert.throws(
    () => validateInput("https://example.com/video", "raw_flags"),
    (error) => error.code === "INVALID_PRESET"
  );
});

test("buildArgs usa um array seguro e inclui templates obrigatorios", () => {
  const args = buildArgs("https://example.com/video", "mp4_720");

  assert.ok(Array.isArray(args));
  assert.ok(args.includes("--no-playlist"));
  assert.ok(args.includes("--js-runtimes"));
  assert.ok(args.includes("node"));
  assert.ok(args.includes("--newline"));
  assert.ok(args.includes("download:PROG:%(progress)j"));
  assert.ok(args.includes("postprocess:POST:%(progress)j"));
  assert.ok(args.includes("after_move:DONE_PATH:%(filepath)s"));
  assert.strictEqual(args.at(-1), "https://example.com/video");
});

test("rejeita URL pura de playlist sem identificador de video", () => {
  assert.throws(
    () => validateInput(
      "https://www.youtube.com/playlist?list=PL123",
      "mp4_best"
    ),
    (error) =>
      error.code === "INVALID_URL" &&
      /playlist/i.test(error.message) &&
      /individual/i.test(error.message)
  );
});

test("aceita URL de video com parametro list de playlist ou Mix", () => {
  assert.doesNotThrow(() => validateInput(
    "https://www.youtube.com/watch?v=abc123&list=RDabc123&start_radio=1",
    "mp4_best"
  ));
});

test("filtra progresso no erro, prioriza ERROR e limita a mensagem", () => {
  const stderr =
    'POST:{"status":"started","postprocessor":"Concat"}\r\n' +
    'AVISO PREPARATORIO\r\n' +
    'ERROR: ffmpeg exited with code 1: arquivo nao encontrado\r\n' +
    'POST:{"status":"finished","postprocessor":"Concat"}';

  const message = formatDownloadError("", stderr, 1);
  assert.equal(
    message,
    "ERROR: ffmpeg exited with code 1: arquivo nao encontrado"
  );
  assert.ok(message.length <= 200);
});

test("trunca mensagens uteis e usa fallback generico sem linhas uteis", () => {
  const longError = `ERROR: ${"x".repeat(260)}`;
  assert.equal(formatDownloadError("", longError, 2).length, 200);

  assert.equal(
    formatDownloadError(
      "PROG:{\"percent\":50}\nDONE_PATH:/tmp/video.mp4",
      "POST:{\"status\":\"started\"}",
      8
    ),
    "O yt-dlp terminou com erro (codigo de saida 8)."
  );
});

test("resolve nomes .exe e mantém nomes sem sufixo no Linux", () => {
  assert.deepEqual(resolveExecutableNames("win32"), {
    ytDlp: "yt-dlp.exe",
    ffmpeg: "ffmpeg.exe",
    node: "node.exe",
  });
  assert.deepEqual(resolveExecutableNames("linux"), {
    ytDlp: "yt-dlp",
    ffmpeg: "ffmpeg",
    node: "node",
  });
});

test("constroi PATH filho Windows com delimitador ponto-e-virgula", () => {
  const binDir = "C:\\Área de Trabalho\\video downloader\\host\\bin";
  const env = buildChildEnvironment(
    binDir,
    { PATH: "C:\\Windows\\System32" },
    "win32"
  );

  assert.equal(env.PATH, `${binDir};C:\\Windows\\System32`);
  assert.equal(env.PATH.includes("C:\\Windows\\System32"), true);
});

test("cria invocacao taskkill segura e sem shell", () => {
  const invocation = createTaskkillInvocation(4242);
  assert.equal(invocation.file, "taskkill");
  assert.deepEqual(invocation.args, ["/PID", "4242", "/T", "/F"]);
  assert.deepEqual(invocation.options, { shell: false, stdio: "ignore" });
});

test("caminhos com espacos e caracteres acentuados permanecem inteiros", () => {
  const binDir = "C:\\Users\\Igor Silva\\Downloads Vídeos\\host\\bin";
  const env = buildChildEnvironment(binDir, { PATH: "C:\\Windows" }, "win32");
  assert.equal(env.PATH.startsWith(binDir + ";"), true);
});

test("parseOutputLine interpreta progresso, pos-processamento e caminho final", () => {
  assert.deepEqual(
    parseOutputLine(
      'PROG:{"status":"downloading","downloaded_bytes":50,"total_bytes":100,"speed":3200000,"eta":18}'
    ),
    {
      type: "progress",
      stage: "downloading",
      percent: 50,
      speed: "3.05MiB/s",
      eta: "00:18",
    }
  );

  assert.deepEqual(
    parseOutputLine('POST:{"status":"processing","progress":75}'),
    {
      type: "progress",
      stage: "merging",
      percent: 75,
      speed: null,
      eta: null,
    }
  );

  assert.deepEqual(
    parseOutputLine("DONE_PATH:/home/igor/Vídeos/video.mp4"),
    { type: "done_path", savedPath: "/home/igor/Vídeos/video.mp4" }
  );
});

test("parseOutputLine ignora linhas comuns e JSON malformado", () => {
  assert.equal(parseOutputLine("[download] 50%"), null);
  assert.equal(parseOutputLine("PROG:{invalido"), null);
  assert.equal(parseOutputLine("POST:not-json"), null);
  assert.equal(
    parseOutputLine('download:PROG:{"percent":42}')?.percent,
    42
  );
  assert.equal(
    parseOutputLine('postprocess:POST:{"progress":85}')?.percent,
    85
  );
});

test("ProgressThrottle aplica limite e preserva a ultima atualizacao", () => {
  let now = 0;
  let emitted = [];
  const throttle = new ProgressThrottle(300, () => now);

  throttle.update("job-1", { type: "progress", percent: 10 }, (message) => emitted.push(message));
  now = 100;
  throttle.update("job-1", { type: "progress", percent: 20 }, (message) => emitted.push(message));
  now = 301;
  throttle.update("job-1", { type: "progress", percent: 30 }, (message) => emitted.push(message));
  throttle.flush("job-1", (message) => emitted.push(message));

  assert.deepEqual(emitted.map((message) => message.percent), [10, 30]);
});
