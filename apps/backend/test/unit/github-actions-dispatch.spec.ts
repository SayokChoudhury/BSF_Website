import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '4000',
  APP_URL: 'http://localhost:4000',
  DATABASE_URL: 'postgresql://bsf:test@127.0.0.1:5432/bsf_test_db',
  FRONTEND_ORIGIN: 'http://localhost:3000',
  SESSION_SECRET: 'a'.repeat(32),
  PREVIEW_SECRET: 'b'.repeat(32),
  REVALIDATE_WEBHOOK_URL: 'http://localhost:3000/api/revalidate',
  REVALIDATE_SECRET: 'c'.repeat(32),
  STORAGE_ENDPOINT: 'http://localhost:9000',
  STORAGE_REGION: 'us-east-1',
  STORAGE_BUCKET: 'bsf-media',
  STORAGE_ACCESS_KEY: 'bsf_s3_admin',
  STORAGE_SECRET_KEY: 'bsf_s3_dev_pass',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:9000/bsf-media',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  MAIL_FROM: 'no-reply@bsf.local',
  ADMIN_NOTIFICATION_EMAIL: 'notifications@bsf.local',
  INITIAL_SUPER_ADMIN_EMAIL: 'super@bsf.local',
  INITIAL_SUPER_ADMIN_PASSWORD: 'StrongPassword123!',
};

