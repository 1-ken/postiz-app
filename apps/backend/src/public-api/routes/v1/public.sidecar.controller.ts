import { Body, Controller, HttpException, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PendingApprovalNotificationDto } from '@gitroom/nestjs-libraries/dtos/sidecar/pending.approval.notification.dto';

@ApiTags('Public API')
@Controller('/public/v1/sidecar')
export class PublicSidecarController {
  constructor(
    private _notificationService: NotificationService,
    private _orgSidecarBrand: PrismaRepository<'organizationSidecarBrand'>
  ) {}

  @Post('/pending-approval')
  async pendingApproval(
    @GetOrgFromRequest() org: Organization,
    @Body() body: PendingApprovalNotificationDto
  ) {
    const linked = await this._orgSidecarBrand.model.organizationSidecarBrand.findUnique({
      where: { orgId: org.id },
    });

    if (!linked || linked.brandId !== body.brand_id) {
      throw new HttpException(
        'Sidecar brand is not linked to this organization',
        404
      );
    }

    const frontend = (process.env.FRONTEND_URL || process.env.MAIN_URL || '').replace(
      /\/$/,
      ''
    );
    const reviewUrl = `${frontend}/settings?tab=brand_automation`;
    const message = `Post awaiting approval: ${body.filename}. Review in Brand Automation: ${reviewUrl}`;

    await this._notificationService.inAppNotification(
      org.id,
      'Post awaiting approval',
      message,
      false,
      false,
      'info'
    );

    return { ok: true };
  }
}
