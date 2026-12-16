# Testing

`npm test` runs unit and source checks, then flow tests against an in-process chain and a SQLite stand-in for D1 (Node 22 or newer), and the payout worker tests. `npm run check` adds syntax checks and `npm run build` validates the staged site.

Not covered: the Android APK on a device, real Firebase, public Kaia or Linea RPC, live price data and a live Cloudflare deployment.
