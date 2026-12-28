'use client';

import React, {
  FC,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import clsx from 'clsx';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { Select } from '@gitroom/react/form/select';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useAddProvider } from '@gitroom/frontend/components/launches/add.provider.component';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import {
  BrandAutomationHistory,
  formatAutomationTime,
} from '@gitroom/frontend/components/settings/brand-automation-history.component';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';

type AutomationMode = 'auto_schedule' | 'approval_required';
type CaptionPlatform = 'bluesky' | 'facebook' | 'instagram';

type BrandFormState = {
  name: string;
  slug: string;
  timezone: string;
  voice: string;
  alwaysHashtags: string;
  bannedWords: string;
  emojiRules: string;
  ctaPatterns: string;
  automationMode: AutomationMode;
  dailyRunTime: string;
  continuous: boolean;
  useChannelTimeslots: boolean;
  maxMediaMb: string;
  driveInboxFolderId: string;
  driveProcessedFolderId: string;
  blueskyIntegrationId: string;
};

const emptyForm = (): BrandFormState => ({
  name: '',
  slug: '',
  timezone: 'Africa/Nairobi',
  voice: '',
  alwaysHashtags: '',
  bannedWords: '',
  emojiRules: '',
  ctaPatterns: '',
  automationMode: 'auto_schedule',
  dailyRunTime: '',
  continuous: true,
  useChannelTimeslots: true,
  maxMediaMb: '',
  driveInboxFolderId: '',
  driveProcessedFolderId: '',
  blueskyIntegrationId: '',
});

function bytesToMbInput(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '';
  return String(Math.round(bytes / (1024 * 1024)));
}

function mbInputToBytes(mb: string): number | null {
  const trimmed = mb.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1024 * 1024);
}

function slugify(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return base.length >= 2 ? base : '';
}

function splitCsv(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Accept a Drive folder URL or raw ID; return the bare folder ID. */
function extractDriveFolderId(raw: string): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return '';
  if (
    cleaned.includes('drive.google.com') ||
    cleaned.startsWith('http://') ||
    cleaned.startsWith('https://')
  ) {
    try {
      const url = new URL(cleaned);
      const pathMatch = url.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);
      if (pathMatch?.[1]) return pathMatch[1];
      const qsId = url.searchParams.get('id');
      if (qsId?.trim()) return qsId.trim();
    } catch {
      // fall through
    }
  }
  return cleaned;
}

function captionForPlatform(asset: any, platform: string): string | null {
  const captions = Array.isArray(asset?.captions) ? asset.captions : [];
  const match = captions.find((c: any) => c.platform === platform);
  return match?.text || null;
}

function assetCaptionsMap(asset: any): Partial<Record<CaptionPlatform, string>> {
  const out: Partial<Record<CaptionPlatform, string>> = {};
  for (const platform of [
    'bluesky',
    'facebook',
    'instagram',
  ] as CaptionPlatform[]) {
    const text = captionForPlatform(asset, platform);
    if (text) out[platform] = text;
  }
  return out;
}

type ChannelMapping = {
  platform: string;
  postiz_integration_id: string;
  is_active: boolean;
};

function activeMappings(brand?: { channels?: ChannelMapping[] }) {
  return (brand?.channels || []).filter(
    (channel) => channel.is_active && channel.postiz_integration_id
  );
}

function OverviewRow({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-[2px] sm:flex-row sm:gap-[16px]">
      <div className="text-[12px] text-customColor18 sm:w-[140px] shrink-0">
        {label}
      </div>
      <div className="text-[13px] break-all flex-1">{value || '—'}</div>
    </div>
  );
}

