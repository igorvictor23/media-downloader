"use strict";

const HOST_NAME = "com.seuprojeto.downloader";
let port = null;
let pendingPing = null;
const ALLOWED_PRESETS = new Set([
  "mp4_best",
  "mp4_1080",
  "mp4_720",
  "mp4_480",
  "mp4_video_only",
  "mp3",
]);

function readState() {
  return chrome.storage.local.get({
    downloadJob: null,
    downloadHistory: [],
  });
}

function ensurePort() {
  if (port) return port;

  port = chrome.runtime.connectNative(HOST_NAME);

  port.onMessage.addListener(async (message) => {
    if (message.type === "pong" && pendingPing) {
      const resolve = pendingPing;
      pendingPing = null;
      resolve(message);
      port.disconnect();
      port = null;
      return;
    }

    const state = await readState();

    if (message.type === "progress") {
      const job = state.downloadJob;
      if (!job || job.id !== message.id) return;
      await chrome.storage.local.set({
        downloadJob: { ...job, ...message, status: "downloading" },
      });
      return;
    }

    if (message.type === "done" || message.type === "error") {
      const job = state.downloadJob;
      if (!job || job.id !== message.id) return;

      const historyItem = {
        id: job.id,
        url: job.url,
        preset: job.preset,
        status: message.type === "done" ? "done" : "error",
        code: message.code || null,
        message: message.message || null,
        filename: message.filename || null,
        savedPath: message.savedPath || null,
        updatedAt: Date.now(),
      };

      const history = [historyItem, ...state.downloadHistory].slice(0, 50);
      await chrome.storage.local.set({
        downloadJob: null,
        downloadHistory: history,
      });

      port.disconnect();
      port = null;
    }
  });

  port.onDisconnect.addListener(() => {
    if (pendingPing) {
      const error = chrome.runtime.lastError;
      pendingPing.reject(
        new Error(error ? error.message : "Host Native Messaging desconectado.")
      );
      pendingPing = null;
    }
    port = null;
  });

  return port;
}

function pingHost() {
  return new Promise((resolve, reject) => {
    pendingPing = (value) => resolve(value);
    pendingPing.reject = reject;
    try {
      ensurePort().postMessage({ type: "ping" });
    } catch (error) {
      pendingPing = null;
      reject(error);
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "ping") {
    (async () => {
      try {
        sendResponse(await pingHost());
      } catch (error) {
        sendResponse({
          type: "error",
          code: "HOST_UNAVAILABLE",
          message: error.message,
        });
      }
    })();
    return true;
  }

  if (message?.type === "getState") {
    (async () => {
      sendResponse(await readState());
    })();
    return true;
  }

  if (message?.type === "start") {
    (async () => {
      try {
        if (!ALLOWED_PRESETS.has(message.preset)) {
          sendResponse({
            type: "error",
            code: "INVALID_PRESET",
            message: "Preset de download invalido.",
          });
          return;
        }

        const state = await readState();
        if (state.downloadJob) {
          sendResponse({
            type: "error",
            code: "INTERNAL_ERROR",
            message: "Ja existe um download ativo.",
          });
          return;
        }

        const id = crypto.randomUUID();
        await chrome.storage.local.set({
          downloadJob: {
            id,
            url: message.url,
            preset: message.preset,
            status: "starting",
            stage: null,
            percent: 0,
            speed: null,
            eta: null,
          },
        });

        ensurePort().postMessage({
          type: "start",
          id,
          url: message.url,
          preset: message.preset,
        });
        sendResponse({ type: "started", id });
      } catch (error) {
        sendResponse({
          type: "error",
          code: "INTERNAL_ERROR",
          message: error.message,
        });
      }
    })();
    return true;
  }

  if (message?.type === "cancel") {
    (async () => {
      const state = await readState();
      if (!state.downloadJob) {
        sendResponse({
          type: "error",
          code: "CANCELLED",
          message: "Nao existe download ativo.",
        });
        return;
      }

      try {
        ensurePort().postMessage({
          type: "cancel",
          id: state.downloadJob.id,
        });
        sendResponse({ type: "cancelled", id: state.downloadJob.id });
      } catch (error) {
        sendResponse({
          type: "error",
          code: "INTERNAL_ERROR",
          message: error.message,
        });
      }
    })();
    return true;
  }

  sendResponse({
    type: "error",
    code: "INVALID_PROTOCOL",
    message: "Comando nao suportado.",
  });
  return false;
});
