import { Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { ClientsModule } from './clients/clients.module';
import { ErrorsFilter } from './common/errors.filter';
import { ImportModule } from './import/import.service';
import { LibraryModule } from './library/library.controller';
import { PermissionsModule } from './permissions/permissions.service';
import { DbModule } from './prisma/db.service';
import { ProjectsModule } from './projects/projects.module';
import { ResolveModule } from './resolve/resolve.module';
import { SharesModule } from './shares/shares.module';
import { StatusModule } from './status/status.module';
import { SyncModule } from './sync/sync.module';
import { TeamsModule } from './teams/teams.module';
import { TrashModule } from './trash/trash.module';
import { UploadsModule } from './uploads/uploads.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    EventEmitterModule.forRoot({ maxListeners: 1000 }), DbModule, PermissionsModule, AuthModule, UsersModule, TeamsModule, ClientsModule,
    ProjectsModule, LibraryModule, SyncModule, UploadsModule, SharesModule, ResolveModule, TrashModule, ImportModule, AdminModule, StatusModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ErrorsFilter },
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, transform: true, stopAtFirstError: true }) },
  ],
})
export class AppModule {}
