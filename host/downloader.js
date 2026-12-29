"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PRESETS = new Set([
  "mp4_best",
  "mp4_1080",
  "mp4_720",
  "mp4_480",
  "mp4_video_only",
  "mp3",
]);
const THROTTLE_MS = 300;
const PRESET_ARGS = Object.freeze({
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
  mp3: [
    "-x",
    "--audio-format", "mp3",
  ],
});

function resolveExecutableNames(platform = process.platform) {
  const suffix = platform === "win32" ? ".exe" : "";
  return {
    ytDlp: `yt-dlp${suffix}`,
    ffmpeg: `ffmpeg${suffix}`,
    node: `node${suffix}`,
  };
}

function getPathValue(baseEnv, platform) {
  if (platform !== "win32") return baseEnv.PATH || "";

  return Object.entries(baseEnv)
    .filter(([name]) => name.toLowerCase() === "path")
    .map(([, value]) => value)
    .filter((value) => typeof value === "string" && value.length > 0)
    .join(";");
}

function buildChildEnvironment(binDir, baseEnv = process.env, platform = process.platform) {
  const delimiter = platform === "win32" ? ";" : path.delimiter;
  const env = { ...baseEnv };
  const existingPath = getPathValue(baseEnv, platform);

  if (platform === "win32") {
    for (const name of Object.keys(env)) {
      if (name.toLowerCase() === "path") delete env[name];
    }
    env.Path = [binDir, existingPath].filter(Boolean).join(delimiter);
  } else {
    env.PATH = [binDir, existingPath].filter(Boolean).join(delimiter);
  }

  return env;
}

function canExecute(filePath, platform, existsSync, accessSync) {
  if (!existsSync(filePath)) return false;
  if (platform === "win32") return true;

  try {
    accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveExecutable(
  name,
  {
    binDir = path.join(__dirname, "bin"),
    baseEnv = process.env,
    platform = process.platform,
    existsSync = fs.existsSync,
    accessSync = fs.accessSync,
  } = {}
) {
  const executableName = resolveExecutableNames(platform)[name];
  if (!executableName) {
    throw new TypeError(`Dependencia de host desconhecida: ${name}`);
  }

  const pathApi = platform === "win32" ? path.win32 : path;
  const localPath = pathApi.join(binDir, executableName);
  if (canExecute(localPath, platform, existsSync, accessSync)) {
    return localPath;
  }

  const delimiter = platform === "win32" ? ";" : path.delimiter;
  const pathEntries = getPathValue(baseEnv, platform)
    .split(delimiter)
    .filter(Boolean);

  for (const directory of pathEntries) {
    const candidate = pathApi.join(directory, executableName);
    if (canExecute(candidate, platform, existsSync, accessSync)) {
      return candidate;
    }
  }

  return null;
}

function createMissingDependencyError(name, binDir, platform = process.platform) {
  const displayName = name === "ytDlp" ? "yt-dlp" : "FFmpeg";
  const executableName = resolveExecutableNames(platform)[name];
  const pathApi = platform === "win32" ? path.win32 : path;
  const error = new Error(
    `${displayName} nao foi encontrado. Disponibilize o executavel em ` +
      `${pathApi.join(binDir, executableName)} ou no PATH do sistema.`
  );
  error.code = "BINARY_MISSING";
  return error;
}

function resolveDownloadBinaries(options = {}) {
  const binDir = options.binDir || path.join(__dirname, "bin");
  const platform = options.platform || process.platform;
  const resolutionOptions = { ...options, binDir, platform };
  const ytDlpPath = resolveExecutable("ytDlp", resolutionOptions);
  if (!ytDlpPath) {
    throw createMissingDependencyError("ytDlp", binDir, platform);
  }

  const ffmpegPath = resolveExecutable("ffmpeg", resolutionOptions);
  if (!ffmpegPath) {
    throw createMissingDependencyError("ffmpeg", binDir, platform);
  }

  return { ytDlpPath, ffmpegPath };
}

function createTaskkillInvocation(pid) {
  return {
    file: "taskkill",
    args: ["/PID", String(pid), "/T", "/F"],
    options: { shell: false, stdio: "ignore" },
  };
}

function cancelProcessTree(child, onError = () => {}) {
  if (!child || !Number.isInteger(child.pid)) {
    onError(new Error("PID do processo invalido."));
    return null;
  }

  const invocation = createTaskkillInvocation(child.pid);
  let taskkill;
  try {
    taskkill = spawn(
      invocation.file,
      invocation.args,
      invocation.options
    );
  } catch (error) {
    onError(error);
    return null;
  }

  let failureReported = false;
  const reportFailure = (error) => {
    if (failureReported) return;
    failureReported = true;
    onError(error);
  };

  taskkill.once("error", reportFailure);
  taskkill.once("close", (code, signal) => {
    if (code !== 0) {
      reportFailure(new Error(
        `taskkill terminou com codigo ${code === null ? "nulo" : code}` +
          (signal ? ` (sinal ${signal})` : "")
      ));
    }
  });
  return taskkill;
}

function isPurePlaylistUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const normalizedPath = parsed.pathname.toLowerCase().replace(/\/+$/, "");
  return (
    normalizedPath === "/playlist" &&
    parsed.searchParams.has("list") &&
    !parsed.searchParams.has("v")
  );
}

function validateInput(url, preset) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    const error = new Error("URL invalida.");
    error.code = "INVALID_URL";
    throw error;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    const error = new Error("Somente URLs HTTP e HTTPS sao aceitas.");
    error.code = "INVALID_URL";
    throw error;
  }

  if (!PRESETS.has(preset)) {
    const error = new Error("Preset de download invalido.");
    error.code = "INVALID_PRESET";
    throw error;
  }
}

