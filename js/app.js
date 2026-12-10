/**
 * DwellSafe Phase-1 Mobile PWA — Application Router, State Machine & UI Bindings
 * 100% Zero-Backend Vanilla ES Module
 */

import {
  blobToDataUrl,
  compressImageFile,
  deleteAuditCascade,
  deletePhoto,
  exportDatabaseJSON,
  generateUUID,
  getFullAuditBundle,
  getInspectorProfile,
  importDatabaseJSON,
  listAudits,
  openDB,
  requestPersistentStorage,
  saveAudit,
  saveInspectorProfile,
  saveLightingReading,
  saveMeasurement,
  savePhoto,
  saveRoom,
  saveRoomsBulk
} from './db.js';
import {
  METRIC_DEFINITIONS,
  MOBILITY_PROFILES,
  ROOM_TEMPLATES,
  calculateAuditScore,
  degreesToSlopeMetrics,
  evaluateMeasurement,
  getRoomMetricKeys
} from './rules-engine.js';
import { DimZoneLightingAnalyzer } from './sensors-lighting.js';
import { MechanicalScreeningTool, RampInclinometer } from './sensors-slope-audio.js';
import { LOCKED_LEGAL_DISCLAIMER, generateAdvisoryPDF } from './pdf-export.js';

const MECHANICAL_TARGETS = [
  'HVAC Air Handler',
  'Exterior Condenser',
  'Washing Machine',
  'Refrigerator',
  'Water Heater / Sump Pump'
];

const state = {
  currentScreen: 'dashboard',
  history: [],
  activeAuditId: null,
  activeRoomId: null,
  bundle: null,
  selectedZones: new Set(ROOM_TEMPLATES.filter((t) => t.defaultSelected).map((t) => t.key)),
  selectedMechTarget: MECHANICAL_TARGETS[0],
  latestMechSnapshot: null,
  pendingDeleteAuditId: null,
  profileLogoDraft: '',
  voiceRecognition: null,
  isRecordingVoice: false
};

const lightingSensor = new DimZoneLightingAnalyzer();
const inclinometer = new RampInclinometer();
const mechanicalTool = new MechanicalScreeningTool();

/* ============================================================
   Utility Helpers & Triple-Encoded Status Badge Renderer
   ============================================================ */

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3200);
}

/**
 * Triple-Encoded State Badge: Color + Distinct Geometric Shape SVG + Text Label
 * Green / Circle-Check / PASS
 * Amber / Triangle-Alert / MARGINAL
 * Red / Octagon-Stop / HAZARD
 */
function renderStatusBadge(zone, customText = null) {
  if (zone === 'GREEN') {
    return `<span class="status-badge badge-pass">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/><path d="M8 12.5l2.5 2.5L16 9.5"/>
      </svg>
      <span>${escapeHtml(customText || 'PASS')}</span>
    </span>`;
  }
  if (zone === 'YELLOW') {
    return `<span class="status-badge badge-marginal">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
        <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
      </svg>
      <span>${escapeHtml(customText || 'MARGINAL')}</span>
    </span>`;
  }
  if (zone === 'RED') {
    return `<span class="status-badge badge-hazard">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
        <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/>
        <line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
      </svg>
      <span>${escapeHtml(customText || 'HAZARD')}</span>
    </span>`;
  }
  return `<span class="status-badge badge-neutral"><span>${escapeHtml(customText || 'UNMEASURED')}</span></span>`;
}

function stopAllActiveSensors() {
  lightingSensor.stopStream();
  inclinometer.stop();
  mechanicalTool.stop();
  if (state.voiceRecognition && state.isRecordingVoice) {
    try {
      state.voiceRecognition.stop();
    } catch (_err) {
      // ignore
    }
    state.isRecordingVoice = false;
  }
}

/* ============================================================
   Screen Router
   ============================================================ */

async function navigateTo(screenName, { pushHistory = true } = {}) {
  stopAllActiveSensors();

  if (pushHistory && state.currentScreen && state.currentScreen !== screenName) {
    state.history.push(state.currentScreen);
  }
  state.currentScreen = screenName;

  document.querySelectorAll('.screen').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `screen-${screenName}`);
  });

  const backBtn = $('btn-nav-back');
  backBtn.classList.toggle('hidden', screenName === 'dashboard');

  window.scrollTo({ top: 0, behavior: 'instant' });

  if (screenName === 'dashboard') {
    state.history = [];
    await renderDashboard();
  } else if (screenName === 'new-audit') {
    renderNewAuditSetup();
  } else if (screenName === 'room-audit') {
    await refreshActiveBundle();
    await renderRoomAuditScreen();
  } else if (screenName === 'sensors') {
    await refreshActiveBundle();
    renderSensorsScreen();
  } else if (screenName === 'mechanical') {
    await refreshActiveBundle();
    renderMechanicalScreen();
  } else if (screenName === 'review') {
    await refreshActiveBundle();
    renderReviewScreen();
  } else if (screenName === 'report') {
    await refreshActiveBundle();
    await renderReportPreviewScreen();
  }
}

async function refreshActiveBundle() {
  if (!state.activeAuditId) return;
  state.bundle = await getFullAuditBundle(state.activeAuditId);
  if (state.bundle?.audit) {
    const scoreData = calculateAuditScore(state.bundle);
    state.bundle.audit.overall_score = scoreData.overallScore;
    state.bundle.audit.score_tier = scoreData.scoreTier;
    await saveAudit(state.bundle.audit);
  }
}

/* ============================================================
   SCREEN 1: ASSESSMENTS DASHBOARD
   ============================================================ */

async function renderDashboard() {
  const audits = await listAudits();
  const container = $('saved-audits-list');

  if (!audits.length) {
    container.innerHTML = `
      <div class="card" style="text-align:center;">
        <p class="card-title">No Saved Home Audits Yet</p>
        <p class="screen-subtitle">Tap "+ Start New Home Audit" above to begin an on-device accessibility walkthrough.</p>
      </div>`;
    return;
  }

  container.innerHTML = audits
    .map((a) => {
      const profile = MOBILITY_PROFILES[a.mobility_profile] || MOBILITY_PROFILES.INDEPENDENT;
      const dateStr = new Date(a.created_at || Date.now()).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      const score = Number.isFinite(a.overall_score) ? Math.round(a.overall_score) : 0;
      const scoreColor =
        score >= 85 ? 'var(--pass-fg)' : score >= 65 ? 'var(--marginal-fg)' : 'var(--hazard-fg)';

      return `
        <article class="audit-card" data-audit-id="${escapeHtml(a.audit_id)}">
          <div class="audit-card-top">
            <div class="audit-meta">
              <h3 class="audit-address">${escapeHtml(a.client_label || 'Unnamed Property')}</h3>
              <span class="audit-date">${escapeHtml(dateStr)} • ${escapeHtml(a.structure_type || 'Single-Family')}</span>
              <span class="profile-chip">${escapeHtml(profile.shortLabel)}</span>
            </div>
            <div class="score-circle-sm tabular-nums" style="border-color:${scoreColor};color:${scoreColor};" aria-label="Readiness Score ${score} out of 100">
              <span class="score-num">${score}</span>
              <span class="score-lbl">Score</span>
            </div>
          </div>
          <div class="btn-row">
            <button class="btn btn-secondary btn-sm action-open-audit" type="button" data-id="${escapeHtml(a.audit_id)}">Open Audit</button>
            <button class="btn btn-secondary btn-sm action-export-pdf" type="button" data-id="${escapeHtml(a.audit_id)}">Export PDF</button>
            <button class="btn btn-danger btn-sm action-delete-audit" type="button" data-id="${escapeHtml(a.audit_id)}" data-label="${escapeHtml(a.client_label || 'this audit')}">Delete</button>
          </div>
        </article>`;
    })
    .join('');

  container.querySelectorAll('.action-open-audit').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeAuditId = btn.dataset.id;
      await refreshActiveBundle();
      state.activeRoomId = state.bundle?.rooms?.[0]?.room_id || null;
      await navigateTo('room-audit');
    });
  });

  container.querySelectorAll('.action-export-pdf').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeAuditId = btn.dataset.id;
      await navigateTo('report');
    });
  });

  container.querySelectorAll('.action-delete-audit').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pendingDeleteAuditId = btn.dataset.id;
      $('delete-modal-desc').textContent = `Permanently delete "${btn.dataset.label}" and all associated measurements, lighting readings, and photos from this device?`;
      $('modal-confirm-delete').classList.add('open');
    });
  });
}

