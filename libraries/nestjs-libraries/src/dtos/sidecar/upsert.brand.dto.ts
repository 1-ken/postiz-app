import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

class HashtagRulesDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  always?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  pool?: string[];
}

class BrandGuideDto {
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  voice: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  banned_words?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => HashtagRulesDto)
  hashtags?: HashtagRulesDto;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  emoji_rules?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cta_patterns?: string[];
}

class BrandChannelDto {
  @IsIn(['bluesky', 'facebook', 'instagram'])
  platform: 'bluesky' | 'facebook' | 'instagram';

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  postiz_integration_id: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpsertSidecarBrandDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  slug?: string;

  @ValidateNested()
  @Type(() => BrandGuideDto)
  guide: BrandGuideDto;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  drive_inbox_folder_id: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  drive_processed_folder_id: string;

  @IsOptional()
  @IsIn(['auto_schedule', 'approval_required'])
  automation_mode?: 'auto_schedule' | 'approval_required';

  @IsOptional()
  @IsString()
  // null clears daily window (continuous poll)
  daily_run_time?: string | null | undefined;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  use_channel_timeslots?: boolean;

  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === undefined || value === '' ? null : Number(value)
  )
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(1024)
  max_media_bytes?: number | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BrandChannelDto)
  channels?: BrandChannelDto[];
}

export class SidecarChannelsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BrandChannelDto)
  channels: BrandChannelDto[];
}

export class RejectSidecarAssetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason: string;
}

export class ApproveSidecarAssetDto {
  @IsOptional()
  @IsString()
  scheduled_for?: string | null;

  @IsOptional()
  @IsBoolean()
  use_channel_timeslot?: boolean;

  @IsOptional()
  @IsObject()
  captions?: Partial<Record<'bluesky' | 'facebook' | 'instagram', string>>;
}
