// CPU nonce hashing is intentionally disabled. Network mining uses verifier-signed data proofs.
onmessage = () => postMessage({ error: "CPU mining is disabled. Submit independently verified network-data proofs." });