/* ============================================================
   SCREEN 2: NEW HOME AUDIT & MOBILITY PROFILE SETUP
   ============================================================ */

function renderNewAuditSetup() {
  const pillsWrap = $('room-checklist-pills');
  pillsWrap.innerHTML = ROOM_TEMPLATES.map((tpl) => {
    const active = state.selectedZones.has(tpl.key);
    return `<button type="button" class="pill-toggle ${active ? 'active' : ''}" data-zone-key="${tpl.key}" aria-pressed="${active}">
      <span>${active ? '✓' : '+'}</span>
      <span>${escapeHtml(tpl.custom_name)}</span>
    </button>`;
  }).join('');

  pillsWrap.querySelectorAll('.pill-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.zoneKey;
      if (state.selectedZones.has(k)) {
        if (state.selectedZones.size <= 1) {
          showToast('Select at least one room zone to audit.');
          return;
        }
        state.selectedZones.delete(k);
      } else {
        state.selectedZones.add(k);
      }
      renderNewAuditSetup();
    });
  });
}

async function handleCreateAudit(e) {
  e.preventDefault();
  const clientLabel = $('input-client-label').value.trim();
  if (!clientLabel) {
    showToast('Please enter a Client / Property Identifier.');
    $('input-client-label').focus();
    return;
  }

  const structureType = $('select-structure-type').value;
  const mobilityProfile =
    document.querySelector('input[name="mobility_profile"]:checked')?.value || 'INDEPENDENT';
  const mechIncluded = $('toggle-mechanical-preview').checked;

  const selectedTemplates = ROOM_TEMPLATES.filter((t) => state.selectedZones.has(t.key));
  const hasStairs =
    selectedTemplates.some((t) => t.room_type === 'STAIRS') ||
    structureType === 'Multi-Story Detached';

  const auditId = generateUUID();
  const auditRecord = {
    audit_id: auditId,
    created_at: Date.now(),
    completed_at: null,
    client_label: clientLabel,
    structure_type: structureType,
    mobility_profile: mobilityProfile,
    overall_score: 0,
    score_tier: 'Not Yet Scored',
    is_multistory: hasStairs,
    mechanical_preview_included: mechIncluded
  };

  const roomRecords = selectedTemplates.map((tpl, idx) => ({
    room_id: generateUUID(),
    audit_id: auditId,
    room_type: tpl.room_type,
    custom_name: tpl.custom_name,
    is_completed: false,
    sort_order: idx
  }));

  await saveAudit(auditRecord);
  await saveRoomsBulk(roomRecords);

  state.activeAuditId = auditId;
  state.activeRoomId = roomRecords[0].room_id;
  $('input-client-label').value = '';
  showToast('Audit initialized on-device.');
  await navigateTo('room-audit');
}

/* ============================================================
   SCREEN 3: ROOM-BY-ROOM CLEARANCE & HAZARD CAPTURE
   ============================================================ */

function getRoomDotClass(room, measurements, lightingReadings) {
  const roomMeas = measurements.filter(
    (m) => m.room_id === room.room_id && !m.is_custom_note && m.metric_key !== 'MECHANICAL_PREVIEW'
  );
  const roomLight = lightingReadings.filter((l) => l.room_id === room.room_id);
  const allZones = [
    ...roomMeas.map((m) => m.confidence_zone),
    ...roomLight.map((l) => l.confidence_zone)
  ].filter(Boolean);

  if (!allZones.length) return '';
  if (allZones.includes('RED')) return 'dot-red';
  if (allZones.includes('YELLOW')) return 'dot-yellow';
  return 'dot-green';
}

