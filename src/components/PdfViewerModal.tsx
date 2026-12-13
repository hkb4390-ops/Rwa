import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { PdfAttachment, fetchPdfBlob } from '../services/portalApi';
import { WatermarkOverlay } from './WatermarkOverlay';
import {
  applyPdfWatermarks,
  buildRasterizedWatermarkedPdf,
} from '../utils/pdfWatermark';
import {
  createTrackedObjectUrl,
  revokeTrackedObjectUrl,
} from '../security/secureMediaGuard';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerModalProps {
  pdf: PdfAttachment;
  onClose: () => void;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
  showCssFallbackWatermark: boolean;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  targetWidth,
  showCssFallbackWatermark,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const [inView, setInView] = useState(pageNumber <= 2);
  const [rendered, setRendered] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(1.414);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
        }
      },
      { rootMargin: '600px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || !canvasRef.current || targetWidth <= 0) return;

    let cancelled = false;
    const renderPage = async () => {
      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
        }
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const ratio = baseViewport.height / Math.max(1, baseViewport.width);
        setAspectRatio(ratio);

        const fitScale = targetWidth / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale: fitScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const task = page.render({
          canvasContext: context,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        } as any);
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) setRendered(true);
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          // Ignore transient cancellation errors
        }
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
      }
    };
  }, [pdfDoc, pageNumber, targetWidth, inView]);

  const placeholderHeight = Math.round(targetWidth * aspectRatio);

  return (
    <div
      ref={wrapperRef}
      style={{
        width: `${targetWidth}px`,
        minHeight: rendered ? undefined : `${placeholderHeight}px`,
      }}
      className="relative mx-auto overflow-hidden rounded-xl border border-[#e4e0db] bg-white shadow-xs"
    >
      {!rendered && (
        <div className="absolute inset-0 flex items-center justify-center bg-white">
          <Loader2 className="h-6 w-6 animate-spin text-[#3338c9]" />
        </div>
      )}
      <canvas ref={canvasRef} className="block w-full" />
      {showCssFallbackWatermark && <WatermarkOverlay variant="pdf" />}
    </div>
  );
};

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({ pdf, onClose }) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [watermarkedInPdf, setWatermarkedInPdf] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [targetWidth, setTargetWidth] = useState(360);

  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const updateWidth = () => {
      const horizontalPadding = window.innerWidth >= 640 ? 48 : 16;
      const available = Math.max(260, stageEl.clientWidth - horizontalPadding);
      setTargetWidth(Math.min(available, 920));
    };

    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(stageEl);
    window.addEventListener('resize', updateWidth);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, []);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setPdfBlob(null);
    setWatermarkedInPdf(false);
    setNumPages(0);
    try {
      const rawBlob = await fetchPdfBlob(pdf.url);
      const rawBuffer = await rawBlob.arrayBuffer();
      const rawBytes = new Uint8Array(rawBuffer);

      const stamped = await applyPdfWatermarks(rawBytes);
      const downloadBytes = stamped.bytes.slice();
      const viewerBytes = stamped.bytes.slice();

      setWatermarkedInPdf(stamped.watermarked);
      setPdfBlob(new Blob([downloadBytes], { type: 'application/pdf' }));

      const doc = await pdfjsLib.getDocument({ data: viewerBytes }).promise;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to load this PDF document.'
      );
    } finally {
      setLoading(false);
    }
  }, [pdf.url]);

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleDownload = async () => {
    if (!pdfBlob || downloading) return;
    setDownloading(true);
    try {
      let finalBlob = pdfBlob;
      if (!watermarkedInPdf && pdfDoc) {
        try {
          const rasterBytes = await buildRasterizedWatermarkedPdf(pdfDoc);
          finalBlob = new Blob([rasterBytes.slice()], { type: 'application/pdf' });
        } catch {
          finalBlob = pdfBlob;
        }
      }

      const url = createTrackedObjectUrl(finalBlob);
      const link = document.createElement('a');
      link.href = url;
      const cleanName = pdf.label.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'class-notes';
      link.download = cleanName.toLowerCase().endsWith('.pdf')
        ? cleanName
        : `${cleanName}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => revokeTrackedObjectUrl(url), 1000);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={pdf.label}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-[70] flex h-dvh w-screen flex-col overflow-hidden bg-[#f6f4f1] text-[#1f1f2b]"
    >
      {/* Royal Blue HRRY RWA Header */}
      <header className="hd-bar shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back from PDF viewer"
            className="hd-ibtn shrink-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <h2 className="hd-bar-title">{pdf.label}</h2>
        </div>

        {pdfBlob && (
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            aria-label="Download PDF"
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-xs font-bold text-[#3338c9] shadow-xs transition-colors hover:bg-[#ecebff] disabled:opacity-70"
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{downloading ? 'Saving...' : 'Download'}</span>
          </button>
        )}
      </header>

      <div
        ref={stageRef}
        className="flex-1 overflow-x-hidden overflow-y-auto px-2 py-3 sm:px-6 sm:py-5"
      >
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5">
            <Loader2 className="h-8 w-8 animate-spin text-[#3338c9]" />
            <p className="text-xs font-semibold text-[#6e6e7c]">Loading PDF...</p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <AlertCircle className="h-9 w-9 text-rose-500" />
            <div className="max-w-md space-y-1">
              <p className="text-sm font-bold text-[#1f1f2b]">Unable to Open Document</p>
              <p className="text-xs text-[#6e6e7c]">{error}</p>
            </div>
            <button type="button" onClick={loadDocument} className="hd-btn">
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </button>
          </div>
        ) : pdfDoc && numPages > 0 ? (
          <div className="space-y-3 pb-4 sm:space-y-4">
            {Array.from({ length: numPages }, (_, idx) => (
              <PdfPageCanvas
                key={idx + 1}
                pdfDoc={pdfDoc}
                pageNumber={idx + 1}
                targetWidth={targetWidth}
                showCssFallbackWatermark={!watermarkedInPdf}
              />
            ))}
          </div>
        ) : null}
      </div>
    </motion.div>
  );
};
