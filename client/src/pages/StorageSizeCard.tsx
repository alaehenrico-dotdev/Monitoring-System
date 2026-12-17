import { useEffect, useState } from "react";
import { getStorageSize, type StorageSize } from "../api/backup";
import { colors } from "../theme";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const GREY = "#8a8878";

/// Settings > Backup & Restore - the server's data size as a bar split by what takes the room
/// (the database and the backup files kept on the server), like a phone's storage screen.
export function StorageSizeCard() {
  const [size, setSize] = useState<StorageSize | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getStorageSize()
      .then((s) => !cancelled && setSize(s))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const parts = size
    ? [
        { label: "Database", bytes: size.databaseBytes, color: colors.yellow },
        { label: "Backups", bytes: size.backupFiles.bytes, color: GREY },
      ]
    : [];
  const total = parts.reduce((s, p) => s + p.bytes, 0);

  return (
    <div className="ae-panel" style={{ maxWidth: 640, marginTop: 16, padding: "14px 18px" }}>
      <div style={{ fontSize: "calc(15px * var(--ae-fs, 1))", fontWeight: 600, color: colors.ink }}>
        Size on the server: {size ? formatSize(total) : failed ? "unavailable" : "…"}
      </div>
      <div style={{ display: "flex", gap: 2, height: 22, marginTop: 10, borderRadius: 11, overflow: "hidden", background: colors.border }}>
        {parts.map((p) => (
          <div key={p.label} title={`${p.label} ${formatSize(p.bytes)}`} style={{ width: `${total ? Math.max(1.5, (p.bytes / total) * 100) : 0}%`, background: p.color }} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 10, fontSize: "calc(13px * var(--ae-fs, 1))" }}>
        {parts.map((p) => (
          <span key={p.label} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: colors.subtleInk }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: p.color }} />
            <span style={{ color: colors.ink }}>{p.label}</span> {formatSize(p.bytes)}
          </span>
        ))}
      </div>
    </div>
  );
}
