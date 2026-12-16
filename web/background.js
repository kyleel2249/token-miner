// Background mode: keeps an open contribution visible and notifies the user when it needs them.
// Browsers: notifications while the app stays open (hidden tab or minimised PWA).
// Android app: hands the open task to the foreground service, which keeps checking after the app is left.
// No CPU mining happens here.
(() => {
  const el = id => document.getElementById(id);
  const native = () => window.Capacitor?.Plugins?.SigmaBackground;
  const isNative = () => !!window.Capacitor?.isNativePlatform?.() && !!native();
  const KEY = "sigma.alerts";
  const enabled = () => { try { return localStorage.getItem(KEY) === "on"; } catch { return false; } };
  const allowed = () => enabled() && "Notification" in window && Notification.permission === "granted";

  async function notify(tag, title, body) {
    if (isNative() || !allowed()) return false;
    const options = { body, tag, icon: "./assets/sigma-icon-192.png", badge: "./assets/sigma-icon-192.png" };
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.showNotification) await registration.showNotification(title, options);
      else new Notification(title, options);
      return true;
    } catch (error) { console.warn("Notification failed.", error); return false; }
  }
  async function dismiss(tag) {
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      for (const item of await registration?.getNotifications({ tag }) || []) item.close();
    } catch {}
  }

  let startedTask = null, alertedProof = null;

  async function startService(task) {
    if (!isNative() || (startedTask === task.taskId && backgroundServiceActive)) return;
    startedTask = task.taskId; // one attempt per task, so a refused permission is not re-prompted every 10 s
    const config = window.APP_CONFIG || {};
    const network = config.networks?.[config.defaultChainId || 8217];
    if (!network) return;
    try {
      await native().start({
        status: "Network task pending",
        taskId: task.taskId,
        apiBaseUrl: String(config.apiBaseUrl || ""),
        walletAddress: task.wallet,
        tokenAddress: task.token,
        rpcUrl: network.rpcUrl,
        eventTopic: ethers.id("NetworkContributionMined(bytes32,address,address,uint256,uint32,uint16,uint256,uint256,uint256,uint256)"),
        amountAtoms: minedCache.amount.toString(),
        lastScannedBlock: String(minedCache.block),
        startBlock: String(config.sigmaTokenStartBlock || 0)
      });
      backgroundServiceActive = true;
    } catch (error) { console.warn("Foreground service could not start.", error); }
  }

  // Runs after every task status check made by app.js or guest-mining.js.
  const baseCheckTask = checkTask;
  checkTask = async function () {
    const task = currentTask;
    if (task && miningActive) await startService(task);
    await baseCheckTask();
    if (!task) return;
    if (currentTask === task && currentProof && alertedProof !== task.taskId) {
      alertedProof = task.taskId;
      await notify("sigma-proof", "SIGMA proof ready", "Open SIGMA to submit the proof before it expires.");
    } else if (!currentTask) {
      const outcome = el("proofStatus")?.textContent || "The network task is closed.";
      await dismiss("sigma-active");
      await notify("sigma-task", "SIGMA task update", outcome);
    }
  };

  const running = () => miningActive && !!currentTask;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && running()) notify("sigma-active", "SIGMA is running in the background", "Keep the app open to be told when your proof is ready.");
    else dismiss("sigma-active");
  });
  window.addEventListener("offline", () => { if (running()) notify("sigma-network", "SIGMA is offline", "Task checks resume when the connection returns."); });
  window.addEventListener("online", () => { dismiss("sigma-network"); if (running()) checkTask().catch(() => {}); });
  for (const id of ["start", "startMiningButton"]) el(id)?.addEventListener("click", () => { startedTask = null; });
  for (const id of ["stop", "stopMiningButton"]) el(id)?.addEventListener("click", () => { startedTask = null; dismiss("sigma-active"); });

  const anchor = el("stopMiningButton");
  if (!anchor || el("alertsToggle")) return;
  const box = document.createElement("div");
  box.innerHTML = '<button class="secondary-button full-button" id="alertsToggle" type="button"></button>'
    + '<p class="fine-print" id="alertsStatus" role="status" aria-live="polite"></p>';
  anchor.after(box);

  function render(message) {
    const button = el("alertsToggle"), status = el("alertsStatus");
    if (isNative()) {
      button.hidden = true;
      status.textContent = "While a task is open, Android shows an ongoing notification with a Stop button and alerts you when the proof is ready.";
      return;
    }
    button.textContent = allowed() ? "Turn off background alerts" : "Turn on background alerts";
    button.setAttribute("aria-pressed", String(allowed()));
    status.textContent = message || (allowed()
      ? "Alerts are on. Keep SIGMA open or minimised; a closed browser cannot send them."
      : "Get a notification when your proof is ready or a task ends.");
  }
  el("alertsToggle").addEventListener("click", async () => {
    if (allowed()) { try { localStorage.setItem(KEY, "off"); } catch {} return render(); }
    if (!("Notification" in window)) return render("This browser does not support notifications. On iPhone, add SIGMA to the Home Screen first.");
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") return render("Notifications are blocked. Allow them in your browser's site settings.");
    try { localStorage.setItem(KEY, "on"); } catch { return render("This browser is blocking storage, so alerts cannot be saved."); }
    render();
    await notify("sigma-enabled", "SIGMA alerts are on", "You will be told when your proof is ready.");
  });
  render();
})();
