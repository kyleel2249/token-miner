# Security

- Contracts have not had an independent audit. Do that before mainnet value is at risk.
- Keep verifier, auditor, relayer, deployer and payout keys separate and server side. Never commit them.
- The verifier key and two auditor keys together control issuance; separate operators are required.
- API CORS is same-origin plus the Capacitor origins. The CSP is in web/_headers.
- The rate limiter fails open; add Cloudflare WAF rate rules for production.
- `npm audit --omit=dev` reported no vulnerabilities at the time of this change. Development tooling still has advisories; run `npm audit` for the current list.

Report vulnerabilities privately to the repository owner.
