/**
 * Campaign Management Hook
 *
 * Campaigns are managed entirely in-memory (TanStack Query cache).
 * There is no mock data — the store starts empty and is populated by
 * user actions (create, start, pause, stop, delete).
 *
 * Sending is wired to `wa.sendText` via the message hook; the campaign
 * runner dispatches individual messages and updates progress in the cache.
 */

import * as wa from "@/lib/whatsapp/client";
import {
  type BulkCampaign,
  type CampaignStatus,
  type MessageTemplate,
} from "@/domain/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type { BulkCampaign, CampaignStatus, MessageTemplate };

// ============================================================================
// QUERY KEYS
// ============================================================================

export const campaignKeys = {
  all: ["campaigns"] as const,
  lists: () => [...campaignKeys.all, "list"] as const,
  list: (filters?: CampaignFilters) =>
    [...campaignKeys.lists(), filters] as const,
  details: () => [...campaignKeys.all, "detail"] as const,
  detail: (id: string) => [...campaignKeys.details(), id] as const,
  templates: ["templates"] as const,
};

// ============================================================================
// TYPES
// ============================================================================

export interface CampaignFilters {
  status?: CampaignStatus;
  clientId?: string;
  search?: string;
}

export interface CreateCampaignInput {
  name: string;
  description?: string;
  templateId: string;
  clientId: string;
  recipients: Array<{ id: string; phoneNumber: string; name?: string }>;
  scheduledAt?: Date;
}

export interface UpdateCampaignInput {
  id: string;
  name?: string;
  description?: string;
  status?: CampaignStatus;
}

// ============================================================================
// IN-MEMORY STORE
// The query cache is the store. All mutations write directly to it.
// ============================================================================

const RAW_CAMPAIGNS_KEY = ["campaigns", "__raw"] as const;
const RAW_TEMPLATES_KEY = ["templates", "__raw"] as const;

// Seed a few starter templates so the UI isn't completely empty.
const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: "tpl-welcome",
    name: "Welcome Message",
    content: "Hi {{name}}, welcome! We're glad to have you.",
    variables: ["name"],
    category: "onboarding",
  },
  {
    id: "tpl-followup",
    name: "Follow-up",
    content: "Hi {{name}}, just checking in. Let us know if you need anything.",
    variables: ["name"],
    category: "engagement",
  },
  {
    id: "tpl-promo",
    name: "Promotion",
    content: "Hi {{name}}, we have a special offer just for you: {{offer}}.",
    variables: ["name", "offer"],
    category: "marketing",
  },
];

// ============================================================================
// HOOKS
// ============================================================================

export function useCampaigns(filters?: CampaignFilters) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: campaignKeys.list(filters),
    queryFn: (): BulkCampaign[] => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];

      let result = all;
      if (filters?.status) {
        result = result.filter((c) => c.status === filters.status);
      }
      if (filters?.clientId) {
        result = result.filter((c) => c.clientId === filters.clientId);
      }
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        result = result.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.description?.toLowerCase().includes(q),
        );
      }
      return result.sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
    },
    staleTime: Infinity,
  });
}

export function useCampaign(id: string) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: campaignKeys.detail(id),
    queryFn: (): BulkCampaign | null => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];
      return all.find((c) => c.id === id) ?? null;
    },
    enabled: !!id,
    staleTime: Infinity,
  });
}

export function useTemplates() {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: campaignKeys.templates,
    queryFn: (): MessageTemplate[] => {
      const stored =
        queryClient.getQueryData<MessageTemplate[]>(RAW_TEMPLATES_KEY);
      if (!stored) {
        // Seed defaults on first access.
        queryClient.setQueryData(RAW_TEMPLATES_KEY, DEFAULT_TEMPLATES);
        return DEFAULT_TEMPLATES;
      }
      return stored;
    },
    staleTime: Infinity,
  });
}

// ---- Helpers ---------------------------------------------------------------