function getDownloadDirectory() {
  const configured = process.env.XDG_DOWNLOAD_DIR;
  if (configured) {
    return configured.replace(/^\$HOME(?=$|\/)/, os.homedir());
  }
  return path.join(os.homedir(), "Downloads");
}

function buildArgs(url, preset, nodeExecutable = process.execPath) {
  validateInput(url, preset);
  const isPlaylist = isPurePlaylistUrl(url);

  const args = [
    "--js-runtimes", `node:${nodeExecutable}`,
    "--progress",
    "--newline",
    isPlaylist ? "--yes-playlist" : "--no-playlist",
  ];
  if (isPlaylist) {
    args.push("--ignore-errors");
  }
  args.push(
    "--progress-template", "download:PROG:%(progress)j",
    "--progress-template", "postprocess:POST:%(progress)j",
    "--no-simulate",
    "--print", "after_move:DONE_PATH:%(filepath)s",
    "-P", getDownloadDirectory()
  );
  if (isPlaylist) {
    args.push(
      "-o",
      "%(playlist_title,playlist|Playlist)s/%(playlist_index)02d - %(title)s [%(id)s].%(ext)s"
    );
  }
  args.push(...PRESET_ARGS[preset]);

  args.push(url);
  return args;
}

function buildFFmpegArgs(sourcePath, temporaryPath) {
  return [
    "-y",
    "-i", sourcePath,
    "-map", "0:v:0",
    "-c:v", "copy",
    "-an",
    temporaryPath,
  ];
}

