import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type * as pdfjsLib from 'pdfjs-dist';
import { WATERMARK_PDF_TEXT } from '../components/WatermarkOverlay';

export interface WatermarkedPdfResult {
  bytes: Uint8Array;
  watermarked: boolean;
}

const WATERMARK_ANCHORS: ReadonlyArray<[number, number]> = [
  [0.3, 0.78],
  [0.5, 0.5],
  [0.7, 0.22],
];

/**
 * Stamps 3 diagonal "HRRY RWA" watermarks directly onto every page of a PDF
 * so both on-screen viewing and downloaded PDF files permanently carry the branding.
 */
export async function applyPdfWatermarks(
  sourceBytes: Uint8Array
): Promise<WatermarkedPdfResult> {
  try {
    const pdfDoc = await PDFDocument.load(sourceBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });

    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);
    const pages = pdfDoc.getPages();
    const angleDeg = 28;
    const rad = (angleDeg * Math.PI) / 180;

    for (const page of pages) {
      const box = page.getMediaBox();
      const width = box.width || page.getWidth();
      const height = box.height || page.getHeight();
      const boxX = box.x || 0;
      const boxY = box.y || 0;

      const minDim = Math.min(width, height);
      const fontSize = Math.max(16, Math.min(38, Math.round(minDim * 0.056)));
      const textWidth = font.widthOfTextAtSize(WATERMARK_PDF_TEXT, fontSize);

      for (const [rx, ry] of WATERMARK_ANCHORS) {
        const cx = boxX + width * rx;
        const cy = boxY + height * ry;
        const x = cx - (textWidth / 2) * Math.cos(rad) + (fontSize / 2) * Math.sin(rad);
        const y = cy - (textWidth / 2) * Math.sin(rad) - (fontSize / 2) * Math.cos(rad);

        page.drawText(WATERMARK_PDF_TEXT, {
          x,
          y,
          size: fontSize,
          font,
          color: rgb(0.2, 0.22, 0.79),
          opacity: 0.16,
          rotate: degrees(angleDeg),
        });
      }
    }

    pdfDoc.setProducer(WATERMARK_PDF_TEXT);
    pdfDoc.setCreator(WATERMARK_PDF_TEXT);

    const saved = await pdfDoc.save({ useObjectStreams: false });
    return { bytes: saved, watermarked: true };
  } catch {
    return { bytes: sourceBytes, watermarked: false };
  }
}

/**
 * Fallback builder for strictly encrypted PDFs that pdf-lib cannot modify directly:
 * renders each page to an offscreen canvas with 3 diagonal watermarks and packs
 * them into a fresh downloadable PDF.
 */
export async function buildRasterizedWatermarkedPdf(
  pdfDocProxy: pdfjsLib.PDFDocumentProxy
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer(WATERMARK_PDF_TEXT);
  outDoc.setCreator(WATERMARK_PDF_TEXT);

  for (let pageNum = 1; pageNum <= pdfDocProxy.numPages; pageNum++) {
    const page = await pdfDocProxy.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const renderScale = 1.5;
    const viewport = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport } as any).promise;

    const minDim = Math.min(canvas.width, canvas.height);
    const fontSize = Math.max(20, Math.min(54, Math.round(minDim * 0.056)));
    ctx.save();
    ctx.font = `italic 800 ${fontSize}px sans-serif`;
    ctx.fillStyle = 'rgba(51, 56, 201, 0.16)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const [rx, ry] of WATERMARK_ANCHORS) {
      ctx.save();
      ctx.translate(canvas.width * rx, canvas.height * (1 - ry));
      ctx.rotate((-28 * Math.PI) / 180);
      ctx.fillText(WATERMARK_PDF_TEXT, 0, 0);
      ctx.restore();
    }
    ctx.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64 = dataUrl.split(',')[1] || '';
    const binary = atob(base64);
    const imgBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      imgBytes[i] = binary.charCodeAt(i);
    }

    const jpgImage = await outDoc.embedJpg(imgBytes);
    const pdfPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
    pdfPage.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });
  }

  return await outDoc.save();
}
