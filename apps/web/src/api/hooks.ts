import {
  advisorySchema,
  analysisSchema,
  discoverSkillsResultSchema,
  externalSkillSchema,
  skillCheckResultSchema,
  skillContentSchema,
  skillDiffSchema,
  skillsOverviewSchema,
  autofixSchema,
  componentStatusSchema,
  developerSchema,
  bulkFindingResultSchema,
  bulkRunResultSchema,
  bulkRunSchema,
  createRunSchema,
  dashboardSchema,
  deliveryResultSchema,
  findingSchema,
  findingsSettingsSchema,
  fixSchema,
  githubInstallLinkSchema,
  githubManifestResponseSchema,
  githubStatusSchema,
  hardenedImagesSchema,
  imageCheckSchema,
  llmSchema,
  llmTestResultSchema,
  meSchema,
  notificationLogSchema,
  okSchema,
  promptSchema,
  resourceSchema,
  runDiffSchema,
  runEventRecordSchema,
  runSchema,
  sandboxEntrySchema,
  scheduleSchema,
  setupStatusSchema,
  sourceSchema,
  sourceTestResultSchema,
  targetSchema,
  type AddSkillInput,
  type ApplySkillInput,
  type AutofixSettings,
  type BulkFindingAction,
  type BulkRunInput,
  type CreateRunInput,
  type CreateSourceInput,
  type CreateTargetInput,
  type DeveloperInput,
  type DiscoverSkillsInput,
  type FindingQuery,
  type GithubManifestInput,
  type FindingsSettings,
  type HardenedImagesInput,
  type FixSettings,
  type LlmInput,
  type PromptSettings,
  type ScheduleSettings,
  type UpdateSkillInput,
  type UpdateSourceInput,
  type UpdateTargetInput,
} from '@openfix/shared';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseQueryOptions,
} from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, del, download, get, patch, post, put } from './client';

export const keys = {
  me: ['me'] as const,
  setup: ['setup-status'] as const,
  dashboard: ['dashboard'] as const,
  health: ['health'] as const,
  findings: (query: Partial<FindingQuery>) => ['findings', query] as const,
  advisory: (id: string) => ['findings', id, 'advisory'] as const,
  resources: ['resources'] as const,
  sources: ['sources'] as const,
  runs: ['runs'] as const,
  run: (id: string) => ['runs', id] as const,
  diff: (id: string) => ['runs', id, 'diff'] as const,
  files: (id: string, path: string) => ['runs', id, 'files', path] as const,
  file: (id: string, path: string) => ['runs', id, 'file', path] as const,
  targets: ['notification-targets'] as const,
  log: ['notification-log'] as const,
  schedule: ['settings', 'schedule'] as const,
  autofix: ['settings', 'autofix'] as const,
  findingsSettings: ['settings', 'findings'] as const,
  fix: ['settings', 'fix'] as const,
  hardened: ['settings', 'hardened-images'] as const,
  developer: ['settings', 'developer'] as const,
  llm: ['settings', 'llm'] as const,
  prompt: ['settings', 'prompt'] as const,
  github: ['github'] as const,
  skills: ['skills'] as const,
  skill: (id: string) => ['skills', id] as const,
  skillDiff: (id: string, sha: string) => ['skills', id, 'diff', sha] as const,
  builtinSkill: (name: string) => ['skills', 'builtin', name] as const,
};

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError, T, QueryKey>, 'queryKey' | 'queryFn'>;

const fileSchema = z.object({ content: z.string(), truncated: z.boolean(), binary: z.boolean() });

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await get('/api/auth/me', meSchema);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useSetupStatus() {
  return useQuery({
    queryKey: keys.setup,
    queryFn: () => get('/api/setup/status', setupStatusSchema),
    retry: false,
  });
}

export function useDashboard() {
  return useQuery({
    queryKey: keys.dashboard,
    queryFn: () => get('/api/dashboard', dashboardSchema),
    refetchInterval: 15_000,
  });
}

export function useHealth() {
  return useQuery({
    queryKey: keys.health,
    queryFn: () => get('/api/system/health', z.array(componentStatusSchema)),
    refetchInterval: 30_000,
  });
}

