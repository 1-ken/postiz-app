import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class SidecarClient {
  private readonly _logger = new Logger(SidecarClient.name);

  private get baseUrl(): string {
    return (process.env.SIDECAR_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(
      /\/$/,
      ''
    );
  }

  private get token(): string {
    return (
      process.env.SIDECAR_SERVICE_TOKEN ||
      process.env.SIDECAR_STATIC_API_KEY ||
      ''
    );
  }

  get configured(): boolean {
    return Boolean(this.token && this.baseUrl);
  }

  private async request<T = any>(
    path: string,
    init?: RequestInit
  ): Promise<T> {
    if (!this.token) {
      throw new Error(
        'SIDECAR_SERVICE_TOKEN is not configured on the Postiz backend'
      );
    }

    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
      signal: AbortSignal.timeout(120000),
    });

    const text = await response.text();
    let body: any = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { raw: text.slice(0, 500) };
      }
    }

    if (!response.ok) {
      const message =
        body?.error?.message ||
        body?.message ||
        body?.detail ||
        `Sidecar ${response.status}`;
      this._logger.warn(`Sidecar ${init?.method || 'GET'} ${path} → ${response.status}`);
      throw Object.assign(new Error(String(message)), {
        status: response.status,
        body,
      });
    }

    return body as T;
  }

  getDriveStatus() {
    return this.request('/drive/status');
  }

  listBrands(params?: { limit?: number; active_only?: boolean }) {
    const q = new URLSearchParams();
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.active_only !== undefined)
      q.set('active_only', String(params.active_only));
    const qs = q.toString();
    return this.request(`/brands${qs ? `?${qs}` : ''}`);
  }

  getBrand(brandId: string) {
    return this.request(`/brands/${brandId}`);
  }

  createBrand(payload: Record<string, unknown>) {
    return this.request('/brands', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateBrand(brandId: string, payload: Record<string, unknown>) {
    return this.request(`/brands/${brandId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  listPostizChannels(brandId: string) {
    return this.request(`/brands/${brandId}/postiz-channels`);
  }

  putChannels(brandId: string, channels: Array<Record<string, unknown>>) {
    return this.request(`/brands/${brandId}/channels`, {
      method: 'PUT',
      body: JSON.stringify({ channels }),
    });
  }

  syncNow(brandId: string, maxItems = 5) {
    const q = new URLSearchParams({
      brand_id: brandId,
      max_items: String(maxItems),
    });
    return this.request(`/drive/sync-now?${q.toString()}`, {
      method: 'POST',
    });
  }

  publishNow(brandId: string, maxItems = 5) {
    const q = new URLSearchParams({
      brand_id: brandId,
      max_items: String(maxItems),
    });
    return this.request(`/drive/publish-now?${q.toString()}`, {
      method: 'POST',
    });
  }

  runBrand(brandId: string) {
    return this.request(`/brands/${brandId}/run`, { method: 'POST' });
  }

  listAssets(params: {
    brand_id?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) {
    const q = new URLSearchParams();
    if (params.brand_id) q.set('brand_id', params.brand_id);
    if (params.status) q.set('status', params.status);
    if (params.limit) q.set('limit', String(params.limit));
    if (params.offset !== undefined) q.set('offset', String(params.offset));
    return this.request(`/assets?${q.toString()}`);
  }

  getAsset(assetId: string) {
    return this.request(`/assets/${assetId}`);
  }

  approveAsset(assetId: string, payload: Record<string, unknown> = {}) {
    return this.request(`/assets/${assetId}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  rejectAsset(assetId: string, reason: string) {
    return this.request(`/assets/${assetId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }
}
