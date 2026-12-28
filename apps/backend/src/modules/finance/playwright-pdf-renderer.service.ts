import { execFile } from 'node:child_process';
import { open, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { chromium, type Browser, type Page } from 'playwright';
import { computeFileSha256 } from '../../infrastructure/backup/backup-crypto.util.js';
import type { CalculatedStatementSnapshot } from './financial-statement-calculator.util.js';
import { compileStatementHtml } from './statement-template.util.js';

const execFileAsync = promisify(execFile);

export interface RenderedStatementPdfArtifact {
  pdfPath: string;
  sha256Checksum: string;
  fileSizeBytes: number;
  optimizedBy?: 'qpdf' | 'custom' | 'none';
  cleanup: () => Promise<void>;
}

export type PlaywrightBrowserLauncher = () => Promise<Browser>;
export type PdfArtifactOptimizer = (
  inputPath: string,
  outputPath: string,
) => Promise<boolean>;

export const PLAYWRIGHT_BROWSER_LAUNCHER = Symbol(
  'PLAYWRIGHT_BROWSER_LAUNCHER',
);
export const PDF_ARTIFACT_OPTIMIZER = Symbol('PDF_ARTIFACT_OPTIMIZER');

export const PDF_GENERATION_CONCURRENCY = 1;

async function validatePdfFileStructure(filePath: string): Promise<number> {
  const fileStat = await stat(filePath);
  if (fileStat.size < 16) {
    throw new Error(
      `Rendered PDF failed validation: file size is ${String(fileStat.size)} bytes.`,
    );
  }
  const handle = await open(filePath, 'r');
  try {
    const headerBuf = Buffer.alloc(5);
    await handle.read(headerBuf, 0, 5, 0);
    if (headerBuf.toString('ascii') !== '%PDF-') {
      throw new Error(
        'Rendered PDF failed structural validation: missing %PDF- header.',
      );
    }

    const tailLen = Math.min(fileStat.size, 1024);
    const tailBuf = Buffer.alloc(tailLen);
    await handle.read(tailBuf, 0, tailLen, fileStat.size - tailLen);
    if (!tailBuf.toString('latin1').includes('%%EOF')) {
      throw new Error(
        'Rendered PDF failed structural validation: missing %%EOF marker.',
      );
    }
  } finally {
    await handle.close();
  }
  return fileStat.size;
}

async function defaultQpdfOptimizer(
  inputPath: string,
  outputPath: string,
): Promise<boolean> {
  await execFileAsync(
    'qpdf',
    [
      '--recompress-streams=y',
      '--object-streams=generate',
      '--linearize',
      inputPath,
      outputPath,
    ],
    { timeout: 30_000 },
  );
  return true;
}

function defaultBrowserLauncher(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });
}

function isAllowedInProcessUrl(url: string): boolean {
  return url === 'about:blank' || url.startsWith('data:');
}

/**
 * Off-VPS HTML-to-PDF renderer targeting Playwright Chromium cleanly inside
 * GitHub Actions worker jobs with CONCURRENCY=1, SSRF network isolation, and
 * guaranteed temporary file cleanup hooks.
 */
@Injectable()
export class PlaywrightPdfRendererService {
  private readonly logger = new Logger(PlaywrightPdfRendererService.name);
  private serializeTail: Promise<void> = Promise.resolve();
  private readonly launchBrowser: PlaywrightBrowserLauncher;
  private readonly customOptimizer?: PdfArtifactOptimizer;

  constructor(
    @Optional()
    @Inject(PLAYWRIGHT_BROWSER_LAUNCHER)
    browserLauncher?: PlaywrightBrowserLauncher,
    @Optional()
    @Inject(PDF_ARTIFACT_OPTIMIZER)
    pdfOptimizer?: PdfArtifactOptimizer,
  ) {
    this.launchBrowser = browserLauncher ?? defaultBrowserLauncher;
    this.customOptimizer = pdfOptimizer;
  }

