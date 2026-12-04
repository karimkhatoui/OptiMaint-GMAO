import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';

interface ExportPdfOptions {
  fitSinglePage?: boolean;
}

function sanitizePdfFilename(filename: string): string {
  const cleaned = filename.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

async function waitForImages(container: HTMLElement): Promise<void> {
  const images = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    images.map(async (img) => {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          const onDone = () => {
            img.removeEventListener('load', onDone);
            img.removeEventListener('error', onDone);
            resolve();
          };
          img.addEventListener('load', onDone);
          img.addEventListener('error', onDone);
        });
      }
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // Ignore decode failures for broken or cross-origin assets
        }
      }
    })
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossible de charger l’aperçu image pour le PDF.'));
    img.src = src;
  });
}

export async function exportElementToPdf(
  element: HTMLElement,
  filename: string,
  options: ExportPdfOptions = {}
): Promise<void> {
  const { fitSinglePage = true } = options;

  await waitForImages(element);

  const captureWidth = fitSinglePage ? Math.max(element.offsetWidth, 884) : element.offsetWidth;
  const dataUrl = await toPng(element, {
    pixelRatio: 2,
    backgroundColor: '#ffffff',
    cacheBust: true,
    skipFonts: true,
    width: captureWidth,
    style: fitSinglePage
      ? {
          width: `${captureWidth}px`,
          maxWidth: `${captureWidth}px`,
        }
      : undefined,
  });

  const img = await loadImage(dataUrl);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const maxW = pageWidth - margin * 2;
  const maxH = pageHeight - margin * 2;

  if (fitSinglePage) {
    const ratio = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
    const drawW = img.naturalWidth * ratio;
    const drawH = img.naturalHeight * ratio;
    const x = (pageWidth - drawW) / 2;
    const y = margin;
    pdf.addImage(dataUrl, 'PNG', x, y, drawW, drawH, undefined, 'FAST');
  } else {
    const drawW = maxW;
    const drawH = (img.naturalHeight * drawW) / img.naturalWidth;
    let heightLeft = drawH;
    let position = margin;

    pdf.addImage(dataUrl, 'PNG', margin, position, drawW, drawH, undefined, 'FAST');
    pdf.setFillColor(255, 255, 255);
    pdf.rect(0, 0, pageWidth, margin, 'F');
    pdf.rect(0, pageHeight - margin, pageWidth, margin, 'F');
    heightLeft -= maxH;

    while (heightLeft > 1) {
      pdf.addPage();
      position -= maxH;
      pdf.addImage(dataUrl, 'PNG', margin, position, drawW, drawH, undefined, 'FAST');
      pdf.setFillColor(255, 255, 255);
      pdf.rect(0, 0, pageWidth, margin, 'F');
      pdf.rect(0, pageHeight - margin, pageWidth, margin, 'F');
      heightLeft -= maxH;
    }
  }

  pdf.save(sanitizePdfFilename(filename));
}

export async function triggerPrintOrPdf(
  element: HTMLElement,
  filename: string,
  options: ExportPdfOptions = {}
): Promise<'printed_and_exported' | 'exported'> {
  await exportElementToPdf(element, filename, options);

  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }

  if (!isInIframe) {
    window.print();
    return 'printed_and_exported';
  }

  return 'exported';
}
