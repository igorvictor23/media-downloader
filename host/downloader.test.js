const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const {
  validateInput,
  buildArgs,
  parseOutputLine,
  ProgressThrottle,
  formatDownloadError,
  resolveExecutableNames,
  resolveExecutable,
  resolveDownloadBinaries,
  buildChildEnvironment,
  createTaskkillInvocation,
  buildFFmpegArgs,
  buildVideoOnlyDestination,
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

test("aceita os seis presets e rejeita preset desconhecido", () => {
  for (const preset of [
    "mp4_best",
    "mp4_1080",
    "mp4_720",
    "mp4_480",
    "mp4_video_only",
    "mp3",
  ]) {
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
  assert.ok(args.includes("--progress"));
  assert.ok(args.includes("--no-playlist"));
  const runtimeIndex = args.indexOf("--js-runtimes");
  assert.notEqual(runtimeIndex, -1);
  assert.equal(args[runtimeIndex + 1], `node:${process.execPath}`);
  assert.ok(args.includes("--newline"));
  assert.ok(args.includes("download:PROG:%(progress)j"));
  assert.ok(args.includes("postprocess:POST:%(progress)j"));
  assert.ok(args.includes("after_move:DONE_PATH:%(filepath)s"));
  assert.strictEqual(args.at(-1), "https://example.com/video");
});

test("buildArgs gera somente argumentos estaticos para cada preset", () => {
  const url = "https://example.com/video";
  const cases = {
    mp4_best: [
      "-S", "acodec:m4a",
      "-f", "bv*+ba/b",
      "--merge-output-format", "mp4",
      "--remux-video", "mp4",
    ],
    mp4_1080: [
      "-S", "vcodec:h264,acodec:m4a",
      "-f", "bv*[height<=1080]+ba/b[height<=1080]/b",
      "--merge-output-format", "mp4",
      "--remux-video", "mp4",
    ],
    mp4_720: [
      "-S", "vcodec:h264,acodec:m4a",
      "-f", "bv*[height<=720]+ba/b[height<=720]/b",
      "--merge-output-format", "mp4",
      "--remux-video", "mp4",
    ],
    mp4_480: [
      "-S", "vcodec:h264,acodec:m4a",
      "-f", "bv*[height<=480]+ba/b[height<=480]/b",
      "--merge-output-format", "mp4",
      "--remux-video", "mp4",
    ],
    mp4_video_only: [
      "-S", "vcodec:h264",
      "-f", "bv[vcodec^=avc1]/bv/b",
    ],
  };

  for (const [preset, expectedArgs] of Object.entries(cases)) {
    const args = buildArgs(url, preset);
    for (let index = 0; index < expectedArgs.length; index += 1) {
      assert.equal(args.includes(expectedArgs[index]), true);
    }
  }

  const mp3Args = buildArgs(url, "mp3");
  assert.ok(mp3Args.includes("-x"));
  assert.ok(mp3Args.includes("--audio-format"));
  assert.ok(mp3Args.includes("mp3"));
});

test("buildArgs mantem caminho Node Windows com espacos em um unico argumento", () => {
  const nodeExecutable =
    "C:\\Program Files\\Node.js\\Node 22\\node.exe";
  const args = buildArgs(
    "https://example.com/video",
    "mp4_best",
    nodeExecutable
  );
  const runtimeIndex = args.indexOf("--js-runtimes");

  assert.equal(args[runtimeIndex + 1], `node:${nodeExecutable}`);
  assert.equal(args[runtimeIndex + 2], "--progress");
});

test("buildFFmpegArgs usa os argumentos seguros de remocao de audio", () => {
  const args = buildFFmpegArgs(
    "/tmp/video.webm",
    "/tmp/video.tmp.mp4"
  );
  assert.deepEqual(args, [
    "-y",
    "-i",
    "/tmp/video.webm",
    "-map",
    "0:v:0",
    "-c:v",
    "copy",
    "-an",
    "/tmp/video.tmp.mp4",
  ]);
});

test("buildVideoOnlyDestination cria destino mp4 sem colisao", () => {
  const tempPath = (...segments) => path.join("tmp", ...segments);

  assert.equal(
    buildVideoOnlyDestination(tempPath("video.mp4")),
    tempPath("video.mp4")
  );
  assert.equal(
    buildVideoOnlyDestination(tempPath("new-video.webm"), {
      [tempPath("new-video.mp4")]: true,
    }),
    tempPath("new-video-2.mp4")
  );
  assert.equal(
    buildVideoOnlyDestination(tempPath("video.with.dots.mkv")),
    tempPath("video.with.dots.mp4")
  );
});

test("aceita URL pura de playlist e configura subpasta e --yes-playlist", () => {
  const url = "https://www.youtube.com/playlist?list=PL123";
  assert.doesNotThrow(() => validateInput(url, "mp4_best"));

  const args = buildArgs(url, "mp4_720");
  assert.ok(args.includes("--yes-playlist"));
  assert.ok(args.includes("--ignore-errors"));
  assert.ok(!args.includes("--no-playlist"));

  const outputIndex = args.indexOf("-o");
  assert.notEqual(outputIndex, -1);
  assert.equal(
    args[outputIndex + 1],
    "%(playlist_title,playlist|Playlist)s/%(playlist_index)02d - %(title)s [%(id)s].%(ext)s"
  );
});

test("aceita URL de video com parametro list de playlist ou Mix e mantem --no-playlist", () => {
  const url = "https://www.youtube.com/watch?v=abc123&list=RDabc123&start_radio=1";
  assert.doesNotThrow(() => validateInput(url, "mp4_best"));

  const args = buildArgs(url, "mp4_best");
  assert.ok(args.includes("--no-playlist"));
  assert.ok(!args.includes("--yes-playlist"));
  assert.ok(!args.includes("--ignore-errors"));
  assert.ok(!args.includes("-o"));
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
  assert.ok(formatDownloadError("", longError, 2).length <= 500);

  const usefulBeyond200 = `ERROR: ${"x".repeat(250)}palavra-util`;
  const truncated = formatDownloadError("", usefulBeyond200, 2);
  assert.ok(truncated.length <= 500);
  assert.ok(truncated.includes("palavra-util"));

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

test("constroi PATH filho Windows preservando PATH e Path existentes", () => {
  const binDir = "C:\\Área de Trabalho\\video downloader\\host\\bin";
  const env = buildChildEnvironment(
    binDir,
    {
      PATH: "C:\\Windows\\System32",
      Path: "C:\\Ferramentas\\bin",
    },
    "win32"
  );

  assert.equal(
    env.Path,
    `${binDir};C:\\Windows\\System32;C:\\Ferramentas\\bin`
  );
  assert.equal(Object.hasOwn(env, "PATH"), false);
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
  assert.equal(env.Path.startsWith(binDir + ";"), true);
});

test("resolve executavel local antes do PATH do sistema", () => {
  const binDir = path.join("app", "host", "bin");
  const localExecutable = path.join(binDir, "yt-dlp");
  const systemExecutable = path.join("usr", "bin", "yt-dlp");
  const existing = new Set([localExecutable, systemExecutable]);

  assert.equal(
    resolveExecutable("ytDlp", {
      binDir,
      baseEnv: { PATH: path.join("usr", "bin") },
      platform: "linux",
      existsSync: (candidate) => existing.has(candidate),
      accessSync: () => {},
    }),
    localExecutable
  );
});

test("resolve yt-dlp e FFmpeg independentemente entre bin local e PATH", () => {
  const binDir = path.join("app", "host", "bin");
  const localYtDlp = path.join(binDir, "yt-dlp");
  const systemFfmpeg = path.join("opt", "ffmpeg", "bin", "ffmpeg");
  const existing = new Set([localYtDlp, systemFfmpeg]);

  const resolve = (name) => resolveExecutable(name, {
    binDir,
    baseEnv: { PATH: path.join("opt", "ffmpeg", "bin") },
    platform: "linux",
    existsSync: (candidate) => existing.has(candidate),
    accessSync: () => {},
  });

  assert.equal(resolve("ytDlp"), localYtDlp);
  assert.equal(resolve("ffmpeg"), systemFfmpeg);
});

test("ignora binario local sem permissao de execucao no Linux", () => {
  const binDir = path.join("app", "host", "bin");
  const localExecutable = path.join(binDir, "ffmpeg");
  const existing = new Set([localExecutable]);

  assert.equal(
    resolveExecutable("ffmpeg", {
      binDir,
      baseEnv: { PATH: "" },
      platform: "linux",
      existsSync: (candidate) => existing.has(candidate),
      accessSync: () => {
        throw new Error("EACCES");
      },
    }),
    null
  );
});

test("resolve .exe local em caminho Windows com espacos e acentos", () => {
  const binDir = "C:\\Users\\Igor Silva\\Downloads Vídeos\\host\\bin";
  const localExecutable = path.win32.join(binDir, "yt-dlp.exe");
  const systemExecutable = path.win32.join(
    "C:\\Ferramentas\\yt-dlp",
    "yt-dlp.exe"
  );
  const existing = new Set([localExecutable, systemExecutable]);

  assert.equal(
    resolveExecutable("ytDlp", {
      binDir,
      baseEnv: {
        Path: "C:\\Ferramentas\\yt-dlp",
      },
      platform: "win32",
      existsSync: (candidate) => existing.has(candidate),
      accessSync: () => {},
    }),
    localExecutable
  );
});

test("retorna null quando executavel nao existe localmente nem no PATH", () => {
  assert.equal(
    resolveExecutable("ffmpeg", {
      binDir: path.join("app", "host", "bin"),
      baseEnv: { PATH: "" },
      platform: "linux",
      existsSync: () => false,
      accessSync: () => {},
    }),
    null
  );
});

test("informa BINARY_MISSING e locais esperados quando falta yt-dlp", () => {
  const binDir = "C:\\Aplicativos\\DownFrame\\host\\bin";
  assert.throws(
    () => resolveDownloadBinaries({
      binDir,
      platform: "win32",
      baseEnv: { Path: "C:\\Windows\\System32" },
      existsSync: () => false,
      accessSync: () => {},
    }),
    (error) =>
      error.code === "BINARY_MISSING" &&
      /yt-dlp/.test(error.message) &&
      error.message.startsWith(
        `yt-dlp nao foi encontrado. Disponibilize o executavel em ${path.win32.join(binDir, "yt-dlp.exe")}`
      ) &&
      /PATH/.test(error.message)
  );
});

test("nao exige Node em host/bin para resolver yt-dlp e FFmpeg", () => {
  const binDir = "C:\\Apps\\DownFrame\\host\\bin";
  const localYtDlp = path.win32.join(binDir, "yt-dlp.exe");
  const systemFfmpeg = path.win32.join(
    "C:\\Program Files\\FFmpeg\\bin",
    "ffmpeg.exe"
  );
  const existing = new Set([localYtDlp, systemFfmpeg]);

  assert.deepEqual(
    resolveDownloadBinaries({
      binDir,
      platform: "win32",
      baseEnv: { Path: "C:\\Program Files\\FFmpeg\\bin" },
      existsSync: (candidate) => existing.has(candidate),
      accessSync: () => {},
    }),
    { ytDlpPath: localYtDlp, ffmpegPath: systemFfmpeg }
  );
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

test("parseOutputLine interpreta o payload real de progresso do yt-dlp", () => {
  const parsed = parseOutputLine(
    'PROG:{"status":"downloading","downloaded_bytes":64512,"total_bytes":715042,"speed":250000,"eta":2,"_percent":9,"_percent_str":"  9.0%"}'
  );

  assert.deepEqual(parsed, {
    type: "progress",
    stage: "downloading",
    percent: 9,
    speed: "0.24MiB/s",
    eta: "00:02",
  });
});

test("parseOutputLine usa tamanho estimado e prioriza total real", () => {
  assert.equal(
    parseOutputLine(
      'PROG:{"downloaded_bytes":25,"total_bytes_estimate":100}'
    )?.percent,
    25
  );
  assert.equal(
    parseOutputLine(
      'PROG:{"downloaded_bytes":25,"total_bytes":200,"total_bytes_estimate":100}'
    )?.percent,
    12.5
  );
  assert.equal(
    parseOutputLine(
      'PROG:{"downloaded_bytes":25,"total_bytes":0,"total_bytes_estimate":100}'
    )?.percent,
    25
  );
  assert.equal(
    parseOutputLine(
      'PROG:{"downloaded_bytes":"25","total_bytes":"invalid","total_bytes_estimate":"100"}'
    )?.percent,
    25
  );
  assert.equal(
    parseOutputLine('PROG:{"downloaded_bytes":25,"total_bytes":0,"total_bytes_estimate":0}') ,
    null
  );
  assert.equal(
    parseOutputLine(
      'PROG:{"percent":null,"downloaded_bytes":40,"total_bytes":100}'
    )?.percent,
    40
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
