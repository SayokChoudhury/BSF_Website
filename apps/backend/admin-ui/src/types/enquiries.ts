import type { EnquiryCategory } from '@/types/dashboard';

export type EnquiryStatus =
  | 'NEW'
  | 'CONTACTED'
  | 'FOLLOW_UP_REQUIRED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CLOSED';

export interface StaffActorRef {
  id: string;
  email: string;
  fullName: string;
}

export interface EnquiryFollowUpView {
  id: string;
  enquiryId: string;
  note: string;
  previousStatus: EnquiryStatus | null;
  newStatus: EnquiryStatus | null;
  followUpDate: string | null;
  createdAt: string;
  author: StaffActorRef;
}

export interface AdminEnquiryListItemView {
  id: string;
  referenceCode: string;
  enquirerName: string;
  relationship: string;
  phone: string;
  email: string | null;
  preferredContactMethod: string;
  category: EnquiryCategory;
  status: EnquiryStatus;
  assignedToId: string | null;
  assignedTo: StaffActorRef | null;
  followUpCount: number;
  sourcePage: string | null;
  consentGiven: boolean;
  consentAt: string;
  retentionExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminEnquiryDetailView extends AdminEnquiryListItemView {
  message: string;
  followUps: EnquiryFollowUpView[];
}

export type EnquiryStatusFilter = EnquiryStatus | 'PENDING' | '';

export interface EnquiryFilterParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: EnquiryStatusFilter;
  category?: EnquiryCategory | '';
  assignedTo?: string;
  fromDate?: string;
  toDate?: string;
}
