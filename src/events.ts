/**
 * Domain events (EventEmitter2 via @nestjs/event-emitter). Nothing listens to most of them yet: they are the hooks for
 * notifications later. `seq` is internal: a new sync seq was committed (drives /api/events).
 */
export const Events = {
  seq: 'sync.seq',
  uploadImported: 'upload.imported', // { assetId, shootId, userId }
  shootMoved: 'shoot.moved', // { shootId, fromProjectId, toProjectId, userId }
  shareCreated: 'share.created', // { token, shootId, userId }
  userInvited: 'user.invited', // { userId, email, invitedBy }
  itemDeleted: 'trash.deleted', // { trashId, kind, shootId, userId }
  itemRestored: 'trash.restored', // { trashId, shootId, userId }
  importFailed: 'import.failed', // { jobId, path, error }
  settingsChanged: 'settings.changed', // { keys, userId }
  commentCreated: 'comment.created', // { commentId, assetId, shootId, userId, mentions }
  commentResolved: 'comment.resolved', // { commentId, assetId, shootId, userId }
  projectCreated: 'project.created', // { projectId, userId }
  projectStatus: 'project.status', // { projectId, from, to, userId }
  shootDayChanged: 'shootday.changed', // { shootDayId, projectId, userId, change: planned | sent, to? }
  taskChanged: 'task.changed', // { taskId, projectId, userId, change: created | done | assigned, assigneeId? }
  deliverySent: 'delivery.sent', // { deliveryId, projectId, userId, version }
  deliveryNote: 'delivery.note', // { deliveryId, projectId, versionId, assetId, name }
  deliveryDecision: 'delivery.decision', // { deliveryId, projectId, versionId, decision, name, note }
} as const;
