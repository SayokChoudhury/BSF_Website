export interface AuthenticatedUserView {
  id: string;
  email: string;
  fullName: string;
  lastLoginAt: string | null;
  roles: string[];
  permissions: string[];
}

export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ValidationIssueDetail {
  field: string;
  message: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ValidationIssueDetail[];
  };
}
