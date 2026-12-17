/**
 * Client-side .xlsx writer for the same table specs the PDF export uses
 * (PdfDocumentSpec). Produces a real Office Open XML workbook - not the old
 * "HTML saved as .xls" trick - styled like the on-screen grids and the PDF:
 * black + yellow masthead and category bars, black column headers, tinted
 * subtotal rows, a yellow grand total, and real numbers (thousands separators,
 * right-aligned) so the sheet can be summed and sorted.
 *
 * No library: a workbook is a handful of XML parts in a zip, and the zip is
 * written with the "stored" method (no compression) - these files are small.
 */
import { copyExportToDrive } from "./driveCopy";
import type { PdfCell, PdfCellObject, PdfDocumentSpec, PdfSection, PdfTone } from "./pdfTables";

// ---- Palette (same values as tablePdf.ts, as ARGB hex) ----
const INK = "FF241D14";
const MUTED = "FF6B6255";
const BLACK = "FF0C0C0C";
const YELLOW = "FFF5C000";
const CREAM = "FFE5E5E5";
const RED = "FFC1272D";
const GOLD_DARK = "FF8A6800";
const GRID_LINE = "FFD9CFB4";
const SUBTOTAL_FILL = "FFF7F1E1";
const WARNING_FILL = "FFF7E7C2";
const TONE_COLOR: Record<PdfTone, string> = { danger: RED, warning: GOLD_DARK, muted: MUTED };

// ---------------------------------------------------------------------------
// Style registry - every distinct look becomes one <xf>, created on demand
// ---------------------------------------------------------------------------

interface StyleDef {
  color: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  fill?: string;
  halign: "left" | "center" | "right";
  /** Decimal places of a numeric cell; undefined for text. */
  decimals?: number;
  percent?: boolean;
  border?: boolean;
}

class Styles {
  private fonts: string[] = [];
  private fills: string[] = [];
  private numFmts: string[] = [];
  private fmtIds = new Map<string, number>();
  private xfs: string[] = [];
  private cache = new Map<string, number>();

  constructor() {
    // Excel requires fills 0 and 1 to be "none" and "gray125".
    this.fills.push('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>');
    this.xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
    this.fonts.push(this.fontXml({ color: INK, halign: "left" }));
  }

  private fontXml(d: StyleDef): string {
    return `<font>${d.bold ? "<b/>" : ""}${d.italic ? "<i/>" : ""}<sz val="${d.size ?? 10}"/><color rgb="${d.color}"/><name val="Arial"/><family val="2"/></font>`;
  }

  private indexOf(list: string[], xml: string): number {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  /** Style index for `d`. */
  id(d: StyleDef): number {
    const key = JSON.stringify(d);
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;

    const fontId = this.indexOf(this.fonts, this.fontXml(d));
    const fillId = d.fill ? this.indexOf(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${d.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    let numFmtId = 0;
    if (d.decimals !== undefined || d.percent) {
      const places = d.decimals !== undefined && d.decimals > 0 ? `.${"0".repeat(d.decimals)}` : "";
      const code = d.percent ? `0${places}%` : `#,##0${places}`;
      let id = this.fmtIds.get(code);
      if (id === undefined) {
        id = 164 + this.numFmts.length;
        this.fmtIds.set(code, id);
        this.numFmts.push(`<numFmt numFmtId="${id}" formatCode="${code}"/>`);
      }
      numFmtId = id;
    }
    const xf =
      `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${d.border ? 1 : 0}" xfId="0"` +
      `${numFmtId ? ' applyNumberFormat="1"' : ""} applyFont="1"${fillId ? ' applyFill="1"' : ""}${d.border ? ' applyBorder="1"' : ""} applyAlignment="1">` +
      `<alignment horizontal="${d.halign}" vertical="center"${d.halign === "left" ? ' wrapText="1"' : ""}/></xf>`;
    this.xfs.push(xf);
    const id = this.xfs.length - 1;
    this.cache.set(key, id);
    return id;
  }

  xml(): string {
    const edge = (side: string) => `<${side} style="thin"><color rgb="${GRID_LINE}"/></${side}>`;
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.join("")}</numFmts>` : "") +
      `<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join("")}</fills>` +
      `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${edge("left")}${edge("right")}${edge("top")}${edge("bottom")}<diagonal/></border></borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>"
    );
  }
}

