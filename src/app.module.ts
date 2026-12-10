import { PresenceModule } from './presence/presence.module';
import { AuditModule } from './audit/audit.module';
import { ScheduleModule } from './schedule/schedule.module';
import { TasksModule } from './tasks/tasks.module';
import { DeliveriesModule } from './deliveries/deliveries.module';
import { ActivityModule } from './activity/activity.module';
import { CommentsModule } from './comments/comments.module';
import { SearchModule } from './search/search.module';
import { AnalysisModule } from './analysis/analysis.module';
import { LutsModule } from './luts/luts.module';
import { ArchiveModule } from './archive/archive.module';
import { McpModule } from './mcp/mcp.module';
import { Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { ClientsModule } from './clients/clients.module';
import { ErrorsFilter } from './common/errors.filter';
import { EmailModule } from './email/email.service';
import { PushModule } from './push/push.module';
import { ImportModule } from './import/import.service';
import { LibraryModule } from './library/library.controller';
import { PermissionsModule } from './permissions/permissions.service';
import { DbModule } from './prisma/db.service';
import { ProjectsModule } from './projects/projects.module';
import { ResolveModule } from './resolve/resolve.module';
import { SettingsApiModule } from './settings/settings.controller';
import { SettingsModule } from './settings/settings.service';
import { SharesModule } from './shares/shares.module';
import { StatusModule } from './status/status.module';
import { SyncModule } from './sync/sync.module';
import { TeamsModule } from './teams/teams.module';
import { RolesModule } from './roles/roles.module';
import { TrashModule } from './trash/trash.module';
import { UploadsModule } from './uploads/uploads.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [AuditModule, PresenceModule, McpModule, ScheduleModule, TasksModule, DeliveriesModule, CommentsModule, ActivityModule, PushModule, SearchModule, AnalysisModule, LutsModule, ArchiveModule, 
    EventEmitterModule.forRoot({ maxListeners: 1000 }), DbModule, SettingsModule, EmailModule, PermissionsModule, AuthModule, UsersModule, TeamsModule, RolesModule, ClientsModule,
    ProjectsModule, LibraryModule, SyncModule, UploadsModule, SharesModule, ResolveModule, TrashModule, ImportModule, AdminModule, StatusModule, SettingsApiModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ErrorsFilter },
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, transform: true, stopAtFirstError: true }) },
  ],
})
export class AppModule {}
