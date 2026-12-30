/**
 * The area report as a formatted PDF: title, a picture of the area and a summary
 * of every layer on the first page, then the area's demographics, then each layer's rows as a table on its own
 * page (the canvass results share one, and so do the code enforcement heatmaps). Loaded on first use, with
 * jsPDF and its table plugin.
 */
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import type { Demographics, DistrictOverlap, OverlapBox, ReportGroup } from "./compute.ts";

export type PdfInput = {
  title: string;
  /** The area's size, with its unit */
  size: string;
  /** JPEG of the map around the area, with its pixel size */
  map?: { dataUrl: string; width: number; height: number };
  groups: ReportGroup[];
  /** ACS counts for the area, on a page after the summary */
  demographics?: Demographics;
  /** The map's logo (square JPEG data URL), top right of page 1 */
  logo?: string;
  /** Link back to the map view */
  link: string;
};

const PAGE_MARGIN = 40; // pt
const INK: [number, number, number] = [17, 24, 39];
const MUTED: [number, number, number] = [107, 114, 128];
const RULE: [number, number, number] = [229, 231, 235];
const HEAD_FILL: [number, number, number] = [243, 244, 246];
const BRAND_RED: [number, number, number] = [232, 25, 0];
/** Logo size on page 1, in points */
const LOGO_PT = 60;

export function buildPdf(input: PdfInput): Blob {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const width = pageW - 2 * PAGE_MARGIN;
  let y = PAGE_MARGIN;

  // ── header: the title, with the logo (or the map's name if it didn't load) on the right ──
  let headerBottom = y;
  if (input.logo) {
    doc.addImage(input.logo, "JPEG", pageW - PAGE_MARGIN - LOGO_PT, y - 4, LOGO_PT, LOGO_PT);
    headerBottom = y - 4 + LOGO_PT + 12;
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...BRAND_RED);
    doc.text("OME MAP", pageW - PAGE_MARGIN, y + 4, { align: "right" });
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...INK);
  // Clear of the logo
  const titleLines = doc.splitTextToSize(pdfText(input.title), width - LOGO_PT - 16) as string[];
  doc.text(titleLines, PAGE_MARGIN, y + 14);
  y += 14 + 21 * (titleLines.length - 1) + 14;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  const facts: string[] = [];
  // The neighborhoods people in the area live in, as in the overlap table
  const hoods = input.demographics?.overlap?.boxes.find((b) => b.title === "Neighborhood")?.rows.map((r) => r.label);
  if (hoods?.length) facts.push(`Neighborhoods: ${hoods.join(", ")}`);
  // The ACS total, as at the top of the demographics page
  const population = input.demographics?.sections.find((s) => s.title === "Population")?.rows[0]?.value;
  if (population) facts.push(`Total Population: ${population}`);
  facts.push(`Total Area: ${input.size}`);
  facts.forEach((fact, i) => {
    const lines = doc.splitTextToSize(pdfText(fact), width - LOGO_PT - 16) as string[];
    if (i) y += 13;
    doc.text(lines, PAGE_MARGIN, y + 4, { lineHeightFactor: 1.2 });
    y += 12 * (lines.length - 1);
  });
  y = Math.max(y + 16, headerBottom);

  // ── map ──
  if (input.map) {
    const h = Math.min(300, (width * input.map.height) / input.map.width);
    const w = (h * input.map.width) / input.map.height;
    const x = PAGE_MARGIN + (width - w) / 2;
    doc.addImage(input.map.dataUrl, "JPEG", x, y, w, h);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.75);
    doc.rect(x, y, w, h);
    y += h + 18;
  } else {
    y += 12;
  }

  // ── summary of every layer ──
  y = heading(doc, "Data Summary for Selected Map Layers", y);
  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN + 14 },
    head: [["Map Layer", "Total in Selected Area"]],
    body: input.groups.map((g) => [
      pdfText(g.title),
      g.badge ?? g.rows.length.toLocaleString("en-US"),
    ]),
    ...tableStyle(),
    columnStyles: { 1: { halign: "right", cellWidth: 130 } },
    didDrawCell: (d) => {
      // The layer's color, as in the panel
      if (d.section === "body" && d.column.index === 0) {
        const g = input.groups[d.row.index];
        doc.setFillColor(...rgb(g.color));
        doc.circle(d.cell.x + 6, d.cell.y + d.cell.height / 2, 2.6, "F");
      }
    },
    didParseCell: (d) => {
      if (d.section === "head" && d.column.index === 1) d.cell.styles.halign = "right";
      if (d.section === "body" && d.column.index === 0) d.cell.styles.cellPadding = { top: 4, bottom: 4, left: 14, right: 5 };
    },
  });
  y = finalY(doc) + 22;

  // ── link back to the map, under the summary ──
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  if (y > pageH - PAGE_MARGIN - 30) {
    doc.addPage();
    y = PAGE_MARGIN;
  }
  doc.text("Map view:", PAGE_MARGIN, y);
  doc.setTextColor(29, 78, 216);
  doc.textWithLink(shorten(input.link, 110), PAGE_MARGIN + 40, y, { url: input.link });

  // ── demographics of the area ──
  if (input.demographics) demographicsPage(doc, input.demographics);

  // ── each layer's rows: one layer per page, but some kinds share a page under a heading ──
  let shared: string | undefined;
  for (const g of input.groups) {
    if (!g.rows.length) continue;
    const page = sharedPage(g);
    if (!page || page !== shared) {
      doc.addPage();
      y = PAGE_MARGIN + 6;
      if (page) y = heading(doc, page, y) + 8;
    }
    shared = page;
    const count = g.badge ?? g.rows.length.toLocaleString("en-US");
    y = heading(doc, `${pdfText(g.title)}  (${count})`, y, g.color);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    // Heatmaps' summary only repeats the count in the heading
    const summary = g.summary && !g.summary.startsWith(g.badge ?? "\u0000") ? g.summary : undefined;
    const note = [summary, `Source: ${g.source}`].filter(Boolean).map((t) => pdfText(t!)).join(" · ");
    doc.text(note, PAGE_MARGIN, y + 2);
    y += 8;

    let head: string[];
    let body: string[][];
    if (g.totals) {
      head = ["", "Total for the area"];
      body = g.rows[0].cells.map(([l, v]) => [pdfText(l), pdfText(v)]);
    } else {
      head = [];
      for (const r of g.rows) for (const [l] of r.cells) if (!head.includes(l)) head.push(l);
      body = g.rows.map((r) => {
        const m = new Map(r.cells);
        return head.map((l) => pdfText(m.get(l) ?? ""));
      });
      head = head.map(pdfText);
    }
    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN + 14 },
      head: [head],
      body,
      ...tableStyle(),
      // On a shared page, a layer's table moves to the next page rather than split
      ...(page ? { pageBreak: "avoid" as const } : {}),
      columnStyles: g.totals ? { 0: { fontStyle: "bold", cellWidth: 110 } } : { 0: { fontStyle: "bold" } },
    });
    y = finalY(doc) + 22;
  }

  // Footer: the map, the title and when it was made, then the page number
  const generated = `Generated ${longDate(new Date())}`;
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.5);
    doc.line(PAGE_MARGIN, pageH - PAGE_MARGIN + 4, pageW - PAGE_MARGIN, pageH - PAGE_MARGIN + 4);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    const footer = ["OME MAP", shorten(pdfText(input.title), 60), generated, `Page ${i} of ${pages}`].join("     •     ");
    doc.text(footer, pageW / 2, pageH - PAGE_MARGIN + 16, { align: "center" });
  }
  return doc.output("blob");
}