export function useFindings(query: Partial<FindingQuery>, options: { enabled?: boolean } = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return useQuery({
    queryKey: keys.findings(query),
    queryFn: () => get(`/api/findings?${params.toString()}`, z.array(findingSchema)),
    refetchInterval: 30_000,
    enabled: options.enabled ?? true,
  });
}

export const useAdvisory = (findingId: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.advisory(findingId),
    queryFn: () => get(`/api/findings/${findingId}/advisory`, advisorySchema.nullable()),
    enabled,
    retry: false,
    staleTime: 60 * 60 * 1000,
  });

export const useResources = () =>
  useQuery({
    queryKey: keys.resources,
    queryFn: () => get('/api/resources', z.array(resourceSchema)),
    // An analysis takes minutes; follow it while one is queued or running.
    refetchInterval: (query) =>
      query.state.data?.some(
        (resource) =>
          resource.analysis?.status === 'queued' || resource.analysis?.status === 'running',
      )
        ? 5_000
        : false,
  });

export const useSources = () =>
  useQuery({
    queryKey: keys.sources,
    queryFn: () => get('/api/sources', z.array(sourceSchema)),
    refetchInterval: 20_000,
  });

export function useRuns() {
  return useQuery({
    queryKey: keys.runs,
    queryFn: () => get('/api/runs?limit=100', z.array(runSchema)),
    refetchInterval: 5_000,
  });
}

export const useRun = (id: string) =>
  useQuery({
    queryKey: keys.run(id),
    queryFn: () => get(`/api/runs/${id}`, runSchema),
  });

export const useRunDiff = (id: string, options?: QueryOptions<z.infer<typeof runDiffSchema>>) =>
  useQuery({
    queryKey: keys.diff(id),
    queryFn: () => get(`/api/runs/${id}/diff`, runDiffSchema),
    retry: false,
    ...options,
  });

export const useRunFiles = (id: string, path: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.files(id, path),
    queryFn: () =>
      get(`/api/runs/${id}/files?path=${encodeURIComponent(path)}`, z.array(sandboxEntrySchema)),
    retry: false,
    enabled,
  });

export const useRunFile = (id: string, path: string | null) =>
  useQuery({
    queryKey: keys.file(id, path ?? ''),
    queryFn: () => get(`/api/runs/${id}/file?path=${encodeURIComponent(path ?? '')}`, fileSchema),
    retry: false,
    enabled: path !== null,
  });

export const useTargets = () =>
  useQuery({
    queryKey: keys.targets,
    queryFn: () => get('/api/notification-targets', z.array(targetSchema)),
  });

export const useNotificationLog = () =>
  useQuery({
    queryKey: keys.log,
    queryFn: () => get('/api/notifications/log', z.array(notificationLogSchema)),
    refetchInterval: 20_000,
  });

export const useSchedule = () =>
  useQuery({
    queryKey: keys.schedule,
    queryFn: () => get('/api/settings/schedule', scheduleSchema),
  });
export const useAutofix = () =>
  useQuery({ queryKey: keys.autofix, queryFn: () => get('/api/settings/autofix', autofixSchema) });
export const useFindingsSettings = () =>
  useQuery({
    queryKey: keys.findingsSettings,
    queryFn: () => get('/api/settings/findings', findingsSettingsSchema),
  });
export const useFixSettings = () =>
  useQuery({ queryKey: keys.fix, queryFn: () => get('/api/settings/fix', fixSchema) });
export const useHardenedImages = () =>
  useQuery({
    queryKey: keys.hardened,
    queryFn: () => get('/api/settings/hardened-images', hardenedImagesSchema),
  });
export const useDeveloper = () =>
  useQuery({
    queryKey: keys.developer,
    queryFn: () => get('/api/settings/developer', developerSchema),
    staleTime: 30_000,
  });

/** Developer mode is on (stored setting or environment). False while unknown. */
export const useDeveloperMode = (): boolean => useDeveloper().data?.enabled ?? false;

/** Downloads a file from the API, for example an export. */
export const useDownload = () => useMutation({ mutationFn: (path: string) => download(path) });

