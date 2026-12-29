export type StepType =
  | 'email'
  | 'sms'
  | 'in_app'
  | 'push'
  | 'chat'
  | 'tool'
  | 'digest'
  | 'trigger'
  | 'delay'
  | 'custom'
  | 'throttle'
  | 'http_request'
  | '';

export type StepRunNonFinalStatus = 'pending' | 'queued' | 'running' | 'delayed';
export type StepRunFinalStatus = 'completed' | 'failed' | 'canceled' | 'merged' | 'skipped';
export type StepRunStatus = StepRunNonFinalStatus | StepRunFinalStatus;

/**
 * Workflow run lifecycle status passed through WorkflowRunService to the run's traces and the
 * Mongo delivery lifecycle.
 */
export enum WorkflowRunStatusEnum {
  /**
   * @deprecated please use processing instead nv-6562
   */
  PENDING = 'pending',
  PROCESSING = 'processing',
  /**
   * @deprecated please use COMPLETED instead nv-6562
   */
  SUCCESS = 'success',
  COMPLETED = 'completed',
  ERROR = 'error',
}