// ---------------------------------------------------------------------------
// Sheet building
// ---------------------------------------------------------------------------

type Value = string | number;
interface Cell {
  value: Value;
  style: number;
}
interface SheetRow {
  cells: (Cell | null)[];
  height?: number;
}

const NUMERIC = /^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/;

function colName(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function xmlEscape(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const obj = (c: PdfCell): PdfCellObject => (typeof c === "object" ? c : { text: c });

/** Parses "1,250" / "16.0%" back into a number; null when the text is not one. */
function parseNumber(text: string): { n: number; decimals: number; percent: boolean } | null {
  const t = text.replace(/[\u202F\u00A0]/g, "").trim();
  const pct = t.endsWith("%");
  const body = pct ? t.slice(0, -1) : t;
  if (!NUMERIC.test(body)) return null;
  const n = Number(body.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const decimals = body.includes(".") ? body.split(".")[1].length : 0;
  return pct ? { n: n / 100, decimals, percent: true } : { n, decimals, percent: false };
}

function buildSheet(spec: PdfDocumentSpec, styles: Styles) {
  const colCount = Math.max(1, ...spec.sections.map((s) => s.columns.length));
  const rows: SheetRow[] = [];
  const merges: string[] = [];
  const widths: number[] = Array(colCount).fill(8);
  let freezeRow = 0;

  const bump = (col: number, text: string, span = 1) => {
    // Spanning labels spill over their neighbours - don't let them widen one column.
    if (span > 1) return;
    const longest = Math.max(...String(text).split(/\n/).map((l) => l.length), 0);
    widths[col] = Math.min(60, Math.max(widths[col], longest + 3));
  };

  const merge = (row: number, from: number, to: number) => {
    if (to > from) merges.push(`${colName(from)}${row}:${colName(to)}${row}`);
  };

  /** A full-width banner row: text in column A, the rest filled the same. */
  const banner = (text: string, style: StyleDef, height: number) => {
    const s = styles.id(style);
    rows.push({ cells: [{ value: text, style: s }, ...Array.from({ length: colCount - 1 }, () => ({ value: "", style: s }))], height });
    merge(rows.length, 0, colCount - 1);
  };

  banner("ALA EH! PRODUCT VENTURES", { color: YELLOW, bold: true, size: 11, fill: BLACK, halign: "left" }, 22);
  banner(spec.title, { color: INK, bold: true, size: 15, halign: "left" }, 26);
  if (spec.subtitle) banner(spec.subtitle, { color: MUTED, size: 10, halign: "left" }, 16);
  for (const note of spec.notes ?? []) banner(note, { color: MUTED, italic: true, size: 9, halign: "left" }, 14);
  rows.push({ cells: [] });

  spec.sections.forEach((section: PdfSection, si) => {
    if (section.title) {
      banner(section.title, { color: YELLOW, bold: true, size: 10.5, fill: BLACK, halign: "left" }, 20);
    }

    const head = section.columns.map((c, ci) => {
      bump(ci, c.header);
      return { value: c.header, style: styles.id({ color: CREAM, bold: true, fill: BLACK, halign: c.align ?? "left", border: true }) };
    });
    rows.push({ cells: head, height: 20 });
    if (spec.sections.length === 1 && si === 0) freezeRow = rows.length;

    if (section.rows.length === 0) {
      banner(section.emptyMessage ?? "No records to show.", { color: MUTED, italic: true, halign: "center" }, 18);
    }

    for (const row of section.rows) {
      if (row.kind === "group") {
        const label = String(obj(row.cells[0] ?? "").text);
        const s = styles.id({ color: YELLOW, bold: true, fill: BLACK, halign: "left" });
        rows.push({ cells: [{ value: label, style: s }, ...Array.from({ length: section.columns.length - 1 }, () => ({ value: "", style: s }))], height: 18 });
        merge(rows.length, 0, section.columns.length - 1);
        continue;
      }

      const out: (Cell | null)[] = [];
      let col = 0;
      for (const raw of row.cells) {
        const c = obj(raw);
        const span = Math.max(1, c.colSpan ?? 1);
        const align = span > 1 ? "left" : (section.columns[col]?.align ?? "left");
        const base: StyleDef = {
          color: c.tone ? TONE_COLOR[c.tone] : INK,
          bold: c.bold || row.kind === "subtotal" || row.kind === "total",
          halign: align,
          border: true,
        };
        if (row.kind === "subtotal") base.fill = SUBTOTAL_FILL;
        else if (row.kind === "total") base.fill = YELLOW;
        else if (row.flagged) base.fill = WARNING_FILL;

        let value: Value = c.text;
        let style: StyleDef = base;
        if (typeof c.text === "number") {
          style = { ...base, decimals: Number.isInteger(c.text) ? 0 : 2 };
        } else if (align === "right") {
          const parsed = parseNumber(c.text);
          if (parsed) {
            value = parsed.n;
            style = { ...base, decimals: parsed.decimals, percent: parsed.percent };
          }
        }
        if (typeof value === "string" && value === "—") style = { ...base, color: MUTED };

        bump(col, String(c.text), span);
        out.push({ value, style: styles.id(style) });
        // Cells covered by a span still carry the fill so the merged block is solid.
        for (let k = 1; k < span; k++) out.push({ value: "", style: styles.id(style) });
        if (span > 1) merge(rows.length + 1, col, col + span - 1);
        col += span;
      }
      rows.push({ cells: out, height: 17 });
    }
    rows.push({ cells: [] });
  });

  // ---- sheet xml ----
  const rowXml = rows
    .map((r, i) => {
      const cells = r.cells
        .map((c, ci) => {
          if (!c) return "";
          const ref = `${colName(ci)}${i + 1}`;
          if (typeof c.value === "number") return `<c r="${ref}" s="${c.style}"><v>${c.value}</v></c>`;
          if (c.value === "") return `<c r="${ref}" s="${c.style}"/>`;
          return `<c r="${ref}" s="${c.style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${i + 1}"${r.height ? ` ht="${r.height}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");

  const pane = freezeRow ? `<pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rowXml}</sheetData>` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "") +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
    `<pageSetup paperSize="9" orientation="${spec.orientation === "landscape" || colCount > 7 ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/>` +
    '<headerFooter><oddFooter>&amp;LAla Eh! Product Ventures - Stocks Monitoring System&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>' +
    "</worksheet>";
  return sheet;
}

// ---------------------------------------------------------------------------
// Zip (stored) + CRC32
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStored(files: { name: string; data: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.data);
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }

  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Builds the workbook bytes for a table spec. */
export function buildTableXlsx(spec: PdfDocumentSpec): Uint8Array {
  const styles = new Styles();
  const sheet = buildSheet(spec, styles);
  const sheetName = (spec.title.replace(/[\\/?*[\]:]/g, " ").trim() || "Sheet1").slice(0, 31);

  return zipStored([
    {
      name: "[Content_Types].xml",
      data:
        XML_HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        "</Types>",
    },
    {
      name: "_rels/.rels",
      data:
        XML_HEAD +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>",
    },
    {
      name: "xl/workbook.xml",
      data:
        XML_HEAD +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        XML_HEAD +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        "</Relationships>",
    },
    { name: "xl/styles.xml", data: styles.xml() },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
  ]);
}

/** `name.pdf` -> `name.xlsx`. */
export function xlsxFileName(pdfName: string): string {
  return pdfName.replace(/\.pdf$/i, "") + ".xlsx";
}

/** Builds the workbook and triggers the browser's normal download. */
export function downloadTableXlsx(spec: PdfDocumentSpec): void {
  const filename = xlsxFileName(spec.filename);
  const blob = new Blob([buildTableXlsx(spec) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  if (spec.driveCopy !== false) copyExportToDrive(filename, blob);
}
