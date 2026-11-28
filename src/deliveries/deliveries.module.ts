import { Module } from '@nestjs/common';
import { DeliveriesController } from './deliveries.controller';
import { PublicDeliveryController } from './public.controller';

@Module({ controllers: [DeliveriesController, PublicDeliveryController] })
export class DeliveriesModule {}
