/**
 * DwellSafeDB — 100% Client-Side IndexedDB Storage Wrapper (Version 1)
 * Stores: audits, rooms, measurements, lighting_readings, hazard_photos, inspector_profile
 */

const DB_NAME = 'DwellSafeDB';
const DB_VERSION = 1;

let dbPromise = null;

export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('audits')) {
        const s = db.createObjectStore('audits', { keyPath: 'audit_id' });
        s.createIndex('by_date', 'created_at', { unique: false });
        s.createIndex('by_score', 'overall_score', { unique: false });
      }

      if (!db.objectStoreNames.contains('rooms')) {
        const s = db.createObjectStore('rooms', { keyPath: 'room_id' });
        s.createIndex('by_audit', 'audit_id', { unique: false });
        s.createIndex('by_type', 'room_type', { unique: false });
      }

      if (!db.objectStoreNames.contains('measurements')) {
        const s = db.createObjectStore('measurements', { keyPath: 'measurement_id' });
        s.createIndex('by_audit', 'audit_id', { unique: false });
        s.createIndex('by_room', 'room_id', { unique: false });
        s.createIndex('by_zone', 'confidence_zone', { unique: false });
      }

      if (!db.objectStoreNames.contains('lighting_readings')) {
        const s = db.createObjectStore('lighting_readings', { keyPath: 'reading_id' });
        s.createIndex('by_audit', 'audit_id', { unique: false });
        s.createIndex('by_room', 'room_id', { unique: false });
      }

      if (!db.objectStoreNames.contains('hazard_photos')) {
        const s = db.createObjectStore('hazard_photos', { keyPath: 'photo_id' });
        s.createIndex('by_audit', 'audit_id', { unique: false });
        s.createIndex('by_room', 'room_id', { unique: false });
      }

      if (!db.objectStoreNames.contains('inspector_profile')) {
        db.createObjectStore('inspector_profile', { keyPath: 'profile_id' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function runTx(storeNames, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let result;
        try {
          result = fn(tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      })
  );
}

function getAllFromIndex(storeName, indexName, key) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = indexName ? store.index(indexName).getAll(key) : store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      })
  );
}

/* ---- Storage Persistence (Mitigates iOS 7-Day Eviction) ---- */

export async function requestPersistentStorage() {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      const persisted = await navigator.storage.persist();
      return persisted;
    } catch (_err) {
      return false;
    }
  }
  return false;
}

/* ---- Audits CRUD ---- */

export async function saveAudit(audit) {
  await runTx('audits', 'readwrite', (tx) => tx.objectStore('audits').put(audit));
  return audit;
}

export async function getAudit(auditId) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db.transaction('audits', 'readonly').objectStore('audits').get(auditId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      })
  );
}

export async function listAudits() {
  const all = await getAllFromIndex('audits', null, null);
  return all.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

export async function deleteAuditCascade(auditId) {
  const [rooms, measurements, lighting, photos] = await Promise.all([
    getRoomsByAudit(auditId),
    getMeasurementsByAudit(auditId),
    getLightingByAudit(auditId),
    getPhotosByAudit(auditId)
  ]);

  await runTx(
    ['audits', 'rooms', 'measurements', 'lighting_readings', 'hazard_photos'],
    'readwrite',
    (tx) => {
      tx.objectStore('audits').delete(auditId);
      rooms.forEach((r) => tx.objectStore('rooms').delete(r.room_id));
      measurements.forEach((m) => tx.objectStore('measurements').delete(m.measurement_id));
      lighting.forEach((l) => tx.objectStore('lighting_readings').delete(l.reading_id));
      photos.forEach((p) => tx.objectStore('hazard_photos').delete(p.photo_id));
    }
  );
}

/* ---- Rooms CRUD ---- */

export async function saveRoom(room) {
  await runTx('rooms', 'readwrite', (tx) => tx.objectStore('rooms').put(room));
  return room;
}

export async function saveRoomsBulk(rooms) {
  await runTx('rooms', 'readwrite', (tx) => {
    const store = tx.objectStore('rooms');
    rooms.forEach((r) => store.put(r));
  });
  return rooms;
}

export async function getRoomsByAudit(auditId) {
  const rooms = await getAllFromIndex('rooms', 'by_audit', auditId);
  return rooms.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
}

/* ---- Measurements CRUD ---- */

export async function saveMeasurement(measurement) {
  await runTx('measurements', 'readwrite', (tx) => tx.objectStore('measurements').put(measurement));
  return measurement;
}

export async function deleteMeasurement(measurementId) {
  await runTx('measurements', 'readwrite', (tx) =>
    tx.objectStore('measurements').delete(measurementId)
  );
}

export async function getMeasurementsByAudit(auditId) {
  return getAllFromIndex('measurements', 'by_audit', auditId);
}

export async function getMeasurementsByRoom(roomId) {
  return getAllFromIndex('measurements', 'by_room', roomId);
}

/* ---- Lighting Readings CRUD ---- */

export async function saveLightingReading(reading) {
  await runTx('lighting_readings', 'readwrite', (tx) =>
    tx.objectStore('lighting_readings').put(reading)
  );
  return reading;
}

export async function getLightingByAudit(auditId) {
  return getAllFromIndex('lighting_readings', 'by_audit', auditId);
}

export async function getLightingByRoom(roomId) {
  return getAllFromIndex('lighting_readings', 'by_room', roomId);
}

export async function deleteLightingReading(readingId) {
  await runTx('lighting_readings', 'readwrite', (tx) =>
    tx.objectStore('lighting_readings').delete(readingId)
  );
}

/* ---- Hazard Photos CRUD + JPEG Compression (Max 1280px, 0.72 Quality) ---- */

export function compressImageFile(file, maxDim = 1280, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Failed to decode image'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('JPEG compression failed'));
              return;
            }
            resolve({ blob, mime_type: 'image/jpeg', width, height });
          },
          'image/jpeg',
          quality
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (!blob) {
      resolve('');
      return;
    }
    if (typeof blob === 'string') {
      resolve(blob);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl).split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(parts[1] || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function savePhoto(photo) {
  await runTx('hazard_photos', 'readwrite', (tx) => tx.objectStore('hazard_photos').put(photo));
  return photo;
}

export async function getPhotosByAudit(auditId) {
  return getAllFromIndex('hazard_photos', 'by_audit', auditId);
}

export async function getPhotosByRoom(roomId) {
  return getAllFromIndex('hazard_photos', 'by_room', roomId);
}

export async function deletePhoto(photoId) {
  await runTx('hazard_photos', 'readwrite', (tx) => tx.objectStore('hazard_photos').delete(photoId));
}

/* ---- Inspector Profile ---- */

export const DEFAULT_INSPECTOR_PROFILE = {
  profile_id: 'DEFAULT',
  inspector_name: '',
  organization_name: 'Harrison Arbitrage LLC — DwellSafe',
  certifications: 'Aging-in-Place & Accessibility Screening Specialist',
  phone: '',
  email: '',
  custom_logo_base64: ''
};

export async function getInspectorProfile() {
  const stored = await openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const req = db
          .transaction('inspector_profile', 'readonly')
          .objectStore('inspector_profile')
          .get('DEFAULT');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      })
  );
  return { ...DEFAULT_INSPECTOR_PROFILE, ...(stored || {}) };
}

