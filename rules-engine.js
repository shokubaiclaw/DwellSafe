/**
 * DwellSafe Deterministic ADA & Aging-in-Place Rules Engine
 * Implements Three-Zone Confidence Bands, Mobility Profile overrides,
 * Categorical Weighting (with Single-Story adjustment), and the Safety Gating Rule.
 */

export const MOBILITY_PROFILES = {
  INDEPENDENT: {
    id: 'INDEPENDENT',
    label: 'Independent Senior / Cane',
    shortLabel: 'Independent Senior',
    description: 'Standard safety baseline, trip hazards prioritized, standard door guidelines.'
  },
  WALKER: {
    id: 'WALKER',
    label: 'Standard Walker / Rollator',
    shortLabel: 'Walker / Rollator',
    description: 'Requires 32-inch clear openings, intermediate threshold beveling, bathroom grab clearance.'
  },
  WHEELCHAIR: {
    id: 'WHEELCHAIR',
    label: 'Manual or Power Wheelchair',
    shortLabel: 'Wheelchair',
    description:
      'Enforces strict ADA standards (32-inch doorway minimum, 36-inch continuous halls, 60-inch unobstructed rotation circles, 1:12 ramp maximums).'
  }
};

export const ROOM_TEMPLATES = [
  { key: 'EXTERIOR_ENTRY', room_type: 'ENTRY', custom_name: 'Exterior Ramp / Entry', defaultSelected: true },
  { key: 'LIVING_AREAS', room_type: 'OTHER', custom_name: 'Living Areas', defaultSelected: true },
  { key: 'KITCHEN', room_type: 'KITCHEN', custom_name: 'Kitchen', defaultSelected: true },
  { key: 'PRIMARY_HALLWAY', room_type: 'HALLWAY', custom_name: 'Primary Hallway', defaultSelected: true },
  { key: 'PRIMARY_BATHROOM', room_type: 'BATHROOM', custom_name: 'Primary Bathroom', defaultSelected: true },
  { key: 'SECONDARY_BATHROOM', room_type: 'BATHROOM', custom_name: 'Secondary Bathroom', defaultSelected: false },
  { key: 'STAIRWAYS', room_type: 'STAIRS', custom_name: 'Stairways', defaultSelected: false },
  { key: 'MECHANICAL_UTILITY', room_type: 'OTHER', custom_name: 'Mechanical / Utility', defaultSelected: false }
];

export const METRIC_DEFINITIONS = {
  DOOR_CLEAR_WIDTH: {
    key: 'DOOR_CLEAR_WIDTH',
    label: 'Doorway Clear Width',
    authority: 'ADA Section 404.2.3',
    category: 'CLEARANCES',
    unit: 'INCHES',
    unitLabel: 'in',
    step: 0.5,
    stepLabel: '0.5"',
    placeholder: '32.0',
    min: 18,
    max: 72
  },
  HALL_CLEAR_WIDTH: {
    key: 'HALL_CLEAR_WIDTH',
    label: 'Hallway Clear Width',
    authority: 'ADA Section 403.5.1',
    category: 'CLEARANCES',
    unit: 'INCHES',
    unitLabel: 'in',
    step: 0.5,
    stepLabel: '0.5"',
    placeholder: '36.0',
    min: 20,
    max: 120
  },
  TURNING_CLEARANCE: {
    key: 'TURNING_CLEARANCE',
    label: 'Turning Clearance Diameter',
    authority: 'ADA Section 304.3.1',
    category: 'CLEARANCES',
    unit: 'INCHES',
    unitLabel: 'in',
    step: 0.5,
    stepLabel: '0.5"',
    placeholder: '60.0',
    min: 24,
    max: 144
  },
  THRESHOLD_HEIGHT: {
    key: 'THRESHOLD_HEIGHT',
    label: 'Threshold Lip Height',
    authority: 'ADA Section 303.2 & 303.3',
    category: 'SLOPES',
    unit: 'INCHES',
    unitLabel: 'in',
    step: 0.125,
    stepLabel: '1/8"',
    placeholder: '0.25',
    min: 0,
    max: 4
  },
  RAMP_RUNNING_SLOPE: {
    key: 'RAMP_RUNNING_SLOPE',
    label: 'Ramp Running Slope',
    authority: 'ADA Section 405.2',
    category: 'SLOPES',
    unit: 'DEGREES',
    unitLabel: '°',
    step: 0.1,
    stepLabel: '0.1°',
    placeholder: '4.76',
    min: 0,
    max: 35
  },
  RAMP_CROSS_SLOPE: {
    key: 'RAMP_CROSS_SLOPE',
    label: 'Ramp Cross-Slope',
    authority: 'ADA Section 405.3',
    category: 'SLOPES',
    unit: 'DEGREES',
    unitLabel: '°',
    step: 0.1,
    stepLabel: '0.1°',
    placeholder: '1.19',
    min: 0,
    max: 20
  },
  STAIR_RISER_VARIANCE: {
    key: 'STAIR_RISER_VARIANCE',
    label: 'Stair Riser Variance',
    authority: 'IRC R311.7.5.1',
    category: 'STAIRS',
    unit: 'INCHES',
    unitLabel: 'in',
    step: 0.125,
    stepLabel: '1/8"',
    placeholder: '0.25',
    min: 0,
    max: 3
  }
};

