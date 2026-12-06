'use client';

import React, { FC, useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';

function captionText(asset: any, platform: string): string | null {
  const captions = Array.isArray(asset?.captions) ? asset.captions : [];
  const match = captions.find((c: any) => c.platform === platform);
  return match?.text || null;
}

function primaryCaption(asset: any): string | null {
  return (
    captionText(asset, 'bluesky') ||
    captionText(asset, 'facebook') ||
    captionText(asset, 'instagram')
  );
}

function scheduledFor(asset: any): string | null {
  const captions = Array.isArray(asset?.captions) ? asset.captions : [];
  const withSchedule = captions.find((c: any) => c.scheduled_for);
  return withSchedule?.scheduled_for || null;
}

function mediaPath(asset: any): string | null {
  const path = asset?.postiz_media?.path;
  return typeof path === 'string' && path.trim() ? path : null;
}

export function formatAutomationTime(value: string | null | undefined): string {
  if (!value) return '';
  const d = newDayjs(value);
  if (!d.isValid()) return String(value);
  return d.format('MMM D, YYYY h:mm A');
}

export const BrandAutomationHistory: FC<{
  title?: string;
  limit?: number;
}> = ({ title, limit = 50 }) => {
  const t = useT();
  const fetch = useFetch();
  const mediaDirectory = useMediaDirectory();

  const load = useCallback(async () => {
    const res = await fetch(`/sidecar/assets?limit=${limit}`);
    if (res.status === 404 || res.status === 503) {
      return { items: [], unavailable: true, status: res.status };
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.message || `Assets ${res.status}`);
    }
    return res.json();
  }, [fetch, limit]);

  const { data, error, isLoading } = useSWR(
    `sidecar-automation-history-${limit}`,
    load,
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      refreshInterval: 30000,
    }
  );

  const items = Array.isArray(data?.items) ? data.items : [];

  return (
    <div className="bg-sixth border border-fifth rounded-[4px] p-[20px] flex flex-col gap-[16px]">
      <div>
        <h4 className="text-[16px] font-medium">
          {title || t('automation_history', 'Automation history')}
        </h4>
        <p className="text-[12px] text-customColor18 mt-[4px]">
          {t(
            'automation_history_help',
            'Past Drive media processed by brand automation, with captions and schedule status.'
          )}
        </p>
      </div>

      {isLoading && (
        <div className="text-[13px]">{t('loading', 'Loading...')}</div>
      )}

      {error && (
        <div className="text-[13px] text-red-400">
          {error.message ||
            t(
              'automation_history_error',
              'Could not load automation history. Is sidecar linked?'
            )}
        </div>
      )}

      {!isLoading && !error && data?.unavailable && (
        <div className="text-[13px] text-customColor18">
          {t(
            'automation_history_unlinked',
            'Link a brand under Settings → Brand Automation to see history.'
          )}
        </div>
      )}

      {!isLoading && !error && !data?.unavailable && items.length === 0 && (
        <div className="text-[13px] text-customColor18">
          {t('automation_history_empty', 'No automation assets yet')}
        </div>
      )}

      {items.map((asset: any) => {
        const path = mediaPath(asset);
        const caption = primaryCaption(asset);
        const when = scheduledFor(asset);
        const name = asset.filename || asset.id;
        const whenLabel = formatAutomationTime(when);
        const updatedLabel = formatAutomationTime(asset.updated_at);
        return (
          <div
            key={asset.id}
            className="border border-fifth rounded-[4px] p-[12px] flex flex-col gap-[8px]"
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
            <div className="flex flex-col gap-[4px] min-w-0">
              <div className="font-medium text-[14px] truncate">{name}</div>
              {caption && (
                <div className="text-[13px] whitespace-pre-wrap bg-newBgColorInner rounded-[4px] p-[10px]">
                  {caption}
                </div>
              )}
              <div className="text-[12px] text-customColor18">
                {asset.status}
                {whenLabel ? ` · scheduled: ${whenLabel}` : ''}
                {updatedLabel ? ` · ${updatedLabel}` : ''}
              </div>
            </div>
            {asset.error && (
              <div className="text-[13px] text-red-400">{asset.error}</div>
            )}
          </div>
        );
      })}
    </div>
  );
};
