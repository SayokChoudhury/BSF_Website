import { Injectable, Logger } from '@nestjs/common';
import { getBackendEnv } from '../../config/env.schema.js';

@Injectable()
export class RevalidationService {
  private readonly logger = new Logger(RevalidationService.name);
  private readonly webhookUrl: string;
  private readonly secret: string;

  constructor() {
    const env = getBackendEnv();
    this.webhookUrl = env.REVALIDATE_WEBHOOK_URL;
    this.secret = env.REVALIDATE_SECRET;
  }

  /**
   * Notifies the public Next.js frontend to revalidate cached ISR tags.
   * Never throws so an unreachable frontend never fails an admin CMS mutation.
   */
  async revalidateTags(tags: string[]): Promise<boolean> {
    const uniqueTags = Array.from(
      new Set(tags.map((t) => t.trim()).filter((t) => t.length > 0)),
    );

    if (uniqueTags.length === 0) {
      return true;
    }

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await fetch(this.webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-revalidate-secret': this.secret,
          },
          body: JSON.stringify({ tags: uniqueTags }),
          signal: AbortSignal.timeout(8000),
        });

        if (response.ok) {
          this.logger.log(
            `Frontend cache revalidated for tags [${uniqueTags.join(', ')}]`,
          );
          return true;
        }

        if (attempt === 1 && response.status >= 500) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }

        this.logger.warn(
          `Frontend revalidation returned HTTP ${response.status} for tags [${uniqueTags.join(', ')}]`,
        );
        return false;
      } catch (error) {
        if (attempt === 1) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        const msg = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Frontend revalidation skipped (unreachable) for tags [${uniqueTags.join(', ')}]: ${msg}`,
        );
        return false;
      }
    }

    return false;
  }
}
