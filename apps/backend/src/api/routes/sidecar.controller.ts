import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { SidecarService } from '@gitroom/nestjs-libraries/sidecar/sidecar.service';
import {
  ApproveSidecarAssetDto,
  RejectSidecarAssetDto,
  SidecarChannelsDto,
  UpsertSidecarBrandDto,
} from '@gitroom/nestjs-libraries/dtos/sidecar/upsert.brand.dto';

@ApiTags('Sidecar')
@Controller('/sidecar')
export class SidecarController {
  constructor(private _sidecarService: SidecarService) {}

  @Get('/status')
  status(@GetOrgFromRequest() org: Organization) {
    return this._sidecarService.status(org);
  }

  @Get('/brand')
  getBrand(@GetOrgFromRequest() org: Organization) {
    return this._sidecarService.getBrand(org);
  }

  @Put('/brand')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  upsertBrand(
    @GetOrgFromRequest() org: Organization,
    @Body() body: UpsertSidecarBrandDto
  ) {
    return this._sidecarService.upsertBrand(org, body);
  }

  @Get('/brand/postiz-channels')
  listPostizChannels(@GetOrgFromRequest() org: Organization) {
    return this._sidecarService.listPostizChannels(org);
  }

  @Put('/brand/channels')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  putChannels(
    @GetOrgFromRequest() org: Organization,
    @Body() body: SidecarChannelsDto
  ) {
    return this._sidecarService.putChannels(org, body);
  }

  @Post('/brand/sync')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  sync(
    @GetOrgFromRequest() org: Organization,
    @Query('max_items') maxItems?: string
  ) {
    const n = Math.min(20, Math.max(1, Number(maxItems) || 5));
    return this._sidecarService.sync(org, n);
  }

  @Post('/brand/publish')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  publish(
    @GetOrgFromRequest() org: Organization,
    @Query('max_items') maxItems?: string
  ) {
    const n = Math.min(20, Math.max(1, Number(maxItems) || 5));
    return this._sidecarService.publish(org, n);
  }

  @Get('/assets')
  listAssets(
    @GetOrgFromRequest() org: Organization,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ) {
    return this._sidecarService.listAssets(org, {
      status,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('/assets/:id/approve')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  approve(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: ApproveSidecarAssetDto
  ) {
    return this._sidecarService.approveAsset(org, id, body);
  }

  @Post('/assets/:id/reject')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  reject(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: RejectSidecarAssetDto
  ) {
    return this._sidecarService.rejectAsset(org, id, body);
  }
}