export async function saveInspectorProfile(profile) {
  const record = { ...DEFAULT_INSPECTOR_PROFILE, ...profile, profile_id: 'DEFAULT' };
  await runTx('inspector_profile', 'readwrite', (tx) =>
    tx.objectStore('inspector_profile').put(record)
  );
  return record;
}

/* ---- Full Audit Bundle Fetch ---- */

export async function getFullAuditBundle(auditId) {
  const [audit, rooms, measurements, lighting_readings, hazard_photos, inspector_profile] =
    await Promise.all([
      getAudit(auditId),
      getRoomsByAudit(auditId),
      getMeasurementsByAudit(auditId),
      getLightingByAudit(auditId),
      getPhotosByAudit(auditId),
      getInspectorProfile()
    ]);

  return {
    audit,
    rooms,
    measurements,
    lighting_readings,
    hazard_photos,
    inspector_profile
  };
}

/* ---- Local Database JSON Backup & Restore ---- */

export async function exportDatabaseJSON() {
  const [audits, rooms, measurements, lighting_readings, photos, inspector_profile] =
    await Promise.all([
      getAllFromIndex('audits', null, null),
      getAllFromIndex('rooms', null, null),
      getAllFromIndex('measurements', null, null),
      getAllFromIndex('lighting_readings', null, null),
      getAllFromIndex('hazard_photos', null, null),
      getAllFromIndex('inspector_profile', null, null)
    ]);

  const serializedPhotos = await Promise.all(
    photos.map(async (p) => ({
      ...p,
      blob_data: await blobToDataUrl(p.blob_data)
    }))
  );

  return {
    schema: 'DwellSafeDB',
    version: DB_VERSION,
    exported_at: new Date().toISOString(),
    data: {
      audits,
      rooms,
      measurements,
      lighting_readings,
      hazard_photos: serializedPhotos,
      inspector_profile
    }
  };
}

export async function importDatabaseJSON(payload) {
  if (!payload || payload.schema !== 'DwellSafeDB' || !payload.data) {
    throw new Error('Invalid DwellSafe backup JSON format.');
  }
  const { audits = [], rooms = [], measurements = [], lighting_readings = [], hazard_photos = [], inspector_profile = [] } =
    payload.data;

  const restoredPhotos = hazard_photos.map((p) => ({
    ...p,
    blob_data: typeof p.blob_data === 'string' && p.blob_data.startsWith('data:')
      ? dataUrlToBlob(p.blob_data)
      : p.blob_data
  }));

  await runTx(
    ['audits', 'rooms', 'measurements', 'lighting_readings', 'hazard_photos', 'inspector_profile'],
    'readwrite',
    (tx) => {
      audits.forEach((item) => tx.objectStore('audits').put(item));
      rooms.forEach((item) => tx.objectStore('rooms').put(item));
      measurements.forEach((item) => tx.objectStore('measurements').put(item));
      lighting_readings.forEach((item) => tx.objectStore('lighting_readings').put(item));
      restoredPhotos.forEach((item) => tx.objectStore('hazard_photos').put(item));
      inspector_profile.forEach((item) => tx.objectStore('inspector_profile').put(item));
    }
  );

  return {
    audits: audits.length,
    rooms: rooms.length,
    measurements: measurements.length,
    lighting_readings: lighting_readings.length,
    hazard_photos: restoredPhotos.length
  };
}
