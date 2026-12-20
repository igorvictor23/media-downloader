"use strict";

const testButton = document.querySelector("#testConnection");
const status = document.querySelector("#status");
const form = document.querySelector("#downloadForm");
const startButton = document.querySelector("#startDownload");
const cancelButton = document.querySelector("#cancelDownload");
const jobSection = document.querySelector("#jobSection");
const progress = document.querySelector("#progress");
const jobStatus = document.querySelector("#jobStatus");
const historyList = document.querySelector("#history");

async function sendMessage(message) {
  return chrome.runtime.sendMessage(message);
}

function renderState(state) {
  const job = state.downloadJob;
  jobSection.hidden = !job;
  startButton.disabled = Boolean(job);

  if (job) {
    progress.value = Number(job.percent) || 0;
    const stage = job.stage === "merging" ? "Mesclando" : "Baixando";
    const percent = Number(job.percent) || 0;
    const speed = job.speed ? ` - ${job.speed}` : "";
    const eta = job.eta ? ` - ETA ${job.eta}` : "";
    jobStatus.textContent = `${stage}: ${percent.toFixed(1)}%${speed}${eta}`;
  }

  historyList.replaceChildren();
  for (const item of state.downloadHistory || []) {
    const li = document.createElement("li");
    const title = item.filename || item.url;
    li.textContent = item.status === "done"
      ? `Concluido: ${title}`
      : `Erro (${item.code || "ERRO"}): ${item.message || title}`;
    historyList.append(li);
  }
}

async function refreshState() {
  const state = await sendMessage({ type: "getState" });
  renderState(state);
}

testButton.addEventListener("click", async () => {
  testButton.disabled = true;
  status.textContent = "Testando...";

  try {
    const response = await sendMessage({ type: "ping" });

    if (response?.type === "pong") {
      status.textContent =
        `Pong recebido\nHost: ${response.hostVersion}\nNode: ${response.nodeVersion}\n` +
        `yt-dlp: ${response.ytDlpVersion || "ausente"}\n` +
        `ffmpeg: ${response.ffmpegOk ? "disponivel" : "indisponivel"}`;
    } else {
      status.textContent =
        `${response?.code || "ERRO"}: ${response?.message || "Resposta invalida."}`;
    }
  } catch (error) {
    status.textContent = `ERRO: ${error.message}`;
  } finally {
    testButton.disabled = false;
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(form);
  const url = String(formData.get("url") || "").trim();
  const preset = String(formData.get("preset") || "");

  const response = await sendMessage({ type: "start", url, preset });
  if (response?.type === "error") {
    status.textContent = `${response.code}: ${response.message}`;
  } else {
    status.textContent = "Download iniciado.";
  }
  await refreshState();
});

cancelButton.addEventListener("click", async () => {
  cancelButton.disabled = true;
  const response = await sendMessage({ type: "cancel" });
  if (response?.type === "error") {
    status.textContent = `${response.code}: ${response.message}`;
  } else {
    status.textContent = "Cancelamento solicitado.";
  }
  cancelButton.disabled = false;
  await refreshState();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  refreshState();
});

refreshState();