async function renderRoomAuditScreen() {
  if (!state.bundle || !state.bundle.audit) {
    await navigateTo('dashboard');
    return;
  }

  const { audit, rooms, measurements, lighting_readings, hazard_photos } = state.bundle;
  if (!rooms.length) return;

  if (!state.activeRoomId || !rooms.some((r) => r.room_id === state.activeRoomId)) {
    state.activeRoomId = rooms[0].room_id;
  }

  const activeRoom = rooms.find((r) => r.room_id === state.activeRoomId);
  const profile = MOBILITY_PROFILES[audit.mobility_profile] || MOBILITY_PROFILES.INDEPENDENT;

  $('room-audit-context').textContent = `${audit.client_label} • Profile: ${profile.shortLabel}`;
  $('btn-open-mechanical').classList.toggle('hidden', !audit.mechanical_preview_included);

  // Render scrollable room tabs with mini status dots
  const tabsBar = $('room-tabs-bar');
  tabsBar.innerHTML = rooms
    .map((r) => {
      const dotClass = getRoomDotClass(r, measurements, lighting_readings);
      const isActive = r.room_id === activeRoom.room_id;
      return `<button type="button" class="room-tab ${isActive ? 'active' : ''}" data-room-id="${escapeHtml(r.room_id)}">
        <span class="status-dot ${dotClass}" aria-hidden="true"></span>
        <span>${escapeHtml(r.custom_name)}</span>
      </button>`;
    })
    .join('');

  tabsBar.querySelectorAll('.room-tab').forEach((tab) => {
    tab.addEventListener('click', async () => {
      state.activeRoomId = tab.dataset.roomId;
      await renderRoomAuditScreen();
    });
  });

  // Render architectural metric cards for active room
  const metricKeys = getRoomMetricKeys(activeRoom.room_type);
  const roomMeasMap = new Map();
  measurements
    .filter((m) => m.room_id === activeRoom.room_id && !m.is_custom_note)
    .forEach((m) => roomMeasMap.set(m.metric_key, m));

  const metricsWrap = $('room-metrics-container');
  metricsWrap.innerHTML =
    `<h3 class="card-title">${escapeHtml(activeRoom.custom_name)} — Dimensional Checks</h3>` +
    metricKeys
      .map((key) => {
        const def = METRIC_DEFINITIONS[key];
        const existing = roomMeasMap.get(key);
        const valStr = existing && existing.raw_value != null ? String(existing.raw_value) : '';
        const evalRes =
          existing && existing.raw_value != null
            ? evaluateMeasurement(key, existing.raw_value, audit.mobility_profile)
            : { zone: null, statusLabel: 'UNMEASURED', remediation: '' };

        return `
          <div class="metric-card" data-metric-key="${key}">
            <div class="metric-card-header">
              <div>
                <div class="metric-name">${escapeHtml(def.label)}</div>
                <div class="metric-authority">${escapeHtml(def.authority)}</div>
              </div>
              <div class="metric-badge-slot">${renderStatusBadge(evalRes.zone, evalRes.statusLabel)}</div>
            </div>
            <div class="stepper-row">
              <button type="button" class="stepper-btn stepper-minus" data-key="${key}" aria-label="Decrease ${escapeHtml(def.label)} by ${escapeHtml(def.stepLabel)}">-${escapeHtml(def.stepLabel)}</button>
              <div class="stepper-input-wrap">
                <input type="number" inputmode="decimal" step="${def.step}" min="${def.min}" max="${def.max}"
                  class="stepper-input tabular-nums" data-key="${key}" value="${escapeHtml(valStr)}"
                  placeholder="${escapeHtml(def.placeholder)}" aria-label="${escapeHtml(def.label)}">
                <span class="stepper-unit">${escapeHtml(def.unitLabel)}</span>
              </div>
              <button type="button" class="stepper-btn stepper-plus" data-key="${key}" aria-label="Increase ${escapeHtml(def.label)} by ${escapeHtml(def.stepLabel)}">+${escapeHtml(def.stepLabel)}</button>
            </div>
            <div class="remediation-hint ${evalRes.remediation ? '' : 'hidden'}">${escapeHtml(evalRes.remediation)}</div>
          </div>`;
      })
      .join('');

  // Also show any saved lighting readings for this room
  const roomLightings = lighting_readings.filter((l) => l.room_id === activeRoom.room_id);
  if (roomLightings.length) {
    const latestL = roomLightings[roomLightings.length - 1];
    metricsWrap.innerHTML += `
      <div class="metric-card" style="background:var(--surface-slate);">
        <div class="metric-card-header">
          <div>
            <div class="metric-name">Saved Dim-Zone Lighting Reading</div>
            <div class="metric-authority">Rec. 709 Estimate (Non-Calibrated)</div>
          </div>
          ${renderStatusBadge(latestL.confidence_zone)}
        </div>
        <div class="tabular-nums" style="font-weight:700;">
          Relative Brightness: ${latestL.mean_relative_luminance}/100 &nbsp;|&nbsp; Contrast Drop: ${latestL.contrast_drop_pct}%
        </div>
      </div>`;
  }

  // Bind numeric inputs and stepper buttons
  const commitMetricValue = async (metricKey, rawStr, cardEl) => {
    const num = parseFloat(rawStr);
    if (Number.isNaN(num)) return;
    const def = METRIC_DEFINITIONS[metricKey];
    const evalRes = evaluateMeasurement(metricKey, num, audit.mobility_profile);
    const existing = roomMeasMap.get(metricKey);

    const record = {
      measurement_id: existing ? existing.measurement_id : generateUUID(),
      audit_id: audit.audit_id,
      room_id: activeRoom.room_id,
      metric_key: metricKey,
      raw_value: Number(num.toFixed(3)),
      unit: def.unit,
      confidence_zone: evalRes.zone,
      remediation_text: evalRes.remediation,
      is_custom_note: false
    };

    await saveMeasurement(record);
    roomMeasMap.set(metricKey, record);

    // Update badge & remediation synchronously
    cardEl.querySelector('.metric-badge-slot').innerHTML = renderStatusBadge(
      evalRes.zone,
      evalRes.statusLabel
    );
    const hint = cardEl.querySelector('.remediation-hint');
    hint.textContent = evalRes.remediation;
    hint.classList.toggle('hidden', !evalRes.remediation);

    await refreshActiveBundle();
    // Refresh tab dot without losing focus
    const activeTabDot = tabsBar.querySelector(`.room-tab[data-room-id="${activeRoom.room_id}"] .status-dot`);
    if (activeTabDot) {
      activeTabDot.className = `status-dot ${getRoomDotClass(activeRoom, state.bundle.measurements, state.bundle.lighting_readings)}`;
    }
  };

  metricsWrap.querySelectorAll('.metric-card[data-metric-key]').forEach((cardEl) => {
    const key = cardEl.dataset.metricKey;
    const def = METRIC_DEFINITIONS[key];
    const input = cardEl.querySelector('.stepper-input');

    input.addEventListener('change', () => commitMetricValue(key, input.value, cardEl));
    input.addEventListener('input', () => {
      const val = parseFloat(input.value);
      if (!Number.isNaN(val)) {
        const evalRes = evaluateMeasurement(key, val, audit.mobility_profile);
        cardEl.querySelector('.metric-badge-slot').innerHTML = renderStatusBadge(
          evalRes.zone,
          evalRes.statusLabel
        );
        const hint = cardEl.querySelector('.remediation-hint');
        hint.textContent = evalRes.remediation;
        hint.classList.remove('hidden');
      }
    });

    cardEl.querySelector('.stepper-minus').addEventListener('click', () => {
      const base = input.value === '' ? parseFloat(def.placeholder) : parseFloat(input.value);
      const next = Math.max(def.min, Number((base - def.step).toFixed(3)));
      input.value = String(next);
      commitMetricValue(key, input.value, cardEl);
    });

    cardEl.querySelector('.stepper-plus').addEventListener('click', () => {
      const base = input.value === '' ? parseFloat(def.placeholder) : parseFloat(input.value);
      const next = Math.min(def.max, Number((base + def.step).toFixed(3)));
      input.value = String(next);
      commitMetricValue(key, input.value, cardEl);
    });
  });

  // Render inline 60x60px photo thumbnails for active room
  const roomPhotos = hazard_photos.filter((p) => p.room_id === activeRoom.room_id);
  const thumbsWrap = $('room-photo-thumbs');
  thumbsWrap.innerHTML = '';
  for (const photo of roomPhotos) {
    const url = await blobToDataUrl(photo.blob_data);
    const wrap = document.createElement('div');
    wrap.className = 'photo-thumb-wrap';
    wrap.innerHTML = `<img src="${url}" alt="Room hazard photo"><button type="button" class="photo-thumb-del" aria-label="Delete photo">×</button>`;
    wrap.querySelector('.photo-thumb-del').addEventListener('click', async () => {
      await deletePhoto(photo.photo_id);
      await refreshActiveBundle();
      await renderRoomAuditScreen();
      showToast('Photo removed.');
    });
    thumbsWrap.appendChild(wrap);
  }

  // Load room voice/field note
  const existingNote = measurements.find(
    (m) => m.room_id === activeRoom.room_id && m.is_custom_note
  );
  $('textarea-room-note').value = existingNote ? existingNote.remediation_text || '' : '';

  const isLastRoom = rooms.findIndex((r) => r.room_id === activeRoom.room_id) === rooms.length - 1;
  $('btn-mark-room-complete').textContent = isLastRoom
    ? 'Mark Room Complete & Review Score'
    : 'Mark Room Complete & Advance';
}

async function saveRoomNoteText(text) {
  if (!state.bundle || !state.activeRoomId) return;
  const existingNote = state.bundle.measurements.find(
    (m) => m.room_id === state.activeRoomId && m.is_custom_note
  );
  const record = {
    measurement_id: existingNote ? existingNote.measurement_id : generateUUID(),
    audit_id: state.activeAuditId,
    room_id: state.activeRoomId,
    metric_key: 'ROOM_NOTE',
    raw_value: 0,
    unit: 'TEXT',
    confidence_zone: 'GREEN',
    remediation_text: text.trim(),
    is_custom_note: true
  };
  await saveMeasurement(record);
  await refreshActiveBundle();
}

