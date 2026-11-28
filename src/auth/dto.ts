import { Allow, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { EMAIL } from './passwords';

const email = { message: 'Valid email required' }, password = { message: 'Password required' }; // length: security.passwordMinLength, checked by the controllers

export class LoginDto {
  @Allow() email?: unknown;
  @Allow() password?: unknown;
  @Allow() device?: unknown;
  @Allow() code?: unknown;
}

export class UpdateMeDto {
  @Allow() name?: unknown;
  @IsOptional() @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email?: string;
  @IsOptional() @IsString(password) password?: string;
  @Allow() currentPassword?: unknown;
}

export class CreateUserDto {
  @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email!: string;
  @IsString(password) password!: string;
  @Allow() name?: unknown;
  @Allow() role?: unknown;
  @Allow() mustChangePassword?: unknown;
}

export class UpdateUserDto {
  @IsOptional() @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email?: string;
  @IsOptional() @IsString(password) password?: string;
  @Allow() name?: unknown;
  @Allow() role?: unknown;
  @Allow() active?: unknown;
  @Allow() accessUntil?: unknown;
}
