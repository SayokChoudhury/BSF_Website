import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { chromium, type Browser, type Page } from 'playwright';
import { computeFileSha256 } from '../../infrastructure/backup/backup-crypto.util.js';
import type { CalculatedStatementSnapshot } from './financial-statement-calculator.util.js';
import { compileStatementHtml } from './statement-template.util.js';

export interface RenderedStatementPdfArtifact {
  pdfPath: string;
  sha256Checksum: string;
  fileSizeBytes: number;
  cleanup: () => Promise<void>;
}

export type PlaywrightBrowserLauncher = () => Promise<Browser>;

export const PLAYWRIGHT_BROWSER_LAUNCHER = Symbol(
  'PLAYWRIGHT_BROWSER_LAUNCHER',
);

export const PDF_GENERATION_CONCURRENCY = 1;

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
  private serializeTail: Promise<void> = Promise.resolve();
  private readonly launchBrowser: PlaywrightBrowserLauncher;

  constructor(
    @Optional()
    @Inject(PLAYWRIGHT_BROWSER_LAUNCHER)
    browserLauncher?: PlaywrightBrowserLauncher,
  ) {
    this.launchBrowser = browserLauncher ?? defaultBrowserLauncher;
  }

  /**
   * Serializes PDF rendering strictly (CONCURRENCY=1) so worker memory stays bounded.
   */
  renderStatementPdfToTempFile(input: {
    snapshot: CalculatedStatementSnapshot;
    patientPhotoDataUri?: string | null;
    faviconLogoDataUri?: string | null;
    chairmanName?: string | null;
    chairmanSignatureDataUri?: string | null;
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
    chairmanName?: string | null;
    chairmanSignatureDataUri?: string | null;
  }): Promise<RenderedStatementPdfArtifact> {
    const { html, headerTemplate, footerTemplate } = compileStatementHtml({
      snapshot: input.snapshot,
      patientPhotoDataUri: input.patientPhotoDataUri,
      faviconLogoDataUri: input.faviconLogoDataUri,
      chairmanName: input.chairmanName,
      chairmanSignatureDataUri: input.chairmanSignatureDataUri,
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

      const [{ sha256 }, fileStat] = await Promise.all([
        computeFileSha256(pdfPath),
        stat(pdfPath),
      ]);

      return {
        pdfPath,
        sha256Checksum: sha256,
        fileSizeBytes: fileStat.size,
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