function handleVoiceNoteToggle() {
  const noteArea = $('textarea-room-note');
  const statusMsg = $('voice-status-msg');
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  // Offline or unsupported browser graceful fallback -> native mobile keyboard dictation
  if (!SpeechRec || !navigator.onLine) {
    statusMsg.textContent =
      'Offline or browser SpeechRecognition unavailable — tap the microphone icon on your phone keyboard to dictate directly into the note box.';
    statusMsg.classList.remove('hidden');
    noteArea.focus();
    return;
  }

  if (state.isRecordingVoice && state.voiceRecognition) {
    state.voiceRecognition.stop();
    return;
  }

  const rec = new SpeechRec();
  rec.lang = 'en-US';
  rec.continuous = false;
  rec.interimResults = true;
  state.voiceRecognition = rec;
  state.isRecordingVoice = true;

  $('btn-record-voice').textContent = 'Stop Voice Recording';
  statusMsg.textContent = 'Listening... speak your room observation now.';
  statusMsg.classList.remove('hidden');

  const priorText = noteArea.value.trim();

  rec.onresult = (event) => {
    let transcript = '';
    for (let i = 0; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    noteArea.value = priorText ? `${priorText} ${transcript.trim()}` : transcript.trim();
  };

  rec.onerror = () => {
    statusMsg.textContent =
      'Speech recognition interrupted. You can continue dictating with your native mobile keyboard.';
    noteArea.focus();
  };

  rec.onend = async () => {
    state.isRecordingVoice = false;
    $('btn-record-voice').textContent = 'Record Voice Note';
    await saveRoomNoteText(noteArea.value);
    showToast('Voice note saved.');
  };

  rec.start();
}

/* ============================================================
   SCREEN 4: LIVE CAMERA DIM-ZONE LIGHTING & RAMP SLOPE TOOL
   ============================================================ */

function renderSensorsScreen() {
  if (!state.bundle) return;
  const select = $('select-sensor-room');
  select.innerHTML = state.bundle.rooms
    .map(
      (r) =>
        `<option value="${escapeHtml(r.room_id)}" ${r.room_id === state.activeRoomId ? 'selected' : ''}>${escapeHtml(r.custom_name)}</option>`
    )
    .join('');

  $('sensors-room-subtitle').textContent = `${state.bundle.audit.client_label}`;

  // Show iOS Motion permission gate prominently when needed (or allow tap to start on Android)
  const motionBtn = $('btn-enable-motion');
  motionBtn.textContent = RampInclinometer.requiresIOSPermission()
    ? 'Enable Motion Sensors (iOS Permission)'
    : 'Start Motion Sensors';

  setSensorMode('lighting');
}

function setSensorMode(mode) {
  const isLighting = mode === 'lighting';
  $('tab-mode-lighting').classList.toggle('active', isLighting);
  $('tab-mode-lighting').setAttribute('aria-selected', String(isLighting));
  $('tab-mode-slope').classList.toggle('active', !isLighting);
  $('tab-mode-slope').setAttribute('aria-selected', String(!isLighting));

  $('panel-mode-lighting').classList.toggle('hidden', !isLighting);
  $('panel-mode-slope').classList.toggle('hidden', isLighting);

  if (isLighting) {
    inclinometer.stop();
  } else {
    lightingSensor.stopStream();
  }
}

function updateSlopeUI(reading) {
  $('slope-ratio-readout').textContent = reading.running.ratioStr;
  $('slope-grade-readout').textContent = `Running: ${reading.running.gradePct}% (${reading.running.degrees}°)  |  Cross-Slope: ${reading.cross.gradePct}% (${reading.cross.degrees}°)`;

  // Spirit level bubble position (-15° to +15° mapped to 8%..92%)
  const clamped = Math.max(-15, Math.min(15, reading.signedRunningDeg));
  const pct = 50 + (clamped / 15) * 42;
  $('spirit-level-bubble').style.left = `${pct.toFixed(1)}%`;

  const track = $('spirit-level-track');
  track.classList.remove('level-marginal', 'level-hazard');
  if (reading.overallZone === 'YELLOW') track.classList.add('level-marginal');
  if (reading.overallZone === 'RED') track.classList.add('level-hazard');

  $('slope-badges-row').innerHTML =
    renderStatusBadge(reading.runningEval.zone, `Running: ${reading.runningEval.statusLabel}`) +
    renderStatusBadge(reading.crossEval.zone, `Cross: ${reading.crossEval.statusLabel}`);
}

/* ============================================================
   SCREEN 5: OPTIONAL 10-SECOND MECHANICAL ACOUSTIC & VIBRATION
   ============================================================ */

function renderMechanicalScreen() {
  const wrap = $('mech-target-pills');
  wrap.innerHTML = MECHANICAL_TARGETS.map((target) => {
    const active = state.selectedMechTarget === target;
    return `<button type="button" class="pill-toggle ${active ? 'active' : ''}" data-target="${escapeHtml(target)}" aria-pressed="${active}">
      ${escapeHtml(target)}
    </button>`;
  }).join('');

  wrap.querySelectorAll('.pill-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedMechTarget = btn.dataset.target;
      renderMechanicalScreen();
    });
  });

  // Render 32 spectrum bars (indices 3..6 ~60Hz, 9..12 ~120Hz highlighted)
  const barsWrap = $('mech-spectrum-bars');
  if (!barsWrap.children.length) {
    barsWrap.innerHTML = Array.from({ length: 32 }, (_, idx) => {
      const isHum = (idx >= 3 && idx <= 5) || (idx >= 9 && idx <= 11);
      return `<div class="spectrum-bar ${isHum ? 'hum-band' : ''}" style="height:6%;"></div>`;
    }).join('');
  }
}

/* ============================================================
   SCREEN 6: REVIEW & 0-100 DWELLSAFE SCORE SUMMARY
   ============================================================ */