export const useLlm = () =>
  useQuery({ queryKey: keys.llm, queryFn: () => get('/api/settings/llm', llmSchema) });
export const usePrompt = () =>
  useQuery({ queryKey: keys.prompt, queryFn: () => get('/api/settings/prompt', promptSchema) });
export const useGithub = () =>
  useQuery({ queryKey: keys.github, queryFn: () => get('/api/github/status', githubStatusSchema) });

export const useSkills = () =>
  useQuery({
    queryKey: keys.skills,
    queryFn: () => get('/api/skills', skillsOverviewSchema),
  });

export const useSkillContent = (target: { id: string } | { builtin: string } | null) =>
  useQuery({
    queryKey: target
      ? 'id' in target
        ? keys.skill(target.id)
        : keys.builtinSkill(target.builtin)
      : ['skills', 'none'],
    queryFn: () =>
      get(
        target && 'id' in target
          ? `/api/skills/${target.id}`
          : `/api/skills/builtin/${target ? target.builtin : ''}`,
        skillContentSchema,
      ),
    enabled: target !== null,
    retry: false,
  });

/** Keyed by the commit, so a newer update never shows the diff of an older one. */
export const useSkillDiff = (id: string | null, commitSha: string) =>
  useQuery({
    queryKey: keys.skillDiff(id ?? '', commitSha),
    queryFn: () => get(`/api/skills/${id}/diff`, skillDiffSchema),
    enabled: id !== null,
    retry: false,
  });

function useInvalidate() {
  const client = useQueryClient();
  return (...queryKeys: QueryKey[]) =>
    Promise.all(queryKeys.map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function useAuthActions() {
  const client = useQueryClient();
  const reset = async (): Promise<void> => {
    client.setQueryData(keys.me, null);
    await client.invalidateQueries({ queryKey: keys.setup });
  };
  return {
    login: useMutation({
      mutationFn: (input: { email: string; password: string }) =>
        post('/api/auth/login', meSchema, input),
      onSuccess: (me) => {
        client.setQueryData(keys.me, me);
        return client.invalidateQueries({ queryKey: keys.setup });
      },
    }),
    setupAdmin: useMutation({
      mutationFn: (input: { email: string; password: string }) =>
        post('/api/setup/admin', meSchema, input),
      onSuccess: (me) => {
        client.setQueryData(keys.me, me);
        return client.invalidateQueries({ queryKey: keys.setup });
      },
    }),
    logout: useMutation({
      mutationFn: () => post('/api/auth/logout', okSchema),
      onSuccess: reset,
    }),
    changePassword: useMutation({
      mutationFn: (input: { currentPassword: string; newPassword: string }) =>
        post('/api/auth/password', okSchema, input),
    }),
    completeSetup: useMutation({
      mutationFn: () => post('/api/setup/complete', okSchema),
      onSuccess: () => client.invalidateQueries({ queryKey: keys.setup }),
    }),
  };
}

export function useSourceActions() {
  const invalidate = useInvalidate();
  const refresh = () => invalidate(keys.sources, keys.setup, keys.health, keys.dashboard);
  return {
    create: useMutation({
      mutationFn: (input: CreateSourceInput) => post('/api/sources', sourceSchema, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; patch: UpdateSourceInput }) =>
        patch(`/api/sources/${input.id}`, sourceSchema, input.patch),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => del(`/api/sources/${id}`, okSchema),
      onSuccess: async () => {
        await refresh();
        await invalidate(keys.resources);
      },
    }),
    check: useMutation({
      mutationFn: (id: string) => post(`/api/sources/${id}/check`, okSchema),
      onSuccess: refresh,
    }),
    test: useMutation({
      mutationFn: (input: { type: 'coolify'; baseUrl: string; token: string }) =>
        post('/api/sources/test', sourceTestResultSchema, input),
    }),
  };
}

export function useResourceActions() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: {
      id: string;
      excluded?: boolean;
      excludeReason?: string | null;
      analysisEnabled?: boolean;
    }) => {
      const { id, ...body } = input;
      return patch(`/api/resources/${id}`, resourceSchema, body);
    },
    onSuccess: () => invalidate(keys.resources, ['findings'], keys.dashboard),
  });
}

