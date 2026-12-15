import React from "react";

export const C = {
  bg: "#0b1020", card: "#131a2e", card2: "#1a2340", border: "#25304f",
  text: "#e2e8f0", muted: "#8b98b5", green: "#34d399", orange: "#fbbf24",
  red: "#f87171", blue: "#60a5fa", purple: "#a78bfa",
};

export function Panel({ title, subtitle, children, right, style }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, padding: 18, ...style }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: C.text }}>{title}</div>
          {subtitle && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{subtitle}</div>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Stat({ label, value, unit, color, sub }) {
  return (
    <div style={{ background: C.card2, borderRadius: 12, padding: 14, border: `1px solid ${C.border}` }}>
      <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: color || C.text, marginTop: 4 }}>
        {value}<span style={{ fontSize: 12, fontWeight: 500, color: C.muted, marginLeft: 4 }}>{unit}</span>
      </div>
      {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

export function BadgeLevel({ level }) {
  const map = { green: [C.green, "FEU VERT"], orange: [C.orange, "FEU ORANGE"], red: [C.red, "FEU ROUGE"], warn: [C.orange, "ALERTE"], danger: [C.red, "CRITIQUE"] };
  const [col, txt] = map[level] || [C.blue, level];
  return <span style={{ background: col + "22", color: col, border: `1px solid ${col}55`, borderRadius: 999, padding: "2px 10px", fontSize: 11, fontWeight: 700 }}>{txt}</span>;
}

export function AlertRow({ level, children }) {
  const col = level === "danger" ? C.red : level === "warn" ? C.orange : C.blue;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", background: col + "12", border: `1px solid ${col}44`, borderRadius: 10, padding: 10, marginBottom: 8 }}>
      <span style={{ color: col, fontWeight: 900 }}>●</span>
      <div style={{ fontSize: 12.5, color: C.text, lineHeight: 1.45 }}>{children}</div>
    </div>
  );
}

export const chartTooltip = {
  contentStyle: { background: C.card2, border: `1px solid ${C.border}`, borderRadius: 8, color: C.text, fontSize: 12 },
  labelStyle: { color: C.muted },
};
