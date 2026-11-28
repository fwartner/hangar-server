import { Allow, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { EMAIL } from './passwords';

const email = { message: 'Valid email required' }, password = { message: 'Passwords need at least 10 characters' };

export class LoginDto {
  @Allow() email?: unknown;
  @Allow() password?: unknown;
  @Allow() device?: unknown;
}

export class UpdateMeDto {
  @Allow() name?: unknown;
  @IsOptional() @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email?: string;
  @IsOptional() @IsString(password) @MinLength(10, password) password?: string;
  @Allow() currentPassword?: unknown;
}

export class CreateUserDto {
  @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email!: string;
  @IsString(password) @MinLength(10, password) password!: string;
  @Allow() name?: unknown;
  @Allow() role?: unknown;
  @Allow() mustChangePassword?: unknown;
}

export class UpdateUserDto {
  @IsOptional() @IsString(email) @Matches(EMAIL, email) @MaxLength(199, email) email?: string;
  @IsOptional() @IsString(password) @MinLength(10, password) password?: string;
  @Allow() name?: unknown;
  @Allow() role?: unknown;
  @Allow() active?: unknown;
}