/** Pre-analysis and base-image check of one application, started by hand. */
export function useApplicationChecks() {
  const invalidate = useInvalidate();
  return {
    analyze: useMutation({
      mutationFn: (id: string) => post(`/api/resources/${id}/analysis`, analysisSchema),
      onSuccess: () => invalidate(keys.resources),
    }),
    checkImages: useMutation({
      mutationFn: (id: string) =>
        post(`/api/resources/${id}/image-check`, imageCheckSchema.nullable()),
      onSuccess: () => invalidate(keys.resources, keys.dashboard),
    }),
  };
}

/** Forget why a finding was judged not fixable, so the next analysis or run looks at it again. */
export function useResetFixability() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => post(`/api/findings/${id}/fixability/reset`, findingSchema),
    onSuccess: () => invalidate(['findings'], keys.dashboard, keys.resources),
  });
}

/** Ignore, mute or reopen findings; works for one finding as well as for a selection. */
export function useBulkFindings() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: BulkFindingAction) =>
      post('/api/findings/bulk', bulkFindingResultSchema, input),
    onSuccess: () => {
      void invalidate(['findings'], keys.dashboard, keys.resources);
    },
  });
}

export function useRunActions() {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const refresh = (id?: string) =>
    invalidate(keys.runs, ['findings'], keys.dashboard, ...(id ? [keys.run(id)] : []));
  const store = (run: z.infer<typeof runSchema>) => {
    client.setQueryData(keys.run(run.id), run);
    return refresh();
  };
  return {
    create: useMutation({
      mutationFn: (input: CreateRunInput) =>
        post('/api/runs', runSchema, createRunSchema.parse(input)),
      onSuccess: store,
    }),
    createMany: useMutation({
      mutationFn: (input: BulkRunInput) =>
        post('/api/runs/bulk', bulkRunResultSchema, bulkRunSchema.parse(input)),
      onSuccess: (result) => {
        for (const run of result.runs) client.setQueryData(keys.run(run.id), run);
        return refresh();
      },
    }),
    cancel: useMutation({
      mutationFn: (id: string) => post(`/api/runs/${id}/cancel`, runSchema),
      onSuccess: store,
    }),
    approve: useMutation({
      mutationFn: (id: string) => post(`/api/runs/${id}/approve`, runSchema),
      onSuccess: store,
    }),
    destroySandbox: useMutation({
      mutationFn: (id: string) => del(`/api/runs/${id}/sandbox`, runSchema),
      onSuccess: store,
    }),
    message: useMutation({
      mutationFn: (input: { id: string; text: string }) =>
        post(`/api/runs/${input.id}/messages`, okSchema, { text: input.text }),
      onSuccess: (_result, input) => refresh(input.id),
    }),
  };
}

export function useSkillActions() {
  const invalidate = useInvalidate();
  const refresh = () => invalidate(keys.skills);
  return {
    discover: useMutation({
      mutationFn: (input: DiscoverSkillsInput) =>
        post('/api/skills/discover', discoverSkillsResultSchema, input),
    }),
    add: useMutation({
      mutationFn: (input: AddSkillInput) => post('/api/skills', externalSkillSchema, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; patch: UpdateSkillInput }) =>
        patch(`/api/skills/${input.id}`, externalSkillSchema, input.patch),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => del(`/api/skills/${id}`, okSchema),
      onSuccess: refresh,
    }),
    apply: useMutation({
      mutationFn: (input: { id: string } & ApplySkillInput) =>
        post(`/api/skills/${input.id}/apply`, externalSkillSchema, { commitSha: input.commitSha }),
      onSuccess: refresh,
    }),
    dismiss: useMutation({
      mutationFn: (id: string) => post(`/api/skills/${id}/dismiss`, externalSkillSchema),
      onSuccess: refresh,
    }),
    check: useMutation({
      mutationFn: (id: string) => post(`/api/skills/${id}/check`, externalSkillSchema),
      onSuccess: refresh,
    }),
    checkAll: useMutation({
      mutationFn: () => post('/api/skills/check', skillCheckResultSchema),
      onSuccess: refresh,
    }),
  };
}

