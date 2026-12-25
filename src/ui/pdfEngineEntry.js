import * as pdfjsLib from 'pdfjs-dist/build/pdf.min.mjs';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';

// Run PDF.js via in-bundle fake worker so MCP Apps CSP never requires worker-src blob:
globalThis.pdfjsWorker = pdfjsWorker;

export { pdfjsLib };