export function getRoomMetricKeys(roomType) {
  switch (roomType) {
    case 'ENTRY':
      return ['DOOR_CLEAR_WIDTH', 'THRESHOLD_HEIGHT', 'RAMP_RUNNING_SLOPE', 'RAMP_CROSS_SLOPE'];
    case 'HALLWAY':
      return ['HALL_CLEAR_WIDTH', 'DOOR_CLEAR_WIDTH', 'THRESHOLD_HEIGHT'];
    case 'BATHROOM':
      return ['DOOR_CLEAR_WIDTH', 'TURNING_CLEARANCE', 'THRESHOLD_HEIGHT'];
    case 'KITCHEN':
      return ['DOOR_CLEAR_WIDTH', 'TURNING_CLEARANCE', 'HALL_CLEAR_WIDTH', 'THRESHOLD_HEIGHT'];
    case 'STAIRS':
      return ['STAIR_RISER_VARIANCE', 'THRESHOLD_HEIGHT'];
    default:
      return ['DOOR_CLEAR_WIDTH', 'TURNING_CLEARANCE', 'THRESHOLD_HEIGHT'];
  }
}

/**
 * Evaluate a single architectural measurement against Three-Zone Confidence Bands.
 */
export function evaluateMeasurement(metricKey, rawValue, mobilityProfile = 'INDEPENDENT') {
  const val = Number(rawValue);
  if (Number.isNaN(val)) {
    return {
      zone: null,
      statusLabel: 'UNMEASURED',
      remediation: ''
    };
  }

  const isWheelchair = mobilityProfile === 'WHEELCHAIR';

  switch (metricKey) {
    case 'DOOR_CLEAR_WIDTH': {
      if (val >= 32.0) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant clear doorway opening (>= 32.0 in). Maintain unobstructed swing arc.'
        };
      }
      if (!isWheelchair && val >= 30.0) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation: 'Install swing-clear offset hinges to add ~1.5–2.0 in of clear passage width.'
        };
      }
      if (isWheelchair && val >= 30.0) {
        return {
          zone: 'RED',
          statusLabel: 'HAZARD',
          remediation:
            'Wheelchair profile requires >= 32.0 in clear opening (ADA 404.2.3). Install swing-clear offset hinges if frame allows >= 32.0 in, or widen doorway framing.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation:
          'Critical doorway width barrier (< 30.0 in). Widen door frame to >= 32.0 in clear opening or install pocket/barn-style accessible door.'
      };
    }

    case 'HALL_CLEAR_WIDTH': {
      if (val >= 36.0) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant continuous hallway clearance (>= 36.0 in). Keep corridor free of clutter.'
        };
      }
      if (!isWheelchair && val >= 32.0) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation: 'Remove wall obstructions, console tables, and loose runner rugs to maximize passage width.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation: isWheelchair
          ? 'Wheelchair profile requires >= 36.0 in continuous hallway width (ADA 403.5.1). Relocate fixtures or widen corridor.'
          : 'Critical hallway pinch point (< 32.0 in). Remove protruding objects or reconfigure passage for walker/wheelchair access.'
      };
    }

    case 'TURNING_CLEARANCE': {
      if (val >= 60.0) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant 60-inch unobstructed turning circle (ADA 304.3.1).'
        };
      }
      if (!isWheelchair && val >= 48.0) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation: 'Reconfigure furnishings, remove floor mats, or reverse door swing outward to expand turning space.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation: isWheelchair
          ? 'Wheelchair profile requires >= 60.0 in turning circle (ADA 304.3.1). Reverse door swing outward, swap pedestal/roll-under sink, or reconfigure layout.'
          : 'Insufficient turning clearance (< 48.0 in). Reconfigure fixtures and swing door outward to eliminate backing hazards.'
      };
    }

    case 'RAMP_RUNNING_SLOPE': {
      if (val <= 4.76) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant ramp running slope (<= 4.76° / 1:12 or flatter, ADA 405.2).'
        };
      }
      if (val <= 5.71) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation:
            'Transitional slope (1:12 to 1:10). Extend ramp run length or add continuous bilateral handrails and slip-resistant treads.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation:
          'Critical tipping risk (> 5.71° / steeper than 1:10). Rebuild or replace with modular ADA 1:12 ramp with level landings.'
      };
    }

    case 'RAMP_CROSS_SLOPE': {
      if (val <= 1.19) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant ramp cross-slope (<= 1.19° / 1:48 or flatter, ADA 405.3).'
        };
      }
      if (val <= 1.74) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation: 'Marginal cross-slope (1:48 to 1:33). Shim modular ramp legs or re-level surface to reduce lateral drift.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation:
          'Lateral tip hazard (> 1.74° / steeper than 1:33). Re-grade or level ramp deck immediately before wheelchair use.'
      };
    }

    case 'THRESHOLD_HEIGHT': {
      if (val <= 0.25) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant vertical threshold transition (<= 0.25 in, ADA 303.2).'
        };
      }
      if (val <= 0.50) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation: 'Install a 1:2 beveled threshold transition strip (0.26–0.50 in, ADA 303.3).'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation:
          'Abrupt vertical trip hazard (> 0.50 in). Install a rubber or aluminum beveled threshold ramp rated for the measured rise.'
      };
    }

    case 'STAIR_RISER_VARIANCE': {
      if (val <= 0.375) {
        return {
          zone: 'GREEN',
          statusLabel: 'PASS',
          remediation: 'Compliant stair riser uniformity (<= 3/8 in variance, IRC R311.7.5.1).'
        };
      }
      if (val <= 0.50) {
        return {
          zone: 'YELLOW',
          statusLabel: 'MARGINAL',
          remediation:
            'Apply high-visibility non-slip nosing/edge tape on irregular steps and verify bilateral graspable handrails.'
        };
      }
      return {
        zone: 'RED',
        statusLabel: 'HAZARD',
        remediation:
          'Critical gait cadence disruption (> 0.50 in riser variance). Have a licensed carpenter shim/rebuild stair treads and install dual continuous handrails.'
      };
    }

    default:
      return { zone: 'GREEN', statusLabel: 'PASS', remediation: '' };
  }
}

