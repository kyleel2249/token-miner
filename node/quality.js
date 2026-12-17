// Delivery quality, measured by the auditor from what it actually observed (never reported by the node).
//   quality = 40% throughput + 20% latency + 40% stability, in basis points (0-10000).
// throughput: bytes per chunk-transfer time against a target rate (default 2000 kbps), so deliberate pacing is not penalised.
// latency:    mean round trip of auditor-initiated ping/pong probes; full marks at or below 150 ms, zero at 1000 ms.
//             A node that never answers probes cannot score above 8000.
// stability:  1 - (0.15 per stall + 2 x share of the session spent stalled + 0.1 per restarted delivery).
//             A stall is a chunk that took over 5 s to arrive, or a gap over max(3 s, 4 x the average earlier gap).
const clamp = x => Math.max(0, Math.min(1, x));
const DEFAULTS = { targetKbps: 2000, goodLatencyMs: 150, badLatencyMs: 1000, stallFloorMs: 3000, slowChunkMs: 5000 };
const emptyStats = () => ({ chunks: 0, xferMs: 0, xferBytes: 0, stalls: 0, stalledMs: 0, gaps: 0, gapMs: 0, restarts: 0, lat: { n: 0, sum: 0, max: 0 } });

function recordChunk(q, { bytes, xferMs, gapMs }, o = {}) {
  o = { ...DEFAULTS, ...o };
  q.chunks++; q.xferBytes += bytes; q.xferMs += Math.max(1, xferMs);
  if (xferMs > o.slowChunkMs) { q.stalls++; q.stalledMs += xferMs; }
  if (gapMs == null) return;
  const mean = q.gaps ? q.gapMs / q.gaps : 0;
  if (q.gaps >= 2 && gapMs > Math.max(o.stallFloorMs, 4 * mean)) { q.stalls++; q.stalledMs += gapMs - mean; return; } // stalls do not raise the baseline
  q.gaps++; q.gapMs += gapMs;
}
function recordLatency(q, rttMs) { q.lat.n++; q.lat.sum += rttMs; q.lat.max = Math.max(q.lat.max, rttMs); }

function scoreQuality(q, durationMs, o = {}) {
  o = { ...DEFAULTS, ...o };
  const kbps = q.xferMs ? q.xferBytes * 8 / q.xferMs : 0, avgLatencyMs = q.lat.n ? q.lat.sum / q.lat.n : null;
  const t = clamp(kbps / o.targetKbps);
  const l = avgLatencyMs == null ? 0 : clamp((o.badLatencyMs - avgLatencyMs) / (o.badLatencyMs - o.goodLatencyMs));
  const s = q.chunks ? clamp(1 - (0.15 * q.stalls + 2 * q.stalledMs / Math.max(1, durationMs) + 0.1 * q.restarts)) : 0;
  const bps = x => Math.round(10000 * x);
  return { bps: Math.min(10000, Math.round(10000 * (0.4 * t + 0.2 * l + 0.4 * s))), throughputBps: bps(t), latencyBps: bps(l), stabilityBps: bps(s),
    kbps: Math.round(kbps), avgLatencyMs: avgLatencyMs == null ? null : Math.round(avgLatencyMs), probes: q.lat.n, stalls: q.stalls, stalledMs: Math.round(q.stalledMs), restarts: q.restarts };
}
module.exports = { DEFAULTS, emptyStats, recordChunk, recordLatency, scoreQuality };
