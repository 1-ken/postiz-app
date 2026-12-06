import { HttpException, Injectable } from '@nestjs/common';
import { Organization } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { SidecarClient } from '@gitroom/nestjs-libraries/sidecar/sidecar.client';
import {
  RejectSidecarAssetDto,
  SidecarChannelsDto,
  UpsertSidecarBrandDto,
} from '@gitroom/nestjs-libraries/dtos/sidecar/upsert.brand.dto';

function slugify(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return base.length >= 2 ? base : `brand-${Date.now().toString(36)}`;
}

/** Accept a Drive folder URL or raw ID; return the bare folder ID. */
export function extractDriveFolderId(raw: string): string {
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
      // fall through to raw
    }
  }
  return cleaned;
}

function requireDriveFolderId(raw: string, field: string): string {
  const folderId = extractDriveFolderId(raw);
  if (!folderId || folderId.toLowerCase().startsWith('replace-with-')) {
    throw new HttpException(
      `${field} must be a Drive folder ID or folder URL`,
      400
    );
  }
  return folderId;
}

@Injectable()
export class SidecarService {
  constructor(
    private _client: SidecarClient,
    private _orgSidecarBrand: PrismaRepository<'organizationSidecarBrand'>
  ) {}

  private ensureConfigured() {
    if (!this._client.configured) {
      throw new HttpException(
        'Sidecar is not configured. Set SIDECAR_BASE_URL and SIDECAR_SERVICE_TOKEN.',
        503
      );
    }
  }

  private async linkedBrandId(orgId: string): Promise<string | null> {
    const row = await this._orgSidecarBrand.model.organizationSidecarBrand.findUnique({
      where: { orgId },
    });
    return row?.brandId || null;
  }

  private async requireBrandId(orgId: string): Promise<string> {
    const brandId = await this.linkedBrandId(orgId);
    if (!brandId) {
      throw new HttpException(
        'No sidecar brand linked to this organization. Save brand settings first.',
        404
      );
    }
    return brandId;
  }

  private wrapSidecarError(err: any): never {
    const status = typeof err?.status === 'number' ? err.status : 502;
    throw new HttpException(
      err?.message || 'Sidecar request failed',
      status >= 400 && status < 600 ? status : 502
    );
  }

