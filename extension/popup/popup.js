"use strict";

const button = document.querySelector("#testConnection");
const status = document.querySelector("#status");

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Testando...";

  try {
    const response = await chrome.runtime.sendMessage({ type: "ping" });

    if (response?.type === "pong") {
      status.textContent =
        `Pong recebido\nHost: ${response.hostVersion}\nNode: ${response.nodeVersion}`;
    } else {
      status.textContent =
        `${response?.code || "ERRO"}: ${response?.message || "Resposta invalida."}`;
    }
  } catch (error) {
    status.textContent = `ERRO: ${error.message}`;
  } finally {
    button.disabled = false;
  }
});
