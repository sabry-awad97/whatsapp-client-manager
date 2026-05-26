/**
 * Shared domain types.
 *
 * These were previously co-located with mock data in `domain/mocks/mock-data.ts`.
 * They are now standalone types with no dependency on any mock data.
 */

import type { MessageStatus } from "@/hooks/use-messages";

export type { MessageStatus };

// ---- Campaign types -------------------------------------------------------

export type CampaignStatus =
  | "draft"
  | "scheduled"
  | "running"
  | "paused"
  | "completed"
  | "failed";

export interface CampaignProgress {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  pending: number;
}

export interface MessageTemplate {
  id: string;
  name: string;
  content: string;
  variables: string[];
  category: string;
}

export interface Recipient {
  id: string;
  phoneNumber: string;
  name?: string;
  status: MessageStatus;
  sentAt?: Date;
  deliveredAt?: Date;
  readAt?: Date;
}

export interface BulkCampaign {
  id: string;
  name: string;
  description?: string;
  template: MessageTemplate;
  clientId: string;
  recipients: Recipient[];
  status: CampaignStatus;
  progress: CampaignProgress;
  createdAt: Date;
  scheduledAt?: Date;
  startedAt?: Date;
  completedAt?: Date;
  estimatedDuration?: number;
}