function buildVideoOnlyDestination(sourcePath, existingPaths = null) {
  const parsed = path.parse(sourcePath);
  if (parsed.ext.toLowerCase() === ".mp4") {
    return sourcePath;
  }

  const basePath = path.join(parsed.dir, parsed.name);
  let candidate = `${basePath}.mp4`;
  let suffix = 2;
  while (
    existingPaths
      ? Boolean(existingPaths[candidate])
      : fs.existsSync(candidate)
  ) {
    candidate = `${basePath}${suffix === 2 ? "-2" : `-${suffix}`}.mp4`;
    suffix += 1;
  }
  return candidate;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  const mib = bytes / (1024 * 1024);
  return `${mib.toFixed(mib >= 10 ? 1 : 2)}MiB/s`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function parseOutputLine(line) {
  if (line.startsWith("DONE_PATH:")) {
    return { type: "done_path", savedPath: line.slice("DONE_PATH:".length).trim() };
  }

  const progIndex = line.indexOf("PROG:");
  if (progIndex >= 0) {
    try {
      const data = JSON.parse(line.slice(progIndex + "PROG:".length));
      let percent = data.percent !== null &&
        data.percent !== undefined &&
        data.percent !== "" &&
        Number.isFinite(Number(data.percent))
        ? Number(data.percent)
        : null;
      if (typeof data._percent_str === "string") {
        const parsedPercent = parseFloat(data._percent_str);
        if (Number.isFinite(parsedPercent) && percent === null) {
          percent = parsedPercent;
        }
      }

      if (percent === null) {
        const downloaded = Number(data.downloaded_bytes);
        const total = Number(data.total_bytes);
        const estimate = Number(data.total_bytes_estimate);
        const validDownloaded =
          Number.isFinite(downloaded) && downloaded >= 0;
        const validTotal =
          Number.isFinite(total) && total > 0;
        const validEstimate =
          Number.isFinite(estimate) && estimate > 0;
        if (validDownloaded && (validTotal || validEstimate)) {
          percent = (downloaded / (validTotal ? total : estimate)) * 100;
        }
      }
      if (!Number.isFinite(percent)) return null;
      return {
        type: "progress",
        stage: "downloading",
        percent,
        speed: formatBytes(Number(data.speed)),
        eta: formatEta(Number(data.eta)),
      };
    } catch {
      return null;
    }
  }

  const postIndex = line.indexOf("POST:");
  if (postIndex >= 0) {
    try {
      const data = JSON.parse(line.slice(postIndex + "POST:".length));
      let percent = data.progress !== null &&
        data.progress !== undefined &&
        data.progress !== "" &&
        Number.isFinite(Number(data.progress))
        ? Number(data.progress)
        : null;
      if (!Number.isFinite(percent)) {
        percent = null;
      }
      return {
        type: "progress",
        stage: "merging",
        percent,
        speed: null,
        eta: null,
      };
    } catch {
      return null;
    }
  }

  return null;
}

class ProgressThrottle {
  constructor(intervalMs = THROTTLE_MS, now = () => Date.now()) {
    this.intervalMs = intervalMs;
    this.now = now;
    this.lastEmit = new Map();
    this.pending = new Map();
  }

  update(id, message, emit) {
    const now = this.now();
    const last = this.lastEmit.get(id);
    if (last === undefined || now - last >= this.intervalMs) {
      this.lastEmit.set(id, now);
      this.pending.delete(id);
      emit(message);
      return;
    }
    this.pending.set(id, message);
  }

  flush(id, emit) {
    const message = this.pending.get(id);
    if (message) emit(message);
    this.pending.delete(id);
  }

  clear(id) {
    this.lastEmit.delete(id);
    this.pending.delete(id);
  }
}

function formatDownloadError(stdout, stderr, exitCode) {
  const combined = `${stdout || ""}\n${stderr || ""}`;
  const lines = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => {
      return !/^(?:download:)?PROG:/i.test(line) &&
        !/^(?:postprocess:)?POST:/i.test(line) &&
        !/^DONE_PATH:/i.test(line);
    });

  const errorLine = lines.find((line) => /^ERROR:/i.test(line));
  const candidate = errorLine ||
    lines.find((line) =>
      !/^(\[debug\]|\[download\]|\[info\]|\[youtube\]|\[merger\]|\[fixup\]|\[ffmpeg\])/i.test(line)
    );

  if (!candidate) {
    const code = Number.isInteger(exitCode) ? exitCode : "desconhecido";
    return `O yt-dlp terminou com erro (codigo de saida ${code}).`;
  }

  return candidate.slice(0, 500);
}