/**
 * Evaluate Rec. 709 Dim-Zone Lighting reading.
 */
export function evaluateLightingReading(meanLuma, contrastDropPct) {
  const luma = Number(meanLuma);
  const drop = Number(contrastDropPct);

  if (luma < 35 || drop > 55) {
    return {
      zone: 'RED',
      statusLabel: 'HAZARD',
      remediation:
        'Dim-zone / black-hole transition detected (Mean Luma < 35 or Contrast Drop > 55%). Upgrade to high-CRI 3000K–4000K LED fixtures and add motion-activated night/hallway lighting.'
    };
  }
  if (luma >= 50 && drop < 40) {
    return {
      zone: 'GREEN',
      statusLabel: 'PASS',
      remediation: 'Adequate relative brightness and smooth visual transition across sampled zone.'
    };
  }
  return {
    zone: 'YELLOW',
    statusLabel: 'MARGINAL',
    remediation:
      'Moderate dimness or shadow contrast (Luma 35–49 or Contrast Drop 40%–55%). Add diffused supplemental lighting or nightlights along walking path.'
  };
}

/**
 * Evaluate Optional 10-Second Mechanical Acoustic & Vibration Screening (0% score impact).
 */
export function evaluateMechanicalPreview(rmsG, peakDbOverFloor) {
  const rms = Number(rmsG) || 0;
  const peak = Number(peakDbOverFloor) || 0;

  if (rms > 0.12 || peak > 25) {
    return {
      zone: 'RED',
      statusLabel: 'HAZARD',
      classification: 'High Vibration Anomaly',
      remediation:
        'Elevated mechanical vibration or strong 60/120 Hz acoustic peak detected. Schedule preventive HVAC/appliance technician inspection (non-diagnostic screening).'
    };
  }
  if (rms >= 0.05 || peak >= 15) {
    return {
      zone: 'YELLOW',
      statusLabel: 'MARGINAL',
      classification: 'Elevated Hum Detected',
      remediation:
        'Moderate motor hum or casing vibration detected. Check mounting pads, air filter airflow, and leveling feet during routine maintenance.'
    };
  }
  return {
    zone: 'GREEN',
    statusLabel: 'PASS',
    classification: 'Calm / Baseline Operation',
    remediation: 'Acoustic and casing vibration levels within normal baseline screening range.'
  };
}

export function zoneToPoints(zone) {
  if (zone === 'GREEN') return 1.0;
  if (zone === 'YELLOW') return 0.55;
  if (zone === 'RED') return 0.1;
  return null;
}

export function getScoreTier(score) {
  if (score >= 85) return { label: 'Safe / Accessible', zone: 'GREEN' };
  if (score >= 65) return { label: 'Action Recommended', zone: 'YELLOW' };
  return { label: 'High Fall/Safety Risk', zone: 'RED' };
}

