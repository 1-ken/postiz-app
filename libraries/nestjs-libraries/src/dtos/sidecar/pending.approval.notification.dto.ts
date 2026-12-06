import { IsString, MinLength, MaxLength } from 'class-validator';

export class PendingApprovalNotificationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  brand_id: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  asset_id: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  filename: string;
}
