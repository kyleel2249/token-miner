// Auditor-free mining: send data to the SIGMA server as soon as a task is issued. The server counts
// the bytes and signs the proof; app.js then shows the "submit proof" button through its status polling.
window.SIGMA_DELIVERY = (() => {
  const CHUNK = 1048576, active = new Set();
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function run({ url, wallet, taskId, running, progress, totalBytes, seconds = 65, chunkBytes = CHUNK, fetchFn = fetch, wait = sleep }) {
    if (active.has(taskId)) return false;
    active.add(taskId);
    try {
      const chunks = Math.ceil(totalBytes / chunkBytes), pace = seconds * 1000 / chunks;
      const chunk = new Uint8Array(chunkBytes);
      for (let at = 0; at < chunk.length; at += 65536) crypto.getRandomValues(chunk.subarray(at, at + 65536));
      const read = async response => ({ response, data: await response.json().catch(() => ({})) });
      for (let i = 0; i < chunks; i++) {
        if (!running()) return false;
        const started = Date.now();
        const { response, data } = await read(await fetchFn(url(`/api/network/deliver?wallet=${wallet}&taskId=${taskId}`),
          { method: "POST", headers: { "content-type": "application/octet-stream" }, body: chunk }));
        if (!response.ok) throw new Error(data.error || "Data delivery failed.");
        progress(`Mining · ${(data.receivedBytes / CHUNK).toFixed(0)} of ${(totalBytes / CHUNK).toFixed(0)} MB delivered`);
        await wait(Math.max(0, pace - (Date.now() - started)));
      }
      for (let attempt = 0; attempt < 5; attempt++) {
        if (!running()) return false;
        const { response, data } = await read(await fetchFn(url("/api/network/complete"),
          { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, taskId }) }));
        if (response.ok) return true;
        if (response.status !== 425) throw new Error(data.error || "Could not complete the delivery.");
        await wait((data.retryAfterSeconds || 5) * 1000 + 500);
      }
      throw new Error("The delivery could not be completed. Start mining again.");
    } finally { active.delete(taskId); }
  }
  return { run };
})();
