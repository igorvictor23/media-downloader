import React, { useEffect, useRef, useState } from "react";
import styles from "./App.module.css";

export const THEME_STORAGE_KEY = "downframe-theme";
export const THEME_OPTIONS = ["system", "light", "dark"];

const PRESETS = [
  { group: "Vídeo (MP4)", value: "mp4_best", label: "Melhor qualidade" },
  { group: "Vídeo (MP4)", value: "mp4_1080", label: "Até 1080p" },
  { group: "Vídeo (MP4)", value: "mp4_720", label: "Até 720p" },
  { group: "Vídeo (MP4)", value: "mp4_480", label: "Até 480p" },
  { group: "Vídeo (MP4)", value: "mp4_video_only", label: "Somente vídeo" },
  { group: "Áudio", value: "mp3", label: "MP3" },
];

const EMPTY_STATE = {
  downloadJob: null,
  downloadHistory: [],
};

function getChromeApi() {
  return globalThis.chrome;
}

function validateUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function parsePercent(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;

  const match = value.trim().match(/^(-?(?:\d+\.?\d*|\.\d+))\s*%?$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseByteCount(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getProgressMetrics(job) {
  const downloadedBytes = parseByteCount(job.downloaded_bytes);
  const totalBytes =
    parseByteCount(job.total_bytes) ??
    parseByteCount(job.total_bytes_estimate);
  const directPercent =
    parsePercent(job.percent) ??
    parsePercent(job._percent_str);
  const calculatedPercent =
    downloadedBytes !== null && totalBytes > 0
      ? (downloadedBytes / totalBytes) * 100
      : null;
  const percent = directPercent ?? calculatedPercent;

  return {
    percent: percent === null ? null : Math.min(100, Math.max(0, percent)),
    downloadedBytes,
    totalBytes,
  };
}

function formatByteCount(value) {
  if (value === null || value === undefined) return null;
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let amount = value;
  let unitIndex = -1;
  do {
    amount /= 1024;
    unitIndex += 1;
  } while (amount >= 1024 && unitIndex < units.length - 1);
  return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

function mapErrorMessage(message, code) {
  const raw = typeof message === "string" ? message : "";
  const searchable = `${code || ""} ${raw}`;

  if (
    code === "HOST_UNAVAILABLE" ||
    /native messaging host.*(not found|unavailable|disconnected|exited)|native host.*(not found|unavailable|disconnected|exited)|failed to connect to (the )?native|specified native messaging host/i.test(searchable)
  ) {
    return "O aplicativo local não está conectado. Verifique se o host está instalado e tente novamente.";
  }
  if (/failed to resolve|name or service not known|nameresolutionerror|err_name_not_resolved/i.test(searchable)) {
    return "Endereço não encontrado. Confira se o link foi digitado corretamente.";
  }
  if (/unsupported url/i.test(searchable)) {
    return "Não foi possível encontrar uma mídia suportada neste link.";
  }
  if (/private video|sign in|login|cookies/i.test(searchable)) {
    return "Este conteúdo é privado ou exige login para baixar.";
  }
  if (/\bdrm\b|protected/i.test(searchable)) {
    return "Este conteúdo possui proteção DRM e não pode ser baixado.";
  }
  if (/http error 404|video unavailable|not available/i.test(searchable)) {
    return "Conteúdo não encontrado ou indisponível.";
  }

  if (code === "BINARY_MISSING") {
    return "O aplicativo local está incompleto. Verifique a instalação do host e dos componentes necessários.";
  }
  if (code === "INVALID_URL") {
    return "O link não é válido ou não contém um vídeo individual.";
  }
  if (code === "INVALID_PRESET") {
    return "O formato selecionado não é válido. Escolha outro formato e tente novamente.";
  }
  if (code === "CANCELLED") {
    return "O download foi cancelado.";
  }
  return "Não foi possível concluir o download. Confira o link e tente novamente.";
}

function formatStatus(job) {
  if (job.stage === "merging") return "Processando mídia...";
  if (job.status === "starting") return "Preparando a transferência";
  return "Baixando...";
}

function historyStatus(item) {
  if (item.code === "CANCELLED") return "Cancelado";
  if (item.status === "done") return "Concluído";
  return "Não foi possível baixar";
}

function App({ initialTheme = "system" }) {
  const [theme, setTheme] = useState(initialTheme);
  const [url, setUrl] = useState("");
  const [preset, setPreset] = useState("mp4_best");
  const [state, setState] = useState(EMPTY_STATE);
  const [hostMessage, setHostMessage] = useState({
    tone: "quiet",
    text: "Host local ainda não testado",
  });
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState("");
  const [progressPaused, setProgressPaused] = useState(false);
  const hasEditedUrl = useRef(false);
  const storageRevision = useRef(0);
  const resultTimer = useRef(null);
  const resultHovered = useRef(false);
  const [dismissedResultId, setDismissedResultId] = useState(null);

  const job = state.downloadJob;
  const history = Array.isArray(state.downloadHistory)
    ? state.downloadHistory
    : [];
  const latestResult = !job ? history[0] : null;
  const showLatestResult = Boolean(
    latestResult && dismissedResultId !== latestResult.id
  );
  const progressMetrics = job ? getProgressMetrics(job) : null;
  const progressPercent = job &&
    job.status === "starting" &&
    progressMetrics?.downloadedBytes === null &&
    progressMetrics?.totalBytes === null &&
    progressMetrics?.percent === 0
    ? null
    : progressMetrics?.percent ?? null;
  const determinateProgress = progressPercent !== null;
  const progress = progressPercent ?? 0;
  const transferredSize = formatByteCount(progressMetrics?.downloadedBytes);
  const totalSize = formatByteCount(progressMetrics?.totalBytes);
  const hadActiveJob = useRef(false);

  useEffect(() => {
    setProgressPaused(false);
  }, [job?.id]);

  function chooseTheme(nextTheme) {
    if (!THEME_OPTIONS.includes(nextTheme)) return;

    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      setHostMessage({
        tone: "warning",
        text: "Tema aplicado, mas a preferência não pôde ser salva.",
      });
    }
  }

  function clearResultTimer() {
    if (resultTimer.current?.timeoutId) {
      clearTimeout(resultTimer.current.timeoutId);
    }
    resultTimer.current = null;
  }

  function scheduleResultTimer(timer) {
    if (timer.timeoutId || timer.remaining <= 0 || resultHovered.current) return;
    timer.startedAt = Date.now();
    timer.timeoutId = setTimeout(() => {
      timer.timeoutId = null;
      if (resultTimer.current === timer) resultTimer.current = null;
      setDismissedResultId(timer.id);
    }, timer.remaining);
  }

  function pauseResultTimer() {
    const timer = resultTimer.current;
    if (!timer?.timeoutId) return;
    clearTimeout(timer.timeoutId);
    timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
    timer.timeoutId = null;
  }

  function resumeResultTimer() {
    resultHovered.current = false;
    if (resultTimer.current) scheduleResultTimer(resultTimer.current);
  }

  useEffect(() => {
    let mounted = true;
    const chromeApi = getChromeApi();

    if (!chromeApi?.runtime?.sendMessage) {
      setHostMessage({
        tone: "error",
        text: "Abra este popup pela extensão para conectar ao host.",
      });
      return () => {
        mounted = false;
      };
    }

    const onStorageChanged = (changes, areaName) => {
      if (areaName !== "local") return;
      if (!changes.downloadJob && !changes.downloadHistory) return;
      storageRevision.current += 1;

      setState((current) => ({
        downloadJob: changes.downloadJob
          ? changes.downloadJob.newValue ?? null
          : current.downloadJob,
        downloadHistory: changes.downloadHistory
          ? changes.downloadHistory.newValue ?? []
          : current.downloadHistory,
      }));
    };

    chromeApi.storage?.onChanged?.addListener(onStorageChanged);

    refreshState(() => mounted)
      .catch((error) => {
        if (mounted) {
          setHostMessage({
            tone: "error",
            text: `Não foi possível recuperar o estado: ${error.message}`,
          });
        }
      });

    chromeApi.tabs?.query({ active: true, currentWindow: true })
      .then(([activeTab]) => {
        if (!mounted || hasEditedUrl.current || !activeTab?.url) return;
        if (validateUrl(activeTab.url)) setUrl(activeTab.url);
      })
      .catch(() => {});

    return () => {
      mounted = false;
      chromeApi.storage?.onChanged?.removeListener(onStorageChanged);
    };
  }, []);

  useEffect(() => {
    if (!latestResult || dismissedResultId === latestResult.id) {
      clearResultTimer();
      if (!latestResult) resultHovered.current = false;
      return undefined;
    }

    clearResultTimer();
    const duration = latestResult.status === "done" ||
      latestResult.code === "CANCELLED"
      ? 5000
      : 10000;
    const timer = {
      id: latestResult.id,
      remaining: duration,
      startedAt: 0,
      timeoutId: null,
    };
    resultTimer.current = timer;
    scheduleResultTimer(timer);

    return () => {
      if (resultTimer.current === timer) clearResultTimer();
    };
  }, [latestResult?.id, latestResult?.status, latestResult?.code, dismissedResultId]);

  useEffect(() => {
    if (job) {
      hadActiveJob.current = true;
      const text = job.stage === "merging"
        ? "Processando mídia..."
        : job.status === "starting"
          ? "Preparando a transferência..."
          : "Baixando...";
      setHostMessage({ tone: "quiet", text });
      return;
    }

    if (hadActiveJob.current || latestResult) {
      hadActiveJob.current = false;
      setHostMessage({ tone: "quiet", text: "" });
    }
  }, [
    job?.id,
    job?.status,
    job?.stage,
    latestResult?.id,
    latestResult?.status,
    latestResult?.code,
  ]);

  async function sendMessage(message) {
    const chromeApi = getChromeApi();
    if (!chromeApi?.runtime?.sendMessage) {
      throw new Error("Abra este popup pela extensão para continuar.");
    }
    return chromeApi.runtime.sendMessage(message);
  }

  async function refreshState(isCurrent = () => true) {
    const revision = storageRevision.current;
    const nextState = await sendMessage({ type: "getState" });
    if (!nextState || !isCurrent() || revision !== storageRevision.current) return;
    setState({
      downloadJob: nextState.downloadJob ?? null,
      downloadHistory: nextState.downloadHistory ?? [],
    });
  }

  async function testConnection() {
    setBusy("ping");
    setHostMessage({ tone: "quiet", text: "Conectando ao host local…" });
    try {
      const response = await sendMessage({ type: "ping" });
      if (response?.type !== "pong") {
        setHostMessage({
          tone: "error",
          text: mapErrorMessage(response?.message, response?.code),
        });
        return;
      }

      const tools = [
        response.ytDlpVersion ? `yt-dlp ${response.ytDlpVersion}` : "yt-dlp ausente",
        response.ffmpegOk ? "ffmpeg disponível" : "ffmpeg indisponível",
      ];
      setHostMessage({
        tone: response.ytDlpVersion && response.ffmpegOk ? "success" : "warning",
        text: `Host conectado · ${tools.join(" · ")}`,
      });
    } catch (error) {
      setHostMessage({
        tone: "error",
        text: mapErrorMessage(error.message, "HOST_UNAVAILABLE"),
      });
    } finally {
      setBusy("");
    }
  }

  async function startDownload(event) {
    event.preventDefault();
    const trimmedUrl = url.trim();
    if (!validateUrl(trimmedUrl)) {
      setFormError("Informe uma URL válida começando com http:// ou https://.");
      return;
    }

    if (latestResult?.status === "error" && latestResult.code !== "CANCELLED") {
      setDismissedResultId(latestResult.id);
      resultHovered.current = false;
    }
    setFormError("");
    setBusy("start");
    try {
      const response = await sendMessage({
        type: "start",
        url: trimmedUrl,
        preset,
      });
      if (response?.type === "error") {
        setFormError(mapErrorMessage(response.message, response.code));
        setHostMessage({ tone: "quiet", text: "" });
      }
      await refreshState();
    } catch (error) {
      setFormError(mapErrorMessage(error.message, "HOST_UNAVAILABLE"));
      setHostMessage({ tone: "quiet", text: "" });
    } finally {
      setBusy("");
    }
  }

  async function cancelDownload() {
    setBusy("cancel");
    try {
      const response = await sendMessage({ type: "cancel" });
      if (response?.type === "error") {
        setHostMessage({
          tone: "error",
          text: mapErrorMessage(response.message, response.code),
        });
      } else {
        setHostMessage({ tone: "quiet", text: "Cancelamento solicitado…" });
      }
    } catch (error) {
      setHostMessage({
        tone: "error",
        text: mapErrorMessage(error.message, "HOST_UNAVAILABLE"),
      });
    } finally {
      setBusy("");
    }
  }

  async function clearHistory() {
    setBusy("clear");
    try {
      const chromeApi = getChromeApi();
      if (!chromeApi?.storage?.local) {
        throw new Error("O armazenamento da extensão não está disponível.");
      }
      await chromeApi.storage.local.set({ downloadHistory: [] });
    } catch (error) {
      setHostMessage({
        tone: "error",
        text: `Não foi possível limpar o histórico: ${error.message}`,
      });
    } finally {
      setBusy("");
    }
  }

  return (
    <main className={styles.popup}>
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <svg viewBox="0 0 32 32" fill="none">
                <path d="M7 5.5h18a2.5 2.5 0 0 1 2.5 2.5v16a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 24V8A2.5 2.5 0 0 1 7 5.5Z" />
                <path d="M11 6v20M21 6v20" />
                <path className={styles.markAccent} d="m14 12 6 4-6 4v-8Z" />
              </svg>
            </span>
            <p className={styles.brandName}>DownFrame</p>
          </div>
        </div>
        <div className={styles.themeRow}>
          <button
            className={styles.connectionButton}
            type="button"
            onClick={testConnection}
            disabled={Boolean(job) || busy === "ping"}
            aria-label="Testar conexão com o host local"
          >
            <span className={styles.connectionDot} data-tone={hostMessage.tone} />
            {busy === "ping" ? "Testando" : "Testar host"}
          </button>
          <div className={styles.themePicker} role="group" aria-label="Tema da interface">
            <button
              className={styles.themeButton}
              type="button"
              aria-label="Usar tema do sistema"
              aria-pressed={theme === "system"}
              title="Sistema"
              onClick={() => chooseTheme("system")}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <rect x="2.5" y="3" width="15" height="10.5" rx="1.5" />
                <path d="M7 17h6m-3-3.5V17" />
              </svg>
            </button>
            <button
              className={styles.themeButton}
              type="button"
              aria-label="Usar tema claro"
              aria-pressed={theme === "light"}
              title="Claro"
              onClick={() => chooseTheme("light")}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle cx="10" cy="10" r="3.2" />
                <path d="M10 1.8v2m0 12.4v2m8.2-8.2h-2M3.8 10h-2m14-5.8-1.4 1.4M5.6 14.4l-1.4 1.4m11.6 0-1.4-1.4M5.6 5.6 4.2 4.2" />
              </svg>
            </button>
            <button
              className={styles.themeButton}
              type="button"
              aria-label="Usar tema escuro"
              aria-pressed={theme === "dark"}
              title="Escuro"
              onClick={() => chooseTheme("dark")}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M16.8 12.2A7 7 0 0 1 7.8 3.2a7.1 7.1 0 1 0 9 9Z" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      <div
        className={styles.hostMessage}
        data-tone={hostMessage.tone}
        role="status"
        aria-live="polite"
      >
        {hostMessage.text}
      </div>

      <section className={styles.captureSection} aria-labelledby="capture-title">
        <div className={styles.sectionHeading}>
          <h1 id="capture-title">Adicionar vídeo</h1>
        </div>

        <form className={styles.form} onSubmit={startDownload} noValidate>
          <label className={styles.label} htmlFor="video-url">Link do vídeo</label>
          <div className={styles.urlField}>
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M8.1 11.9 11.9 8.1M6.5 13.5l-1 1a3.18 3.18 0 0 1-4.5-4.5l4-4a3.18 3.18 0 0 1 4.5 0M13.5 6.5l1-1a3.18 3.18 0 0 1 4.5 4.5l-4 4a3.18 3.18 0 0 1-4.5 0" />
            </svg>
            <input
              id="video-url"
              name="url"
              type="text"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              placeholder="Cole ou digite uma URL"
              value={url}
              onChange={(event) => {
                hasEditedUrl.current = true;
                setUrl(event.target.value);
                if (formError) setFormError("");
                if (
                  latestResult?.status === "error" &&
                  latestResult.code !== "CANCELLED"
                ) {
                  setDismissedResultId(latestResult.id);
                  resultHovered.current = false;
                }
              }}
              aria-invalid={Boolean(formError)}
              aria-describedby={formError ? "form-error" : undefined}
              disabled={Boolean(job)}
            />
          </div>
          {formError && (
            <p className={styles.formError} id="form-error" role="alert">
              {formError}
            </p>
          )}

          <div className={styles.actionRow}>
            <div className={styles.selectWrap}>
              <label className={styles.label} htmlFor="preset">Formato</label>
              <select
                id="preset"
                value={preset}
                onChange={(event) => setPreset(event.target.value)}
                disabled={Boolean(job)}
              >
                {["Vídeo (MP4)", "Áudio"].map((group) => (
                  <optgroup key={group} label={group}>
                    {PRESETS.filter((option) => option.group === group).map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <button
              className={styles.startButton}
              type="submit"
              disabled={Boolean(job) || busy === "start"}
            >
              {busy === "start" ? "Iniciando…" : "Baixar arquivo"}
            </button>
          </div>
        </form>
      </section>

      {job ? (
        <section className={styles.jobSection} aria-labelledby="job-title">
          <div className={styles.jobHeading}>
            <div>
              <h2 id="job-title">{formatStatus(job)}</h2>
              <p className={styles.jobDetails}>
                {job.stage === "merging" ? "Preparando o arquivo final" : "A transferência está em andamento"}
              </p>
            </div>
            <span className={styles.percent}>
              {determinateProgress
                ? `${progress.toFixed(1)}%`
                : job.stage === "merging" ? "Processando" : "Em andamento"}
            </span>
          </div>
          <div
            className={styles.progressTrack}
            data-indeterminate={!determinateProgress}
            data-paused={progressPaused}
            role="progressbar"
            aria-label="Progresso do download"
            aria-valuetext={determinateProgress
              ? `${progress.toFixed(1)} por cento`
              : job.stage === "merging" ? "Processando mídia" : "Progresso indeterminado"}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={determinateProgress ? progress : undefined}
          >
            <span
              className={styles.progressFill}
              style={determinateProgress ? { width: `${progress}%` } : undefined}
            />
          </div>
          <div className={styles.jobFooter}>
            <span>
              {job.stage === "merging"
                ? "Processando mídia..."
                : job.speed ? `${job.speed} · Baixando...` : "Baixando..."}
              {transferredSize && ` · ${transferredSize} transferidos`}
              {totalSize && ` de ${totalSize}`}
            </span>
            {job.eta && <span>Restam {job.eta}</span>}
            {!determinateProgress && (
              <button
                className={styles.progressPause}
                type="button"
                aria-pressed={progressPaused}
                onClick={() => setProgressPaused((paused) => !paused)}
              >
                {progressPaused ? "Retomar animação" : "Pausar animação"}
              </button>
            )}
          </div>
          <button
            className={styles.cancelButton}
            type="button"
            onClick={cancelDownload}
            disabled={busy === "cancel"}
          >
            {busy === "cancel" ? "Cancelando…" : "Cancelar download"}
          </button>
        </section>
      ) : showLatestResult ? (
        <section
          className={styles.resultSection}
          data-tone={latestResult.status === "done"
            ? "success"
            : latestResult.code === "CANCELLED" ? "cancelled" : "error"}
          aria-live="polite"
          onMouseEnter={() => {
            resultHovered.current = true;
            pauseResultTimer();
          }}
          onMouseLeave={resumeResultTimer}
        >
          <span className={styles.resultGlyph} aria-hidden="true">
          {latestResult.status === "done" ? "✓" : latestResult.code === "CANCELLED" ? "×" : "!"}
          </span>
          <div className={styles.resultCopy}>
            <h2>{historyStatus(latestResult)}</h2>
            {latestResult.status === "done" ? (
              <>
                {latestResult.filename && <p>{latestResult.filename}</p>}
                {latestResult.savedPath && <p className={styles.path}>{latestResult.savedPath}</p>}
              </>
            ) : (
              <>
                <p>{mapErrorMessage(latestResult.message, latestResult.code)}</p>
                {latestResult.code !== "CANCELLED" && (
                  <>
                    <p className={styles.resultHint}>
                      Alguns links exigem login ou podem conter mídia protegida.
                    </p>
                    {latestResult.message && (
                      <details className={styles.technicalDetails}>
                        <summary>Ver detalhes técnicos</summary>
                        <pre>{latestResult.message}</pre>
                      </details>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          <button
            className={styles.dismissButton}
            type="button"
            aria-label="Fechar aviso"
            onClick={() => {
              resultHovered.current = false;
              setDismissedResultId(latestResult.id);
            }}
          >
            ×
          </button>
        </section>
      ) : (
        <section className={styles.idleSection} aria-live="polite">
          <p>Pronto para receber um link</p>
        </section>
      )}

      <section className={styles.historySection} aria-labelledby="history-title">
        <div className={styles.historyHeading}>
          <div>
            <h2 id="history-title">Recentes</h2>
            <span>{history.length} {history.length === 1 ? "item" : "itens"}</span>
          </div>
          {history.length > 0 && (
            <button
              className={styles.clearButton}
              type="button"
              onClick={clearHistory}
              disabled={busy === "clear"}
            >
              Limpar
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className={styles.emptyHistory}>Seus downloads concluídos aparecem aqui.</p>
        ) : (
          <ul className={styles.historyList}>
            {history.slice(0, 4).map((item) => (
              <li className={styles.historyItem} key={item.id}>
                <span
                  className={styles.historyMark}
                  data-tone={item.status === "done"
                    ? "success"
                    : item.code === "CANCELLED" ? "cancelled" : "error"}
                  aria-hidden="true"
                />
                <div className={styles.historyCopy}>
                  <span className={styles.historyTitle}>
                    {item.filename || item.url || "Download"}
                  </span>
                  <span className={styles.historyMeta}>{historyStatus(item)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

export default App;