describe('Step 64 Milestone 8 — GitHub Actions Dispatch Service & 4 Workflow Definitions', () => {
  beforeEach(() => {
    vi.resetModules();
    for (const [key, value] of Object.entries(BASE_ENV)) {
      vi.stubEnv(key, value);
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns configured=false gracefully when GITHUB_ACTIONS_DISPATCH_TOKEN is unset', async () => {
    vi.stubEnv('GITHUB_ACTIONS_DISPATCH_TOKEN', '');
    vi.stubEnv('GITHUB_REPOSITORY_OWNER', '');
    vi.stubEnv('GITHUB_REPOSITORY_NAME', '');

    const { GithubActionsDispatchService } = await import(
      '../../src/modules/finance/github-actions-dispatch.service.js'
    );
    const service = new GithubActionsDispatchService();
    const res = await service.dispatchStatementWorker();

    expect(res.configured).toBe(false);
    expect(res.dispatched).toBe(false);
    expect(res.workflowFile).toBe('financial-statement-worker.yml');
    expect(res.targetEnvironment).toBe('preprod');
  });

  it('triggers GitHub workflow_dispatch REST API cleanly without exposing PAT in result', async () => {
    vi.stubEnv('GITHUB_ACTIONS_DISPATCH_TOKEN', 'github_pat_super_secret_123');
    vi.stubEnv('GITHUB_REPOSITORY_OWNER', 'bsf-org');
    vi.stubEnv('GITHUB_REPOSITORY_NAME', 'BSF_Website');
    vi.stubEnv('GITHUB_WORKFLOW_REF', 'master');
    vi.stubEnv('GITHUB_TARGET_ENVIRONMENT', 'preprod');

    const fetchMock = vi.fn().mockResolvedValue({
      status: 204,
      ok: true,
    });
    vi.stubGlobal('fetch', fetchMock);

    const { GithubActionsDispatchService } = await import(
      '../../src/modules/finance/github-actions-dispatch.service.js'
    );
    const service = new GithubActionsDispatchService();

    const blocked = await service.dispatchWorkflow('evil-workflow.yml');
    expect(blocked.dispatched).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const res = await service.dispatchStatementWorker({ maxJobs: 25 });
    expect(res).toEqual({
      configured: true,
      dispatched: true,
      workflowFile: 'financial-statement-worker.yml',
      targetEnvironment: 'preprod',
      message: 'Triggered financial-statement-worker.yml for preprod.',
    });
    expect(JSON.stringify(res)).not.toContain('github_pat_super_secret_123');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/bsf-org/BSF_Website/actions/workflows/financial-statement-worker.yml/dispatches',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer github_pat_super_secret_123',
        }),
        body: JSON.stringify({
          ref: 'master',
          inputs: { target_environment: 'preprod', max_jobs: '25' },
        }),
      }),
    );

    fetchMock.mockRejectedValueOnce(new Error('Network timeout'));
    const failedRes = await service.dispatchEmailWorker({
      skipCampaignEnsure: true,
      campaignId: '11111111-1111-4111-8111-111111111111',
      deliveryJobId: '22222222-2222-4222-8222-222222222222',
    });
    expect(failedRes.configured).toBe(true);
    expect(failedRes.dispatched).toBe(false);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.github.com/repos/bsf-org/BSF_Website/actions/workflows/financial-email-worker.yml/dispatches',
      expect.objectContaining({
        body: JSON.stringify({
          ref: 'master',
          inputs: {
            target_environment: 'preprod',
            skip_campaign_ensure: 'true',
            campaign_id: '11111111-1111-4111-8111-111111111111',
            delivery_job_id: '22222222-2222-4222-8222-222222222222',
          },
        }),
      }),
    );

    const callsBeforeInvalid = fetchMock.mock.calls.length;
    const invalidRes = await service.dispatchEmailWorker({
      deliveryJobId: 'not-a-uuid',
    });
    expect(invalidRes.dispatched).toBe(false);
    expect(fetchMock.mock.calls.length).toBe(callsBeforeInvalid);
  });

  it('ships all 4 hardened financial GitHub Actions workflows cleanly off-VPS', () => {
    const workflowsDir = resolve(import.meta.dirname, '../../../../.github/workflows');
    const files = [
      'financial-statement-scheduler.yml',
      'financial-statement-worker.yml',
      'financial-email-scheduler.yml',
      'financial-email-worker.yml',
    ];

    for (const file of files) {
      const fullPath = resolve(workflowsDir, file);
      expect(existsSync(fullPath)).toBe(true);
      const raw = readFileSync(fullPath, 'utf8');
      expect(raw).toContain('runs-on: ubuntu-latest');
      expect(raw).toContain('target_environment');
      expect(raw).toContain('BSF_DATABASE_URL');
      expect(raw).not.toContain('upload-artifact');
    }

    const stmtSched = readFileSync(
      resolve(workflowsDir, 'financial-statement-scheduler.yml'),
      'utf8',
    );
    expect(stmtSched).toContain('cron: "7 5 1 * *"');
    expect(stmtSched).toContain('actions: write');
    expect(stmtSched).toContain('.filter((l) => l.startsWith("{"))');

    const stmtWorker = readFileSync(
      resolve(workflowsDir, 'financial-statement-worker.yml'),
      'utf8',
    );
    expect(stmtWorker).toContain('playwright install chromium');
    expect(stmtWorker).toContain('~/.cache/ms-playwright');
    expect(stmtWorker).toContain('worker:statements');

    const emailSched = readFileSync(
      resolve(workflowsDir, 'financial-email-scheduler.yml'),
      'utf8',
    );
    expect(emailSched).toContain('cron: "7 7 1 * *"');
    expect(emailSched).toContain('cron: "15 0 * * *"');
    expect(emailSched).toContain('worker:email-reconcile');
    expect(emailSched).toContain('.filter((l) => l.startsWith("{"))');
    expect(emailSched).toContain('skip_campaign_ensure="$skip_ensure"');

    const emailWorker = readFileSync(
      resolve(workflowsDir, 'financial-email-worker.yml'),
      'utf8',
    );
    expect(emailWorker).toContain('BSF_RESEND_API_KEY');
    expect(emailWorker).toContain('worker:emails');
    expect(emailWorker).toContain('skip_campaign_ensure:');
    expect(emailWorker).toContain('--skip-campaign-ensure');
    expect(emailWorker).toContain('campaign_id:');
    expect(emailWorker).toContain('--campaign-id=');
    expect(emailWorker).toContain('delivery_job_id:');
    expect(emailWorker).toContain('--delivery-job-id=');
  });
});
