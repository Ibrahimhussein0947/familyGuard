import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsDefined, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { EnforcementTier, RemovalProtection } from '@prisma/client';

export class CreatePairingDto {
  /** The guardian confirms they are authorised to supervise this child's device. */
  @Equals(true, { message: 'Guardian consent is required' }) guardianConsent: boolean;
  @IsString() @MaxLength(20) policyVersion: string;
}

class ChildConsentDto {
  @Equals(true, { message: 'The child must be shown and accept the monitoring notice' }) accepted: boolean;
  @IsString() @MaxLength(20) policyVersion: string;
}

export class PairDeviceDto {
  @Matches(/^\d{6}$/) code: string;
  @IsString() @Length(1, 80) deviceName: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsString() @MaxLength(20) osVersion?: string;
  @IsOptional() @IsString() @MaxLength(20) appVersion?: string;
  @IsOptional() @IsString() @MaxLength(255) fcmToken?: string;
  @IsOptional() @IsEnum(EnforcementTier) enforcementTier?: EnforcementTier;
  @IsDefined() @ValidateNested() @Type(() => ChildConsentDto) consent: ChildConsentDto;
}

export class DeviceRefreshDto {
  @IsString() @MaxLength(200) refreshToken: string;
}

export class HeartbeatDto {
  @IsOptional() @IsString() @MaxLength(255) fcmToken?: string;
  @IsOptional() @IsEnum(EnforcementTier) enforcementTier?: EnforcementTier;
  @IsOptional() @IsString() @MaxLength(20) appVersion?: string;
  @IsOptional() @IsString() @MaxLength(20) osVersion?: string;
  @IsOptional() @IsBoolean() permissionsOk?: boolean;
  /** How well this phone resists the app being removed. A drop is reported to the guardians straight away. */
  @IsOptional() @IsEnum(RemovalProtection) removalProtection?: RemovalProtection;
  /** Whether the child has the uninstall guard switched on. */
  @IsOptional() @IsBoolean() uninstallGuard?: boolean;
  /** Whether the child has granted the location permission. Meaningless (and ignored by the parent app) while sharing is off. */
  @IsOptional() @IsBoolean() locationPermission?: boolean;
  /** Remote camera, all reported by the phone itself. `cameraConsent` is the child's own switch on the phone; a guardian can never set it. */
  @IsOptional() @IsBoolean() cameraConsent?: boolean;
  @IsOptional() @IsBoolean() cameraPermission?: boolean;
  @IsOptional() @IsBoolean() cameraFront?: boolean;
  @IsOptional() @IsBoolean() cameraBack?: boolean;
  /** Call controls, reported by the phone. `callLogConsent` is the child's own switch on the phone; a guardian can never set it. */
  @IsOptional() @IsBoolean() callLogConsent?: boolean;
  @IsOptional() @IsBoolean() callLogPermission?: boolean;
  @IsOptional() @IsBoolean() callScreeningHeld?: boolean;
  /** 0-100, as reported by Android's BatteryManager. */
  @IsOptional() @IsInt() @Min(0) @Max(100) batteryPercent?: number;
  @IsOptional() @IsBoolean() batteryCharging?: boolean;
}

export class RemovalPinEventDto {
  @IsIn(['WRONG_ATTEMPTS', 'REMOVED']) event: 'WRONG_ATTEMPTS' | 'REMOVED';
  @IsOptional() @IsInt() @Min(1) @Max(1000) attempts?: number;
}
export class RemovalRequestDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
