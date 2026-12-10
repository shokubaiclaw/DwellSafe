/**
 * DwellSafe Branded Advisory PDF Report Builder
 * Uses vendored client-side jsPDF (zero external CDN) with inline JPEG photo thumbnails,
 * category sub-score bars, prioritized remediation matrix, optional mechanical appendix,
 * and locked non-certification advisory legal disclaimer.
 */

import { blobToDataUrl } from './db.js';
import {
  METRIC_DEFINITIONS,
  MOBILITY_PROFILES,
  calculateAuditScore,
  degreesToSlopeMetrics
} from './rules-engine.js';

export const LOCKED_LEGAL_DISCLAIMER =
  'ADVISORY SCREENING DISCLAIMER (NON-CERTIFICATION): This DwellSafe report is an advisory aging-in-place and accessibility screening summary generated 100% on-device by Harrison AI Agents (Published by Harrison Arbitrage LLC, D-U-N-S 14-199-8871) software. It does NOT constitute an architectural, structural, electrical, HVAC, medical, or legal ADA/Fair Housing compliance certification or engineering inspection. Camera-based Dim-Zone lighting readings are estimated relative brightness indicators derived from consumer camera exposure and are NOT calibrated photometer (Lux/Foot-Candle) measurements. Optional 10-second mechanical hum and vibration screenings are non-diagnostic beta previews with zero (0%) impact on the DwellSafe Readiness Score. Before performing structural modifications, ramp construction, or electrical/mechanical repairs, verify all dimensions and conditions with a licensed Occupational Therapist (OT), Certified Aging-in-Place Specialist (CAPS), licensed home inspector, or qualified contractor/engineer.';

const COLORS = {
  navy: [15, 37, 55],
  slateBg: [244, 247, 250],
  border: [203, 213, 225],
  muted: [71, 85, 105],
  white: [255, 255, 255],
  greenText: [11, 93, 46],
  greenBg: [230, 246, 236],
  yellowText: [122, 65, 0],
  yellowBg: [255, 244, 219],
  redText: [155, 17, 30],
  redBg: [253, 234, 234]
};

function zonePalette(zone) {
  if (zone === 'RED') return { fg: COLORS.redText, bg: COLORS.redBg, label: 'HAZARD' };
  if (zone === 'YELLOW') return { fg: COLORS.yellowText, bg: COLORS.yellowBg, label: 'MARGINAL' };
  return { fg: COLORS.greenText, bg: COLORS.greenBg, label: 'PASS' };
}

function formatMeasuredValue(m) {
  const def = METRIC_DEFINITIONS[m.metric_key];
  if (!def) return String(m.raw_value ?? '');
  if (def.unit === 'DEGREES') {
    const s = degreesToSlopeMetrics(m.raw_value);
    return `${s.degrees}° (${s.ratioStr} / ${s.gradePct}%)`;
  }
  return `${Number(m.raw_value).toFixed(def.step === 0.125 ? 3 : 1)} ${def.unitLabel}`;
}

