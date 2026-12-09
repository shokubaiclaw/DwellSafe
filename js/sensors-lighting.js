/**
 * DwellSafe Mode A: Fall-Hazard Lighting (Dim-Zone) Analyzer
 * Uses getUserMedia rear camera + offscreen canvas at ~4-5 Hz.
 * Computes Rec. 709 relative luminance (Y = 0.2126R + 0.7152G + 0.0722B)
 * and dark-to-bright transition contrast drop.
 * Strictly framed as "Estimated Relative Brightness / Dim-Zone Alert" (never calibrated Lux).
 */

import { evaluateLightingReading } from './rules-engine.js';

export class DimZoneLightingAnalyzer {
  constructor() {
    this.stream = null;
    this.videoEl = null;
    this.sampleTimer = null;
    this.settleTimer = null;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 160;
    this.canvas.height = 120;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.latestSample = null;
    this.isSettling = false;
  }

  isRunning() {
    return Boolean(this.stream && this.stream.active);
  }

  async startStream(videoElement, onSample, onError) {
    this.stopStream();
    this.videoEl = videoElement;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const err = new Error(
        'Camera API unavailable. Ensure DwellSafe is running over HTTPS on a supported mobile browser.'
      );
      if (onError) onError(err);
      throw err;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 640 },
          height: { ideal: 480 }
        },
        audio: false
      });

      this.videoEl.srcObject = this.stream;
      this.videoEl.setAttribute('playsinline', 'true');
      await this.videoEl.play();

      // Sample at ~4.5 Hz (every 220ms)
      this.sampleTimer = window.setInterval(() => {
        const sample = this.computeFrameMetrics();
        if (sample) {
          this.latestSample = sample;
          if (onSample) onSample(sample);
        }
      }, 220);

      return true;
    } catch (err) {
      this.stopStream();
      if (onError) onError(err);
      throw err;
    }
  }

  /**
   * Computes Rec. 709 relative luminance (0-100) and spatial 3x3 dark-to-bright contrast drop (%).
   */
  computeFrameMetrics() {
    if (!this.videoEl || this.videoEl.readyState < 2) return null;
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.ctx.drawImage(this.videoEl, 0, 0, w, h);
    const { data } = this.ctx.getImageData(0, 0, w, h);

    const gridCols = 3;
    const gridRows = 3;
    const zoneSums = new Float64Array(gridCols * gridRows);
    const zoneCounts = new Uint32Array(gridCols * gridRows);

    let totalLuma = 0;
    const totalPixels = w * h;

    for (let y = 0; y < h; y++) {
      const gy = Math.min(gridRows - 1, Math.floor((y * gridRows) / h));
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        // Rec. 709 relative luminance normalized 0-100
        const luma = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * 100;
        totalLuma += luma;

        const gx = Math.min(gridCols - 1, Math.floor((x * gridCols) / w));
        const cell = gy * gridCols + gx;
        zoneSums[cell] += luma;
        zoneCounts[cell] += 1;
      }
    }

    const meanLuma = totalLuma / Math.max(totalPixels, 1);

    let minZone = 100;
    let maxZone = 0;
    for (let i = 0; i < zoneSums.length; i++) {
      const avg = zoneSums[i] / Math.max(zoneCounts[i], 1);
      if (avg < minZone) minZone = avg;
      if (avg > maxZone) maxZone = avg;
    }

    const contrastDropPct = maxZone > 1 ? ((maxZone - minZone) / maxZone) * 100 : 0;
    const evalResult = evaluateLightingReading(meanLuma, contrastDropPct);

    return {
      mean_relative_luminance: Number(meanLuma.toFixed(1)),
      contrast_drop_pct: Number(contrastDropPct.toFixed(1)),
      confidence_zone: evalResult.zone,
      statusLabel: evalResult.statusLabel,
      remediation: evalResult.remediation
    };
  }

  /**
   * Mandatory 2.0-second exposure stabilization countdown before locking multi-frame reading.
   */
  stabilizeAndCapture(durationMs = 2000, onTick = null) {
    return new Promise((resolve, reject) => {
      if (!this.isRunning()) {
        reject(new Error('Camera stream is not active.'));
        return;
      }
      if (this.isSettling) {
        reject(new Error('Stabilization already in progress.'));
        return;
      }

      this.isSettling = true;
      const startedAt = performance.now();
      const samples = [];

      const tick = () => {
        if (!this.isRunning()) {
          this.isSettling = false;
          reject(new Error('Camera stream stopped before stabilization completed.'));
          return;
        }
        const elapsed = performance.now() - startedAt;
        const remainingMs = Math.max(0, durationMs - elapsed);

        // Collect frames during the final 600ms after AE/AGC settles
        if (elapsed >= durationMs - 600 && this.latestSample) {
          samples.push(this.latestSample);
        }

        if (onTick) {
          onTick(remainingMs, elapsed);
        }

        if (elapsed >= durationMs) {
          this.isSettling = false;
          const pool = samples.length > 0 ? samples : this.latestSample ? [this.latestSample] : [];
          if (pool.length === 0) {
            reject(new Error('No camera frames available for capture.'));
            return;
          }
          const avgLuma =
            pool.reduce((s, x) => s + x.mean_relative_luminance, 0) / pool.length;
          const avgContrast =
            pool.reduce((s, x) => s + x.contrast_drop_pct, 0) / pool.length;
          const evalResult = evaluateLightingReading(avgLuma, avgContrast);

          resolve({
            mean_relative_luminance: Number(avgLuma.toFixed(1)),
            contrast_drop_pct: Number(avgContrast.toFixed(1)),
            exposure_settle_ms: durationMs,
            confidence_zone: evalResult.zone,
            statusLabel: evalResult.statusLabel,
            remediation: evalResult.remediation,
            timestamp: Date.now()
          });
          return;
        }

        this.settleTimer = window.setTimeout(tick, 100);
      };

      tick();
    });
  }

  /**
   * Explicitly invokes track.stop() on all active media tracks to release iOS Safari camera lock.
   */
  stopStream() {
    this.isSettling = false;
    if (this.sampleTimer) {
      window.clearInterval(this.sampleTimer);
      this.sampleTimer = null;
    }
    if (this.settleTimer) {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (_err) {
          // ignore
        }
      });
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.latestSample = null;
  }
}
