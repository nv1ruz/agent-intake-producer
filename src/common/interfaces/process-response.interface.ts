export const EProcessStatus = {
  SUCCESS: 'success',
  INVALID: 'invalid',
  ERROR: 'error',
} as const;

export type EProcessStatus = (typeof EProcessStatus)[keyof typeof EProcessStatus];

export interface IProcessIssue {
  code: string;
  message: string;
  path?: string;
}

export interface IProcessResponse<T = unknown> {
  status: EProcessStatus;
  message: string;
  data?: T;
  issues?: IProcessIssue[];
}