function writeCampaigns(
  queryClient: ReturnType<typeof useQueryClient>,
  updater: (prev: BulkCampaign[]) => BulkCampaign[],
) {
  queryClient.setQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY, (prev = []) =>
    updater(prev),
  );
  queryClient.invalidateQueries({ queryKey: campaignKeys.lists() });
}

// ---- Mutations -------------------------------------------------------------

export function useCreateCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateCampaignInput): Promise<BulkCampaign> => {
      const templates =
        queryClient.getQueryData<MessageTemplate[]>(RAW_TEMPLATES_KEY) ??
        DEFAULT_TEMPLATES;
      const template = templates.find((t) => t.id === input.templateId);
      if (!template) throw new Error("Template not found");

      const campaign: BulkCampaign = {
        id: crypto.randomUUID(),
        name: input.name,
        description: input.description,
        template,
        clientId: input.clientId,
        recipients: input.recipients.map((r) => ({
          ...r,
          status: "pending" as const,
        })),
        status: input.scheduledAt ? "scheduled" : "draft",
        progress: {
          total: input.recipients.length,
          sent: 0,
          delivered: 0,
          read: 0,
          failed: 0,
          pending: input.recipients.length,
        },
        createdAt: new Date(),
        scheduledAt: input.scheduledAt,
      };

      return campaign;
    },
    onSuccess: (campaign) => {
      writeCampaigns(queryClient, (prev) => [campaign, ...prev]);
      queryClient.setQueryData(campaignKeys.detail(campaign.id), campaign);
    },
  });
}

export function useUpdateCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: UpdateCampaignInput): Promise<BulkCampaign> => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];
      const existing = all.find((c) => c.id === input.id);
      if (!existing) throw new Error(`Campaign ${input.id} not found`);
      return { ...existing, ...input };
    },
    onSuccess: (updated) => {
      writeCampaigns(queryClient, (prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      queryClient.setQueryData(campaignKeys.detail(updated.id), updated);
    },
  });
}

export function useDeleteCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      writeCampaigns(queryClient, (prev) => prev.filter((c) => c.id !== id));
    },
  });
}

export function useStartCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<BulkCampaign> => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];
      const campaign = all.find((c) => c.id === id);
      if (!campaign) throw new Error("Campaign not found");
      return {
        ...campaign,
        status: "running",
        startedAt: campaign.startedAt ?? new Date(),
      };
    },
    onSuccess: (updated) => {
      writeCampaigns(queryClient, (prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      queryClient.setQueryData(campaignKeys.detail(updated.id), updated);
      // Kick off the async sender in the background.
      runCampaign(updated, queryClient);
    },
  });
}

export function usePauseCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<BulkCampaign> => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];
      const campaign = all.find((c) => c.id === id);
      if (!campaign) throw new Error("Campaign not found");
      return { ...campaign, status: "paused" };
    },
    onSuccess: (updated) => {
      writeCampaigns(queryClient, (prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      queryClient.setQueryData(campaignKeys.detail(updated.id), updated);
    },
  });
}

export function useStopCampaign() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<BulkCampaign> => {
      const all =
        queryClient.getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY) ?? [];
      const campaign = all.find((c) => c.id === id);
      if (!campaign) throw new Error("Campaign not found");
      return { ...campaign, status: "completed", completedAt: new Date() };
    },
    onSuccess: (updated) => {
      writeCampaigns(queryClient, (prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c)),
      );
      queryClient.setQueryData(campaignKeys.detail(updated.id), updated);
    },
  });
}

// ============================================================================
// CAMPAIGN RUNNER
// Sends messages one by one via wa.sendText and updates progress in cache.
// Stops when the campaign is no longer "running" in the cache.
// ============================================================================