  async status(org: Organization) {
    this.ensureConfigured();
    try {
      const brandId = await this.linkedBrandId(org.id);
      let drive: any = null;
      let driveError: string | null = null;
      try {
        drive = await this._client.getDriveStatus();
      } catch (err: any) {
        driveError = err?.message || 'Drive status unavailable';
      }
      let brand = null;
      if (brandId) {
        try {
          brand = await this._client.getBrand(brandId);
        } catch {
          brand = null;
        }
      }
      return {
        configured: true,
        linked: Boolean(brandId),
        brand_id: brandId,
        brand,
        drive,
        drive_error: driveError,
        service_account_email: drive?.service_account_email || null,
      };
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async getBrand(org: Organization) {
    this.ensureConfigured();
    try {
      const brandId = await this.linkedBrandId(org.id);
      if (!brandId) {
        return { linked: false, brand: null };
      }
      const brand = await this._client.getBrand(brandId);
      return { linked: true, brand };
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async upsertBrand(org: Organization, body: UpsertSidecarBrandDto) {
    this.ensureConfigured();
    try {
      const existingId = await this.linkedBrandId(org.id);
      const slug = body.slug?.trim() || slugify(body.name);
      const payload = {
        name: body.name,
        slug,
        guide: {
          voice: body.guide.voice,
          banned_words: body.guide.banned_words || [],
          hashtags: {
            always: body.guide.hashtags?.always || [],
            pool: body.guide.hashtags?.pool || [],
          },
          emoji_rules: body.guide.emoji_rules || '',
          cta_patterns: body.guide.cta_patterns || [],
          examples: [],
        },
        drive_inbox_folder_id: requireDriveFolderId(
          body.drive_inbox_folder_id,
          'drive_inbox_folder_id'
        ),
        drive_processed_folder_id: requireDriveFolderId(
          body.drive_processed_folder_id,
          'drive_processed_folder_id'
        ),
        is_active: body.is_active ?? true,
        automation_mode: body.automation_mode || 'auto_schedule',
        daily_run_time:
          body.daily_run_time === undefined ? null : body.daily_run_time,
        timezone: body.timezone || 'Africa/Nairobi',
        use_channel_timeslots: body.use_channel_timeslots ?? true,
        ...(body.max_media_bytes !== undefined
          ? { max_media_bytes: body.max_media_bytes }
          : {}),
      };

      let brand: any;
      if (existingId) {
        brand = await this._client.updateBrand(existingId, payload);
      } else {
        brand = await this._client.createBrand(payload);
        await this._orgSidecarBrand.model.organizationSidecarBrand.create({
          data: {
            orgId: org.id,
            brandId: brand.id,
          },
        });
      }

      if (body.channels?.length) {
        brand = {
          ...brand,
          channels: await this._client.putChannels(
            brand.id,
            body.channels.map((ch) => ({
              platform: ch.platform,
              postiz_integration_id: ch.postiz_integration_id,
              is_active: ch.is_active ?? true,
            }))
          ),
        };
        // refresh full brand
        brand = await this._client.getBrand(brand.id);
      }

      return { linked: true, brand };
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async putChannels(org: Organization, body: SidecarChannelsDto) {
    this.ensureConfigured();
    try {
      const brandId = await this.requireBrandId(org.id);
      const channels = await this._client.putChannels(
        brandId,
        body.channels.map((ch) => ({
          platform: ch.platform,
          postiz_integration_id: ch.postiz_integration_id,
          is_active: ch.is_active ?? true,
        }))
      );
      return { brand_id: brandId, channels };
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async listPostizChannels(org: Organization) {
    this.ensureConfigured();
    try {
      const brandId = await this.requireBrandId(org.id);
      return await this._client.listPostizChannels(brandId);
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async sync(org: Organization, maxItems = 5) {
    this.ensureConfigured();
    try {
      const brandId = await this.requireBrandId(org.id);
      return await this._client.syncNow(brandId, maxItems);
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async publish(org: Organization, maxItems = 5) {
    this.ensureConfigured();
    try {
      const brandId = await this.requireBrandId(org.id);
      return await this._client.publishNow(brandId, maxItems);
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async listAssets(
    org: Organization,
    opts: { status?: string; limit?: number; offset?: number } = {}
  ) {
    this.ensureConfigured();
    try {
      const brandId = await this.requireBrandId(org.id);
      const limit = Math.min(50, Math.max(1, opts.limit || 20));
      const offset = Math.max(0, opts.offset || 0);
      const status =
        !opts.status || opts.status === 'all' ? undefined : opts.status;
      const page = await this._client.listAssets({
        brand_id: brandId,
        status,
        limit,
        offset,
      });
      const items = Array.isArray(page?.items) ? page.items : [];
      const detailed = await Promise.all(
        items.map(async (item: { id: string }) => {
          try {
            return await this._client.getAsset(item.id);
          } catch {
            return item;
          }
        })
      );
      return { ...page, items: detailed };
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async listPendingAssets(org: Organization) {
    return this.listAssets(org, { status: 'pending_approval', limit: 20 });
  }

  async approveAsset(
    org: Organization,
    assetId: string,
    body: {
      scheduled_for?: string | null;
      use_channel_timeslot?: boolean;
      captions?: Partial<Record<'bluesky' | 'facebook' | 'instagram', string>>;
    } = {}
  ) {
    this.ensureConfigured();
    try {
      await this.requireBrandId(org.id);
      const payload: Record<string, unknown> = {};
      if (body.scheduled_for) {
        payload.scheduled_for = body.scheduled_for;
        payload.use_channel_timeslot = false;
      } else {
        payload.use_channel_timeslot = body.use_channel_timeslot !== false;
      }
      if (body.captions && Object.keys(body.captions).length > 0) {
        payload.captions = body.captions;
      }
      return await this._client.approveAsset(assetId, payload);
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }

  async rejectAsset(
    org: Organization,
    assetId: string,
    body: RejectSidecarAssetDto
  ) {
    this.ensureConfigured();
    try {
      await this.requireBrandId(org.id);
      return await this._client.rejectAsset(assetId, body.reason);
    } catch (err) {
      this.wrapSidecarError(err);
    }
  }
}
