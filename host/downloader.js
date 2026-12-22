"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const PRESETS = new Set(["mp4_best", "mp4_1080", "mp4_720", "mp3"]);
const THROTTLE_MS = 300;

function resolveExecutableNames(platform = process.platform) {
  const suffix = platform === "win32" ? ".exe" : "";
  return {
    ytDlp: `yt-dlp${suffix}`,
    ffmpeg: `ffmpeg${suffix}`,
    node: `node${suffix}`,
  };
}

function buildChildEnvironment(binDir, baseEnv = process.env, platform = process.platform) {
  const delimiter = platform === "win32" ? ";" : path.delimiter;
  return {
    ...baseEnv,
    PATH: `${binDir}${delimiter}${baseEnv.PATH || ""}`,
  };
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

  const isPlaylistUrl =
    parsed.pathname.toLowerCase() === "/playlist" &&
    parsed.searchParams.has("list") &&
    !parsed.searchParams.has("v");
  if (isPlaylistUrl) {
    const error = new Error(
      "URL de playlist pura nao e aceita; informe o link individual do video."
    );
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

function buildArgs(url, preset) {
  validateInput(url, preset);

  const args = [
    "--js-runtimes", "node",
    "--newline",
    "--no-playlist",
    "--progress-template", "download:PROG:%(progress)j",
    "--progress-template", "postprocess:POST:%(progress)j",
    "--no-simulate",
    "--print", "after_move:DONE_PATH:%(filepath)s",
    "-P", getDownloadDirectory(),
  ];

  if (preset === "mp4_best") {
    args.push("-f", "bv*+ba/b", "--merge-output-format", "mp4");
  } else if (preset === "mp4_1080") {
    args.push("-f", "bv*[height<=1080]+ba/b[height<=1080]", "--merge-output-format", "mp4");
  } else if (preset === "mp4_720") {
    args.push("-f", "bv*[height<=720]+ba/b[height<=720]", "--merge-output-format", "mp4");
  } else {
    args.push("-x", "--audio-format", "mp3");
  }

  args.push(url);
  return args;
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
      let percent = Number(data.percent);
      if (!Number.isFinite(percent) &&
          Number.isFinite(Number(data.downloaded_bytes)) &&
          Number.isFinite(Number(data.total_bytes)) &&
          Number(data.total_bytes) > 0) {
        percent = (Number(data.downloaded_bytes) / Number(data.total_bytes)) * 100;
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
      const percent = Number(data.progress);
      if (!Number.isFinite(percent)) return null;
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

  return candidate.slice(0, 200);
}

function startDownload({ id, url, preset, onMessage }) {
  validateInput(url, preset);

  const binDir = path.join(__dirname, "bin");
  const executableNames = resolveExecutableNames();
  const ytDlpPath = path.join(binDir, executableNames.ytDlp);
  const ffmpegPath = path.join(binDir, executableNames.ffmpeg);
  const nodePath = path.join(binDir, executableNames.node);

  for (const executable of [ytDlpPath, ffmpegPath, nodePath]) {
    if (!fs.existsSync(executable)) {
      const error = new Error(`Binario ausente: ${executable}`);
      error.code = "BINARY_MISSING";
      throw error;
    }
  }

  const env = buildChildEnvironment(binDir);

  let child;
  try {
    child = spawn(ytDlpPath, buildArgs(url, preset), {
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
  let savedPath = null;
  let cancelled = false;
  let killTimer = null;

  function consumeText(text) {
    buffer += text;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";

    for (const line of lines) {
      const parsed = parseOutputLine(line.trim());
      if (!parsed) continue;

      if (parsed.type === "done_path") {
        savedPath = parsed.savedPath;
      } else {
        throttle.update(id, { ...parsed, id }, onMessage);
      }
    }
  }

  child.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    stdout += text;
    consumeText(text);
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });

  child.on("close", (code) => {
    if (buffer) consumeText("\n");
    if (killTimer) clearTimeout(killTimer);

    if (cancelled) {
      throttle.clear(id);
      onMessage({
        type: "error",
        id,
        code: "CANCELLED",
        message: "Download cancelado.",
      });
      return;
    }

    if (code === 0 && savedPath) {
      throttle.flush(id, (message) => onMessage(message));
      onMessage({
        type: "done",
        id,
        filename: path.basename(savedPath),
        savedPath,
      });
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

  child.on("error", (error) => {
    onMessage({
      type: "error",
      id,
      code: "BINARY_MISSING",
      message: `Falha ao executar yt-dlp: ${error.message}`,
    });
  });

  function cancel() {
    if (cancelled || child.exitCode !== null) return;
    cancelled = true;

    if (process.platform === "win32") {
      cancelProcessTree(child, (error) => {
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
      process.kill(-child.pid, "SIGTERM");
    } catch {
      if (child.pid) child.kill("SIGTERM");
    }

    killTimer = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          if (child.pid) child.kill("SIGKILL");
        }
      }
    }, 1200);
  }

  return { cancel, child };
}

module.exports = {
  validateInput,
  buildArgs,
  parseOutputLine,
  ProgressThrottle,
  formatDownloadError,
  resolveExecutableNames,
  buildChildEnvironment,
  createTaskkillInvocation,
  cancelProcessTree,
  startDownload,
};
