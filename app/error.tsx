"use client";

import { useEffect, useState } from "react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [ua, setUa] = useState("");
  useEffect(() => { try { setUa(navigator.userAgent); } catch { /* ignore */ } }, []);
  return (
    <main style={{ minHeight: "100dvh", padding: "28px 22px", background: "#0c0c12", color: "#e8e8ef", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 520, margin: "0 auto", lineHeight: 1.7, fontSize: 14 }}>
        <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 10 }}>页面出错了</div>
        <div style={{ opacity: 0.8, marginBottom: 14 }}>把下面这段发给我就行（截图或长按复制）。</div>
        <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: 12, fontSize: 12 }}>
{String(error?.message || error)}
{"\n\n"}digest: {String((error as { digest?: string })?.digest || "-")}
{"\n\n"}页面: {typeof location !== "undefined" ? location.href : "-"}
{"\n\n"}UA: {ua}
        </pre>
        <button type="button" onClick={() => { try { location.reload(); } catch { reset(); } }} style={{ marginTop: 14, padding: "10px 22px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.2)", background: "rgba(255,255,255,0.08)", color: "#fff", fontSize: 14 }}>
          重新加载
        </button>
      </div>
    </main>
  );
}