export const BrandAutomationComponent: FC = () => {
  const t = useT();
  const fetch = useFetch();
  const toast = useToaster();
  const mediaDirectory = useMediaDirectory();
  const { data: integrations, mutate: mutateIntegrations } =
    useIntegrationList();
  const addProvider = useAddProvider(() => mutateIntegrations());

  const [step, setStep] = useState(1);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<BrandFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<any>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>(
    {}
  );
  const [approveModes, setApproveModes] = useState<
    Record<string, 'timeslot' | 'manual'>
  >({});
  const [approveManualTimes, setApproveManualTimes] = useState<
    Record<string, string>
  >({});
  const [approveCaptions, setApproveCaptions] = useState<
    Record<string, Partial<Record<CaptionPlatform, string>>>
  >({});

  const loadStatus = useCallback(async () => {
    const res = await fetch('/sidecar/status');
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.message || `Sidecar status ${res.status}`);
    }
    return res.json();
  }, [fetch]);

  const {
    data: status,
    error: statusError,
    isLoading: statusLoading,
    mutate: mutateStatus,
  } = useSWR('sidecar-status', loadStatus, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });

  const brand = status?.brand;
  const linked = Boolean(status?.linked && brand);
  const showWizard = !linked || editing;
  const automationMode: AutomationMode =
    (brand?.automation_mode as AutomationMode) || form.automationMode;
  const showApprovals = linked && automationMode === 'approval_required';

  const driveBrandStatus = useMemo(() => {
    const brands = status?.drive?.brands;
    if (!Array.isArray(brands) || !brand?.id) return null;
    return (
      brands.find(
        (b: any) => String(b.brand_id) === String(brand.id)
      ) || null
    );
  }, [status?.drive?.brands, brand?.id]);

  const loadPending = useCallback(async () => {
    if (!showApprovals) return { items: [] };
    const res = await fetch('/sidecar/assets?status=pending_approval&limit=20');
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.message || `Assets ${res.status}`);
    }
    return res.json();
  }, [fetch, showApprovals]);

  const {
    data: pending,
    mutate: mutatePending,
    isLoading: pendingLoading,
  } = useSWR(showApprovals ? 'sidecar-pending-assets' : null, loadPending, {
    revalidateOnFocus: true,
    refreshInterval: showApprovals ? 15000 : 0,
  });

  const blueskyChannels = useMemo(() => {
    const list = Array.isArray(integrations) ? integrations : [];
    return list.filter(
      (i: any) =>
        i?.identifier === 'bluesky' && !i?.disabled && !i?.inBetweenSteps
    );
  }, [integrations]);

  const mappedBlueskyId = activeMappings(brand).find(
    (channel) => channel.platform === 'bluesky'
  )?.postiz_integration_id;
  const mappedBluesky = blueskyChannels.find(
    (channel: any) => channel.id === mappedBlueskyId
  );
  const blueskyLabel = mappedBlueskyId
    ? mappedBluesky?.name || mappedBluesky?.profile || mappedBlueskyId
    : t('brand_channel_unmapped', 'No active Bluesky mapping');

  useEffect(() => {
    if (!brand) return;
    const always = brand.guide?.hashtags?.always || [];
    const banned = brand.guide?.banned_words || [];
    const ctas = brand.guide?.cta_patterns || [];
    setForm({
      name: brand.name || '',
      slug: brand.slug || '',
      timezone: brand.timezone || 'Africa/Nairobi',
      voice: brand.guide?.voice || '',
      alwaysHashtags: always.join(', '),
      bannedWords: banned.join(', '),
      emojiRules: brand.guide?.emoji_rules || '',
      ctaPatterns: ctas.join(', '),
      automationMode:
        brand.automation_mode === 'approval_required'
          ? 'approval_required'
          : 'auto_schedule',
      dailyRunTime: brand.daily_run_time || '',
      continuous: !brand.daily_run_time,
      useChannelTimeslots: brand.use_channel_timeslots !== false,
      maxMediaMb: bytesToMbInput(brand.max_media_bytes),
      driveInboxFolderId: brand.drive_inbox_folder_id || '',
      driveProcessedFolderId: brand.drive_processed_folder_id || '',
      blueskyIntegrationId: mappedBlueskyId || '',
    });
  }, [brand, mappedBlueskyId]);

  useEffect(() => {
    const items = pending?.items;
    if (!Array.isArray(items)) return;
    setApproveCaptions((prev) => {
      const next = { ...prev };
      for (const asset of items) {
        const id = asset?.id;
        if (!id || next[id]) continue;
        next[id] = assetCaptionsMap(asset);
      }
      return next;
    });
  }, [pending?.items]);

  const steps = useMemo(
    () => [
      t('brand_step_basics', 'Basics'),
      t('brand_step_guide', 'Caption guide'),
      t('brand_step_automation', 'Automation'),
      t('brand_step_drive', 'Drive'),
      t('brand_step_channel', 'Channel'),
      t('brand_step_run', 'Run'),
    ],
    [t]
  );

  const update = useCallback(
    <K extends keyof BrandFormState>(key: K, value: BrandFormState[K]) => {
      setForm((prev) => {
        const next = { ...prev, [key]: value };
        if (key === 'name' && !linked) {
          next.slug = slugify(String(value));
        }
        return next;
      });
    },
    [linked]
  );

  const validateStep = useCallback(
    (current: number): string | null => {
      if (current === 1) {
        if (!form.name.trim()) return 'Brand name is required';
        if (!slugify(form.slug || form.name)) return 'Slug is required';
      }
      if (current === 2) {
        if (form.voice.trim().length < 3)
          return 'Voice must be at least 3 characters';
      }
      if (current === 3) {
        if (!form.continuous && !/^\d{2}:\d{2}$/.test(form.dailyRunTime.trim())) {
          return 'Daily sync time is required (HH:MM)';
        }
        if (form.maxMediaMb.trim()) {
          const bytes = mbInputToBytes(form.maxMediaMb);
          if (bytes == null || bytes < 1024) {
            return 'Max media size must be a positive number of MB';
          }
        }
      }
      if (current === 4) {
        if (!extractDriveFolderId(form.driveInboxFolderId))
          return 'Inbox folder ID or Drive folder link is required';
        if (!extractDriveFolderId(form.driveProcessedFolderId))
          return 'Processed folder ID or Drive folder link is required';
      }
      if (current === 5) {
        if (!blueskyChannels.length)
          return 'Connect a Bluesky channel in Postiz first';
        if (!blueskyChannels.some((ch: any) => ch.id === form.blueskyIntegrationId))
          return 'Select a Bluesky channel to map';
      }
      return null;
    },
    [form, blueskyChannels]
  );

  const goNext = useCallback(() => {
    const err = validateStep(step);
    if (err) {
      toast.show(err, 'warning');
      return;
    }
    setStep((s) => Math.min(6, s + 1));
  }, [step, validateStep, toast]);

  const goBack = useCallback(() => setStep((s) => Math.max(1, s - 1)), []);

  const startEditing = useCallback((atStep = 1) => {
    setEditing(true);
    setStep(atStep);
  }, []);

  const saveBrand = useCallback(async () => {
    for (const s of [1, 2, 3, 4, 5]) {
      const err = validateStep(s);
      if (err) {
        toast.show(err, 'warning');
        setEditing(true);
        setStep(s);
        return false;
      }
    }

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        slug: (form.slug || slugify(form.name)).trim(),
        timezone: form.timezone || 'Africa/Nairobi',
        guide: {
          voice: form.voice.trim(),
          banned_words: splitCsv(form.bannedWords),
          hashtags: {
            always: splitCsv(form.alwaysHashtags),
            pool: [] as string[],
          },
          emoji_rules: form.emojiRules.trim(),
          cta_patterns: splitCsv(form.ctaPatterns),
        },
        drive_inbox_folder_id: extractDriveFolderId(form.driveInboxFolderId),
        drive_processed_folder_id: extractDriveFolderId(
          form.driveProcessedFolderId
        ),
        automation_mode: form.automationMode,
        daily_run_time: form.continuous
          ? null
          : form.dailyRunTime.trim() || null,
        use_channel_timeslots: form.useChannelTimeslots,
        max_media_bytes: mbInputToBytes(form.maxMediaMb),
        is_active: true,
        channels: [
          {
            platform: 'bluesky',
            postiz_integration_id: form.blueskyIntegrationId,
            is_active: true,
          },
        ],
      };

      const res = await fetch('/sidecar/brand', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.show(
          (Array.isArray(body?.message) ? body.message[0] : body?.message) ||
            'Could not save brand',
          'warning'
        );
        return false;
      }
      const savedMapping = activeMappings(body.brand).some(
        (channel) =>
          channel.platform === 'bluesky' &&
          channel.postiz_integration_id === form.blueskyIntegrationId
      );
      if (!savedMapping) {
        toast.show(
          t('brand_mapping_failed', 'Sidecar did not confirm the selected Bluesky channel. Select the channel and save again.'),
          'warning'
        );
        startEditing(5);
        return false;
      }
      setSyncResult(null);
      toast.show(t('brand_saved', 'Brand automation saved'), 'success');
      await mutateStatus();
      if (payload.automation_mode === 'approval_required') {
        await mutatePending();
      }
      setEditing(false);
      return true;
    } finally {
      setSaving(false);
    }
  }, [
    fetch,
    form,
    mutatePending,
    mutateStatus,
    t,
    toast,
    validateStep,
    startEditing,
  ]);

  const runSync = useCallback(async () => {
    if (!linked || editing) {
      const saved = await saveBrand();
      if (!saved) return;
    }

    setSyncing(true);
    setSyncResult(null);
    try {
      if (linked && !editing) {
        const current = await fetch('/sidecar/brand');
        const data = await current.json().catch(() => null);
        if (!current.ok || !data?.brand || data.brand.id !== brand.id) {
          toast.show(t('brand_check_failed', 'Could not verify this brand. Reload before syncing.'), 'warning');
          return;
        }
        if (data.brand.automation_mode === 'auto_schedule' && !activeMappings(data.brand).length) {
          toast.show(t('brand_mapping_required', 'Select a channel and save this brand before auto-scheduling.'), 'warning');
          startEditing(5);
          return;
        }
      }
      const res = await fetch('/sidecar/brand/sync?max_items=5', {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.show(
          (Array.isArray(body?.message) ? body.message[0] : body?.message) ||
            'Sync failed',
          'warning'
        );
        return;
      }
      setSyncResult(body);
      toast.show(t('brand_sync_done', 'Sync finished'), 'success');
      await mutateStatus();
      await mutatePending();
    } finally {
      setSyncing(false);
    }
  }, [
    brand,
    startEditing,
    editing,
    fetch,
    linked,
    mutatePending,
    mutateStatus,
    saveBrand,
    t,
    toast,
  ]);

  const approveAsset = useCallback(
    async (id: string) => {
      const mode = approveModes[id] || 'timeslot';
      let payload: {
        use_channel_timeslot?: boolean;
        scheduled_for?: string;
        captions?: Partial<Record<CaptionPlatform, string>>;
      } = { use_channel_timeslot: true };
      if (mode === 'manual') {
        const local = (approveManualTimes[id] || '').trim();
        if (!local) {
          toast.show(
            t('approve_manual_time_required', 'Pick a date and time to approve'),
            'warning'
          );
          return;
        }
        const asDate = new Date(local);
        if (Number.isNaN(asDate.getTime()) || asDate.getTime() <= Date.now()) {
          toast.show(
            t(
              'approve_manual_time_future',
              'Schedule time must be in the future'
            ),
            'warning'
          );
          return;
        }
        payload = {
          use_channel_timeslot: false,
          scheduled_for: asDate.toISOString(),
        };
      }

      const edited = approveCaptions[id] || {};
      const captions: Partial<Record<CaptionPlatform, string>> = {};
      for (const platform of Object.keys(edited) as CaptionPlatform[]) {
        const text = (edited[platform] || '').trim();
        if (text) captions[platform] = text;
      }
      if (Object.keys(captions).length > 0) {
        payload.captions = captions;
      }

      setActionBusy(id);
      try {
        const res = await fetch(`/sidecar/assets/${id}/approve`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.show(
            (Array.isArray(body?.message) ? body.message[0] : body?.message) ||
              'Approve failed',
            'warning'
          );
          return;
        }
        toast.show(t('asset_approved', 'Asset approved'), 'success');
        setApproveCaptions((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        await mutatePending();
      } finally {
        setActionBusy(null);
      }
    },
    [
      approveCaptions,
      approveManualTimes,
      approveModes,
      fetch,
      mutatePending,
      t,
      toast,
    ]
  );

  const rejectAsset = useCallback(
    async (id: string) => {
      const reason = (rejectReasons[id] || '').trim();
      if (!reason) {
        toast.show('Rejection reason is required', 'warning');
        return;
      }
      setActionBusy(id);
      try {
        const res = await fetch(`/sidecar/assets/${id}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.show(body?.message || 'Reject failed', 'warning');
          return;
        }
        toast.show(t('asset_rejected', 'Asset rejected'), 'success');
        await mutatePending();
      } finally {
        setActionBusy(null);
      }
    },
    [fetch, mutatePending, rejectReasons, t, toast]
  );

  if (statusLoading) {
    return (
      <div className="animate-pulse text-[14px]">
        {t('loading', 'Loading...')}
      </div>
    );
  }

  if (statusError) {
    return (
      <div className="flex flex-col gap-[12px]">
        <h3 className="text-[20px]">
          {t('brand_automation', 'Brand Automation')}
        </h3>
        <div className="text-[14px] text-red-400">
          {statusError.message ||
            'Sidecar is not reachable. Set SIDECAR_BASE_URL and SIDECAR_SERVICE_TOKEN on the Postiz backend, then restart.'}
        </div>
      </div>
    );
  }

  const saEmail =
    status?.service_account_email ||
    status?.drive?.service_account_email ||
    null;

  const syncResultBlock = syncResult && (
    <div className="text-[13px] bg-newBgColorInner rounded-[4px] p-[12px] flex flex-col gap-[8px]">
      <div>
        ingested {syncResult.ingested_count ?? 0} · processed{' '}
        {syncResult.processed_count ?? 0} · submitted{' '}
        {syncResult.submitted_count ?? 0}
      </div>
      {!!syncResult.assets?.length && (
        <div>{t('brand_recent_assets', 'Recent files, including earlier syncs')}</div>
      )}
      {(syncResult.assets || []).map((a: any) => (
        <div key={a.asset_id || a.id} className="border-t border-fifth pt-[8px]">
          <div className="font-medium">{a.filename}</div>
          <div className="text-customColor18">
            {a.updated_at && formatAutomationTime(a.updated_at) + ' · '}
            status: {a.status}
            {a.scheduled_for
              ? ` · scheduled: ${formatAutomationTime(a.scheduled_for)}`
              : ''}
          </div>
          {a.caption_bluesky && (
            <div className="mt-[4px] whitespace-pre-wrap">
              {a.caption_bluesky}
            </div>
          )}
          {a.error && (
            <div className="text-red-400 mt-[4px]">{a.error}</div>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h3 className="text-[20px]">
          {t('brand_automation', 'Brand Automation')}
        </h3>
        <p className="text-[13px] text-customColor18 mt-[4px]">
          {t(
            'brand_automation_help',
            'Onboard a Drive → caption → Bluesky pipeline. Sidecar stays the automation backend; Postiz schedules the post.'
          )}
        </p>
      </div>

      {linked && !editing && (
        <div className="bg-sixth border border-fifth rounded-[4px] p-[20px] flex flex-col gap-[16px]">
          <div className="flex flex-wrap items-start justify-between gap-[12px]">
            <div>
              <h4 className="text-[16px] font-medium">
                {brand.name}
              </h4>
              <div className="text-[12px] text-customColor18">
                {brand.slug}
              </div>
            </div>
            <div className="flex flex-wrap gap-[8px]">
              <Button type="button" secondary={true} onClick={() => startEditing(1)}>
                {t('edit_settings', 'Edit settings')}
              </Button>
              <Button type="button" loading={syncing} onClick={runSync}>
                {t('sync_now', 'Sync now')}
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-[10px]">
            <OverviewRow
              label={t('brand_automation_mode', 'Automation mode')}
              value={
                brand.automation_mode === 'approval_required'
                  ? t('approval_required', 'Approval required')
                  : t('auto_schedule', 'Auto schedule')
              }
            />
            <OverviewRow
              label={t('brand_timezone', 'Timezone')}
              value={brand.timezone}
            />
            <OverviewRow
              label={t('daily_sync_time', 'Daily sync time')}
              value={
                brand.daily_run_time ||
                t('continuous_poll', 'Continuous (no daily sync window)')
              }
            />
            <OverviewRow
              label={t('max_media_size', 'Max media size')}
              value={
                brand.max_media_bytes
                  ? `${Math.round(brand.max_media_bytes / (1024 * 1024))} MB`
                  : t('max_media_default', 'Default (150 MB)')
              }
            />
            <OverviewRow
              label={t('use_channel_timeslots', 'Channel time slots')}
              value={
                brand.use_channel_timeslots !== false
                  ? t('enabled', 'Enabled')
                  : t('disabled', 'Disabled')
              }
            />
            <OverviewRow
              label={t('drive_inbox_folder_id', 'Inbox folder')}
              value={<code>{brand.drive_inbox_folder_id}</code>}
            />
            <OverviewRow
              label={t('drive_processed_folder_id', 'Processed folder')}
              value={<code>{brand.drive_processed_folder_id}</code>}
            />
            <OverviewRow
              label={t('bluesky_channel', 'Bluesky channel')}
              value={blueskyLabel}
            />
            {saEmail && (
              <OverviewRow
                label={t('service_account', 'Service account')}
                value={<code>{saEmail}</code>}
              />
            )}
          </div>

          {driveBrandStatus?.error && (
            <div className="text-[13px] text-red-400 bg-newBgColorInner rounded-[4px] p-[12px]">
              {t('drive_status_error', 'Drive status')}: {driveBrandStatus.error}
              <div className="mt-[8px]">
                <Button
                  type="button"
                  secondary={true}
                  onClick={() => startEditing(4)}
                >
                  {t('fix_drive_folders', 'Fix Drive folders')}
                </Button>
              </div>
            </div>
          )}

          {driveBrandStatus && !driveBrandStatus.error && (
            <div className="text-[12px] text-customColor18">
              Inbox{' '}
              {driveBrandStatus.inbox_reachable
                ? t('reachable', 'reachable')
                : t('unreachable', 'unreachable')}
              {typeof driveBrandStatus.inbox_media_count === 'number'
                ? ` · ${driveBrandStatus.inbox_media_count} media`
                : ''}
              {' · '}
              Processed{' '}
              {driveBrandStatus.processed_reachable
                ? t('reachable', 'reachable')
                : t('unreachable', 'unreachable')}
            </div>
          )}

          <p className="text-[13px] text-customColor18">
            {t(
              'brand_overview_help',
              'Drop an image into the Drive Inbox, then Sync. Auto-schedule uses the next channel time slot; approval mode waits for you to pick a slot or manual time.'
            )}
          </p>

          {syncResultBlock}
        </div>
      )}

      {showWizard && (
        <>
          {linked && editing && (
            <div className="flex flex-wrap items-center justify-between gap-[8px]">
              <div className="text-[14px] font-medium">
                {t('editing_brand', 'Editing brand settings')}
              </div>
              <Button
                type="button"
                secondary={true}
                onClick={() => setEditing(false)}
              >
                {t('cancel_edit', 'Cancel edit')}
              </Button>
            </div>
          )}

          <div className="flex items-center justify-center gap-[12px] flex-wrap">
            {steps.map((label, index) => (
              <Fragment key={label}>
                {index > 0 && (
                  <div className="w-[24px] h-[2px] bg-boxFocused" />
                )}
                <button
                  type="button"
                  className="flex items-center gap-[8px]"
                  onClick={() => setStep(index + 1)}
                >
                  <div
                    className={clsx(
                      'w-[28px] h-[28px] rounded-full flex items-center justify-center text-[12px] font-semibold',
                      step === index + 1
                        ? 'bg-boxFocused text-textItemFocused'
                        : 'bg-newTableHeader'
                    )}
                  >
                    {index + 1}
                  </div>
                  <span
                    className={clsx(
                      'text-[13px] hidden tablet:inline',
                      step === index + 1
                        ? 'font-medium'
                        : 'text-customColor18'
                    )}
                  >
                    {label}
                  </span>
                </button>
              </Fragment>
            ))}
          </div>

          <div className="bg-sixth border border-fifth rounded-[4px] p-[20px] flex flex-col gap-[16px]">
            {step === 1 && (
              <>
                <Input
                  name="brand_name"
                  label={t('brand_name', 'Brand name')}
                  disableForm={true}
                  value={form.name}
                  onChange={(e) => update('name', e.target.value)}
                />
                <Input
                  name="brand_slug"
                  label={t('brand_slug', 'Slug')}
                  disableForm={true}
                  value={form.slug}
                  onChange={(e) => update('slug', e.target.value)}
                />
                <Input
                  name="brand_timezone"
                  label={t('brand_timezone', 'Timezone (IANA)')}
                  disableForm={true}
                  value={form.timezone}
                  onChange={(e) => update('timezone', e.target.value)}
                />
              </>
            )}

            {step === 2 && (
              <>
                <Input
                  name="brand_voice"
                  label={t('brand_voice', 'Voice (required)')}
                  disableForm={true}
                  value={form.voice}
                  onChange={(e) => update('voice', e.target.value)}
                />
                <Input
                  name="brand_hashtags"
                  label={t(
                    'brand_always_hashtags',
                    'Always hashtags (comma-separated)'
                  )}
                  disableForm={true}
                  value={form.alwaysHashtags}
                  onChange={(e) => update('alwaysHashtags', e.target.value)}
                />
                <Input
                  name="brand_banned"
                  label={t(
                    'brand_banned_words',
                    'Banned words (comma-separated)'
                  )}
                  disableForm={true}
                  value={form.bannedWords}
                  onChange={(e) => update('bannedWords', e.target.value)}
                />
                <Input
                  name="brand_emoji"
                  label={t('brand_emoji_rules', 'Emoji rules')}
                  disableForm={true}
                  value={form.emojiRules}
                  onChange={(e) => update('emojiRules', e.target.value)}
                />
                <Input
                  name="brand_cta"
                  label={t(
                    'brand_cta_patterns',
                    'CTA patterns (comma-separated)'
                  )}
                  disableForm={true}
                  value={form.ctaPatterns}
                  onChange={(e) => update('ctaPatterns', e.target.value)}
                />
              </>
            )}

            {step === 3 && (
              <>
                <Select
                  name="automation_mode"
                  label={t('brand_automation_mode', 'Automation mode')}
                  disableForm={true}
                  value={form.automationMode}
                  onChange={(e) =>
                    update('automationMode', e.target.value as AutomationMode)
                  }
                >
                  <option value="auto_schedule">
                    {t(
                      'auto_schedule',
                      'Auto schedule (next channel time slot)'
                    )}
                  </option>
                  <option value="approval_required">
                    {t('approval_required', 'Approval required')}
                  </option>
                </Select>
                <label className="flex items-center gap-[8px] text-[14px]">
                  <input
                    type="checkbox"
                    checked={form.continuous}
                    onChange={(e) => update('continuous', e.target.checked)}
                  />
                  {t(
                    'continuous_poll',
                    'Continuous (no daily sync window)'
                  )}
                </label>
                {!form.continuous && (
                  <Input
                    name="daily_run_time"
                    type="time"
                    label={t('daily_sync_time', 'Daily sync time')}
                    disableForm={true}
                    value={form.dailyRunTime}
                    onChange={(e) => update('dailyRunTime', e.target.value)}
                  />
                )}
                <Input
                  name="max_media_mb"
                  type="number"
                  min={1}
                  step={1}
                  label={t(
                    'max_media_size_mb',
                    'Max media size (MB, blank = default 150)'
                  )}
                  disableForm={true}
                  value={form.maxMediaMb}
                  onChange={(e) => update('maxMediaMb', e.target.value)}
                  placeholder="150"
                />
                <label className="flex flex-col gap-[4px] text-[14px]">
                  <span className="flex items-center gap-[8px]">
                    <input
                      type="checkbox"
                      checked={form.useChannelTimeslots}
                      onChange={(e) =>
                        update('useChannelTimeslots', e.target.checked)
                      }
                    />
                    {t('use_channel_timeslots', 'Use channel time slots')}
                  </span>
                  <span className="text-[12px] text-customColor18 ps-[24px]">
                    {t(
                      'use_channel_timeslots_help',
                      'Schedule into the channel’s Postiz time-table slots (Calendar → Edit Time Slots).'
                    )}
                  </span>
                </label>
              </>
            )}

            {step === 4 && (
              <>
                {saEmail && (
                  <div className="text-[13px] bg-newBgColorInner rounded-[4px] p-[12px]">
                    {t(
                      'share_drive_with_sa',
                      'Share Inbox + Processed folders (Editor) with'
                    )}{' '}
                    <code className="break-all">{saEmail}</code>
                  </div>
                )}
                <p className="text-[12px] text-customColor18">
                  {t(
                    'drive_folder_help',
                    'Paste a folder ID or a full Drive folder link — both work.'
                  )}
                </p>
                <Input
                  name="drive_inbox"
                  label={t(
                    'drive_inbox_folder_id',
                    'Inbox folder ID or link'
                  )}
                  disableForm={true}
                  value={form.driveInboxFolderId}
                  onChange={(e) =>
                    update('driveInboxFolderId', e.target.value)
                  }
                />
                <Input
                  name="drive_processed"
                  label={t(
                    'drive_processed_folder_id',
                    'Processed folder ID or link'
                  )}
                  disableForm={true}
                  value={form.driveProcessedFolderId}
                  onChange={(e) =>
                    update('driveProcessedFolderId', e.target.value)
                  }
                />
              </>
            )}

            {step === 5 && (
              <>
                {!blueskyChannels.length ? (
                  <div className="flex flex-col gap-[12px]">
                    <p className="text-[14px]">
                      {t(
                        'connect_bluesky_first',
                        'Connect a Bluesky channel in Postiz before mapping.'
                      )}
                    </p>
                    <Button type="button" onClick={addProvider}>
                      {t('add_channel', 'Add Channel')}
                    </Button>
                  </div>
                ) : (
                  <Select
                    name="bluesky_channel"
                    label={t('bluesky_channel', 'Bluesky channel')}
                    disableForm={true}
                    value={form.blueskyIntegrationId}
                    onChange={(e) =>
                      update('blueskyIntegrationId', e.target.value)
                    }
                  >
                    <option value="">
                      {t('select_channel', 'Select channel...')}
                    </option>
                    {blueskyChannels.map((ch: any) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.name || ch.profile || ch.id}
                      </option>
                    ))}
                  </Select>
                )}
              </>
            )}

            {step === 6 && (
              <>
                <p className="text-[14px] text-customColor18">
                  {t(
                    'brand_run_help',
                    'Save the brand, drop an image into the Drive Inbox, then Sync. Auto-schedule uses channel time slots; approval mode lets you pick a slot or manual time.'
                  )}
                </p>
                {saEmail && (
                  <div className="text-[13px]">
                    SA: <code className="break-all">{saEmail}</code>
                  </div>
                )}
                <div className="flex flex-wrap gap-[8px]">
                  <Button type="button" loading={saving} onClick={saveBrand}>
                    {t('save_brand', 'Save brand')}
                  </Button>
                  <Button type="button" loading={syncing} onClick={runSync}>
                    {t('sync_now', 'Sync now')}
                  </Button>
                </div>
                {syncResultBlock}
              </>
            )}

            <div className="flex justify-between gap-[8px] pt-[8px]">
              <Button
                type="button"
                secondary={true}
                disabled={step === 1}
                onClick={goBack}
              >
                {t('back', 'Back')}
              </Button>
              {step < 6 ? (
                <Button type="button" onClick={goNext}>
                  {t('next', 'Next')}
                </Button>
              ) : (
                <span />
              )}
            </div>
          </div>
        </>
      )}

      {showApprovals && (
        <div className="bg-sixth border border-fifth rounded-[4px] p-[20px] flex flex-col gap-[16px]">
          <div>
            <h4 className="text-[16px] font-medium">
              {t('pending_approvals', 'Pending approvals')}
            </h4>
            <p className="text-[12px] text-customColor18 mt-[4px]">
              {t(
                'pending_approvals_help',
                'Assets waiting for review. Approve to schedule on Postiz, or reject with a reason.'
              )}
            </p>
          </div>
          {pendingLoading && (
            <div className="text-[13px]">{t('loading', 'Loading...')}</div>
          )}
          {!pendingLoading && !(pending?.items || []).length && (
            <div className="text-[13px] text-customColor18">
              {t('no_pending_assets', 'No pending assets')}
            </div>
          )}
          {(pending?.items || []).map((asset: any) => {
            const id = asset.id;
            const path =
              typeof asset?.postiz_media?.path === 'string'
                ? asset.postiz_media.path
                : null;
            const name = asset.filename || id;
            const captionsState =
              approveCaptions[id] || assetCaptionsMap(asset);
            const captionPlatforms = (
              ['bluesky', 'facebook', 'instagram'] as CaptionPlatform[]
            ).filter(
              (platform) =>
                captionsState[platform] != null ||
                captionForPlatform(asset, platform)
            );
            return (
              <div
                key={id}
                className="border border-fifth rounded-[4px] p-[12px] flex flex-col gap-[10px]"
              >
                {path && (
                  <div className="w-full max-w-[280px] aspect-square rounded-[6px] overflow-hidden bg-newBgColorInner">
                    {hasExtension(path, 'mp4') ? (
                      <VideoFrame url={mediaDirectory.set(path)} />
                    ) : (
                      <img
                        src={mediaDirectory.set(path)}
                        alt={name}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                )}
                <div className="flex flex-col gap-[4px]">
                  <div className="font-medium text-[14px]">{name}</div>
                  <div className="text-[12px] text-customColor18">
                    {asset.status}
                    {asset.created_at
                      ? ` · ${formatAutomationTime(asset.created_at)}`
                      : ''}
                  </div>
                </div>
                {captionPlatforms.length > 0 && (
                  <div className="flex flex-col gap-[10px]">
                    <div className="text-[12px] text-customColor18">
                      {t(
                        'edit_captions_before_approve',
                        'Edit captions before approving'
                      )}
                    </div>
                    {captionPlatforms.map((platform) => (
                      <label
                        key={`${id}_${platform}`}
                        className="flex flex-col gap-[4px] text-[13px]"
                      >
                        <span className="capitalize font-medium">
                          {platform}
                        </span>
                        <textarea
                          className="w-full min-h-[96px] bg-newBgColorInner border border-fifth rounded-[4px] p-[10px] text-[13px] whitespace-pre-wrap"
                          value={
                            captionsState[platform] ??
                            captionForPlatform(asset, platform) ??
                            ''
                          }
                          onChange={(e) =>
                            setApproveCaptions((prev) => ({
                              ...prev,
                              [id]: {
                                ...(prev[id] || assetCaptionsMap(asset)),
                                [platform]: e.target.value,
                              },
                            }))
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
                <div className="flex flex-col gap-[8px] text-[13px]">
                  <div className="text-[12px] text-customColor18">
                    {t('approve_schedule_label', 'When to schedule')}
                  </div>
                  <label className="flex items-center gap-[8px]">
                    <input
                      type="radio"
                      name={`approve_mode_${id}`}
                      checked={(approveModes[id] || 'timeslot') === 'timeslot'}
                      onChange={() =>
                        setApproveModes((prev) => ({
                          ...prev,
                          [id]: 'timeslot',
                        }))
                      }
                    />
                    {t(
                      'approve_use_timeslot',
                      'Use next channel time slot'
                    )}
                  </label>
                  <label className="flex items-center gap-[8px]">
                    <input
                      type="radio"
                      name={`approve_mode_${id}`}
                      checked={approveModes[id] === 'manual'}
                      onChange={() =>
                        setApproveModes((prev) => ({
                          ...prev,
                          [id]: 'manual',
                        }))
                      }
                    />
                    {t('approve_manual_time', 'Pick date & time')}
                  </label>
                  {approveModes[id] === 'manual' && (
                    <Input
                      name={`approve_time_${id}`}
                      label={t('scheduled_for', 'Schedule at')}
                      type="datetime-local"
                      disableForm={true}
                      value={approveManualTimes[id] || ''}
                      onChange={(e) =>
                        setApproveManualTimes((prev) => ({
                          ...prev,
                          [id]: e.target.value,
                        }))
                      }
                    />
                  )}
                </div>
                <Input
                  name={`reject_${id}`}
                  label={t('reject_reason', 'Reject reason')}
                  disableForm={true}
                  value={rejectReasons[id] || ''}
                  onChange={(e) =>
                    setRejectReasons((prev) => ({
                      ...prev,
                      [id]: e.target.value,
                    }))
                  }
                />
                <div className="flex flex-wrap gap-[8px]">
                  <Button
                    type="button"
                    loading={actionBusy === id}
                    onClick={() => approveAsset(id)}
                  >
                    {t('approve', 'Approve')}
                  </Button>
                  <Button
                    type="button"
                    secondary={true}
                    loading={actionBusy === id}
                    onClick={() => rejectAsset(id)}
                  >
                    {t('reject', 'Reject')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {linked && <BrandAutomationHistory />}
    </div>
  );
};