function renderReviewScreen() {
  if (!state.bundle || !state.bundle.audit) return;
  const { audit, rooms, measurements, lighting_readings } = state.bundle;
  const scoreData = calculateAuditScore(state.bundle);
  const roomMap = new Map(rooms.map((r) => [r.room_id, r]));

  $('review-subtitle').textContent = `${audit.client_label} • ${scoreData.isMultistory ? 'Multi-Story Weights' : 'Single-Story Adjusted Weights'}`;

  // Animate central SVG ring
  const circumference = 2 * Math.PI * 58; // ~364.42
  const offset = circumference * (1 - scoreData.overallScore / 100);
  const arc = $('review-score-arc');
  arc.style.strokeDashoffset = String(offset.toFixed(1));
  arc.style.stroke =
    scoreData.scoreZone === 'GREEN'
      ? '#0B5D2E'
      : scoreData.scoreZone === 'YELLOW'
      ? '#8F4D00'
      : '#9B111E';

  $('review-score-text').textContent = String(scoreData.overallScore);
  $('review-score-tier-badge').innerHTML = renderStatusBadge(
    scoreData.scoreZone,
    scoreData.scoreTier
  );

  const gateBanner = $('review-safety-gate-banner');
  if (scoreData.safetyGateTriggered) {
    gateBanner.textContent = `Safety Gating Rule Active: Score capped at 64 due to unmitigated critical hazard(s) — ${scoreData.safetyGateReasons.join(', ')}.`;
    gateBanner.classList.remove('hidden');
  } else {
    gateBanner.classList.add('hidden');
  }

  // Four categorical progress bars
  const catMeta = [
    { key: 'CLEARANCES', name: 'Clearances & Doorways' },
    { key: 'SLOPES', name: 'Slopes & Thresholds' },
    { key: 'STAIRS', name: 'Stairs & Trip Hazards' },
    { key: 'LIGHTING', name: 'Lighting & Contrast' }
  ];

  $('review-subscores-list').innerHTML = catMeta
    .map((c) => {
      const info = scoreData.categories[c.key];
      const valText =
        info.weight === 0
          ? '0% (Single-Story Redistributed)'
          : info.measured
          ? `${info.score}/100 (Weight: ${info.weight}%)`
          : `Unmeasured (Weight: ${info.weight}%)`;
      const fillPct = info.measured && info.weight > 0 ? info.score : 0;
      const fillClass =
        fillPct >= 85 ? 'fill-pass' : fillPct >= 65 ? 'fill-marginal' : 'fill-hazard';

      return `
        <div class="progress-row">
          <div class="progress-label-row tabular-nums">
            <span>${escapeHtml(c.name)}</span>
            <span>${escapeHtml(valText)}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${fillClass}" style="width:${fillPct}%;"></div>
          </div>
        </div>`;
    })
    .join('');

  // Prioritized Hazard Findings grouped strictly by Red -> Yellow -> Green
  const allFindings = [];
  for (const m of measurements) {
    if (m.is_custom_note || m.metric_key === 'MECHANICAL_PREVIEW') continue;
    const def = METRIC_DEFINITIONS[m.metric_key];
    if (!def) continue;
    const room = roomMap.get(m.room_id);
    const valDisp =
      def.unit === 'DEGREES'
        ? `${degreesToSlopeMetrics(m.raw_value).degrees}° (${degreesToSlopeMetrics(m.raw_value).ratioStr})`
        : `${m.raw_value} ${def.unitLabel}`;
    allFindings.push({
      type: 'measurement',
      id: m.measurement_id,
      zone: m.confidence_zone,
      title: `${room?.custom_name || 'Room'} — ${def.label}`,
      meta: `${valDisp} • ${def.authority}`,
      remediation: m.remediation_text || '',
      record: m
    });
  }
  for (const l of lighting_readings) {
    const room = roomMap.get(l.room_id);
    allFindings.push({
      type: 'lighting',
      id: l.reading_id,
      zone: l.confidence_zone,
      title: `${room?.custom_name || 'Room'} — Dim-Zone Lighting`,
      meta: `Relative Brightness ${l.mean_relative_luminance}/100 • Contrast Drop ${l.contrast_drop_pct}%`,
      remediation:
        l.remediation_text ||
        (l.confidence_zone === 'RED'
          ? 'Dim-zone / shadow transition detected. Upgrade to high-CRI LED fixtures and add motion nightlights.'
          : l.confidence_zone === 'YELLOW'
          ? 'Moderate dimness or shadow drop. Add diffused supplemental lighting.'
          : 'Adequate relative brightness across sampled zone.'),
      record: l
    });
  }

  const groups = [
    { zone: 'RED', title: 'Red Priority Hazards', open: true },
    { zone: 'YELLOW', title: 'Amber Warnings (Low-Cost Retrofits)', open: true },
    { zone: 'GREEN', title: 'Green Compliant Items', open: false }
  ];

  const accWrap = $('review-findings-accordions');
  accWrap.innerHTML = groups
    .map((g) => {
      const items = allFindings.filter((f) => f.zone === g.zone);
      const bodyHtml = items.length
        ? items
            .map(
              (item) => `
              <div class="finding-item">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong>${escapeHtml(item.title)}</strong>
                  ${renderStatusBadge(item.zone)}
                </div>
                <div class="screen-subtitle tabular-nums">${escapeHtml(item.meta)}</div>
                ${
                  g.zone !== 'GREEN'
                    ? `<label class="form-label" style="font-size:0.8rem;">Editable Remediation Directive</label>
                       <textarea class="form-textarea finding-rem-edit" data-type="${item.type}" data-id="${escapeHtml(item.id)}" style="min-height:68px;font-size:0.88rem;">${escapeHtml(item.remediation)}</textarea>`
                    : `<div class="screen-subtitle">${escapeHtml(item.remediation)}</div>`
                }
              </div>`
            )
            .join('')
        : `<p class="screen-subtitle" style="margin:0;">No items in this category.</p>`;

      return `
        <details class="severity-accordion" ${g.open ? 'open' : ''}>
          <summary>
            <span>${escapeHtml(g.title)} (${items.length})</span>
            ${renderStatusBadge(g.zone)}
          </summary>
          <div class="accordion-body">${bodyHtml}</div>
        </details>`;
    })
    .join('');

  // Persist edited remediation directives directly back to IndexedDB
  accWrap.querySelectorAll('.finding-rem-edit').forEach((ta) => {
    ta.addEventListener('change', async () => {
      const id = ta.dataset.id;
      const type = ta.dataset.type;
      if (type === 'measurement') {
        const rec = state.bundle.measurements.find((m) => m.measurement_id === id);
        if (rec) {
          rec.remediation_text = ta.value.trim();
          await saveMeasurement(rec);
          showToast('Remediation note updated.');
        }
      } else {
        const rec = state.bundle.lighting_readings.find((l) => l.reading_id === id);
        if (rec) {
          rec.remediation_text = ta.value.trim();
          await saveLightingReading(rec);
          showToast('Lighting note updated.');
        }
      }
    });
  });
}

/* ============================================================
   SCREEN 7: BRANDED ADVISORY PDF REPORT PREVIEW & EXPORT
   ============================================================ */