export async function generateAdvisoryPDF(bundle, options = { download: true }) {
  const jspdfRoot = typeof window !== 'undefined' ? window.jspdf : globalThis.jspdf;
  if (!jspdfRoot || !jspdfRoot.jsPDF) {
    throw new Error('Vendored jsPDF library not loaded.');
  }

  const {
    audit,
    rooms = [],
    measurements = [],
    lighting_readings = [],
    hazard_photos = [],
    inspector_profile = {}
  } = bundle;

  const scoreData = calculateAuditScore({ audit, rooms, measurements, lighting_readings });
  const roomMap = new Map(rooms.map((r) => [r.room_id, r]));

  // Pre-convert hazard photo Blobs to JPEG Data URLs
  const photosByRoom = new Map();
  for (const photo of hazard_photos) {
    const dataUrl = await blobToDataUrl(photo.blob_data);
    if (!dataUrl) continue;
    const list = photosByRoom.get(photo.room_id) || [];
    list.push({ ...photo, dataUrl });
    photosByRoom.set(photo.room_id, list);
  }

  const doc = new jspdfRoot.jsPDF({ orientation: 'p', unit: 'pt', format: 'letter' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentW = pageW - margin * 2;
  const footerLimit = pageH - 54;

  let y = 0;

  const ensureSpace = (neededHeight) => {
    if (y + neededHeight > footerLimit) {
      doc.addPage();
      y = 44;
    }
  };

  /* ---- 1. Branded Header Banner ---- */
  doc.setFillColor(...COLORS.navy);
  doc.rect(0, 0, pageW, 88, 'F');

  let titleX = margin;
  if (inspector_profile.custom_logo_base64 && inspector_profile.custom_logo_base64.startsWith('data:image/jpeg')) {
    doc.addImage(inspector_profile.custom_logo_base64, 'JPEG', margin, 18, 52, 52);
    titleX = margin + 64;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(...COLORS.white);
  doc.text('DwellSafe Advisory Home Assessment', titleX, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(219, 234, 254);
  const orgLine = inspector_profile.organization_name || 'Harrison AI Agents (Published by Harrison Arbitrage LLC, D-U-N-S 14-199-8871) — DwellSafe';
  doc.text(orgLine, titleX, 55);

  const inspectorMeta = [
    inspector_profile.inspector_name ? `Inspector: ${inspector_profile.inspector_name}` : '',
    inspector_profile.certifications || '',
    inspector_profile.phone || '',
    inspector_profile.email || ''
  ]
    .filter(Boolean)
    .join('  |  ');
  if (inspectorMeta) {
    doc.setFontSize(8.5);
    doc.text(inspectorMeta, titleX, 71, { maxWidth: contentW - (titleX - margin) });
  }

  y = 104;

  /* ---- 2. Property Metadata & Executive Score Card ---- */
  doc.setFillColor(...COLORS.slateBg);
  doc.setDrawColor(...COLORS.border);
  doc.setLineWidth(1);
  doc.roundedRect(margin, y, contentW, 134, 6, 6, 'FD');

  // Score Stamp Circle on left
  const stampCx = margin + 62;
  const stampCy = y + 67;
  const tierColors = zonePalette(scoreData.scoreZone);
  doc.setFillColor(...tierColors.bg);
  doc.setDrawColor(...tierColors.fg);
  doc.setLineWidth(4);
  doc.circle(stampCx, stampCy, 42, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(...tierColors.fg);
  doc.text(String(scoreData.overallScore), stampCx, stampCy + 6, { align: 'center' });

  doc.setFontSize(8);
  doc.text('OUT OF 100', stampCx, stampCy + 20, { align: 'center' });

  // Property Details on right of stamp
  const infoX = margin + 124;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...COLORS.navy);
  doc.text(audit.client_label || 'Unnamed Property', infoX, y + 26, { maxWidth: contentW - 138 });

  const profileObj = MOBILITY_PROFILES[audit.mobility_profile] || MOBILITY_PROFILES.INDEPENDENT;
  const auditDate = new Date(audit.created_at || Date.now()).toLocaleString();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...COLORS.muted);
  doc.text(`Assessment Date: ${auditDate}`, infoX, y + 45);
  doc.text(`Structure Type: ${audit.structure_type || 'Single-Family'} (${scoreData.isMultistory ? 'Multi-Story Weights' : 'Single-Story Weights'})`, infoX, y + 60);
  doc.text(`Mobility Profile: ${profileObj.label}`, infoX, y + 75);

  // Classification Pill
  doc.setFillColor(...tierColors.bg);
  doc.setDrawColor(...tierColors.fg);
  doc.setLineWidth(1);
  doc.roundedRect(infoX, y + 88, 195, 22, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...tierColors.fg);
  doc.text(`Status: ${scoreData.scoreTier.toUpperCase()}`, infoX + 8, y + 103);

  y += 146;

  // Safety Gating Notice (if triggered)
  if (scoreData.safetyGateTriggered) {
    ensureSpace(44);
    doc.setFillColor(...COLORS.redBg);
    doc.setDrawColor(...COLORS.redText);
    doc.setLineWidth(1);
    doc.roundedRect(margin, y, contentW, 38, 4, 4, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...COLORS.redText);
    doc.text('SAFETY GATING RULE ACTIVE (SCORE CAPPED AT 64):', margin + 10, y + 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Unmitigated critical hazard(s): ${scoreData.safetyGateReasons.join('; ')}`,
      margin + 10,
      y + 28,
      { maxWidth: contentW - 20 }
    );
    y += 48;
  }

  /* ---- 3. Categorical Sub-Score Breakdown ---- */
  ensureSpace(96);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLORS.navy);
  doc.text('Category Sub-Score Breakdown', margin, y + 12);
  y += 22;

  const catLabels = [
    { key: 'CLEARANCES', label: 'Clearances & Doorways' },
    { key: 'SLOPES', label: 'Slopes & Thresholds' },
    { key: 'STAIRS', label: 'Stairs & Trip Hazards' },
    { key: 'LIGHTING', label: 'Lighting & Visual Transition' }
  ];

  const colW = (contentW - 16) / 2;
  for (let i = 0; i < catLabels.length; i++) {
    const item = catLabels[i];
    const cat = scoreData.categories[item.key];
    const col = i % 2;
    const row = Math.floor(i / 2);
    const bx = margin + col * (colW + 16);
    const by = y + row * 34;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...COLORS.navy);
    const rightVal = cat.weight === 0 ? 'N/A (Single-Story)' : cat.measured ? `${cat.score}/100` : 'Unmeasured';
    doc.text(`${item.label} (${cat.weight}%)`, bx, by + 10);
    doc.text(rightVal, bx + colW, by + 10, { align: 'right' });

    // Bar track
    doc.setFillColor(226, 232, 240);
    doc.roundedRect(bx, by + 15, colW, 8, 3, 3, 'F');
    if (cat.measured && cat.weight > 0) {
      const fillW = Math.max(4, (colW * cat.score) / 100);
      const barCol = cat.score >= 85 ? COLORS.greenText : cat.score >= 65 ? COLORS.yellowText : COLORS.redText;
      doc.setFillColor(...barCol);
      doc.roundedRect(bx, by + 15, fillW, 8, 3, 3, 'F');
    }
  }
  y += 78;

  /* ---- 4. Prioritized Remediation Matrix ---- */
  const matrixRows = [];
  for (const m of measurements) {
    if (m.is_custom_note || m.metric_key === 'MECHANICAL_PREVIEW') continue;
    const def = METRIC_DEFINITIONS[m.metric_key];
    if (!def) continue;
    const room = roomMap.get(m.room_id);
    matrixRows.push({
      zone: m.confidence_zone || 'GREEN',
      location: room?.custom_name || 'Room',
      roomId: m.room_id,
      metric: `${def.label} (${def.authority})`,
      value: formatMeasuredValue(m),
      remediation: m.remediation_text || ''
    });
  }

  for (const l of lighting_readings) {
    const room = roomMap.get(l.room_id);
    matrixRows.push({
      zone: l.confidence_zone || 'GREEN',
      location: room?.custom_name || 'Room',
      roomId: l.room_id,
      metric: 'Dim-Zone Relative Brightness (Rec. 709 Estimate)',
      value: `Luma ${l.mean_relative_luminance}/100 | Drop ${l.contrast_drop_pct}%`,
      remediation:
        l.remediation_text ||
        (l.confidence_zone === 'RED'
          ? 'Dim-zone / sharp shadow contrast detected. Upgrade to high-CRI LED fixtures and add motion nightlights.'
          : l.confidence_zone === 'YELLOW'
          ? 'Moderate dimness or contrast drop. Add diffused supplemental lighting along walking path.'
          : 'Adequate relative brightness and smooth visual transition.')
    });
  }

  const severityOrder = { RED: 0, YELLOW: 1, GREEN: 2 };
  matrixRows.sort((a, b) => (severityOrder[a.zone] ?? 3) - (severityOrder[b.zone] ?? 3));

  ensureSpace(46);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLORS.navy);
  doc.text('Prioritized Remediation Matrix', margin, y + 12);
  y += 22;

  if (matrixRows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...COLORS.muted);
    doc.text('No dimensional or lighting measurements recorded yet.', margin, y + 12);
    y += 26;
  } else {
    // Table Header
    doc.setFillColor(...COLORS.navy);
    doc.rect(margin, y, contentW, 22, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.white);
    doc.text('STATUS', margin + 6, y + 14);
    doc.text('LOCATION & METRIC', margin + 68, y + 14);
    doc.text('MEASURED', margin + 235, y + 14);
    doc.text('RECOMMENDED RETROFIT / ACTION', margin + 330, y + 14);
    y += 22;

    for (const row of matrixRows) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const metricLines = doc.splitTextToSize(`${row.location}: ${row.metric}`, 160);
      const valLines = doc.splitTextToSize(row.value, 90);
      const remLines = doc.splitTextToSize(row.remediation, contentW - 338);
      const maxLines = Math.max(metricLines.length, valLines.length, remLines.length, 2);
      const rowH = Math.max(28, maxLines * 11 + 12);

      ensureSpace(rowH + 6);

      const pal = zonePalette(row.zone);
      doc.setFillColor(...COLORS.white);
      doc.setDrawColor(...COLORS.border);
      doc.setLineWidth(0.7);
      doc.rect(margin, y, contentW, rowH, 'FD');

      // Status pill
      doc.setFillColor(...pal.bg);
      doc.setDrawColor(...pal.fg);
      doc.roundedRect(margin + 5, y + 6, 56, 16, 3, 3, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...pal.fg);
      doc.text(pal.label, margin + 33, y + 17, { align: 'center' });

      // Location + Metric
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...COLORS.navy);
      doc.text(metricLines, margin + 68, y + 14);

      // Measured Value
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...COLORS.navy);
      doc.text(valLines, margin + 235, y + 14);

      // Remediation
      doc.setTextColor(...COLORS.muted);
      doc.text(remLines, margin + 330, y + 14);

      y += rowH;
    }
    y += 14;
  }

  /* ---- 5. Field Photos & Voice Notes ---- */
  const noteItems = measurements.filter((m) => m.is_custom_note && m.remediation_text);
  const hasPhotos = hazard_photos.length > 0;

  if (hasPhotos || noteItems.length > 0) {
    ensureSpace(64);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...COLORS.navy);
    doc.text('Field Documentation (Photos & Voice/Text Notes)', margin, y + 12);
    y += 22;

    if (noteItems.length > 0) {
      for (const note of noteItems) {
        const room = roomMap.get(note.room_id);
        const textLines = doc.splitTextToSize(`${room?.custom_name || 'Room'}: ${note.remediation_text}`, contentW - 16);
        const boxH = textLines.length * 11.5 + 14;
        ensureSpace(boxH + 6);
        doc.setFillColor(...COLORS.slateBg);
        doc.setDrawColor(...COLORS.border);
        doc.roundedRect(margin, y, contentW, boxH, 4, 4, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(...COLORS.navy);
        doc.text(textLines, margin + 8, y + 14);
        y += boxH + 6;
      }
    }

    if (hasPhotos) {
      const thumbW = 116;
      const thumbH = 88;
      const gap = 12;
      let col = 0;

      for (const [roomId, list] of photosByRoom.entries()) {
        const roomName = roomMap.get(roomId)?.custom_name || 'Room Photo';
        for (const p of list) {
          if (col === 0) {
            ensureSpace(thumbH + 26);
          }
          const px = margin + col * (thumbW + gap);
          doc.setDrawColor(...COLORS.border);
          doc.rect(px, y, thumbW, thumbH, 'S');
          doc.addImage(p.dataUrl, 'JPEG', px + 1, y + 1, thumbW - 2, thumbH - 2);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(...COLORS.muted);
          doc.text(roomName, px + 2, y + thumbH + 10, { maxWidth: thumbW });

          col++;
          if (col >= 4) {
            col = 0;
            y += thumbH + 22;
          }
        }
      }
      if (col > 0) {
        y += thumbH + 22;
      }
    }
  }

  /* ---- 6. Optional Bonus Appendix: 10-Second Mechanical Hum & Vibration Preview ---- */
  const mechItems = measurements.filter((m) => m.metric_key === 'MECHANICAL_PREVIEW');
  if (mechItems.length > 0) {
    ensureSpace(120);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...COLORS.navy);
    doc.text('Appendix: Mechanical Acoustic & Vibration Screening (Beta Preview)', margin, y + 12);
    y += 18;

    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.yellowText);
    doc.text(
      'Non-diagnostic maintenance screening preview — 0% impact on DwellSafe Readiness Score.',
      margin,
      y + 10
    );
    y += 18;

    for (const item of mechItems) {
      ensureSpace(92);
      const meta = item.mechanical_meta || {};
      const pal = zonePalette(item.confidence_zone);
      doc.setFillColor(...COLORS.slateBg);
      doc.setDrawColor(...COLORS.border);
      doc.roundedRect(margin, y, contentW, 82, 5, 5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...COLORS.navy);
      doc.text(`Target Unit: ${meta.target || 'Mechanical Appliance'}`, margin + 10, y + 18);

      doc.setFillColor(...pal.bg);
      doc.setDrawColor(...pal.fg);
      doc.roundedRect(margin + contentW - 140, y + 6, 130, 18, 3, 3, 'FD');
      doc.setFontSize(8);
      doc.setTextColor(...pal.fg);
      doc.text(meta.classification || pal.label, margin + contentW - 75, y + 18, { align: 'center' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...COLORS.navy);
      doc.text(
        `Tri-Axial IMU RMS: ${Number(item.raw_value || 0).toFixed(3)}g   |   60/120 Hz Hum Peak: +${Number(
          meta.peakDb || 0
        ).toFixed(1)} dB (${meta.peakFreqHz || 60} Hz)`,
        margin + 10,
        y + 34
      );

      // Draw mini 32-bar spectrum chart
      const spectrum = Array.isArray(meta.spectrum) ? meta.spectrum : [];
      if (spectrum.length > 0) {
        const chartX = margin + 10;
        const chartY = y + 42;
        const chartW = 210;
        const chartH = 28;
        doc.setFillColor(...COLORS.white);
        doc.setDrawColor(...COLORS.border);
        doc.rect(chartX, chartY, chartW, chartH, 'FD');
        const barW = (chartW - 8) / spectrum.length;
        for (let b = 0; b < spectrum.length; b++) {
          const h = Math.max(2, Math.min(1, Number(spectrum[b]) || 0) * (chartH - 4));
          doc.setFillColor(...COLORS.navy);
          doc.rect(chartX + 4 + b * barW, chartY + chartH - 2 - h, Math.max(1.5, barW - 1.5), h, 'F');
        }
      }

      const remText = doc.splitTextToSize(item.remediation_text || '', contentW - 242);
      doc.setFontSize(8);
      doc.setTextColor(...COLORS.muted);
      doc.text(remText, margin + 232, y + 50);

      y += 90;
    }
  }

  /* ---- 7. Locked Advisory Legal Disclaimer Box ---- */
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const disclaimerLines = doc.splitTextToSize(LOCKED_LEGAL_DISCLAIMER, contentW - 24);
  const boxHeight = disclaimerLines.length * 10.5 + 28;
  ensureSpace(boxHeight + 12);

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(...COLORS.navy);
  doc.setLineWidth(1.5);
  doc.roundedRect(margin, y, contentW, boxHeight, 4, 4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.navy);
  doc.text('IMPORTANT LEGAL & NON-CERTIFICATION ADVISORY NOTICE', margin + 12, y + 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(disclaimerLines, margin + 12, y + 28);

  /* ---- 8. Page Footers ---- */
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.6);
    doc.line(margin, pageH - 36, pageW - margin, pageH - 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.muted);
    doc.text(
      '100% On-Device Generated — Harrison AI Agents (Published by Harrison Arbitrage LLC, D-U-N-S 14-199-8871) | DwellSafe Phase-1 Mobile PWA',
      margin,
      pageH - 22
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 22, { align: 'right' });
  }

  const safeName = (audit.client_label || 'Home_Audit')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const filename = `DwellSafe_Report_${safeName || 'Assessment'}.pdf`;

  if (options.download) {
    doc.save(filename);
  }

  return { doc, filename, scoreData };
}
