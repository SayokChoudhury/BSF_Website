import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, type INestApplication } from '@nestjs/common';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';

const logger = new Logger('AdminUiHosting');
const STATIC_ASSET_EXTENSION_REGEX =
  /\.(js|mjs|cjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|json|webmanifest|txt|xml)$/i;

export function resolveAdminUiDistDir(): string | null {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(process.cwd(), 'admin-ui/dist'),
    resolve(currentDir, '../../../admin-ui/dist'),
    resolve(currentDir, '../../../../admin-ui/dist'),
  ];

  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'index.html'))) {
      return candidate;
    }
  }

  return null;
}

/**
 * Serves the compiled React/Vite Admin SPA at /admin with SPA history fallback.
 */
export function configureAdminUiHosting(app: INestApplication): boolean {
  const distDir = resolveAdminUiDistDir();
  if (!distDir) {
    logger.warn(
      'Admin UI dist/index.html not found; skipping /admin static hosting.',
    );
    return false;
  }

  const indexHtmlPath = join(distDir, 'index.html');
  const assetsDirPrefix = `${join(distDir, 'assets')}${sep}`;
  app.use(
    '/admin',
    express.static(distDir, {
      index: false,
      redirect: false,
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store');
          return;
        }
        // Vite writes content-hashed JS/CSS/font bundles under dist/assets/.
        if (filePath.startsWith(assetsDirPrefix)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );

  app.use(
    '/admin',
    (req: Request, res: Response, next: NextFunction): void => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (
        req.path.startsWith('/assets/') ||
        STATIC_ASSET_EXTENSION_REGEX.test(req.path)
      ) {
        next();
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(indexHtmlPath);
    },
  );

  logger.log(`Serving Admin UI SPA from ${distDir} at /admin`);
  return true;
}
