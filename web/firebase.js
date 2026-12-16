/* Firebase Web SDK: wallet-scoped mining presence. No private keys or seed phrases are stored. */
(() => {
  const config = {
    apiKey: "AIzaSyBImTR9NgS2tJZtc-l2KD945nmi4Pou4f4",
    authDomain: "sigma-data-network.firebaseapp.com",
    projectId: "sigma-data-network",
    storageBucket: "sigma-data-network.firebasestorage.app",
    messagingSenderId: "1033494983122",
    appId: "1:1033494983122:web:08394df75b48026097d80b"
  };
  window.SIGMA_FIREBASE_READY = (async () => {
    try {
      const [{ initializeApp }, { getAuth, signInAnonymously }, { getFirestore, doc, setDoc, serverTimestamp }] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/12.5.0/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/12.5.0/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/12.5.0/firebase-firestore.js")
      ]);
      const app = initializeApp(config);
      const auth = getAuth(app);
      const db = getFirestore(app);
      const credential = await signInAnonymously(auth);
      const uid = credential.user.uid;
      return {
        ready: true,
        async saveMiningStatus({ wallet, connectionStatus, miningStatus, amountMined, tokenBalance }) {
          if (!wallet || !/^0x[a-fA-F0-9]{40}$/.test(wallet)) return;
          await setDoc(doc(db, "miners", uid), {
            wallet: wallet.toLowerCase(),
            connectionStatus: String(connectionStatus || "unknown").slice(0, 32),
            miningStatus: String(miningStatus || "stopped").slice(0, 48),
            amountMined: String(amountMined ?? "0").slice(0, 64),
            tokenBalance: String(tokenBalance ?? "0").slice(0, 64),
            updatedAt: serverTimestamp()
          }, { merge: true });
        }
      };
    } catch (error) {
      console.warn("SIGMA Firebase is unavailable; local mining remains available.", error);
      return { ready: false, error: error.message, async saveMiningStatus() {} };
    }
  })();
})();
