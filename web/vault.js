// Phone silo: data downloaded once is kept on this device and reopened without any network.
(() => {
  const host = document.getElementById("view-mining");
  if (!host) return;
  const panel = document.createElement("section");
  panel.id = "phoneSiloPanel";
  panel.className = "panel bandwidth-silo-panel";
  panel.innerHTML = '<div class="panel-heading"><div><h2>Phone silo</h2><p>Download once, reuse from this phone with no data.</p></div></div>'
    + '<div class="silo-actions"><label for="vaultUrls">File or page addresses, one per line</label><textarea id="vaultUrls" rows="3" placeholder="https://…"></textarea>'
    + '<button class="primary-button full-button" id="vaultSave" type="button">Save to phone silo</button>'
    + '<p class="fine-print">Uses the data pass above. Saving uses data once; opening a saved item uses none.</p>'
    + '<p class="fine-print" id="vaultMessage" role="status" aria-live="polite"></p><p class="fine-print" id="vaultTotals"></p></div>'
    + '<div id="vaultView"></div><div class="silo-history" id="vaultList"></div>';
  host.appendChild(panel);

  const el = id => document.getElementById(id);
  const api = (window.APP_CONFIG?.apiBaseUrl || location.origin).replace(/\/$/, "");
  const size = bytes => bytes >= 1073741824 ? (bytes / 1073741824).toFixed(2) + " GiB" : (bytes / 1048576).toFixed(2) + " MiB";
  const say = text => { el("vaultMessage").textContent = text; };
  let opened;
  const database = () => opened ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("sigma-phone-silo", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("items", { keyPath: "url" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opened = null; reject(request.error); };
  });
  const store = async (mode, work) => {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("items", mode), request = work(tx.objectStore("items"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  };
  let shownUrl = "";
  const closeView = () => { if (shownUrl) URL.revokeObjectURL(shownUrl); shownUrl = ""; el("vaultView").replaceChildren(); };

  async function save(url) {
    if (await store("readonly", s => s.get(url))) return "already saved";
    const token = el("siloPass")?.value.trim();
    if (!token) throw new Error("Redeem silo credits first to get a data pass.");
    const response = await fetch(api + "/api/silo/deliver", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, url }) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Download failed.");
    const type = (response.headers.get("x-sigma-content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
    const blob = await response.blob();
    const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") || "")?.[1] || "download";
    await store("readwrite", s => s.put({ url, name, type, blob, bytes: blob.size, savedAt: Date.now(), opens: 0 }));
    return "saved";
  }

  // Only passive media is rendered. Saved pages run in a sandbox with scripts disabled.
  async function open(item) {
    closeView();
    const view = el("vaultView"), type = item.type;
    let node;
    if (/^image\/(png|jpeg|gif|webp)$/.test(type) || /^(video|audio)\//.test(type)) {
      node = document.createElement(type.startsWith("image/") ? "img" : type.split("/")[0]);
      node.src = shownUrl = URL.createObjectURL(new Blob([item.blob], { type }));
      if (node.tagName === "IMG") node.alt = item.name; else node.controls = true;
    } else if (type === "text/html") {
      node = document.createElement("iframe");
      node.setAttribute("sandbox", "");
      node.title = item.name;
      node.setAttribute("height", "420");
      node.srcdoc = await item.blob.text();
    } else if (type.startsWith("text/") || type === "application/json") {
      node = document.createElement("textarea");
      node.readOnly = true; node.rows = 16;
      node.value = await item.blob.text();
    } else {
      node = document.createElement("a");
      node.href = shownUrl = URL.createObjectURL(new Blob([item.blob], { type: "application/octet-stream" }));
      node.download = item.name;
      node.textContent = "Export " + item.name;
    }
    node.setAttribute("width", "100%");
    view.append(node, button("Close", closeView));
    await store("readwrite", s => s.put({ ...item, opens: item.opens + 1 }));
    await render();
  }

  function button(label, action) {
    const node = document.createElement("button");
    node.type = "button"; node.className = "secondary-button"; node.textContent = label;
    node.addEventListener("click", async () => {
      node.disabled = true;
      try { await action(); } catch (error) { say(error.message || "That did not work."); }
      finally { node.disabled = false; }
    });
    return node;
  }

  async function render() {
    const items = (await store("readonly", s => s.getAll())).sort((a, b) => b.savedAt - a.savedAt);
    el("vaultTotals").textContent = items.length + " saved · " + size(items.reduce((n, i) => n + i.bytes, 0)) + " on this phone · "
      + size(items.reduce((n, i) => n + i.bytes * i.opens, 0)) + " reused without data";
    el("vaultList").replaceChildren(...items.map(item => {
      const row = document.createElement("div"), label = document.createElement("span");
      row.className = "silo-history-row";
      label.textContent = item.name + " · " + size(item.bytes);
      row.append(label, button("Open", () => open(item)), button("Delete", async () => { closeView(); await store("readwrite", s => s.delete(item.url)); await render(); }));
      return row;
    }));
  }

  el("vaultSave").addEventListener("click", async () => {
    const urls = [...new Set(el("vaultUrls").value.split(/\s+/).filter(Boolean))];
    if (!urls.length) return say("Enter at least one https:// address.");
    el("vaultSave").disabled = true;
    // Ask the browser not to evict the silo when the phone runs low on space.
    await navigator.storage?.persist?.().catch(() => false);
    const failed = [];
    for (const [index, url] of urls.entries()) {
      say("Saving " + (index + 1) + " of " + urls.length + "…");
      try { await save(url); await render(); } catch (error) { failed.push(url + ": " + error.message); }
    }
    el("vaultUrls").value = failed.map(line => line.split(": ")[0]).join("\n");
    say(failed.length ? "Not saved. " + failed.join(" | ") : "All saved. They now open with no data.");
    el("vaultSave").disabled = false;
  });
  render().catch(() => say("This device does not allow local storage for the silo."));
})();
