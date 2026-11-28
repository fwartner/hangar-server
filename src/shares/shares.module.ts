import { Module } from '@nestjs/common';
import { PublicShareController } from './public.controller';
import { SharesController } from './shares.controller';

@Module({ controllers: [SharesController, PublicShareController] })
export class SharesModule {}