async function renderReportPreviewScreen() {
  if (!state.bundle || !state.bundle.audit) return;
  const { audit, rooms, measurements, lighting_readings, hazard_photos, inspector_profile } =
    state.bundle;
  const scoreData = calculateAuditScore(state.bundle);
  const roomMap = new Map(rooms.map((r) => [r.room_id, r]));
  const profileObj = MOBILITY_PROFILES[audit.mobility_profile] || MOBILITY_PROFILES.INDEPENDENT;

  const matrixItems = [];
  for (const m of measurements) {
    if (m.is_custom_note || m.metric_key === 'MECHANICAL_PREVIEW') continue;
    const def = METRIC_DEFINITIONS[m.metric_key];
    if (!def) continue;
    const room = roomMap.get(m.room_id);
    const valStr =
      def.unit === 'DEGREES'
        ? `${degreesToSlopeMetrics(m.raw_value).degrees}° (${degreesToSlopeMetrics(m.raw_value).ratioStr})`
        : `${m.raw_value} ${def.unitLabel}`;
    matrixItems.push({
      zone: m.confidence_zone,
      location: room?.custom_name || 'Room',
      metric: `${def.label} (${def.authority})`,
      value: valStr,
      remediation: m.remediation_text || ''
    });
  }
  for (const l of lighting_readings) {
    const room = roomMap.get(l.room_id);
    matrixItems.push({
      zone: l.confidence_zone,
      location: room?.custom_name || 'Room',
      metric: 'Dim-Zone Relative Brightness (Rec. 709 Estimate)',
      value: `Luma ${l.mean_relative_luminance}/100 | Drop ${l.contrast_drop_pct}%`,
      remediation: l.remediation_text || 'See lighting recommendations.'
    });
  }
  const order = { RED: 0, YELLOW: 1, GREEN: 2 };
  matrixItems.sort((a, b) => (order[a.zone] ?? 3) - (order[b.zone] ?? 3));

  const photoHtmlParts = [];
  for (const p of hazard_photos) {
    const dataUrl = await blobToDataUrl(p.blob_data);
    const rName = roomMap.get(p.room_id)?.custom_name || 'Room';
    photoHtmlParts.push(
      `<figure style="margin:0;width:96px;"><img src="${dataUrl}" alt="${escapeHtml(rName)}" style="width:96px;height:72px;object-fit:cover;border:1px solid #0F2537;border-radius:4px;"><figcaption style="font-size:0.72rem;color:#2D4052;">${escapeHtml(rName)}</figcaption></figure>`
    );
  }

  const mechItems = measurements.filter((m) => m.metric_key === 'MECHANICAL_PREVIEW');
  const mechAppendixHtml = mechItems.length
    ? `<div>
        <h3 class="card-title">Appendix: 10-Second Mechanical Screening (Beta Preview)</h3>
        <p class="screen-subtitle">Non-diagnostic maintenance screening preview — 0% impact on DwellSafe Readiness Score.</p>
        ${mechItems
          .map((item) => {
            const meta = item.mechanical_meta || {};
            return `<div class="finding-item" style="margin-top:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(meta.target || 'Appliance')}</strong>
                ${renderStatusBadge(item.confidence_zone, meta.classification)}
              </div>
              <div class="tabular-nums" style="font-size:0.85rem;">Tri-Axial IMU RMS: ${Number(item.raw_value || 0).toFixed(3)}g &nbsp;|&nbsp; 60/120 Hz Hum Peak: +${Number(meta.peakDb || 0).toFixed(1)} dB</div>
              <div style="font-size:0.82rem;color:var(--text-secondary);">${escapeHtml(item.remediation_text || '')}</div>
            </div>`;
          })
          .join('')}
      </div>`
    : '';

  const inspectorLine = [
    inspector_profile.inspector_name ? `Inspector: ${inspector_profile.inspector_name}` : '',
    inspector_profile.certifications || '',
    inspector_profile.phone || '',
    inspector_profile.email || ''
  ]
    .filter(Boolean)
    .join(' • ');

  $('report-preview-container').innerHTML = `
    <div class="report-header-block">
      <div style="font-size:1.2rem;font-weight:900;">DwellSafe Advisory Home Assessment</div>
      <div style="font-size:0.85rem;opacity:0.92;">${escapeHtml(inspector_profile.organization_name || 'Harrison AI Agents (Published by Harrison Arbitrage LLC, D-U-N-S 14-199-8871) — DwellSafe')}</div>
      ${inspectorLine ? `<div style="font-size:0.78rem;opacity:0.85;margin-top:4px;">${escapeHtml(inspectorLine)}</div>` : ''}
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
      <div>
        <div style="font-size:1.08rem;font-weight:800;">${escapeHtml(audit.client_label)}</div>
        <div class="screen-subtitle">${escapeHtml(audit.structure_type)} • ${escapeHtml(profileObj.label)}</div>
        <div class="screen-subtitle">${escapeHtml(new Date(audit.created_at || Date.now()).toLocaleString())}</div>
      </div>
      <div style="text-align:center;">
        <div class="score-circle-sm tabular-nums" style="margin:0 auto 4px;width:68px;height:68px;">
          <span class="score-num">${scoreData.overallScore}</span>
          <span class="score-lbl">/ 100</span>
        </div>
        ${renderStatusBadge(scoreData.scoreZone, scoreData.scoreTier)}
      </div>
    </div>

    ${
      scoreData.safetyGateTriggered
        ? `<div class="advisory-banner hazard-banner">Safety Gating Active (Capped at 64): ${escapeHtml(scoreData.safetyGateReasons.join('; '))}</div>`
        : ''
    }

    <div>
      <h3 class="card-title" style="margin-bottom:8px;">Prioritized Remediation Matrix</h3>
      ${
        matrixItems.length
          ? `<table class="report-table">
              <thead><tr><th>Status</th><th>Location &amp; Finding</th><th>Action</th></tr></thead>
              <tbody>
                ${matrixItems
                  .map(
                    (row) => `<tr>
                      <td>${renderStatusBadge(row.zone)}</td>
                      <td><strong>${escapeHtml(row.location)}</strong><br>${escapeHtml(row.metric)}<br><span class="tabular-nums">${escapeHtml(row.value)}</span></td>
                      <td>${escapeHtml(row.remediation)}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : `<p class="screen-subtitle">No measurements recorded yet.</p>`
      }
    </div>

    ${
      photoHtmlParts.length
        ? `<div>
            <h3 class="card-title" style="margin-bottom:8px;">Captured Field Photos</h3>
            <div style="display:flex;flex-wrap:wrap;gap:10px;">${photoHtmlParts.join('')}</div>
          </div>`
        : ''
    }

    ${mechAppendixHtml}

    <div class="disclaimer-box" aria-readonly="true">
      <strong>LOCKED ADVISORY LEGAL DISCLAIMER:</strong><br>
      ${escapeHtml(LOCKED_LEGAL_DISCLAIMER)}
    </div>
  `;
}

/* ============================================================
   Global Event Bindings & Bootstrap
   ============================================================ */

function updateOfflineIndicator() {
  const pillText = $('offline-status-text');
  pillText.textContent = navigator.onLine
    ? 'Local-Only • Offline Ready'
    : 'Offline Mode • Local Storage';
}

async function triggerJsonBackupDownload() {
  const backup = await exportDatabaseJSON();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DwellSafe_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
  showToast('Local database backup exported (.json).');
}

function bindEvents() {
  // Back button
  $('btn-nav-back').addEventListener('click', async () => {
    const prev = state.history.pop() || 'dashboard';
    await navigateTo(prev, { pushHistory: false });
  });

  // Screen 1 actions
  $('btn-start-new-audit').addEventListener('click', () => navigateTo('new-audit'));
  $('btn-dash-export-json').addEventListener('click', triggerJsonBackupDownload);
  $('btn-dash-import-json').addEventListener('click', () => $('input-import-json').click());
  $('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const counts = await importDatabaseJSON(parsed);
      showToast(`Imported ${counts.audits} audit(s) successfully.`);
      await renderDashboard();
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
    e.target.value = '';
  });

  // Delete modal
  $('btn-cancel-delete').addEventListener('click', () => {
    state.pendingDeleteAuditId = null;
    $('modal-confirm-delete').classList.remove('open');
  });
  $('btn-confirm-delete').addEventListener('click', async () => {
    if (state.pendingDeleteAuditId) {
      await deleteAuditCascade(state.pendingDeleteAuditId);
      state.pendingDeleteAuditId = null;
      $('modal-confirm-delete').classList.remove('open');
      showToast('Assessment deleted from device.');
      await renderDashboard();
    }
  });

  // Inspector Profile modal
  $('btn-open-profile').addEventListener('click', async () => {
    const prof = await getInspectorProfile();
    $('prof-name').value = prof.inspector_name || '';
    $('prof-org').value = prof.organization_name || '';
    $('prof-certs').value = prof.certifications || '';
    $('prof-phone').value = prof.phone || '';
    $('prof-email').value = prof.email || '';
    state.profileLogoDraft = prof.custom_logo_base64 || '';
    $('modal-profile').classList.add('open');
  });

  $('prof-logo').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { blob } = await compressImageFile(file, 320, 0.85);
      state.profileLogoDraft = await blobToDataUrl(blob);
      showToast('Brand logo ready.');
    } catch (_err) {
      showToast('Could not process logo image.');
    }
  });

  $('btn-cancel-profile').addEventListener('click', () => {
    $('modal-profile').classList.remove('open');
  });

  $('form-inspector-profile').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveInspectorProfile({
      inspector_name: $('prof-name').value.trim(),
      organization_name: $('prof-org').value.trim() || 'Harrison AI Agents (Published by Harrison Arbitrage LLC, D-U-N-S 14-199-8871) — DwellSafe',
      certifications: $('prof-certs').value.trim(),
      phone: $('prof-phone').value.trim(),
      email: $('prof-email').value.trim(),
      custom_logo_base64: state.profileLogoDraft
    });
    $('modal-profile').classList.remove('open');
    showToast('Inspector profile saved on-device.');
    if (state.currentScreen === 'report') {
      await refreshActiveBundle();
      await renderReportPreviewScreen();
    }
  });

  // Screen 2: New Audit form & radio card highlight
  $('mobility-profile-group').addEventListener('change', () => {
    document.querySelectorAll('#mobility-profile-group .radio-card').forEach((card) => {
      const checked = card.querySelector('input[type="radio"]').checked;
      card.classList.toggle('selected', checked);
    });
  });
  $('form-new-audit').addEventListener('submit', handleCreateAudit);

  // Screen 3: Room Audit actions
  $('btn-open-sensors').addEventListener('click', () => navigateTo('sensors'));
  $('btn-open-mechanical').addEventListener('click', () => navigateTo('mechanical'));
  $('btn-jump-review').addEventListener('click', () => navigateTo('review'));

  // CRITICAL iOS Safari fix: explicitly stop active getUserMedia stream before native capture="environment"
  $('btn-take-photo').addEventListener('click', () => {
    lightingSensor.stopStream();
    $('input-room-photo').click();
  });

  $('input-room-photo').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !state.activeAuditId || !state.activeRoomId) return;
    try {
      const { blob, mime_type } = await compressImageFile(file, 1280, 0.72);
      await savePhoto({
        photo_id: generateUUID(),
        audit_id: state.activeAuditId,
        room_id: state.activeRoomId,
        measurement_id: '',
        blob_data: blob,
        mime_type,
        captured_at: Date.now()
      });
      await refreshActiveBundle();
      await renderRoomAuditScreen();
      showToast('Photo compressed & saved locally.');
    } catch (err) {
      showToast(`Photo error: ${err.message}`);
    }
    e.target.value = '';
  });

  $('btn-record-voice').addEventListener('click', handleVoiceNoteToggle);
  $('textarea-room-note').addEventListener('change', (e) => saveRoomNoteText(e.target.value));

  $('btn-mark-room-complete').addEventListener('click', async () => {
    if (!state.bundle) return;
    const rooms = state.bundle.rooms;
    const idx = rooms.findIndex((r) => r.room_id === state.activeRoomId);
    if (idx >= 0) {
      rooms[idx].is_completed = true;
      await saveRoom(rooms[idx]);
      await saveRoomNoteText($('textarea-room-note').value);
      if (idx < rooms.length - 1) {
        state.activeRoomId = rooms[idx + 1].room_id;
        await refreshActiveBundle();
        await renderRoomAuditScreen();
        showToast(`Saved. Advanced to ${rooms[idx + 1].custom_name}.`);
      } else {
        await navigateTo('review');
      }
    }
  });

  // Screen 4: Lighting & Slope Sensors
  $('select-sensor-room').addEventListener('change', (e) => {
    state.activeRoomId = e.target.value;
  });
  $('tab-mode-lighting').addEventListener('click', () => setSensorMode('lighting'));
  $('tab-mode-slope').addEventListener('click', () => setSensorMode('slope'));

  $('btn-start-camera').addEventListener('click', async () => {
    try {
      $('lighting-status-msg').textContent = 'Starting rear camera stream...';
      await lightingSensor.startStream(
        $('lighting-video'),
        (sample) => {
          $('lighting-luma-val').textContent = `${sample.mean_relative_luminance}`;
          $('lighting-contrast-val').textContent = `${sample.contrast_drop_pct}%`;
          $('lighting-live-badge-wrap').innerHTML = renderStatusBadge(
            sample.confidence_zone,
            `Estimated: ${sample.statusLabel}`
          );
        },
        (err) => {
          $('lighting-status-msg').textContent = err.message;
        }
      );
      $('lighting-status-msg').textContent =
        'Camera live (4–5 Hz Rec. 709). Aim at walking path and tap "Stabilize & Capture (2s)".';
    } catch (_err) {
      showToast('Camera access unavailable on this device/context.');
    }
  });

  $('btn-stop-camera').addEventListener('click', () => {
    lightingSensor.stopStream();
    $('lighting-status-msg').textContent = 'Camera stream released (tracks stopped).';
    showToast('Camera stream stopped.');
  });

  $('btn-stabilize-capture').addEventListener('click', async () => {
    if (!lightingSensor.isRunning()) {
      showToast('Tap "Start Camera" first.');
      return;
    }
    const btn = $('btn-stabilize-capture');
    btn.disabled = true;
    try {
      const reading = await lightingSensor.stabilizeAndCapture(2000, (remMs) => {
        btn.textContent = `Stabilizing Exposure... ${(remMs / 1000).toFixed(1)}s`;
      });

      const roomId = $('select-sensor-room').value || state.activeRoomId;
      await saveLightingReading({
        reading_id: generateUUID(),
        audit_id: state.activeAuditId,
        room_id: roomId,
        mean_relative_luminance: reading.mean_relative_luminance,
        contrast_drop_pct: reading.contrast_drop_pct,
        exposure_settle_ms: reading.exposure_settle_ms,
        confidence_zone: reading.confidence_zone,
        remediation_text: reading.remediation,
        timestamp: reading.timestamp
      });

      $('lighting-luma-val').textContent = `${reading.mean_relative_luminance}`;
      $('lighting-contrast-val').textContent = `${reading.contrast_drop_pct}%`;
      $('lighting-live-badge-wrap').innerHTML = renderStatusBadge(
        reading.confidence_zone,
        `Locked: ${reading.statusLabel}`
      );
      $('lighting-status-msg').textContent = `Locked & saved (${reading.mean_relative_luminance}/100, ${reading.contrast_drop_pct}% contrast drop).`;
      showToast('Dim-zone lighting reading saved.');
      await refreshActiveBundle();
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Stabilize & Capture (2s)';
    }
  });

  // CRITICAL iOS Safari fix: synchronous DeviceOrientationEvent.requestPermission() inside click handler
  $('btn-enable-motion').addEventListener('click', () => {
    const permPromise = inclinometer.requestPermissionSync();
    permPromise
      .then((res) => {
        if (res === 'granted') {
          inclinometer.start(updateSlopeUI);
          $('slope-status-msg').textContent =
            'Motion sensors active (10-sample median smoothing). Place flat on ramp or tap Zero.';
          showToast('Ramp inclinometer active.');
        } else {
          $('slope-status-msg').textContent = 'Motion sensor permission denied.';
        }
      })
      .catch((err) => {
        $('slope-status-msg').textContent = `Motion sensor unavailable: ${err.message}`;
      });
  });

  $('btn-zero-slope').addEventListener('click', () => {
    inclinometer.zeroOnLevelSurface();
    showToast('Gauge zeroed on current surface.');
  });

  $('btn-save-slope').addEventListener('click', async () => {
    const reading = inclinometer.latestReading;
    if (!reading) {
      showToast('Enable motion sensors first to capture ramp slope.');
      return;
    }
    const roomId = $('select-sensor-room').value || state.activeRoomId;
    const existingMeas = state.bundle?.measurements || [];
    const prevRun = existingMeas.find(
      (m) => m.room_id === roomId && m.metric_key === 'RAMP_RUNNING_SLOPE'
    );
    const prevCross = existingMeas.find(
      (m) => m.room_id === roomId && m.metric_key === 'RAMP_CROSS_SLOPE'
    );

    await saveMeasurement({
      measurement_id: prevRun ? prevRun.measurement_id : generateUUID(),
      audit_id: state.activeAuditId,
      room_id: roomId,
      metric_key: 'RAMP_RUNNING_SLOPE',
      raw_value: reading.running.degrees,
      unit: 'DEGREES',
      confidence_zone: reading.runningEval.zone,
      remediation_text: reading.runningEval.remediation,
      is_custom_note: false
    });

    await saveMeasurement({
      measurement_id: prevCross ? prevCross.measurement_id : generateUUID(),
      audit_id: state.activeAuditId,
      room_id: roomId,
      metric_key: 'RAMP_CROSS_SLOPE',
      raw_value: reading.cross.degrees,
      unit: 'DEGREES',
      confidence_zone: reading.crossEval.zone,
      remediation_text: reading.crossEval.remediation,
      is_custom_note: false
    });

    await refreshActiveBundle();
    showToast(`Saved running (${reading.running.ratioStr}) & cross-slope (${reading.cross.gradePct}%).`);
  });

  // Screen 5: 10-Second Mechanical Hum & Vibration Screening
  $('btn-start-mech-test').addEventListener('click', () => {
    if (mechanicalTool.running) {
      mechanicalTool.stop();
      $('btn-start-mech-test').classList.remove('running');
      $('mech-countdown-label').textContent = 'Start 10-Second Test';
      $('mech-countdown-sec').textContent = '10.0s';
      return;
    }

    // Synchronous iOS DeviceMotion permission request before async audio setup
    const motionPerm = mechanicalTool.requestMotionPermissionSync();
    motionPerm
      .catch(() => 'denied')
      .then(() => {
        state.latestMechSnapshot = null;
        $('mech-result-card').classList.add('hidden');
        $('btn-attach-mech-appendix').classList.add('hidden');
        $('btn-start-mech-test').classList.add('running');
        $('mech-countdown-label').textContent = 'Sampling...';

        const barNodes = $('mech-spectrum-bars').children;

        mechanicalTool.startTest({
          durationMs: 10000,
          onFrame: (frame) => {
            $('mech-countdown-sec').textContent = `${(frame.remainingMs / 1000).toFixed(1)}s`;
            $('mech-rms-val').textContent = `${frame.rmsG.toFixed(3)}g`;
            $('mech-peak-val').textContent = `+${frame.peakDbOverFloor.toFixed(1)} dB`;
            for (let i = 0; i < barNodes.length && i < frame.spectrum.length; i++) {
              const pct = Math.max(5, Math.round(frame.spectrum[i] * 100));
              barNodes[i].style.height = `${pct}%`;
            }
          },
          onComplete: (snapshot) => {
            state.latestMechSnapshot = snapshot;
            $('btn-start-mech-test').classList.remove('running');
            $('mech-countdown-label').textContent = 'Re-Run 10s Test';
            $('mech-countdown-sec').textContent = 'Done';

            const resCard = $('mech-result-card');
            resCard.innerHTML = `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(state.selectedMechTarget)}</strong>
                ${renderStatusBadge(snapshot.confidence_zone, snapshot.classification)}
              </div>
              <div class="tabular-nums" style="font-weight:700;">
                Tri-Axial IMU RMS: ${snapshot.rmsG.toFixed(3)}g &nbsp;|&nbsp; 60/120 Hz Peak: +${snapshot.peakDbOverFloor.toFixed(1)} dB (${snapshot.peakFreqHz} Hz)
              </div>
              <div class="screen-subtitle">${escapeHtml(snapshot.remediation)}</div>`;
            resCard.classList.remove('hidden');
            $('btn-attach-mech-appendix').classList.remove('hidden');
            showToast('10-second mechanical screening complete.');
          },
          onError: () => {
            showToast('Microphone unavailable; continuing with IMU vibration screening.');
          }
        });
      });
  });

  $('btn-attach-mech-appendix').addEventListener('click', async () => {
    if (!state.latestMechSnapshot || !state.activeAuditId) return;
    const snap = state.latestMechSnapshot;
    await saveMeasurement({
      measurement_id: generateUUID(),
      audit_id: state.activeAuditId,
      room_id: state.activeRoomId || state.bundle?.rooms?.[0]?.room_id || 'MECHANICAL',
      metric_key: 'MECHANICAL_PREVIEW',
      raw_value: snap.rmsG,
      unit: 'G_RMS',
      confidence_zone: snap.confidence_zone,
      remediation_text: snap.remediation,
      is_custom_note: false,
      mechanical_meta: {
        target: state.selectedMechTarget,
        peakDb: snap.peakDbOverFloor,
        peakFreqHz: snap.peakFreqHz,
        classification: snap.classification,
        spectrum: snap.spectrum,
        timestamp: snap.timestamp
      }
    });
    await refreshActiveBundle();
    showToast('Attached to Report Appendix (0% impact on safety score).');
    $('btn-attach-mech-appendix').classList.add('hidden');
  });

  // Screen 6 & 7 actions
  $('btn-proceed-report').addEventListener('click', () => navigateTo('report'));

  $('btn-download-pdf').addEventListener('click', async () => {
    if (!state.bundle) return;
    try {
      await refreshActiveBundle();
      const { filename } = await generateAdvisoryPDF(state.bundle, { download: true });
      showToast(`Downloaded ${filename}`);
    } catch (err) {
      showToast(`PDF export error: ${err.message}`);
    }
  });

  $('btn-print-report').addEventListener('click', () => window.print());
  $('btn-export-json-report').addEventListener('click', triggerJsonBackupDownload);

  window.addEventListener('online', updateOfflineIndicator);
  window.addEventListener('offline', updateOfflineIndicator);
}

async function initApp() {
  await openDB();
  await requestPersistentStorage();
  updateOfflineIndicator();

  // Show Add-to-Home-Screen storage persistence tip if not in standalone mode
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (!isStandalone) {
    $('pwa-install-banner').classList.remove('hidden');
  }

  // Register Cache-First Service Worker using relative path for GitHub Pages subpath hosting
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Service worker registration skipped in unsupported/insecure context
    });
  }

  bindEvents();
  await renderDashboard();
}

document.addEventListener('DOMContentLoaded', initApp);