/**
 * Compute full DwellSafe 0–100 Readiness Score, category breakdown, and Safety Gating status.
 * Excludes custom notes and mechanical preview appendix items (0% score weight).
 */
export function calculateAuditScore({ audit, rooms = [], measurements = [], lighting_readings = [] }) {
  const roomMap = new Map(rooms.map((r) => [r.room_id, r]));
  const hasStairsRoom = rooms.some((r) => r.room_type === 'STAIRS');
  const isMultistory = Boolean(audit?.is_multistory) || hasStairsRoom;

  const baseWeights = isMultistory
    ? { CLEARANCES: 0.35, SLOPES: 0.25, STAIRS: 0.20, LIGHTING: 0.20 }
    : { CLEARANCES: 0.45, SLOPES: 0.30, STAIRS: 0.00, LIGHTING: 0.25 };

  const buckets = {
    CLEARANCES: [],
    SLOPES: [],
    STAIRS: [],
    LIGHTING: []
  };

  const safetyGateReasons = [];

  for (const m of measurements) {
    if (m.is_custom_note || m.metric_key === 'MECHANICAL_PREVIEW') continue;
    const def = METRIC_DEFINITIONS[m.metric_key];
    if (!def) continue;
    const pts = zoneToPoints(m.confidence_zone);
    if (pts === null) continue;

    buckets[def.category].push(pts);

    // Safety Gating Rule: unmitigated RED in Stair Riser Variance, Ramp Running Slope, or Entry Door Width
    if (m.confidence_zone === 'RED') {
      const room = roomMap.get(m.room_id);
      if (m.metric_key === 'STAIR_RISER_VARIANCE') {
        safetyGateReasons.push(`Red Stair Riser Variance (${room?.custom_name || 'Stairways'})`);
      } else if (m.metric_key === 'RAMP_RUNNING_SLOPE') {
        safetyGateReasons.push(`Red Ramp Running Slope (${room?.custom_name || 'Exterior Entry'})`);
      } else if (m.metric_key === 'DOOR_CLEAR_WIDTH' && room?.room_type === 'ENTRY') {
        safetyGateReasons.push(`Red Entry Door Width (${room.custom_name})`);
      }
    }
  }

  for (const l of lighting_readings) {
    const pts = zoneToPoints(l.confidence_zone);
    if (pts !== null) {
      buckets.LIGHTING.push(pts);
    }
  }

  const categoryScores = {};
  let activeWeightSum = 0;
  let weightedAccumulator = 0;

  for (const cat of ['CLEARANCES', 'SLOPES', 'STAIRS', 'LIGHTING']) {
    const list = buckets[cat];
    const weight = baseWeights[cat];
    if (list.length > 0 && weight > 0) {
      const mean = list.reduce((acc, v) => acc + v, 0) / list.length;
      const pct = Math.round(mean * 100);
      categoryScores[cat] = {
        score: pct,
        weight: Math.round(weight * 100),
        count: list.length,
        measured: true
      };
      weightedAccumulator += mean * 100 * weight;
      activeWeightSum += weight;
    } else {
      categoryScores[cat] = {
        score: null,
        weight: Math.round(weight * 100),
        count: 0,
        measured: false
      };
    }
  }

  let rawOverall = activeWeightSum > 0 ? Math.round(weightedAccumulator / activeWeightSum) : 0;
  const safetyGateTriggered = safetyGateReasons.length > 0 && activeWeightSum > 0;
  const overallScore = safetyGateTriggered ? Math.min(rawOverall, 64) : rawOverall;
  const tier = activeWeightSum > 0 ? getScoreTier(overallScore) : { label: 'Not Yet Scored', zone: 'YELLOW' };

  return {
    overallScore,
    rawOverallScore: rawOverall,
    scoreTier: tier.label,
    scoreZone: tier.zone,
    isMultistory,
    hasMeasurements: activeWeightSum > 0,
    safetyGateTriggered,
    safetyGateReasons,
    categories: categoryScores
  };
}

/**
 * Helper to format slope degrees to ADA rise:run ratio & percent grade.
 */
export function degreesToSlopeMetrics(deg) {
  const absDeg = Math.abs(Number(deg) || 0);
  const rad = (absDeg * Math.PI) / 180;
  const tanVal = Math.tan(rad);
  const gradePct = tanVal * 100;
  const ratioStr = tanVal < 0.002 ? 'Flat (1:>500)' : `1:${(1 / tanVal).toFixed(1)}`;
  return {
    degrees: Number(absDeg.toFixed(2)),
    gradePct: Number(gradePct.toFixed(1)),
    ratioStr
  };
}
