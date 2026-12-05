// Licence certificate as a PDF. Built from the licence record only, so it can be regenerated
// at any time and always says exactly what was issued.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getComposer, getTrack, type DB } from "./db";
import { getOrder } from "./orders";
import { PRICE_TABLE, dollars } from "./pricing";
import { getProject } from "./projects";
import { getLicence, licencePeriod, setCertificatePath } from "./release";
import { getFile, putFile } from "./storage";


// The standard PDF fonts only cover Latin-1; replace anything else.
function latin1(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function formatDate(iso: string): string {
  return new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function buildCertificate(db: DB, licenceId: string): Promise<Uint8Array> {
  const licence = await getLicence(db, licenceId);
  if (!licence) throw new Error("Licence not found");
  const order = (await getOrder(db, licence.orderId))!;
  const project = (await getProject(db, licence.projectId))!;
  const track = (await getTrack(db, licence.trackId))!;
  const composer = (await getComposer(db, track.composerId))!;
  const period = licencePeriod(licence, licence.issuedAt.slice(0, 10));
  const a = order.billingAddress!;

  const pdf = await PDFDocument.create();
  pdf.setTitle(`Licence certificate ${licence.id}`);
  pdf.setSubject(`Music synchronisation licence for ${track.title}`);
  pdf.setCreator("SoundCheck");
  const page = pdf.addPage([595.28, 841.89]); // A4
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.11, 0.1, 0.09);
  const muted = rgb(0.47, 0.44, 0.42);
  const accent = rgb(0.39, 0.36, 1);
  const left = 56;
  const width = 595.28 - left * 2;
  let y = 841.89 - 64;

  const text = (s: string, opts: { font?: PDFFont; size?: number; color?: typeof ink; x?: number } = {}) => {
    page.drawText(latin1(s), { x: opts.x ?? left, y, size: opts.size ?? 10.5, font: opts.font ?? regular, color: opts.color ?? ink });
  };
  const wrap = (s: string, font: PDFFont, size: number, maxWidth: number): string[] => {
    const words = latin1(s).split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
        lines.push(line);
        line = w;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  const rule = (p: PDFPage) => {
    p.drawLine({ start: { x: left, y }, end: { x: left + width, y }, thickness: 0.6, color: rgb(0.9, 0.89, 0.88) });
  };
  const field = (label: string, value: string) => {
    text(label.toUpperCase(), { font: bold, size: 8, color: muted });
    const lines = wrap(value, regular, 10.5, width - 140);
    lines.forEach((l, i) => {
      page.drawText(l, { x: left + 140, y: y - i * 14, size: 10.5, font: regular, color: ink });
    });
    y -= Math.max(1, lines.length) * 14 + 6;
  };

  page.drawRectangle({ x: 0, y: 841.89 - 8, width: 595.28, height: 8, color: accent });
  text("SOUNDCHECK", { font: bold, size: 9, color: accent });
  y -= 26;
  text("Music Synchronisation Licence", { font: bold, size: 22 });
  y -= 18;
  text("Certificate of licence", { size: 12, color: muted });
  y -= 28;
  rule(page);
  y -= 22;

  field("Licence number", licence.id);
  field("Issued", formatDate(licence.issuedAt));
  field("Order", order.id);
  y -= 6;
  rule(page);
  y -= 22;

  field("Track", `"${track.title}"`);
  field("Composer", `${composer.name}, ${composer.city}, India`);
  field("Composer permission", `Written permission on file, reference ${composer.permission.documentRef}`);
  y -= 6;
  rule(page);
  y -= 22;

  field("Licensee", order.buyerName!);
  field("Billing address", [a.line1, a.line2, [a.postalCode, a.city].filter(Boolean).join(" "), a.country].filter(Boolean).join(", "));
  field("Campaign", `${project.name} (${project.agencyName})`);
  y -= 6;
  rule(page);
  y -= 22;

  text("LICENSED USES", { font: bold, size: 8, color: muted });
  y -= 18;
  text("Channel", { font: bold, size: 9.5 });
  text("Territory", { font: bold, size: 9.5, x: left + 220 });
  y -= 15;
  for (const u of licence.terms.uses) {
    text(PRICE_TABLE[u.channel].label);
    text(u.territory === "WORLD" ? "Worldwide" : u.territory === "EU" ? "European Union" : u.territory, { x: left + 220 });
    y -= 15;
  }
  y -= 10;
  field("Licence period", `${formatDate(period.start)} to ${formatDate(period.end)} (${licence.terms.durationMonths} months)`);
  field("Exclusivity", licence.terms.exclusive ? "Exclusive" : "Non-exclusive");
  field("Fee paid", `${dollars(licence.terms.priceCents)} ${licence.terms.currency.toUpperCase()}`);
  y -= 6;
  rule(page);
  y -= 20;

  // The step deal: expansion prices locked when the licence was accepted.
  const ladder = licence.terms.ladder;
  if (ladder) {
    text(`PRE-AGREED OPTIONS (VALID UNTIL ${formatDate(ladder.optionsUntil).toUpperCase()})`, { font: bold, size: 8, color: muted });
    y -= 16;
    for (const step of ladder.steps) {
      text(step.label, { size: 9.5 });
      const price = latin1(dollars(step.priceCents));
      page.drawText(price, { x: left + width - bold.widthOfTextAtSize(price, 9.5), y, size: 9.5, font: bold, color: ink });
      y -= 14;
    }
    y -= 6;
    rule(page);
    y -= 20;
  }

  const notes = [
    "This licence covers only the uses, territories and period listed above. Any other use needs a new licence, or one of the pre-agreed options at its listed price.",
    "The uses were confirmed by the licensee from the media plan they supplied. SoundCheck cannot see where the video is later published.",
    `Verify this licence at ${process.env.APP_URL ?? "http://localhost:4242"}/licences/${licence.id}`,
  ];
  for (const n of notes) {
    for (const l of wrap(n, regular, 9, width)) {
      text(l, { size: 9, color: muted });
      y -= 12;
    }
    y -= 4;
  }

  page.drawText(latin1("Issued automatically after verified payment. Hackathon demo: Stripe sandbox, fictional composers."), {
    x: left,
    y: 40,
    size: 7.5,
    font: regular,
    color: muted,
  });

  return pdf.save();
}

// Returns the stored certificate PDF, generating and storing it the first time.
export async function ensureCertificate(db: DB, licenceId: string): Promise<Uint8Array> {
  const licence = await getLicence(db, licenceId);
  if (!licence) throw new Error("Licence not found");
  const pathname = `certificates/${licence.id}.pdf`;
  const stored = await getFile(pathname);
  if (stored) return stored;
  const pdf = await buildCertificate(db, licenceId);
  await putFile(pathname, pdf, "application/pdf");
  if (licence.certificatePath !== pathname) await setCertificatePath(db, licence.id, pathname);
  return pdf;
}