export function useTargetActions() {
  const invalidate = useInvalidate();
  const refresh = () => invalidate(keys.targets, keys.setup);
  return {
    create: useMutation({
      mutationFn: (input: CreateTargetInput) =>
        post('/api/notification-targets', targetSchema, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { id: string; patch: UpdateTargetInput }) =>
        patch(`/api/notification-targets/${input.id}`, targetSchema, input.patch),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => del(`/api/notification-targets/${id}`, okSchema),
      onSuccess: refresh,
    }),
    test: useMutation({
      mutationFn: (id: string) =>
        post(`/api/notification-targets/${id}/test`, deliveryResultSchema),
      onSuccess: () => invalidate(keys.log),
    }),
    testUrls: useMutation({
      mutationFn: (urls: string[]) =>
        post('/api/notification-targets/test', deliveryResultSchema, { urls }),
    }),
  };
}

export function useSettingsActions() {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  return {
    schedule: useMutation({
      mutationFn: (input: ScheduleSettings) => put('/api/settings/schedule', scheduleSchema, input),
      onSuccess: (data) => client.setQueryData(keys.schedule, data),
    }),
    autofix: useMutation({
      mutationFn: (input: AutofixSettings) => put('/api/settings/autofix', autofixSchema, input),
      onSuccess: (data) => client.setQueryData(keys.autofix, data),
    }),
    findings: useMutation({
      mutationFn: (input: FindingsSettings) =>
        put('/api/settings/findings', findingsSettingsSchema, input),
      onSuccess: async (data) => {
        client.setQueryData(keys.findingsSettings, data);
        // Which findings count as needed changes with this setting.
        await invalidate(['findings'], keys.dashboard, keys.resources);
      },
    }),
    fix: useMutation({
      mutationFn: (input: FixSettings) => put('/api/settings/fix', fixSchema, input),
      onSuccess: (data) => client.setQueryData(keys.fix, data),
    }),
    developer: useMutation({
      mutationFn: (input: DeveloperInput) => put('/api/settings/developer', developerSchema, input),
      onSuccess: (data) => client.setQueryData(keys.developer, data),
    }),
    hardened: useMutation({
      mutationFn: (input: HardenedImagesInput) =>
        put('/api/settings/hardened-images', hardenedImagesSchema, input),
      onSuccess: async (data) => {
        client.setQueryData(keys.hardened, data);
        // The dashboard card and the application badges depend on this setting.
        await invalidate(keys.dashboard, keys.resources);
      },
    }),
    llm: useMutation({
      mutationFn: (input: LlmInput) => put('/api/settings/llm', llmSchema, input),
      onSuccess: async (data) => {
        client.setQueryData(keys.llm, data);
        await invalidate(keys.setup, keys.health);
      },
    }),
    llmTest: useMutation({
      mutationFn: (input: Partial<LlmInput>) =>
        post('/api/settings/llm/test', llmTestResultSchema, input),
    }),
    prompt: useMutation({
      mutationFn: (input: PromptSettings) => put('/api/settings/prompt', promptSchema, input),
      onSuccess: (data) => client.setQueryData(keys.prompt, data),
    }),
  };
}

export function useGithubActions() {
  const invalidate = useInvalidate();
  const refresh = () => invalidate(keys.github, keys.setup, keys.health, keys.resources);
  return {
    manifest: useMutation({
      mutationFn: (input: GithubManifestInput) =>
        post('/api/github/manifest', githubManifestResponseSchema, input),
    }),
    install: useMutation({
      mutationFn: () => post('/api/github/install', githubInstallLinkSchema),
    }),
    allow: useMutation({
      mutationFn: (allowedAccounts: string[]) =>
        put('/api/github/access', githubStatusSchema, { allowedAccounts }),
      onSuccess: refresh,
    }),
    refresh: useMutation({
      mutationFn: () => post('/api/github/refresh', githubStatusSchema),
      onSuccess: refresh,
    }),
    disconnect: useMutation({
      mutationFn: () => del('/api/github/app', okSchema),
      onSuccess: refresh,
    }),
  };
}

export { runEventRecordSchema };
