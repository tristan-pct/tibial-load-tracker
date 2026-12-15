/* =====================================================================
   ENGINE — Moteur de charge mécanique & risque MTSS (périostite tibiale)
   Cadres scientifiques :
   1. Palmgren-Miner adapté aux tissus (Edwards 2018) — D = Σ N_i·σ_i^b, b=6.5
   2. Deltas absolus (Nielsen 2014 ; Damsted et al.) — PAS d'ACWR
   3. Charge-Capacité & remodelage osseux (Bertelsen 2017 ; Windt & Gabbett 2017)
   4. Dérive biomécanique intra-séance + Pain-Monitoring Model (Silbernagel)
   ===================================================================== */

export const DAY_MS = 86400000;
export const LS_PREFIX = "tibialLoadTracker_v1_";

export const isoWeek = (d) => {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  const week =
    1 + Math.round(((dt - firstThursday) / DAY_MS - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${dt.getUTCFullYear()}-S${String(week).padStart(2, "0")}`;
};

export const fmtDate = (s) =>
  new Date(s + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const hoursBetween = (a, b) =>
  (new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 3600000;

// ---------- 1. MODÈLE PALMGREN-MINER (Edwards 2018) ----------
export const B_EXP = 6.5; // exposant non-linéaire os cortical / tibia
export const REF_SPEED = 3.0; // m/s, vitesse de référence (endurance)
export const DEFAULT_SPM = 168; // cadence par défaut (pas/min) si absente
export const SIGMA_BASE = 1.0;

export const SURFACES = {
  soft: { label: "Sentier / piste (souple)", factor: 0.85 },
  road: { label: "Route / bitume", factor: 1.0 },
  hard: { label: "Sol gelé / neige dure", factor: 1.25 },
};

// σ par foulée = σ_base · f_vitesse · f_descente · f_surface
export function sigmaFromSegment(speed, grade, surfaceKey) {
  if (!(speed > 0)) return 0;
  const fSpeed = Math.exp(0.45 * (speed - REF_SPEED)); // croissance exponentielle
  let fDown = 1.0;
  if (grade < -3) fDown = 1 + 0.055 * (Math.abs(grade) - 3); // excentrique/impact au-delà de -3 %
  const fSurf = SURFACES[surfaceKey]?.factor ?? 1.0;
  return SIGMA_BASE * fSpeed * fDown * fSurf;
}

export function palmgrenMiner(segments) {
  let D = 0, strides = 0;
  for (const seg of segments) {
    const spm = seg.spm > 30 ? seg.spm : DEFAULT_SPM;
    const nStrides = (spm / 2) * (seg.seconds / 60);
    const sigma = sigmaFromSegment(seg.speed, seg.grade, seg.surface);
    D += nStrides * Math.pow(sigma, B_EXP);
    strides += nStrides;
  }
  return { rawDamage: D, idm: D / 1e5, strides };
}

export function segmentsFromStreams(streams, surface) {
  const n = streams?.time?.length ?? 0;
  if (n < 2) return null;
  const segs = [];
  const step = Math.max(1, Math.floor(n / 720));
  for (let i = 0; i < n; i += step) {
    const end = Math.min(i + step, n - 1);
    const seconds = (streams.time[end] - streams.time[i]) || step;
    const mid = Math.floor((i + end) / 2);
    const speed = streams.speed
      ? streams.speed[mid]
      : streams.distance
      ? (streams.distance[end] - streams.distance[i]) / Math.max(1, seconds)
      : 3;
    let grade = streams.grade ? streams.grade[mid] / (streams.gradeScale || 100) : 0;
    if (!streams.grade && streams.altitude && streams.distance) {
      const dz = streams.altitude[end] - streams.altitude[i];
      const dx = (streams.distance[end] - streams.distance[i]) || 1;
      grade = (dz / dx) * 100;
    }
    segs.push({ speed, grade, spm: streams.cadence ? streams.cadence[mid] : DEFAULT_SPM, seconds, surface });
  }
  return segs;
}

export function segmentsFromSummary(act, surface) {
  const speed = (act.distance || 0) / Math.max(1, act.duration || 3600);
  const elevDown = act.elevDown || 0, elevUp = act.elevUp || 0;
  const segs = [];
  if (elevDown > 100) {
    const downGrade = -Math.max(4, (elevDown / Math.max(1000, act.distance)) * 100);
    segs.push({ speed: speed * 1.03, grade: downGrade, spm: DEFAULT_SPM, seconds: 0.4 * (act.duration || 3600), surface });
    segs.push({ speed, grade: 0, spm: DEFAULT_SPM, seconds: 0.6 * (act.duration || 3600), surface });
  } else {
    const meanGrade = (elevDown + elevUp) > 50
      ? ((elevDown - elevUp) / Math.max(500, act.distance)) * 100 : 0;
    segs.push({ speed, grade: meanGrade, spm: DEFAULT_SPM, seconds: act.duration || 3600, surface });
  }
  return segs;
}

export function computeActivityIDM(act, surfaceKey) {
  const surface = act.surface || surfaceKey || "road";
  const segs = act.streams ? segmentsFromStreams(act.streams, surface) : segmentsFromSummary(act, surface);
  const pm = palmgrenMiner(segs || []);
  return {
    ...pm,
    perKm: act.distance > 100 ? pm.idm / (act.distance / 1000) : 0,
    highIntensity: act.streams?.speed
      ? act.streams.speed.some((s) => s > 4.1)
      : (act.distance / Math.max(1, act.duration)) > 3.6,
  };
}

export function isHighMechanicalStress(act, threshold) {
  const strongDown = (act.elevDown || 0) / Math.max(1, act.distance || 1) > 0.02;
  return act.idm >= threshold || act.highIntensity || strongDown;
}

// ---------- 2. DELTAS ABSOLUS (Nielsen 2014 / Damsted) ----------
export function weeklyAnalysis(activities) {
  const weeks = {};
  for (const a of activities) {
    const w = isoWeek(new Date(a.date + "T00:00:00"));
    if (!weeks[w]) weeks[w] = { week: w, km: 0, duration: 0, idm: 0, longestKm: 0, count: 0 };
    const wk = weeks[w];
    wk.km += (a.distance || 0) / 1000;
    wk.duration += (a.duration || 0) / 3600;
    wk.idm += a.idm || 0;
    wk.count += 1;
    if ((a.distance || 0) > wk.longestKm * 1000) wk.longestKm = (a.distance || 0) / 1000;
  }
  const list = Object.values(weeks).sort((a, b) => a.week.localeCompare(b.week));
  const alerts = [];
  const now30 = activities.filter((a) => new Date(a.date) >= new Date(Date.now() - 30 * DAY_MS));
  const maxLongest30 = Math.max(0, ...now30.map((a) => (a.distance || 0) / 1000));

  for (let i = 1; i < list.length; i++) {
    const cur = list[i], prev = list[i - 1];
    const dKm = prev.km > 0 ? ((cur.km - prev.km) / prev.km) * 100 : 0;
    const dIdm = prev.idm > 0 ? ((cur.idm - prev.idm) / prev.idm) * 100 : 0;
    const dLong = maxLongest30 > 0 ? ((cur.longestKm - maxLongest30) / maxLongest30) * 100 : 0;
    if (prev.km > 3 && dKm > 15) alerts.push({ week: cur.week, level: "warn", msg: `Volume ${dKm.toFixed(0)} % vs semaine précédente (> +15 %)` });
    if (prev.idm > 5 && dIdm > 20) alerts.push({ week: cur.week, level: "warn", msg: `Charge mécanique (IDM) ${dIdm.toFixed(0)} % vs semaine précédente (> +20 %)` });
    if (cur.longestKm > 10 && dLong > 15) alerts.push({ week: cur.week, level: "warn", msg: `Sortie longue ${cur.longestKm.toFixed(1)} km > +15 % vs record 30 j (${maxLongest30.toFixed(1)} km)` });
  }
  return { weeks: list, alerts };
}

// ---------- 3. CHARGE-CAPACITÉ / REMODELAGE (Bertelsen 2017 ; Windt & Gabbett) ----------
export function remodelingAnalysis(activities) {
  const withIdm = activities.filter((a) => a.idm > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (withIdm.length < 2) return { pairs: [], alerts: [] };
  const sortedIdm = withIdm.map((a) => a.idm).sort((x, y) => x - y);
  const p75 = sortedIdm[Math.floor(sortedIdm.length * 0.75)];
  const threshold = Math.max(p75, 3);
  const high = withIdm.filter((a) => isHighMechanicalStress(a, threshold));
  const pairs = [], alerts = [];
  for (let i = 1; i < high.length; i++) {
    const gap = hoursBetween(high[i - 1].date, high[i].date);
    if (gap < 48 && gap > 0.1) {
      alerts.push({ date: high[i].date, level: "danger", msg: `Deux sollicitations mécaniques fortes espacées de ${gap.toFixed(0)} h (< 48 h) : « ${high[i - 1].name} » → « ${high[i].name} ». Fenêtre de résorption ostéoclastique : risque de sur-sollicitation du tibia.` });
      pairs.push({ a: high[i - 1].name, b: high[i].name, gap, date: high[i].date });
    }
  }
  return { pairs, alerts, threshold, highCount: high.length };
}

// ---------- 4a. DÉRIVE BIOMÉCANIQUE INTRA-SÉANCE ----------
export function biomechDrift(streams) {
  if (!streams || !streams.time || streams.time.length < 60) return null;
  const n = streams.time.length;
  const third = (arr) => {
    if (!arr || arr.length !== n) return null;
    const mean = (x) => {
      const v = x.filter((q) => q != null && !isNaN(q));
      return v.length ? v.reduce((s, q) => s + q, 0) / v.length : null;
    };
    return { first: mean(arr.slice(0, Math.floor(n / 3))), last: mean(arr.slice(Math.floor((2 * n) / 3))) };
  };
  const res = {
    cadence: third(streams.cadence),
    gct: third(streams.gct),
    oscillation: third(streams.oscillation),
    power: third(streams.power),
    hr: third(streams.hr),
  };
  if (!res.cadence && !res.gct && !res.power) return null;
  const drift = {};
  const pct = (t) => (t && t.first > 0 ? ((t.last - t.first) / t.first) * 100 : null);
  drift.cadence = pct(res.cadence);
  drift.gct = pct(res.gct);
  drift.oscillation = pct(res.oscillation);
  drift.power = pct(res.power);
  if (res.power && res.hr && res.power.first > 0 && res.hr.first > 0) {
    const r1 = res.power.first / Math.max(1, res.hr.first);
    const r2 = res.power.last / Math.max(1, res.hr.last);
    drift.powerHrRatio = ((r2 - r1) / r1) * 100;
  }
  const flags = [];
  if (drift.cadence != null && drift.cadence < -2.5) flags.push("Chute de cadence > 2,5 % sur la séance");
  if (drift.gct != null && drift.gct > 3) flags.push("Allongement du temps de contact au sol (GCT) > 3 %");
  if (drift.oscillation != null && drift.oscillation > 5) flags.push("Augmentation de l'oscillation verticale > 5 %");
  if (drift.powerHrRatio != null && drift.powerHrRatio < -6) flags.push("Dérive Puissance/FC < -6 % : fatigue neuromusculaire, perte d'amorti actif");
  return { drift, flags };
}

// ---------- 4b. PAIN-MONITORING MODEL (Silbernagel) ----------
export function painTrafficLight(entries) {
  const sorted = [...(entries || [])].sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return null;
  const morning = sorted[sorted.length - 1];
  const p = morning.painMorning ?? morning.painPost ?? 0;
  const prev = sorted[sorted.length - 2];
  const increased = prev != null && (morning.painMorning ?? 0) > (prev.painMorning ?? prev.painPost ?? 0);
  if (p > 3 || increased) return { level: "red", value: p, msg: "FEU ROUGE — Douleur > 3/10 ou en hausse au réveil. Substitution : vélo / aquajogging / repos. Consultation si persistance." };
  if (p >= 3) return { level: "orange", value: p, msg: "FEU ORANGE — Interdiction des intensités et des descentes. Terrain souple exclusivement, volume réduit de 30 à 50 %." };
  return { level: "green", value: p, msg: "FEU VERT — Douleur ≤ 2/10 et stable à 24 h. Entraînement normal, surveiller la palpation et le test de saut." };
}

// ---------- API INTERVALS.ICU ----------
export async function intervalsFetch(path, apiKey) {
  const res = await fetch(`https://intervals.icu${path}`, {
    headers: { Authorization: "Basic " + btoa("API_KEY:" + apiKey), Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Intervals.icu ${res.status}`);
  return res.json();
}

// ---------- IMPORT CSV ----------
export function parseCSV(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim().length);
  if (lines.length < 2) return null;
  const sep = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/"/g, ""));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(sep).map((c) => c.trim().replace(/"/g, ""));
    const obj = {};
    headers.forEach((h, j) => (obj[h] = cells[j]));
    rows.push(obj);
  }
  return rows;
}

export function activitiesFromSummaryCSV(rows) {
  const num = (v) => (v == null || v === "" ? null : parseFloat(String(v).replace(",", ".")));
  const acts = [];
  for (const r of rows) {
    const dateKeys = ["date", "start date", "activity date", "start_date"];
    const dk = dateKeys.find((k) => r[k] != null && r[k] !== "");
    if (!dk) continue;
    const raw = r[dk].replace(/"/g, "").trim();
    let date = raw.match(/^\d{4}-\d{2}-\d{2}/) ? raw.slice(0, 10)
      : raw.match(/\d{2}\/\d{2}\/\d{4}/) ? raw.replace(/(\d{2})\/(\d{2})\/(\d{4}).*/, "$3-$2-$1")
      : null;
    if (!date) continue;
    const distRaw = num(r["distance"]);
    const dist = distRaw != null ? distRaw : null;
    const distance = dist != null ? (dist < 500 ? dist * 1000 : dist) : null;
    const durRaw = r["time"] ?? r["elapsed time"] ?? r["duration"];
    let duration = null;
    if (durRaw && /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(durRaw).trim()))
      duration = String(durRaw).trim().split(":").reduce((s, x) => s * 60 + (+x), 0);
    else {
      const d = num(durRaw);
      if (d != null) duration = d;
    }
    const elevUp = num(r["elevation gain"] ?? r["ascent"] ?? r["elev gain"]) ?? 0;
    acts.push({
      id: "csv-" + date + "-" + acts.length,
      name: (r["name"] || r["title"] || r["activity name"] || "Séance importée").trim(),
      date,
      duration: duration ?? 3600,
      distance: distance ?? (duration ? 3.2 * duration : 0),
      elevUp,
      elevDown: num(r["elevation loss"] ?? r["descent"] ?? r["elev loss"]) ?? Math.max(0, elevUp * 0.9),
      hr: num(r["avg heart rate"] ?? r["average heart rate"] ?? r["hr"]) ?? null,
      power: num(r["avg power"] ?? r["average power"]) ?? null,
      surface: "road",
      source: "csv",
    });
  }
  return acts;
}

export function streamActivityFromCSV(rows, name, surface) {
  if (!rows || rows.length < 30) return null;
  const pick = (...keys) => {
    for (const k of keys) {
      const found = Object.keys(rows[0]).find((h) => h === k || h.includes(k));
      if (found) return found;
    }
    return null;
  };
  const kc = pick("time", "seconds", "elapsed");
  const kd = pick("distance");
  const kspd = pick("speed");
  const kcad = pick("cadence");
  const kalt = pick("altitude", "elevation");
  const khr = pick("heart rate", "heartrate", "hr");
  const kpow = pick("power");
  const time = [], distance = [], speed = [], cadence = [], altitude = [], hr = [], power = [];
  const toNum = (v) => { const x = parseFloat(String(v).replace(",", ".")); return isFinite(x) ? x : null; };
  let lastD = 0;
  for (const r of rows) {
    const t = kc ? toNum(r[kc]) : null;
    time.push(t ?? (time.length ? time[time.length - 1] + 1 : 0));
    const d = kd ? toNum(r[kd]) : null;
    distance.push(d ?? lastD + 3);
    lastD = distance[distance.length - 1];
    const s = kspd ? toNum(r[kspd]) : null;
    speed.push(s ?? 0);
    const c = kcad ? toNum(r[kcad]) : null;
    cadence.push(c ?? 0);
    const a = kalt ? toNum(r[kalt]) : null;
    altitude.push(a ?? (altitude.length ? altitude[altitude.length - 1] : null));
    const h = khr ? toNum(r[khr]) : null;
    hr.push(h ?? null);
    const p = kpow ? toNum(r[kpow]) : null;
    power.push(p ?? null);
  }
  for (let i = 1; i < altitude.length; i++) if (altitude[i] == null) altitude[i] = altitude[i - 1];
  const duration = time[time.length - 1];
  const distanceTot = distance[distance.length - 1];
  let elevUp = 0, elevDown = 0;
  for (let i = 1; i < altitude.length; i++) {
    const dz = altitude[i] - altitude[i - 1];
    if (dz > 1) elevUp += dz; else if (dz < -1) elevDown -= dz;
  }
  if (duration < 120 || distanceTot < 200) return null;
  return {
    id: "csvstream-" + Date.now(),
    name, date: todayStr(), duration, distance: distanceTot,
    elevUp, elevDown, surface: surface || "road", source: "csv-streams",
    streams: { time, distance, speed, cadence, altitude, hr, power },
  };
}

// ---------- IMPORT FIT (parser binaire minimal, messages record = 20) ----------
export function parseFIT(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const readNum = (type, pos, le) => {
    switch (type) {
      case 0: case 1: case 10: return dv.getUint8(pos);
      case 131: return dv.getInt8(pos);
      case 2: return dv.getUint8(pos);
      case 132: return le ? dv.getUint16(pos, true) : dv.getUint16(pos, false);
      case 133: return le ? dv.getInt16(pos, true) : dv.getInt16(pos, false);
      case 134: case 136: return le ? dv.getUint32(pos, true) : dv.getUint32(pos, false);
      case 135: case 137: return le ? dv.getInt32(pos, true) : dv.getInt32(pos, false);
      case 140: return dv.getFloat32(pos, le);
      case 141: return dv.getFloat64(pos, le);
      default: return null;
    }
  };
  const defs = {};
  const streams = { time: [], distance: [], speed: [], cadence: [], altitude: [], hr: [], power: [], grade: [] };
  let pos = 0;
  const headerSize = dv.getUint8(pos);
  pos = headerSize >= 12 ? headerSize + 2 : headerSize;
  let ok = true;
  while (pos < arrayBuffer.byteLength - 2 && ok) {
    const hdr = dv.getUint8(pos); pos++;
    if (hdr & 0x40) {
      const local = hdr & 0x0f;
      const arch = dv.getUint8(pos); pos++;
      const le = arch === 0;
      const global = le ? dv.getUint16(pos, true) : dv.getUint16(pos, false); pos += 2;
      const nF = dv.getUint8(pos); pos++;
      const fields = [];
      for (let i = 0; i < nF; i++) {
        const num = dv.getUint8(pos), size = dv.getUint8(pos + 1), base = dv.getUint8(pos + 2) & 0x1f;
        pos += 3;
        fields.push({ num, size, base });
      }
      const nDev = dv.getUint8(pos); pos++;
      for (let i = 0; i < nDev; i++) pos += 3;
      defs[local] = { global, fields, le };
    } else {
      const local = hdr & 0x0f;
      const def = defs[local];
      if (!def) { ok = false; break; }
      const rec = {};
      for (const f of def.fields) {
        rec[f.num] = readNum(f.base, pos, def.le);
        pos += f.size;
      }
      if (def.global === 20) {
        if (rec[253] != null && !isNaN(rec[253])) streams.time.push(rec[253]);
        if (rec[5] != null) streams.distance.push(rec[5]);
        if (rec[6] != null) streams.speed.push(rec[6] / 1000);
        if (rec[4] != null) streams.cadence.push(rec[4]);
        if (rec[2] != null) streams.altitude.push(rec[2] / 5 - 500);
        if (rec[3] != null) streams.hr.push(rec[3]);
        if (rec[7] != null) streams.power.push(rec[7]);
        if (rec[9] != null) streams.grade.push(rec[9]);
      }
    }
  }
  if (streams.time.length < 30) return null;
  if (streams.speed.length === 0) delete streams.speed;
  if (streams.cadence.length === 0) delete streams.cadence;
  if (streams.grade.length) streams.gradeScale = 100;
  let dur = streams.time[streams.time.length - 1] - streams.time[0];
  if (!dur || dur < 60) dur = streams.time.length;
  const dist = streams.distance?.length ? streams.distance[streams.distance.length - 1] : dur * 3;
  let elevUp = 0, elevDown = 0;
  for (let i = 1; i < streams.altitude.length; i++) {
    const dz = streams.altitude[i] - streams.altitude[i - 1];
    if (dz > 1) elevUp += dz; else if (dz < -1) elevDown -= dz;
  }
  return {
    id: "fit-" + Date.now(), name: "Import FIT", date: todayStr(),
    duration: dur, distance: dist, elevUp, elevDown,
    surface: "road", source: "fit", streams,
  };
}

// ---------- SIMULATEUR TRANSFERT VÉLO (D = 0) ----------
export function bikeTransfer(runDurationMin, runIntensityPct) {
  const runTSS = (runDurationMin / 60) * Math.pow(runIntensityPct / 100, 2) * 100;
  const bikeIF = 0.75;
  const bikeMinutes = Math.round((runTSS / (100 * bikeIF * bikeIF)) * 60);
  return {
    runTSS: Math.round(runTSS),
    bikeMinutes,
    bikeIF,
    idmBike: 0,
    note: "Foulées N = 0 sur vélo → D (dommage mécanique tibial) = 0. Charge cardiovasculaire maintenue, remodeling osseux préservé.",
  };
}
