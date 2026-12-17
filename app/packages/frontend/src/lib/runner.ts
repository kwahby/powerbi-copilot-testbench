/**
 * Deployment settings baked into the build. deploy/deploy.py writes them to
 * packages/frontend/.env.production.local; local development uses the defaults.
 */
const env = import.meta.env;

function setting(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The Fabric notebook that processes requests queued in this app and writes results back. */
export const RUNNER_NOTEBOOK_NAME = setting(env.VITE_RUNNER_NOTEBOOK_NAME) || 'nb_copilot_test_runner';

/** Link to the runner notebook in Fabric; the link is hidden while empty. */
export const RUNNER_NOTEBOOK_URL = setting(env.VITE_RUNNER_NOTEBOOK_URL);

/** How the runner is started (shown to users while work waits for it). */
export const RUNNER_SCHEDULE_HINT =
  setting(env.VITE_RUNNER_SCHEDULE_HINT) || 'Queued work starts at the next scheduled check of the queue poller notebook.';