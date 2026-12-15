import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid, ReferenceLine, Legend, ComposedChart,
} from "recharts";
import {
  C, Panel, Stat, BadgeLevel, AlertRow, chartTooltip,
} from "./ui.jsx";
import {
  LS_PREFIX, DAY_MS, SURFACES, fmtDate, todayStr,
  computeActivityIDM, weeklyAnalysis, remodelingAnalysis, biomechDrift,
  painTrafficLight, intervalsFetch, parseCSV, activitiesFromSummaryCSV,
  streamActivityFromCSV, parseFIT, bikeTransfer,
} from "./engine.js";

const TABS = [
  ["dash", "📊 Dashboard"],
  ["acts", "🏃 Activités"],
  ["data", "🔌 Données (API / Import)"],
  ["bike", "🚴 Transfert vélo"],
  ["clinic", "🩺 Suivi clinique"],
  ["science", "📚 Modèle"],
];

export default function App() {
  const [tab, setTab] = useState("dash");
  const [config, setConfig] = useState({ athleteId: "", apiKey: "", surface: "road" });
  const [activities, setActivities] = useState([]);
  const [wellness, setWellness] = useState([]);
  const [painEntries, setPainEntries] = useState([]);
  const [apiStatus, setApiStatus] = useState("idle");
  const [apiError, setApiError] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [selectedAct, setSelectedAct] = useState(null);
  const [bikeRun, setBikeRun] = useState({ duration: 60, intensity: 75 });
  const [painForm, setPainForm] = useState({ date: todayStr(), painPost: 0, painMorning: 0, note: "" });
  const [surfaceOverride, setSurfaceOverride] = useState({});
  const fileRef = useRef(null);

  // --- Persistance localStorage (aucune donnée ne quitte le navigateur) ---
  useEffect(() => {
    try {
      const cfg = JSON.parse(localStorage.getItem(LS_PREFIX + "config") || "{}");
      if (cfg) setConfig((c) => ({ ...c, ...cfg }));
      setActivities(JSON.parse(localStorage.getItem(LS_PREFIX + "activities") || "[]"));
      setWellness(JSON.parse(localStorage.getItem(LS_PREFIX + "wellness") || "[]"));
      setPainEntries(JSON.parse(localStorage.getItem(LS_PREFIX + "pain") || "[]"));
      setSurfaceOverride(JSON.parse(localStorage.getItem(LS_PREFIX + "surface") || "{}"));
    } catch (e) {}
  }, []);
  useEffect(() => { localStorage.setItem(LS_PREFIX + "config", JSON.stringify(config)); }, [config]);
  useEffect(() => { localStorage.setItem(LS_PREFIX + "activities", JSON.stringify(activities.slice(0, 400))); }, [activities]);
  useEffect(() => { localStorage.setItem(LS_PREFIX + "wellness", JSON.stringify(wellness.slice(0, 400))); }, [wellness]);
  useEffect(() => { localStorage.setItem(LS_PREFIX + "pain", JSON.stringify(painEntries)); }, [painEntries]);
  useEffect(() => { localStorage.setItem(LS_PREFIX + "surface", JSON.stringify(surfaceOverride)); }, [surfaceOverride]);

  // --- Calcul IDM par activité ---
  const enriched = useMemo(() => {
    return activities.map((a) => {
      const surf = surfaceOverride[a.id] || a.surface || config.surface;
      const { idm, strides, perKm, highIntensity } = computeActivityIDM(a, surf);
      return { ...a, surface: surf, idm, strides: Math.round(strides), idmPerKm: perKm, highIntensity };
    }).sort((x, y) => x.date.localeCompare(y.date));
  }, [activities, surfaceOverride, config.surface]);

  const loadStreams = useCallback(async (act) => {
    if (act.streams) { setSelectedAct({ ...act }); return; }
    if (!act.icuId || !config.apiKey) { setSelectedAct({ ...act }); return; }
    try {
      const s = await intervalsFetch(`/api/v1/activity/${act.icuId}/streams.json`, config.apiKey);
      const keys = { cadence: "cadence", speed: "speed", velocity: "speed", heart_rate: "hr", heartrate: "hr", power: "power", watts: "power", distance: "distance", altitude: "altitude", grade: "grade", time: "time", elapsed: "time", ground_contact_time: "gct", vertical_oscillation: "oscillation" };
      const norm = {};
      for (const k of Object.keys(keys)) if (Array.isArray(s[k])) (norm[keys[k]] ||= s[k]);
      const withStreams = { ...act, streams: Object.keys(norm).length ? norm : null };
      setActivities((prev) => prev.map((p) => (p.id === act.id ? withStreams : p)));
      setSelectedAct(withStreams);
    } catch (e) {
      setSelectedAct({ ...act, streamError: "Streams indisponibles : " + e.message });
    }
  }, [config.apiKey]);

  const { weeks, alerts: weeklyAlerts } = useMemo(() => weeklyAnalysis(enriched), [enriched]);
  const remodeling = useMemo(() => remodelingAnalysis(enriched), [enriched]);
  const light = useMemo(() => painTrafficLight(painEntries), [painEntries]);
  const drift = useMemo(() => (selectedAct ? biomechDrift(selectedAct.streams) : null), [selectedAct]);

  const syncIntervals = useCallback(async () => {
    if (!config.apiKey || !config.athleteId) return;
    setApiStatus("loading"); setApiError("");
    try {
      const acts = await intervalsFetch(`/api/v1/athlete/${config.athleteId}/activities`, config.apiKey);
      const list = (Array.isArray(acts) ? acts : acts.activities || []).map((a) => ({
        id: "icu-" + a.id, icuId: a.id,
        name: a.name || "Séance",
        date: (a.start_time || a.start_date || "").slice(0, 10),
        duration: a.moving_time || a.elapsed_time || a.duration || 3600,
        distance: a.distance || a.total_distance || 0,
        elevUp: a.elevation_gain || 0,
        elevDown: a.elevation_loss || (a.elevation_gain || 0) * 0.9,
        hr: a.average_heartrate || null,
        power: a.average_watts || null,
        surface: "road", source: "intervals",
      })).filter((a) => a.date);
      setActivities((prev) => {
        const manual = prev.filter((p) => p.source !== "intervals");
        return [...list, ...manual].sort((x, y) => x.date.localeCompare(y.date));
      });
      try {
        const w = await intervalsFetch(`/api/v1/athlete/${config.athleteId}/wellness`, config.apiKey);
        const wl = (Array.isArray(w) ? w : [w]).map((x) => ({
          date: (x.date || x.day || "").slice(0, 10),
          hrv: x.hrv || x.rmssd || null,
          restingHR: x.resting_heart_rate || x.restHR || null,
          sleep: x.sleep_hours || x.sleepHours || null,
          fatigue: x.fatigue ?? null,
          soreness: x.soreness ?? null,
        })).filter((x) => x.date);
        setWellness(wl.sort((a, b) => a.date.localeCompare(b.date)));
      } catch (e) {}
      setApiStatus("ok");
    } catch (e) {
      setApiStatus("error");
      setApiError(
        String(e.message).includes("Failed to fetch")
          ? "Requête bloquée (CORS ou réseau). Les identifiants restent en local ; utilisez l'import manuel CSV/FIT en secours."
          : e.message
      );
    }
  }, [config]);

  const handleFiles = useCallback(async (files) => {
    setImportMsg("Traitement…");
    let added = 0, streamsAdded = 0;
    for (const f of files) {
      try {
        if (f.name.toLowerCase().endsWith(".fit")) {
          const buf = await f.arrayBuffer();
          const act = parseFIT(buf);
          if (act) { act.name = f.name.replace(/\.fit$/i, ""); act.streams && streamsAdded++; setActivities((p) => [...p, act]); added++; }
        } else if (f.name.toLowerCase().endsWith(".csv")) {
          const rows = parseCSV(await f.text());
          if (!rows) continue;
          const streamAct = streamActivityFromCSV(rows, f.name.replace(/\.csv$/i, ""), config.surface);
          if (streamAct) { setActivities((p) => [...p, streamAct]); streamsAdded++; }
          else {
            const acts = activitiesFromSummaryCSV(rows);
            setActivities((p) => [...p, ...acts]); added += acts.length;
          }
        }
      } catch (e) { setImportMsg("Erreur sur " + f.name + " : " + e.message); return; }
    }
    setImportMsg(`${added} activité(s) et ${streamsAdded} flux détaillé(s) importés depuis ${files.length} fichier(s).`);
  }, [config.surface]);

  const onDrop = (e) => { e.preventDefault(); setDragOver(false); handleFiles(Array.from(e.dataTransfer.files)); };

  const dailyIdm = useMemo(() => {
    const map = {};
    for (const a of enriched) map[a.date] = (map[a.date] || 0) + a.idm;
    return Object.entries(map).sort((a, b) => a[0].localeCompare(b[0])).map(([date, idm]) => ({ date, idm: +idm.toFixed(1) }));
  }, [enriched]);

  const weekChartData = useMemo(() => weeks.map((w) => ({ ...w, km: +w.km.toFixed(1), idm: +w.idm.toFixed(0) })), [weeks]);

  const painChart = useMemo(() => {
    const map = {};
    for (const e of painEntries) map[e.date] = { date: e.date, pain: Math.max(e.painPost ?? 0, e.painMorning ?? 0) };
    return Object.values(map).sort((a, b) => a.date.localeCompare(b.date));
  }, [painEntries]);

  const wellnessChart = useMemo(() => wellness.slice(-90).map((w) => ({ ...w })), [wellness]);

  const last7 = enriched.filter((a) => new Date(a.date) >= new Date(Date.now() - 7 * DAY_MS));
  const last30 = enriched.filter((a) => new Date(a.date) >= new Date(Date.now() - 30 * DAY_MS));
  const km30 = last30.reduce((s, a) => s + (a.distance || 0) / 1000, 0);
  const idm30 = last30.reduce((s, a) => s + a.idm, 0);
  const bikePlan = bikeTransfer(bikeRun.duration, bikeRun.intensity);

  const addPain = () => {
    if (painForm.date) {
      setPainEntries((p) => [...p.filter((e) => e.date !== painForm.date), { ...painForm }]);
      setPainForm({ date: todayStr(), painPost: 0, painMorning: 0, note: "" });
    }
  };

  const inputStyle = { background: C.card2, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 10px", color: C.text, fontSize: 13, width: "100%" };
  const btnStyle = { background: C.blue, color: "#0b1020", fontWeight: 700, border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, cursor: "pointer" };

  const alertItems = [
    ...(light?.level === "red" ? [{ level: "danger", msg: light.msg }] : []),
    ...(light?.level === "orange" ? [{ level: "warn", msg: light.msg }] : []),
    ...weeklyAlerts.map((a) => ({ level: "warn", msg: `[${a.week}] ${a.msg}` })),
    ...remodeling.alerts.map((a) => ({ level: "danger", msg: `[${a.date}] ${a.msg}` })),
    ...(!light && !weeklyAlerts.length && !remodeling.alerts.length
      ? [{ level: "info", msg: "Aucune donnée clinique : saisissez votre douleur tibiale dans l'onglet Suivi clinique." }] : []),
  ];

  return (
    <div className="app-root">
      {/* ===== HEADER ===== */}
      <div className="header">
        <div>
          <h1>🦵 Tibial Load Tracker</h1>
          <div className="subtitle">
            Charge mécanique (Palmgren-Miner, b = 6.5) · Deltas absolus (anti-ACWR) · Remodelage osseux 48 h · Pain-Monitoring Model
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {light && <BadgeLevel level={light.level} />}
          <span style={{ fontSize: 11, color: apiStatus === "ok" ? C.green : apiStatus === "error" ? C.red : C.muted }}>
            {apiStatus === "ok" ? "● Intervals.icu synchronisé" : apiStatus === "loading" ? "● Synchro…" : apiStatus === "error" ? "● API indisponible" : "● Local"}
          </span>
        </div>
      </div>

      {/* ===== TABS ===== */}
      <div className="tabsbar">
        {TABS.map(([k, l]) => (
          <button key={k} className={"tabbtn" + (tab === k ? " active" : "")} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {/* ==================== DASHBOARD ==================== */}
      {tab === "dash" && (
        <div>
          <div className="stats-grid">
            <Stat label="Volume 7 j" value={last7.reduce((s, a) => s + (a.distance || 0) / 1000, 0).toFixed(1)} unit="km" color={C.blue} />
            <Stat label="Volume 30 j" value={km30.toFixed(0)} unit="km" sub={`${(km30 / 4.3).toFixed(1)} km/sem`} />
            <Stat label="IDM 30 j" value={idm30.toFixed(0)} unit="IDM" color={C.purple} sub="Dommage mécanique cumulé" />
            <Stat label="Séances" value={activities.length} unit="" sub={`${last30.length} sur 30 j`} />
            <Stat label="Douleur" value={light ? light.value + "/10" : "—"} unit="" color={light ? (light.level === "green" ? C.green : light.level === "orange" ? C.orange : C.red) : C.muted} />
          </div>

          <Panel title="⚠️ Alertes de charge (deltas absolus & remodelage osseux)"
            subtitle="Ni ACWR ni ratios : variations absolues (Nielsen 2014 ; Damsted) et fenêtre de 48 h (Bertelsen 2017)">
            {alertItems.length === 0
              ? <div style={{ color: C.muted, fontSize: 13 }}>Aucune alerte. Charge bien progressée. ✔</div>
              : alertItems.map((a, i) => <AlertRow key={i} level={a.level}>{a.msg}</AlertRow>)}
          </Panel>

          <div className="grid2">
            <Panel title="IDM cumulé (40 derniers jours actifs)" subtitle="D = Σ N·σ^6.5 — dommage mécanique par jour">
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={dailyIdm.slice(-40)}>
                  <defs><linearGradient id="gIdm" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={C.purple} stopOpacity={0.7} /><stop offset="100%" stopColor={C.purple} stopOpacity={0.05} />
                  </linearGradient></defs>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={fmtDate} stroke={C.muted} fontSize={11} />
                  <YAxis stroke={C.muted} fontSize={11} />
                  <Tooltip {...chartTooltip} />
                  <Area type="monotone" dataKey="idm" stroke={C.purple} fill="url(#gIdm)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </Panel>

            <Panel title="Volume hebdo vs IDM hebdo" subtitle="Comparaison km vs charge mécanique réelle">
              <ResponsiveContainer width="100%" height={200}>
                <ComposedChart data={weekChartData.slice(-12)}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="week" stroke={C.muted} fontSize={10} />
                  <YAxis yAxisId="l" stroke={C.muted} fontSize={11} />
                  <YAxis yAxisId="r" orientation="right" stroke={C.muted} fontSize={11} />
                  <Tooltip {...chartTooltip} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="l" dataKey="km" name="km" fill={C.blue} radius={[4, 4, 0, 0]} />
                  <Line yAxisId="r" type="monotone" dataKey="idm" name="IDM" stroke={C.purple} strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </Panel>

            <Panel title="Douleur tibiale (échelle 0-10)" subtitle="Palpation + saut unipodal — Silbernagel">
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={painChart}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={fmtDate} stroke={C.muted} fontSize={11} />
                  <YAxis domain={[0, 10]} stroke={C.muted} fontSize={11} />
                  <Tooltip {...chartTooltip} />
                  <ReferenceLine y={3} stroke={C.orange} strokeDasharray="4 4" label={{ value: "Seuil 3/10", fill: C.orange, fontSize: 10 }} />
                  <Line type="monotone" dataKey="pain" stroke={C.green} strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </Panel>

            <Panel title="Récupération (wellness Intervals.icu)" subtitle="HRV, FC repos, sommeil">
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={wellnessChart}>
                  <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={fmtDate} stroke={C.muted} fontSize={11} />
                  <YAxis stroke={C.muted} fontSize={11} />
                  <Tooltip {...chartTooltip} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {wellnessChart.length === 0 && <text x="50%" y="45%" textAnchor="middle" fill={C.muted} fontSize={12}>Pas de données wellness</text>}
                  <Line type="monotone" dataKey="hrv" name="HRV" stroke={C.green} dot={false} />
                  <Line type="monotone" dataKey="restingHR" name="FC repos" stroke={C.red} dot={false} />
                  <Line type="monotone" dataKey="sleep" name="Sommeil (h)" stroke={C.blue} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </Panel>
          </div>
        </div>
      )}

      {/* ==================== ACTIVITÉS ==================== */}
      {tab === "acts" && (
        <Panel title="Activités & IDM par séance" subtitle="Surface modifiable par séance (impact direct sur σ) — cliquez pour charger les streams (dérive biomécanique)">
          <div style={{ overflowX: "auto" }}>
            <table className="act-table">
              <thead>
                <tr>
                  {["Date", "Séance", "km", "Durée", "D+ / D−", "Surface", "IDM", "IDM/km", "Foulées", ""].map((h) => <th key={h}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {[...enriched].reverse().slice(0, 80).map((a) => (
                  <React.Fragment key={a.id}>
                    <tr onClick={() => {
                      if (selectedAct?.id === a.id) setSelectedAct(null);
                      else { setSelectedAct(a); loadStreams(a); }
                    }}>
                      <td>{a.date}</td>
                      <td style={{ fontWeight: 600 }}>{a.name.slice(0, 28)}</td>
                      <td>{((a.distance || 0) / 1000).toFixed(1)}</td>
                      <td>{Math.round((a.duration || 0) / 60)}′</td>
                      <td style={{ color: C.muted }}>{Math.round(a.elevUp || 0)} / <span style={{ color: (a.elevDown || 0) > 300 ? C.orange : C.muted }}>{Math.round(a.elevDown || 0)}</span></td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <select value={a.surface} onChange={(e) => setSurfaceOverride((s) => ({ ...s, [a.id]: e.target.value }))}
                          style={{ ...inputStyle, width: "auto", padding: "4px 6px", fontSize: 11 }}>
                          {Object.entries(SURFACES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                        </select>
                      </td>
                      <td style={{ fontWeight: 700, color: a.idm > 100 ? C.red : a.idm > 50 ? C.orange : C.green }}>{a.idm.toFixed(1)}</td>
                      <td>{a.idmPerKm ? a.idmPerKm.toFixed(2) : "—"}</td>
                      <td style={{ color: C.muted }}>{a.strides || "—"}</td>
                      <td>{a.highIntensity && <BadgeLevel level="warn" />}</td>
                    </tr>
                    {selectedAct?.id === a.id && (
                      <tr><td colSpan={10} className="act-detail">
                        <div style={{ fontWeight: 700, marginBottom: 6 }}>🔬 Analyse « {a.name} »</div>
                        {selectedAct.streamError && <div style={{ color: C.orange, fontSize: 12 }}>{selectedAct.streamError}</div>}
                        {!selectedAct.streams && !selectedAct.streamError && <div style={{ color: C.muted, fontSize: 12 }}>Pas de streams seconde par seconde : IDM calculé sur les moyennes (estimation).</div>}
                        {drift ? (
                          <div>
                            <div style={{ fontSize: 12, color: C.muted, margin: "6px 0" }}>Dérive biomécanique 1er tiers → dernier tiers :</div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                              {Object.entries(drift.drift).map(([k, v]) => v != null && (
                                <span key={k} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "5px 10px", fontSize: 12 }}>
                                  {({ cadence: "Cadence", gct: "GCT", oscillation: "Oscillation", power: "Puissance", powerHrRatio: "P/FC" })[k]} :{" "}
                                  <b style={{ color: v < 0 && k === "cadence" ? C.orange : v > 0 && (k === "gct" || k === "oscillation") ? C.orange : C.green }}>{v >= 0 ? "+" : ""}{v.toFixed(1)} %</b>
                                </span>
                              ))}
                            </div>
                            {drift.flags.map((f, i) => <AlertRow key={i} level="warn">{f}</AlertRow>)}
                            {drift.flags.length === 0 && <div style={{ color: C.green, fontSize: 12, marginTop: 6 }}>Aucune dérive biomécanique significative. ✔</div>}
                          </div>
                        ) : selectedAct.streams && <div style={{ color: C.muted, fontSize: 12 }}>Streams présents mais pas de cadence/GCT/puissance exploitables.</div>}
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>
                          Modèle : σ = f(v)·f(pente &lt; −3 %)·f(surface) ; D = Σ N·σ^6.5 (b = 6.5, os cortical — Edwards 2018). IDM = D normalisé.
                        </div>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
                {enriched.length === 0 && <tr><td colSpan={10} style={{ padding: 20, color: C.muted, textAlign: "center" }}>Aucune activité. Connectez Intervals.icu ou importez un CSV/FIT dans l'onglet Données.</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* ==================== DONNÉES ==================== */}
      {tab === "data" && (
        <div className="grid2">
          <Panel title="🔑 Connexion Intervals.icu" subtitle="Athlete ID + API Key (Basic auth API_KEY:) — stockés uniquement en localStorage">
            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <div className="fieldlabel">Athlete ID</div>
                <input style={inputStyle} value={config.athleteId} onChange={(e) => setConfig((c) => ({ ...c, athleteId: e.target.value }))} placeholder="ex. 12345" />
              </div>
              <div>
                <div className="fieldlabel">API Key (Settings → API key)</div>
                <input style={inputStyle} type="password" value={config.apiKey} onChange={(e) => setConfig((c) => ({ ...c, apiKey: e.target.value }))} placeholder="_secret_" />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button style={btnStyle} onClick={syncIntervals}>Synchroniser</button>
                <button style={{ ...btnStyle, background: C.card2, color: C.text }} onClick={() => setActivities([])}>Vider les activités API</button>
              </div>
              {apiError && <div style={{ color: C.orange, fontSize: 12 }}>{apiError}</div>}
              <div style={{ fontSize: 11, color: C.muted }}>
                Endpoints : /api/v1/athlete/{"{id}"}/activities · /api/v1/activity/{"{id}"}/streams.json · /api/v1/athlete/{"{id}"}/wellness
              </div>
              <div style={{ fontSize: 11, color: C.muted }}>
                Si l'API est bloquée par CORS depuis le navigateur, lancez un proxy local (ex. <code>npx local-cors-proxy --proxyUrl https://intervals.icu</code>) et remplacez le domaine dans <code>src/engine.js</code> (intervalsFetch).
              </div>
            </div>
          </Panel>

          <Panel title="📥 Import manuel (secours)" subtitle="Glissez-déposez vos exports .csv (résumé ou streams) ou fichiers .fit">
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => fileRef.current?.click()}
              style={{ border: `2px dashed ${dragOver ? C.blue : C.border}`, borderRadius: 14, padding: 34, textAlign: "center", cursor: "pointer", background: dragOver ? C.card2 : "transparent", transition: "all .15s" }}>
              <div style={{ fontSize: 34 }}>📄</div>
              <div style={{ fontSize: 13, marginTop: 8 }}>Déposez ici vos fichiers</div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>CSV Intervals.icu (activités ou flux), CSV Garmin, .fit</div>
            </div>
            <input ref={fileRef} type="file" multiple accept=".csv,.fit" style={{ display: "none" }}
              onChange={(e) => handleFiles(Array.from(e.target.files || []))} />
            {importMsg && <div style={{ fontSize: 12, color: C.green, marginTop: 10 }}>{importMsg}</div>}
            <div style={{ fontSize: 11, color: C.muted, marginTop: 10 }}>
              Surface par défaut :
              <select value={config.surface} onChange={(e) => setConfig((c) => ({ ...c, surface: e.target.value }))}
                style={{ ...inputStyle, width: "auto", marginLeft: 8, padding: "4px 6px", fontSize: 11 }}>
                {Object.entries(SURFACES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
          </Panel>
        </div>
      )}

      {/* ==================== VÉLO ==================== */}
      {tab === "bike" && (
        <Panel title="🚴 Simulateur transfert vélo / home-trainer" subtitle="Jours de vigilance : maintenir la charge aérobie avec D = 0 (zéro foulée, zéro impact tibial)">
          <div style={{ display: "grid", gap: 14, maxWidth: 700 }}>
            <div>
              <div className="fieldlabel">Durée de la séance de course remplacée : {bikeRun.duration} min</div>
              <input type="range" min={20} max={180} step={5} value={bikeRun.duration}
                onChange={(e) => setBikeRun((b) => ({ ...b, duration: +e.target.value }))} style={{ width: "100%" }} />
            </div>
            <div>
              <div className="fieldlabel">Intensité de la séance prévue : {bikeRun.intensity} % (de FTP/seuil)</div>
              <input type="range" min={50} max={105} step={1} value={bikeRun.intensity}
                onChange={(e) => setBikeRun((b) => ({ ...b, intensity: +e.target.value }))} style={{ width: "100%" }} />
            </div>
            <div className="stats-grid">
              <Stat label="TSS course prévu" value={bikePlan.runTSS} unit="TSS" color={C.blue} />
              <Stat label="Vélo : durée iso-TSS" value={bikePlan.bikeMinutes} unit="min" color={C.green} sub={`IF vélo ${bikePlan.bikeIF}`} />
              <Stat label="IDM vélo" value="0" unit="" color={C.green} sub="D = 0 (N = 0)" />
            </div>
            <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, background: C.card2, borderRadius: 10, padding: 12 }}>
              {bikePlan.note}
              <br />Le vélo préserve la charge cardiovasculaire tout en laissant la fenêtre de remodelage osseux
              (résorption ostéoclastique ~48 h → reconstruction) se dérouler sans nouvelle contrainte mécanique sur le tibia.
            </div>
          </div>
        </Panel>
      )}

      {/* ==================== CLINIQUE ==================== */}
      {tab === "clinic" && (
        <div className="grid2">
          <Panel title="🩺 Saisie clinique" subtitle="Post-séance puis lendemain matin (palpation crête tibiale médiale + saut unipodal sur place)">
            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <div className="fieldlabel">Date</div>
                <input type="date" style={inputStyle} value={painForm.date} onChange={(e) => setPainForm((p) => ({ ...p, date: e.target.value }))} />
              </div>
              <div>
                <div className="fieldlabel">Douleur post-séance (0-10)</div>
                <input type="range" min={0} max={10} value={painForm.painPost}
                  onChange={(e) => setPainForm((p) => ({ ...p, painPost: +e.target.value }))} style={{ width: "100%" }} />
                <div style={{ fontWeight: 700, fontSize: 16 }}>{painForm.painPost}/10</div>
              </div>
              <div>
                <div className="fieldlabel">Douleur au réveil, lendemain matin (0-10)</div>
                <input type="range" min={0} max={10} value={painForm.painMorning}
                  onChange={(e) => setPainForm((p) => ({ ...p, painMorning: +e.target.value }))} style={{ width: "100%" }} />
                <div style={{ fontWeight: 700, fontSize: 16 }}>{painForm.painMorning}/10</div>
              </div>
              <div>
                <div className="fieldlabel">Note (localisation, palpation, saut unipodal…)</div>
                <textarea style={{ ...inputStyle, minHeight: 60 }} value={painForm.note} onChange={(e) => setPainForm((p) => ({ ...p, note: e.target.value }))} />
              </div>
              <button style={{ ...btnStyle, width: "fit-content" }} onClick={addPain}>Enregistrer</button>
            </div>
          </Panel>

          <Panel title="🚦 Règle décisionnelle (Pain-Monitoring Model — Silbernagel)">
            {light ? (
              <div>
                <div style={{ marginBottom: 10 }}><BadgeLevel level={light.level} /></div>
                <div style={{ fontSize: 13, lineHeight: 1.6 }}>{light.msg}</div>
              </div>
            ) : <div style={{ color: C.muted, fontSize: 13 }}>Aucune saisie clinique.</div>}
            <div style={{ marginTop: 16, fontSize: 12, color: C.muted, lineHeight: 1.6, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
              <b style={{ color: C.green }}>Feu Vert</b> (≤ 2/10, stable à 24 h) : entraînement normal.<br />
              <b style={{ color: C.orange }}>Feu Orange</b> (3/10) : pas d'intensité ni de descente (D−), terrain souple, volume −30 à −50 %.<br />
              <b style={{ color: C.red }}>Feu Rouge</b> (&gt; 3/10 ou douleur en hausse le lendemain matin) : substitution vélo/aquajogging, consultation si persistance &gt; 2 semaines.
            </div>
            {painEntries.length > 0 && (
              <div style={{ marginTop: 12 }}>
                {[...painEntries].reverse().slice(0, 8).map((e, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 0", borderBottom: `1px solid ${C.border}` }}>
                    <span>{e.date}</span>
                    <span style={{ color: (e.painMorning ?? e.painPost) > 3 ? C.red : (e.painMorning ?? e.painPost) >= 3 ? C.orange : C.green, fontWeight: 700 }}>
                      Post {e.painPost}/10 · Matin {e.painMorning ?? "—"}/10
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* ==================== SCIENCE ==================== */}
      {tab === "science" && (
        <div className="grid2">
          <Panel title="📚 Modèles scientifiques implémentés">
            <div style={{ fontSize: 13, lineHeight: 1.7 }}>
              <p><b style={{ color: C.purple }}>1. Palmgren-Miner adapté aux tissus (Edwards, 2018).</b> Les kilomètres ne s'additionnent pas :
                chaque foulée applique une contrainte σ dont les micro-dommages s'accumulent non-linéairement :
                D = Σ N·σ^b avec b = 6.5 (os cortical / tibia).
                N = nombre de foulées (cadence/2 × temps) ; σ = contrainte par foulée pondérée par la vitesse
                (croissance exponentielle), la pente négative (facteur excentrique/impact au-delà de −3 %) et la dureté de surface.
                Résultat exprimé en IDM (Indice de Dommage Mécanique), par séance, par km et en cumul glissant.
                Une séance de vitesse ou de descente peut peser 5 à 10× plus qu'une sortie équivalente en endurance sur terrain souple.</p>
              <p><b style={{ color: C.blue }}>2. Deltas absolus (Nielsen et al. 2014 ; Damsted et al.).</b> L'ACWR classique est explicitement
                rejeté : ratio trompeur, sensibilité inverse aux hausses de charge. L'app suit les variations absolues :
                volume hebdo (&gt; +15 % = alerte), sortie la plus longue vs record 30 j (&gt; +15 % = alerte),
                IDM hebdo (&gt; +20 % = alerte).</p>
              <p><b style={{ color: C.green }}>3. Charge-Capacité & remodelage osseux (Bertelsen et al. 2017 ; Windt & Gabbett, 2017).</b>
                Le remodelage osseux passe par une phase de résorption ostéoclastique (~24-48 h) pendant laquelle le tissu est affaibli.
                Deux séances à forte contrainte mécanique espacées de moins de 48 h déclenchent une alerte. Le simulateur vélo
                calcule la séance équivalente en charge aérobie avec D = 0.</p>
              <p><b style={{ color: C.orange }}>4. Dérive biomécanique & Pain-Monitoring Model (Silbernagel).</b> Dérive 1er tiers → dernier tiers
                de la séance : chute de cadence, allongement du GCT, hausse de l'oscillation verticale, dérive du ratio Puissance/FC
                (fatigue neuromusculaire, perte d'amorti actif). Suivi clinique quotidien de la douleur tibiale (palpation + saut unipodal)
                avec règle Feu Vert / Orange / Rouge.</p>
            </div>
          </Panel>
          <Panel title="Paramètres du moteur">
            <div className="stats-grid">
              <Stat label="Exposant b (os cortical)" value="6.5" unit="" color={C.purple} />
              <Stat label="Vitesse de référence σ=1" value="3.0" unit="m/s" />
              <Stat label="Seuil pente excentrique" value="−3" unit="%" color={C.orange} />
              <Stat label="Fenêtre critique remodelage" value="48" unit="h" color={C.green} />
              <Stat label="Surfaces (facteurs)" value="0.85 / 1.0 / 1.25" unit="" />
              <Stat label="Alerte IDM hebdo" value="+20" unit="%" />
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
