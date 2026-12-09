/**
 * DwellSafe Mode B: ADA Ramp Inclinometer (DeviceOrientationEvent)
 * & Screen 5: 10-Second Mechanical Acoustic & Vibration Screening (Web Audio FFT + DeviceMotionEvent)
 */

import {
  degreesToSlopeMetrics,
  evaluateMeasurement,
  evaluateMechanicalPreview
} from './rules-engine.js';

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/* ============================================================
   1. ADA Ramp Slope & Cross-Slope Inclinometer
   ============================================================ */

export class RampInclinometer {
  constructor() {
    this.active = false;
    this.betaBuffer = [];
    this.gammaBuffer = [];
    this.zeroBeta = 0;
    this.zeroGamma = 0;
    this.rawBeta = 0;
    this.rawGamma = 0;
    this.latestReading = null;
    this.onUpdate = null;
    this._boundHandler = this._handleOrientation.bind(this);
  }

  static requiresIOSPermission() {
    return (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    );
  }

  /**
   * MUST be called synchronously inside a direct click/tap handler on iOS Safari.
   */
  requestPermissionSync() {
    if (RampInclinometer.requiresIOSPermission()) {
      return DeviceOrientationEvent.requestPermission();
    }
    return Promise.resolve('granted');
  }

  start(onUpdate) {
    this.stop();
    this.onUpdate = onUpdate;
    this.betaBuffer = [];
    this.gammaBuffer = [];
    this.active = true;
    window.addEventListener('deviceorientation', this._boundHandler, true);
  }

  stop() {
    this.active = false;
    window.removeEventListener('deviceorientation', this._boundHandler, true);
  }

  zeroOnLevelSurface() {
    this.zeroBeta = this.rawBeta;
    this.zeroGamma = this.rawGamma;
    this.betaBuffer = [this.rawBeta];
    this.gammaBuffer = [this.rawGamma];
    this._emitCurrent();
  }

  _handleOrientation(event) {
    if (!this.active) return;
    const beta = typeof event.beta === 'number' ? event.beta : 0;
    const gamma = typeof event.gamma === 'number' ? event.gamma : 0;

    this.rawBeta = beta;
    this.rawGamma = gamma;

    // 10-sample median smoothing window
    this.betaBuffer.push(beta);
    this.gammaBuffer.push(gamma);
    if (this.betaBuffer.length > 10) this.betaBuffer.shift();
    if (this.gammaBuffer.length > 10) this.gammaBuffer.shift();

    this._emitCurrent();
  }

  _emitCurrent() {
    const smoothBeta = median(this.betaBuffer) - this.zeroBeta;
    const smoothGamma = median(this.gammaBuffer) - this.zeroGamma;

    const running = degreesToSlopeMetrics(smoothBeta);
    const cross = degreesToSlopeMetrics(smoothGamma);

    const runningEval = evaluateMeasurement('RAMP_RUNNING_SLOPE', running.degrees);
    const crossEval = evaluateMeasurement('RAMP_CROSS_SLOPE', cross.degrees);

    // Combined status: worst of running & cross slope
    let overallZone = 'GREEN';
    if (runningEval.zone === 'RED' || crossEval.zone === 'RED') {
      overallZone = 'RED';
    } else if (runningEval.zone === 'YELLOW' || crossEval.zone === 'YELLOW') {
      overallZone = 'YELLOW';
    }

    this.latestReading = {
      signedRunningDeg: Number(smoothBeta.toFixed(2)),
      signedCrossDeg: Number(smoothGamma.toFixed(2)),
      running,
      cross,
      runningEval,
      crossEval,
      overallZone
    };

    if (this.onUpdate) {
      this.onUpdate(this.latestReading);
    }
  }
}

/* ============================================================
   2. Optional 10-Second Mechanical Hum & Vibration Screening
   ============================================================ */

export class MechanicalScreeningTool {
  constructor() {
    this.running = false;
    this.audioCtx = null;
    this.analyser = null;
    this.micStream = null;
    this.rafId = null;
    this.endTimer = null;
    this.imuSamples = [];
    this.lastGravity = { x: 0, y: 0, z: 9.80665 };
    this.peakDbHistory = [];
    this.latestSpectrum = new Array(32).fill(0);
    this._boundMotion = this._handleMotion.bind(this);
  }

  static requiresMotionPermission() {
    return (
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function'
    );
  }

  /**
   * Call synchronously from user tap handler before starting the 10-second test.
   */
  requestMotionPermissionSync() {
    if (MechanicalScreeningTool.requiresMotionPermission()) {
      return DeviceMotionEvent.requestPermission();
    }
    return Promise.resolve('granted');
  }

  _handleMotion(event) {
    if (!this.running) return;
    const lin = event.acceleration;
    let ax = 0;
    let ay = 0;
    let az = 0;

    if (lin && typeof lin.x === 'number' && (lin.x !== 0 || lin.y !== 0 || lin.z !== 0)) {
      ax = lin.x || 0;
      ay = lin.y || 0;
      az = lin.z || 0;
    } else if (event.accelerationIncludingGravity) {
      const g = event.accelerationIncludingGravity;
      const alpha = 0.85;
      this.lastGravity.x = alpha * this.lastGravity.x + (1 - alpha) * (g.x || 0);
      this.lastGravity.y = alpha * this.lastGravity.y + (1 - alpha) * (g.y || 0);
      this.lastGravity.z = alpha * this.lastGravity.z + (1 - alpha) * (g.z || 0);
      ax = (g.x || 0) - this.lastGravity.x;
      ay = (g.y || 0) - this.lastGravity.y;
      az = (g.z || 0) - this.lastGravity.z;
    }

    const magG = Math.sqrt(ax * ax + ay * ay + az * az) / 9.80665;
    this.imuSamples.push(magG);
    if (this.imuSamples.length > 600) this.imuSamples.shift();
  }