async function runCampaign(
  campaign: BulkCampaign,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  const pendingRecipients = campaign.recipients.filter(
    (r) => r.status === "pending",
  );

  for (const recipient of pendingRecipients) {
    // Check if the campaign was paused or stopped.
    const current = queryClient
      .getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY)
      ?.find((c) => c.id === campaign.id);

    if (!current || current.status !== "running") break;

    // Personalise the message content.
    const text = campaign.template.content.replace(
      /\{\{name\}\}/g,
      recipient.name ?? recipient.phoneNumber,
    );

    try {
      await wa.sendText(recipient.phoneNumber, text);

      // Update recipient status and progress counters.
      queryClient.setQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY, (prev = []) =>
        prev.map((c) => {
          if (c.id !== campaign.id) return c;
          return {
            ...c,
            recipients: c.recipients.map((r) =>
              r.id === recipient.id
                ? { ...r, status: "sent" as const, sentAt: new Date() }
                : r,
            ),
            progress: {
              ...c.progress,
              sent: c.progress.sent + 1,
              pending: c.progress.pending - 1,
            },
          };
        }),
      );
    } catch {
      queryClient.setQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY, (prev = []) =>
        prev.map((c) => {
          if (c.id !== campaign.id) return c;
          return {
            ...c,
            recipients: c.recipients.map((r) =>
              r.id === recipient.id ? { ...r, status: "failed" as const } : r,
            ),
            progress: {
              ...c.progress,
              failed: c.progress.failed + 1,
              pending: c.progress.pending - 1,
            },
          };
        }),
      );
    }

    queryClient.invalidateQueries({ queryKey: campaignKeys.lists() });
    queryClient.invalidateQueries({
      queryKey: campaignKeys.detail(campaign.id),
    });

    // Respect a 1-second rate limit between messages.
    await new Promise((r) => setTimeout(r, 1000));
  }

  // Mark completed if we finished all recipients.
  const final = queryClient
    .getQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY)
    ?.find((c) => c.id === campaign.id);

  if (final?.status === "running" && final.progress.pending === 0) {
    queryClient.setQueryData<BulkCampaign[]>(RAW_CAMPAIGNS_KEY, (prev = []) =>
      prev.map((c) =>
        c.id === campaign.id
          ? { ...c, status: "completed", completedAt: new Date() }
          : c,
      ),
    );
    queryClient.invalidateQueries({ queryKey: campaignKeys.lists() });
  }
}

// ============================================================================
// REALTIME HOOK (no-op — progress updates come from runCampaign above)
// ============================================================================

export function useCampaignRealtime(_campaignId: string | null) {
  return null;
}

// ============================================================================
// COMPOUND HOOK
// ============================================================================

export function useCampaignManagement(filters?: CampaignFilters) {
  const campaignsQuery = useCampaigns(filters);
  const templatesQuery = useTemplates();
  const createMutation = useCreateCampaign();
  const updateMutation = useUpdateCampaign();
  const deleteMutation = useDeleteCampaign();
  const startMutation = useStartCampaign();
  const pauseMutation = usePauseCampaign();
  const stopMutation = useStopCampaign();

  return {
    campaigns: campaignsQuery.data ?? [],
    isLoading: campaignsQuery.isLoading,
    isError: campaignsQuery.isError,
    error: campaignsQuery.error,
    refetch: campaignsQuery.refetch,

    templates: templatesQuery.data ?? [],
    isLoadingTemplates: templatesQuery.isLoading,

    createCampaign: createMutation.mutate,
    createCampaignAsync: createMutation.mutateAsync,
    isCreating: createMutation.isPending,

    updateCampaign: updateMutation.mutate,
    updateCampaignAsync: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,

    deleteCampaign: deleteMutation.mutate,
    deleteCampaignAsync: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,

    startCampaign: startMutation.mutate,
    startCampaignAsync: startMutation.mutateAsync,
    isStarting: startMutation.isPending,

    pauseCampaign: pauseMutation.mutate,
    pauseCampaignAsync: pauseMutation.mutateAsync,
    isPausing: pauseMutation.isPending,

    stopCampaign: stopMutation.mutate,
    stopCampaignAsync: stopMutation.mutateAsync,
    isStopping: stopMutation.isPending,
  };
}
