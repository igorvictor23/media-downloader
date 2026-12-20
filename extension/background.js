"use strict";

const HOST_NAME = "com.seuprojeto.downloader";
let port = null;
let pendingPing = null;

function disconnectNativePort() {
  if (port) {
    port.disconnect();
    port = null;
  }
  pendingPing = null;
}

function connectForPing() {
  return new Promise((resolve, reject) => {
    try {
      port = chrome.runtime.connectNative(HOST_NAME);
      pendingPing = { resolve, reject };

      port.onMessage.addListener((message) => {
        if (pendingPing) {
          pendingPing.resolve(message);
          pendingPing = null;
        }
        disconnectNativePort();
      });

      port.onDisconnect.addListener(() => {
        const error = chrome.runtime.lastError;
        if (pendingPing) {
          pendingPing.reject(
            new Error(error ? error.message : "Host Native Messaging desconectado.")
          );
          pendingPing = null;
        }
        port = null;
      });

      port.postMessage({ type: "ping" });
    } catch (error) {
      pendingPing = null;
      port = null;
      reject(error);
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "ping") {
    sendResponse({ type: "error", code: "INVALID_PROTOCOL", message: "Comando nao suportado." });
    return false;
  }

  connectForPing()
    .then((pong) => sendResponse(pong))
    .catch((error) => sendResponse({
      type: "error",
      code: "HOST_UNAVAILABLE",
      message: error.message,
    }));

  return true;
});