/**
 * The Demographics page, on one page: two columns of small tables, one per
 * section, with no section headings; a note under them says what each
 * percent is a share of.
 */
function demographicsPage(doc: jsPDF, d: Demographics): void {
  const pageW = doc.internal.pageSize.getWidth();
  const gap = 14;
  const colW = (pageW - 2 * PAGE_MARGIN - gap) / 2;
  doc.addPage();
  let top = heading(doc, "Demographics", PAGE_MARGIN + 6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  const note =
    `Source: U.S. Census Bureau, American Community Survey ${d.acsYear - 4}–${d.acsYear} 5-year estimates (Census Tracts)`;
  const lines = doc.splitTextToSize(note, pageW - 2 * PAGE_MARGIN) as string[];
  doc.text(lines, PAGE_MARGIN, top + 2);
  top += 10 * lines.length + 4;

  let bottom = top;
  let rowH = 0;
  for (const column of [0, 1] as const) {
    const left = PAGE_MARGIN + column * (colW + gap);
    let y = top;
    // A table with its own header stays when every row was too small, saying so
    let tables = d.sections.filter((s) => s.column === column && (s.rows.length || s.head));
    // The right column's tables share the rows that fit beside the left column
    if (column === 1 && rowH > 0) {
      const budget = Math.floor((bottom - top - tables.length * (rowH + 6)) / rowH + 0.25);
      const counts = shareRows(tables.map((s) => s.rows.length), budget);
      tables = tables.map((s, i) => ({ ...s, rows: s.rows.slice(0, counts[i]) }));
    }
    tables.forEach((s, i) => {
      const empty = !s.rows.length;
      autoTable(doc, {
        startY: y,
        margin: { left, right: pageW - left - colW, bottom: PAGE_MARGIN + 14 },
        tableWidth: colW,
        // A header row on the column's first table, and on tables with a label of their own
        head: i === 0 || s.head ? [[pdfText(s.head ?? ""), "Total", "%"]] : undefined,
        body: empty
          ? [[{ content: s.minCount && s.minCount > 1 ? `None with ${s.minCount.toLocaleString("en-US")} or more people` : "None", colSpan: 3, styles: { textColor: MUTED, fontStyle: "italic" } }]]
          : s.rows.map((r) => [pdfText(r.label), r.value, r.pct ?? ""]),
        ...tableStyle(),
        styles: { ...tableStyle().styles, fontSize: 7, cellPadding: { top: 2, bottom: 2, left: 4, right: 4 } },
        columnStyles: { 1: { halign: "right", cellWidth: 58 }, 2: { halign: "right", cellWidth: 40 } },
        didDrawCell: (c) => {
          if (column === 0 && c.section === "body" && c.column.index === 0 && !rowH) rowH = c.row.height;
        },
        didParseCell: (c) => {
          if (c.section === "head" && c.column.index > 0) c.cell.styles.halign = "center";
          if (c.section !== "body" || c.column.index !== 0) return;
          const indent = s.rows[c.row.index]?.indent;
          if (indent) c.cell.styles.cellPadding = { top: 2, bottom: 2, left: 4 + 10 * indent, right: 4 };
        },
      });
      y = finalY(doc) + 6;
    });
    bottom = Math.max(bottom, y);
  }

  // What each percent is a share of
  const bases = d.sections.flatMap((s) => (s.basis ? [s.basis] : []));
  const basis = "Percents are of the population" + (bases.length ? `, except ${listOf(bases)}` : "") + ".";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(...MUTED);
  const basisLines = doc.splitTextToSize(basis, pageW - 2 * PAGE_MARGIN) as string[];
  doc.text(basisLines, PAGE_MARGIN, bottom + 6);

  if (d.overlap) districtOverlap(doc, d.overlap, d.acsYear, bottom + 6 + 9 * basisLines.length + 26);
}

/**
 * Rows for each table out of `budget`, taken in turn so each table gets its
 * share; every table keeps at least one row (or its "None" line).
 */
function shareRows(available: number[], budget: number): number[] {
  const counts = available.map(() => 1);
  let left = budget - counts.length;
  while (left > 0) {
    let gave = false;
    for (let i = 0; i < counts.length && left > 0; i++) {
      if (counts[i] < available[i]) {
        counts[i]++;
        left--;
        gave = true;
      }
    }
    if (!gave) break;
  }
  return counts.map((c, i) => Math.min(c, Math.max(available[i], 1)));
}

/**
 * District & Neighborhood Overlap, below the demographics: a small table per
 * type (Assembly, Council, Senate and Congress in one row; Neighborhood,
 * Community Board, Police Precinct and School District in the next),
 * each district with its share of the area's population. On the next page
 * if it doesn't fit; a row of tables too long for any page runs onto the
 * next ones, its tables side by side on each.
 */
function districtOverlap(doc: jsPDF, overlap: DistrictOverlap, acsYear: number, y: number): void {
  const boxes = overlap.boxes;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const gap = 8;
  const elected = boxes.filter((b) => ["Assembly", "Council", "Senate", "Congress"].includes(b.title));
  const others = boxes.filter((b) => !elected.includes(b));
  // Same widths in both rows, so the second row's tables line up under the first's
  const boxW = (pageW - 2 * PAGE_MARGIN - 3 * gap) / 4;
  const fontSize = 7;
  const pad = { top: 2, bottom: 2, left: 4, right: 4 };
  const pctW = 28;
  const pageBottom = pageH - PAGE_MARGIN - 14;
  // The height of a row's tallest table, counting names that wrap
  const height = (row: OverlapBox[]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(fontSize);
    const nameW = boxW - pctW - pad.left - pad.right;
    const lineH = fontSize * doc.getLineHeightFactor();
    const rowH = (lines: number) => lines * lineH + pad.top + pad.bottom;
    return Math.max(0, ...row.map((b) => b.rows.reduce(
      (h, r) => h + rowH((doc.splitTextToSize(pdfText(r.label), nameW) as string[]).length), rowH(1))));
  };
  // 20: the heading and note; 6: between the rows
  if (y + 20 + height(elected) + 6 + height(others) > pageBottom) {
    doc.addPage();
    y = PAGE_MARGIN + 6;
  }

  y = heading(doc, "District & Neighborhood Overlap", y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  const people = overlap.total.toLocaleString("en-US");
  const source = overlap.basis === "blocks"
    ? `${overlap.year ?? 2020} Census (Census Blocks)`
    : `American Community Survey ${acsYear - 4}–${acsYear} 5-year estimates (Census Tracts)`;
  const note = `Overlapping districts' share of the selected area's total population of ${people} people. Source: U.S. Census Bureau, ${source}`;
  const noteLines = doc.splitTextToSize(note, pageW - 2 * PAGE_MARGIN) as string[];
  doc.text(noteLines, PAGE_MARGIN, y + 2);
  y += 10 * (noteLines.length - 1);
  y += 16;

  // `centered`: names alone (no official beside them) sit centered in their column
  const drawRow = (row: OverlapBox[], centered = false) => {
    if (!row.length) return;
    // To a new page if the row would fit whole there, or if there's little room left here
    const h = height(row);
    const room = pageBottom - (y - 8);
    if (h > room && (h <= pageBottom - PAGE_MARGIN || room < 120)) {
      doc.addPage();
      y = PAGE_MARGIN + 8;
    }
    // Every table starts on this page, whatever pages the one before it ran onto
    const first = doc.getCurrentPageInfo().pageNumber;
    let last = first;
    let bottom = y;
    row.forEach((b, i) => {
      const left = PAGE_MARGIN + i * (boxW + gap);
      doc.setPage(first);
      autoTable(doc, {
        // The title as a grey header row, like the demographics tables'
        startY: y - 8,
        margin: { left, right: pageW - left - boxW, top: PAGE_MARGIN, bottom: PAGE_MARGIN + 14 },
        tableWidth: boxW,
        head: [[{ content: pdfText(b.title), colSpan: 2, styles: { halign: "center" } }]],
        body: b.rows.map((r) => [pdfText(r.label), r.pct]),
        ...tableStyle(),
        styles: { ...tableStyle().styles, fontSize, cellPadding: pad },
        rowPageBreak: "avoid",
        alternateRowStyles: { fillColor: [249, 250, 251] },
        columnStyles: { ...(centered ? { 0: { halign: "center" as const } } : {}), 1: { halign: "right", cellWidth: pctW } },
      });
      // Where the row ends: the lowest table on the last page any of them reached
      const page = doc.getCurrentPageInfo().pageNumber;
      if (page > last) {
        last = page;
        bottom = finalY(doc);
      } else if (page === last) {
        bottom = Math.max(bottom, finalY(doc));
      }
    });
    doc.setPage(last);
    y = bottom + 14;
  };
  drawRow(elected);
  drawRow(others, true);
}

/** Layers that share a page, under this heading: the canvass campaigns, and the code enforcement heatmaps */
function sharedPage(g: ReportGroup): string | undefined {
  if (g.totals) return "OME Canvass Results";
  if (g.kind === "heatmap") return "Agency Code Enforcement";
  return undefined;
}

/** A section heading with an optional color dot; returns the y below it */
function heading(doc: jsPDF, text: string, y: number, color?: string): number {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...INK);
  let x = PAGE_MARGIN;
  if (color) {
    doc.setFillColor(...rgb(color));
    doc.circle(x + 4, y - 4, 4, "F");
    x += 13;
  }
  doc.text(text, x, y);
  return y + 12;
}

function tableStyle() {
  return {
    theme: "grid" as const,
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 4,
      textColor: INK,
      lineColor: RULE,
      lineWidth: 0.5,
      overflow: "linebreak" as const,
      valign: "top" as const,
    },
    headStyles: { fillColor: HEAD_FILL, textColor: INK, fontStyle: "bold" as const },
  };
}

function finalY(doc: jsPDF): number {
  return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

function rgb(hex: string): [number, number, number] {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [136, 136, 136];
}

/**
 * The PDF's built-in Helvetica only has Western European characters: keep
 * those (accents, dashes, curly quotes) and put "?" for the rest, which would
 * otherwise come out as garbage.
 */
function pdfText(s: string): string {
  return s.replace(/[^\x20-\x7E -ÿ–—‘’“”•…]/g, "?");
}

/** "a", "a and b", "a, b and c" */
function listOf(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

function shorten(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function longDate(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) +
    ", " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