function startDownload({ id, url, preset, onMessage }) {
  validateInput(url, preset);
  const isPlaylist = isPurePlaylistUrl(url);

  const binDir = path.join(__dirname, "bin");
  const { ytDlpPath, ffmpegPath } = resolveDownloadBinaries({ binDir });

  const env = buildChildEnvironment(binDir);

  let ytDlpChild;
  try {
    ytDlpChild = spawn(ytDlpPath, buildArgs(url, preset), {
      shell: false,
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const wrapped = new Error(`Falha ao iniciar yt-dlp: ${error.message}`);
    wrapped.code = "DOWNLOAD_FAILED";
    throw wrapped;
  }

  const throttle = new ProgressThrottle();
  let buffer = "";
  let stdout = "";
  let stderr = "";
  const savedPaths = [];
  let cancelled = false;
  let killTimer = null;
  let activeChild = ytDlpChild;

  function consumeText(text) {
    buffer += text;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";

    for (const line of lines) {
      const parsed = parseOutputLine(line.trim());
      if (!parsed) continue;

      if (parsed.type === "done_path" && parsed.savedPath) {
        if (!savedPaths.includes(parsed.savedPath)) {
          savedPaths.push(parsed.savedPath);
        }
      } else {
        throttle.update(id, { ...parsed, id }, onMessage);
      }
    }
  }

  ytDlpChild.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    stdout += text;
    consumeText(text);
  });
  ytDlpChild.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });

  function removeTemporary(temporaryPath) {
    if (temporaryPath && fs.existsSync(temporaryPath)) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch {}
    }
  }

  function emitCancellation() {
    throttle.clear(id);
    onMessage({
      type: "error",
      id,
      code: "CANCELLED",
      message: "Download cancelado.",
    });
  }

  function finishDownload(finalPaths) {
    throttle.flush(id, (message) => onMessage(message));
    if (isPlaylist && finalPaths.length > 1) {
      const folderPath = path.dirname(finalPaths[0]);
      onMessage({
        type: "done",
        id,
        filename: `${path.basename(folderPath)} (${finalPaths.length} arquivos)`,
        savedPath: folderPath,
      });
      return;
    }

    const lastPath = finalPaths[finalPaths.length - 1];
    onMessage({
      type: "done",
      id,
      filename: path.basename(lastPath),
      savedPath: lastPath,
    });
  }

  function runVideoOnlyPostProcess(sourcePaths) {
    const finalPaths = [];

    function processNext(index) {
      if (cancelled) return;
      if (index >= sourcePaths.length) {
        finishDownload(finalPaths);
        return;
      }

      const sourcePath = sourcePaths[index];
      if (!fs.existsSync(sourcePath)) {
        onMessage({
          type: "error",
          id,
          code: "DOWNLOAD_FAILED",
          message: "O arquivo baixado nao foi encontrado para remover o audio.",
        });
        return;
      }

      const destinationPath = buildVideoOnlyDestination(sourcePath);
      const parsed = path.parse(sourcePath);
      const temporaryPath = path.join(parsed.dir, `${parsed.name}.tmp.mp4`);
      let ffmpegChild;
      try {
        ffmpegChild = spawn(
          ffmpegPath,
          buildFFmpegArgs(sourcePath, temporaryPath),
          {
            shell: false,
            env,
            detached: process.platform !== "win32",
            stdio: ["ignore", "pipe", "pipe"],
          }
        );
      } catch (error) {
        removeTemporary(temporaryPath);
        onMessage({
          type: "error",
          id,
          code: "DOWNLOAD_FAILED",
          message: `Falha ao iniciar FFmpeg: ${error.message}`,
        });
        return;
      }

      activeChild = ffmpegChild;
      let ffmpegStderr = "";
      throttle.update(id, {
        type: "progress",
        id,
        stage: "merging",
        percent: null,
        speed: null,
        eta: null,
      }, onMessage);
      ffmpegChild.stderr.on("data", (chunk) => {
        ffmpegStderr += chunk.toString("utf8");
      });

      ffmpegChild.on("close", (code) => {
        activeChild = null;
        if (killTimer) clearTimeout(killTimer);

        if (cancelled) {
          removeTemporary(temporaryPath);
          emitCancellation();
          return;
        }

        if (code !== 0) {
          removeTemporary(temporaryPath);
          onMessage({
            type: "error",
            id,
            code: "DOWNLOAD_FAILED",
            message: formatDownloadError("", ffmpegStderr, code),
          });
          return;
        }

        if (!fs.existsSync(temporaryPath)) {
          onMessage({
            type: "error",
            id,
            code: "DOWNLOAD_FAILED",
            message: "FFmpeg terminou sem criar o arquivo temporario.",
          });
          return;
        }

        try {
          fs.renameSync(temporaryPath, destinationPath);
          if (destinationPath !== sourcePath) {
            fs.unlinkSync(sourcePath);
          }
        } catch (error) {
          removeTemporary(temporaryPath);
          onMessage({
            type: "error",
            id,
            code: "DOWNLOAD_FAILED",
            message: `Falha ao finalizar o video sem audio: ${error.message}`,
          });
          return;
        }

        finalPaths.push(destinationPath);
        processNext(index + 1);
      });

      ffmpegChild.on("error", (error) => {
        removeTemporary(temporaryPath);
        activeChild = null;
        onMessage({
          type: "error",
          id,
          code: "BINARY_MISSING",
          message: `Falha ao executar FFmpeg: ${error.message}`,
        });
      });
    }

    processNext(0);
  }

  ytDlpChild.on("close", (code) => {
    if (buffer) consumeText("\n");
    if (killTimer) clearTimeout(killTimer);

    if (cancelled) {
      emitCancellation();
      return;
    }

    if ((code === 0 || isPlaylist) && savedPaths.length > 0) {
      if (preset === "mp4_video_only") {
        runVideoOnlyPostProcess(savedPaths);
        return;
      }
      finishDownload(savedPaths);
      return;
    }

    const message = formatDownloadError(stdout, stderr, code);
    onMessage({
      type: "error",
      id,
      code: "DOWNLOAD_FAILED",
      message,
    });
  });

  ytDlpChild.on("error", (error) => {
    onMessage({
      type: "error",
      id,
      code: "BINARY_MISSING",
      message: `Falha ao executar yt-dlp: ${error.message}`,
    });
  });

  function cancel() {
    if (cancelled || !activeChild || activeChild.exitCode !== null) return;
    cancelled = true;

    if (process.platform === "win32") {
      cancelProcessTree(activeChild, (error) => {
        onMessage({
          type: "error",
          id,
          code: "DOWNLOAD_FAILED",
          message: `Falha ao cancelar a arvore do processo: ${error.message}`,
        });
      });
      return;
    }

    try {
      process.kill(-activeChild.pid, "SIGTERM");
    } catch {
      if (activeChild.pid) activeChild.kill("SIGTERM");
    }

    killTimer = setTimeout(() => {
      if (activeChild.exitCode === null) {
        try {
          process.kill(-activeChild.pid, "SIGKILL");
        } catch {
          if (activeChild.pid) activeChild.kill("SIGKILL");
        }
      }
    }, 1200);
  }

  return { cancel, child: ytDlpChild };
}

module.exports = {
  PRESETS,
  PRESET_ARGS,
  isPurePlaylistUrl,
  validateInput,
  buildArgs,
  buildFFmpegArgs,
  buildVideoOnlyDestination,
  parseOutputLine,
  ProgressThrottle,
  formatDownloadError,
  resolveExecutableNames,
  resolveExecutable,
  resolveDownloadBinaries,
  buildChildEnvironment,
  createTaskkillInvocation,
  cancelProcessTree,
  startDownload,
};
