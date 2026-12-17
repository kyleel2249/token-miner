// Every payout is gasless now, so this is the same client as miner.js (kept for `npm run mine:gasless`).
const { main } = require("./miner");
if (require.main === module) main().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
