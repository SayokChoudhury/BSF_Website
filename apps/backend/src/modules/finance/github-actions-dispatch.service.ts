import { Injectable, Logger } from '@nestjs/common';
import { getBackendEnv } from '../../config/env.schema.js';

export interface GithubWorkflowDispatchResult {
  configured: boolean;
  dispatched: boolean;
  workflowFile: string;
  targetEnvironment: 'preprod' | 'production';
  message: string;
}

const ALLOWED_WORKFLOW_FILES = new Set([
  'financial-statement-worker.yml',
  'financial-email-worker.yml',
  'financial-statement-scheduler.yml',
  'financial-email-scheduler.yml',
]);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WorkflowDispatchOptions {
  maxJobs?: number;
  skipCampaignEnsure?: boolean;
  campaignId?: string;
  deliveryJobId?: string;
}

/**
 * Triggers GitHub Actions workflow_dispatch runs strictly server-side using a scoped PAT.
 * Never logs or returns GITHUB_ACTIONS_DISPATCH_TOKEN in API responses.
 */
@Injectable()
export class GithubActionsDispatchService {
  private readonly logger = new Logger(GithubActionsDispatchService.name);

  async dispatchStatementWorker(
    options?: Pick<WorkflowDispatchOptions, 'maxJobs'>,
  ): Promise<GithubWorkflowDispatchResult> {
    const env = getBackendEnv();
    return this.dispatchWorkflow(env.GITHUB_STATEMENT_WORKFLOW_FILE, options);
  }

  async dispatchEmailWorker(
    options?: WorkflowDispatchOptions,
  ): Promise<GithubWorkflowDispatchResult> {
    const env = getBackendEnv();
    return this.dispatchWorkflow(env.GITHUB_EMAIL_WORKFLOW_FILE, options);
  }

  async dispatchWorkflow(
    workflowFile: string,
    options?: WorkflowDispatchOptions,
  ): Promise<GithubWorkflowDispatchResult> {
    const env = getBackendEnv();
    const targetEnvironment = env.GITHUB_TARGET_ENVIRONMENT;

    if (!ALLOWED_WORKFLOW_FILES.has(workflowFile)) {
      return {
        configured: true,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message: 'Requested workflow filename is not in the financial allowlist.',
      };
    }

    const token = env.GITHUB_ACTIONS_DISPATCH_TOKEN.trim();
    const owner = env.GITHUB_REPOSITORY_OWNER.trim();
    const repo = env.GITHUB_REPOSITORY_NAME.trim();
    const ref = env.GITHUB_WORKFLOW_REF.trim();

    if (!token || !owner || !repo) {
      return {
        configured: false,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message:
          'GitHub Actions dispatch token/repository is not configured on the backend host; queued jobs await scheduled cron or CLI execution.',
      };
    }

    const campaignId = options?.campaignId?.trim();
    const deliveryJobId = options?.deliveryJobId?.trim();
    if (campaignId && !UUID_REGEX.test(campaignId)) {
      return {
        configured: true,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message: 'Invalid campaignId format; dispatch aborted.',
      };
    }
    if (deliveryJobId && !UUID_REGEX.test(deliveryJobId)) {
      return {
        configured: true,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message: 'Invalid deliveryJobId format; dispatch aborted.',
      };
    }

    const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'BSF-Backend-Dispatcher',
        },
        body: JSON.stringify({
          ref,
          inputs: {
            target_environment: targetEnvironment,
            ...(options?.maxJobs
              ? { max_jobs: String(options.maxJobs) }
              : {}),
            ...(options?.skipCampaignEnsure === true
              ? { skip_campaign_ensure: 'true' }
              : {}),
            ...(campaignId ? { campaign_id: campaignId } : {}),
            ...(deliveryJobId ? { delivery_job_id: deliveryJobId } : {}),
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (response.status === 204 || response.ok) {
        this.logger.log(
          `Dispatched workflow=${workflowFile} env=${targetEnvironment} status=${String(response.status)}`,
        );
        return {
          configured: true,
          dispatched: true,
          workflowFile,
          targetEnvironment,
          message: `Triggered ${workflowFile} for ${targetEnvironment}.`,
        };
      }

      this.logger.warn(
        `GitHub workflow_dispatch failed workflow=${workflowFile} env=${targetEnvironment} status=${String(response.status)}`,
      );
      return {
        configured: true,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message: `GitHub Actions returned HTTP ${String(response.status)}; queued jobs remain safely persisted for retry or cron pickup.`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.name : 'FetchError';
      this.logger.warn(
        `GitHub workflow_dispatch request error workflow=${workflowFile} env=${targetEnvironment} err=${msg}`,
      );
      return {
        configured: true,
        dispatched: false,
        workflowFile,
        targetEnvironment,
        message:
          'GitHub Actions dispatch timed out or failed transiently; queued jobs remain safely persisted in PostgreSQL.',
      };
    }
  }
}