  /**
   * Serializes PDF rendering strictly (CONCURRENCY=1) so worker memory stays bounded.
   */
  renderStatementPdfToTempFile(input: {
    snapshot: CalculatedStatementSnapshot;
    patientPhotoDataUri?: string | null;
    faviconLogoDataUri?: string | null;
    authorityName?: string | null;
    authorityDesignation?: string | null;
    authoritySignatureDataUri?: string | null;
    documentWatermarkDataUri?: string | null;
    documentWatermarkOpacity?: number;
  }): Promise<RenderedStatementPdfArtifact> {
    const task = this.serializeTail.then(() =>
      this.executeSingleRender(input),
    );
    this.serializeTail = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async executeSingleRender(input: {
    snapshot: CalculatedStatementSnapshot;
    patientPhotoDataUri?: string | null;
    faviconLogoDataUri?: string | null;
    authorityName?: string | null;
    authorityDesignation?: string | null;
    authoritySignatureDataUri?: string | null;
    documentWatermarkDataUri?: string | null;
    documentWatermarkOpacity?: number;
  }): Promise<RenderedStatementPdfArtifact> {
    const { html, headerTemplate, footerTemplate } = compileStatementHtml({
      snapshot: input.snapshot,
      patientPhotoDataUri: input.patientPhotoDataUri,
      faviconLogoDataUri: input.faviconLogoDataUri,
      authorityName: input.authorityName,
      authorityDesignation: input.authorityDesignation,
      authoritySignatureDataUri: input.authoritySignatureDataUri,
      documentWatermarkDataUri: input.documentWatermarkDataUri,
      documentWatermarkOpacity: input.documentWatermarkOpacity,
      mode: 'pdf',
    });

    const workDir = await mkdtemp(join(tmpdir(), 'bsf-stmt-pdf-'));
    const pdfPath = join(workDir, 'statement.pdf');
    const cleanup = async () => {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    };

    let browser: Browser | null = null;
    try {
      browser = await this.launchBrowser();
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 794, height: 1123 },
      });
      const page: Page = await context.newPage();

      // SSRF lockdown: permit only inline data: images/fonts and about:blank
      await page.route('**/*', async (route) => {
        const reqUrl = route.request().url();
        if (isAllowedInProcessUrl(reqUrl)) {
          await route.continue();
        } else {
          await route.abort('blockedbyclient');
        }
      });

      await page.setContent(html, { waitUntil: 'load' });
      await page.pdf({
        path: pdfPath,
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate,
        footerTemplate,
        margin: {
          top: '16mm',
          bottom: '18mm',
          left: '10mm',
          right: '10mm',
        },
      });

      await context.close();

      const rawBytes = await validatePdfFileStructure(pdfPath);
      const optimizedPath = join(workDir, 'statement.opt.pdf');
      let optimizedBy: 'qpdf' | 'custom' | 'none' = 'none';

      try {
        const ranCustom = this.customOptimizer
          ? await this.customOptimizer(pdfPath, optimizedPath)
          : await defaultQpdfOptimizer(pdfPath, optimizedPath);
        if (ranCustom) {
          const optBytes = await validatePdfFileStructure(optimizedPath);
          if (optBytes <= rawBytes) {
            await rename(optimizedPath, pdfPath);
            optimizedBy = this.customOptimizer ? 'custom' : 'qpdf';
            this.logger.log(
              `Optimized PDF method=${optimizedBy} rawBytes=${String(rawBytes)} finalBytes=${String(optBytes)}`,
            );
          } else {
            await rm(optimizedPath, { force: true });
          }
        }
      } catch (optError) {
        await rm(optimizedPath, { force: true }).catch(() => undefined);
        const msg =
          optError instanceof Error ? optError.message : String(optError);
        this.logger.warn(
          `PDF post-render optimization skipped (retaining verified Playwright PDF): ${msg}`,
        );
      }

      const finalBytes = await validatePdfFileStructure(pdfPath);
      const { sha256 } = await computeFileSha256(pdfPath);

      return {
        pdfPath,
        sha256Checksum: sha256,
        fileSizeBytes: finalBytes,
        optimizedBy,
        cleanup,
      };
    } catch (error) {
      await cleanup();
      throw error;
    } finally {
      if (browser) {
        await browser.close().catch(() => undefined);
      }
    }
  }
}