  _computeRmsG() {
    if (!this.imuSamples.length) return 0;
    let sumSq = 0;
    for (let i = 0; i < this.imuSamples.length; i++) {
      sumSq += this.imuSamples[i] * this.imuSamples[i];
    }
    return Math.sqrt(sumSq / this.imuSamples.length);
  }

  async startTest({ durationMs = 10000, onFrame, onComplete, onError }) {
    this.stop();
    this.running = true;
    this.imuSamples = [];
    this.peakDbHistory = [];
    this.latestSpectrum = new Array(32).fill(0);

    window.addEventListener('devicemotion', this._boundMotion, true);

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        this.audioCtx = new AudioCtx();
        if (this.audioCtx.state === 'suspended') {
          await this.audioCtx.resume();
        }
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          },
          video: false
        });
        const source = this.audioCtx.createMediaStreamSource(this.micStream);
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.analyser.smoothingTimeConstant = 0.75;
        source.connect(this.analyser);
      }
    } catch (err) {
      // Allow IMU-only screening if microphone permission is denied
      if (onError) onError(err);
    }

    const startedAt = performance.now();
    const freqFloat = this.analyser ? new Float32Array(this.analyser.frequencyBinCount) : null;
    const freqByte = this.analyser ? new Uint8Array(this.analyser.frequencyBinCount) : null;

    const loop = () => {
      if (!this.running) return;
      const elapsed = performance.now() - startedAt;
      const remainingMs = Math.max(0, durationMs - elapsed);

      let peakDbOverFloor = 0;
      let peakFreqHz = 60;

      if (this.analyser && this.audioCtx) {
        this.analyser.getFloatFrequencyData(freqFloat);
        this.analyser.getByteFrequencyData(freqByte);

        const sampleRate = this.audioCtx.sampleRate || 48000;
        const binHz = sampleRate / this.analyser.fftSize;

        // Low-frequency window (20 Hz to 400 Hz) mapped to 32 visual bars emphasizing 60/120 Hz
        const minBin = Math.max(1, Math.floor(20 / binHz));
        const maxBin = Math.min(freqByte.length - 1, Math.ceil(360 / binHz));
        const span = Math.max(1, maxBin - minBin);

        const bars = new Array(32).fill(0);
        for (let b = 0; b < 32; b++) {
          const idx = minBin + Math.floor((b / 32) * span);
          bars[b] = Number((freqByte[idx] / 255).toFixed(3));
        }
        this.latestSpectrum = bars;

        // Compute noise floor across 150-350 Hz and peak near 60 Hz & 120 Hz (+/- 12 Hz)
        const floorVals = [];
        for (let i = minBin; i <= maxBin; i++) {
          const hz = i * binHz;
          const near60 = Math.abs(hz - 60) <= 12;
          const near120 = Math.abs(hz - 120) <= 12;
          if (!near60 && !near120 && Number.isFinite(freqFloat[i])) {
            floorVals.push(freqFloat[i]);
          }
        }
        const noiseFloor = floorVals.length ? median(floorVals) : -90;

        let maxHumDb = -120;
        for (let i = minBin; i <= maxBin; i++) {
          const hz = i * binHz;
          if ((Math.abs(hz - 60) <= 12 || Math.abs(hz - 120) <= 12) && Number.isFinite(freqFloat[i])) {
            if (freqFloat[i] > maxHumDb) {
              maxHumDb = freqFloat[i];
              peakFreqHz = Math.round(hz);
            }
          }
        }
        peakDbOverFloor = Math.max(0, Number((maxHumDb - noiseFloor).toFixed(1)));
        this.peakDbHistory.push(peakDbOverFloor);
      }

      const rmsG = Number(this._computeRmsG().toFixed(3));

      if (onFrame) {
        onFrame({
          remainingMs,
          progress: Math.min(1, elapsed / durationMs),
          spectrum: this.latestSpectrum,
          rmsG,
          peakDbOverFloor,
          peakFreqHz
        });
      }

      if (elapsed >= durationMs) {
        const finalRms = Number(this._computeRmsG().toFixed(3));
        const finalPeakDb = this.peakDbHistory.length
          ? Number(median(this.peakDbHistory).toFixed(1))
          : 0;
        const evalResult = evaluateMechanicalPreview(finalRms, finalPeakDb);
        const snapshot = {
          rmsG: finalRms,
          peakDbOverFloor: finalPeakDb,
          peakFreqHz,
          spectrum: [...this.latestSpectrum],
          confidence_zone: evalResult.zone,
          statusLabel: evalResult.statusLabel,
          classification: evalResult.classification,
          remediation: evalResult.remediation,
          timestamp: Date.now()
        };
        this.stop();
        if (onComplete) onComplete(snapshot);
        return;
      }

      this.rafId = window.requestAnimationFrame(loop);
    };

    this.rafId = window.requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    window.removeEventListener('devicemotion', this._boundMotion, true);
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.endTimer) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_err) {
          // ignore
        }
      });
      this.micStream = null;
    }
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch (_err) {
        // ignore
      }
      this.audioCtx = null;
    }
    this.analyser = null;
  }
}
