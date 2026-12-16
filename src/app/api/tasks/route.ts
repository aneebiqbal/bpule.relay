import { NextResponse } from 'next/server'
import { getDatabaseCapabilities, notAvailableBody } from '@/lib/operations/capabilities'
import { getAuthContext } from '@/lib/auth/organization'
import { createScoutStore } from '@/lib/store'
import {
  createAssignedTask,
  listAssignedTaskRows,
} from '@/lib/tasks/assigned-tasks'
import { createTaskTemplate, materializeRecurringTasks } from '@/lib/tasks/assignment'
import { toUnifiedTaskFromAssigned } from '@/lib/tasks/map-unified-task'
import type { AssignedTaskKind, TaskRecurrence, UnifiedTaskPriority } from '@/lib/tasks/types'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const includeCompleted = url.searchParams.get('includeCompleted') === '1'
  const assigneeRepId = url.searchParams.get('assignee') ?? undefined
  const leadId = url.searchParams.get('leadId') ?? undefined

  const store = await createScoutStore()
  const client = store.getSupabaseClient()

  try {
    const rows = await listAssignedTaskRows(client, auth, {
      includeCompleted,
      assigneeRepId,
      leadId,
    })
    const tasks = rows.map((r) => toUnifiedTaskFromAssigned(r))
    return NextResponse.json({ tasks })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load tasks' },
      { status: 500 },
    )
  }
}

export async function POST(request: Request) {
  const auth = await getAuthContext()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const capabilityStore = await createScoutStore().catch(() => null)
  const capabilities = await getDatabaseCapabilities(capabilityStore?.getSupabaseClient() ?? null)
  if (!capabilities.assignedTasks) return NextResponse.json(notAvailableBody('assignedTasks'), { status: 503 })

  const body = await request.json().catch(() => ({}))
  const {
    assigneeRepId,
    assigneeRepIds,
    kind,
    title,
    description,
    priority,
    dueAt,
    leadId,
    profileId,
    revenueIdentityId,
    quantityTarget,
    reminderAt,
    recurrence,
    templateName,
    saveAsTemplate,
  } = body as {
    assigneeRepId?: string
    assigneeRepIds?: string[]
    kind?: AssignedTaskKind
    title?: string
    description?: string
    priority?: UnifiedTaskPriority
    dueAt?: string
    leadId?: string
    profileId?: string
    revenueIdentityId?: string
    quantityTarget?: number | null
    reminderAt?: string | null
    recurrence?: TaskRecurrence
    templateName?: string
    saveAsTemplate?: boolean
  }

  if (!kind || !title?.trim()) {
    return NextResponse.json({ error: 'kind and title are required' }, { status: 400 })
  }
  const assignees = [...new Set(
    (Array.isArray(assigneeRepIds) && assigneeRepIds.length > 0 ? assigneeRepIds : [assigneeRepId])
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )]
  if (assignees.length === 0) {
    return NextResponse.json({ error: 'assigneeRepId is required' }, { status: 400 })
  }
  if (assignees.length > 50) {
    return NextResponse.json({ error: 'A task may be assigned to at most 50 people.' }, { status: 400 })
  }
  if (quantityTarget != null && (!Number.isInteger(quantityTarget) || quantityTarget < 0)) {
    return NextResponse.json({ error: 'quantityTarget must be a non-negative integer.' }, { status: 400 })
  }
  if (dueAt != null && Number.isNaN(Date.parse(dueAt))) {
    return NextResponse.json({ error: 'Invalid due date.' }, { status: 400 })
  }
  if (reminderAt != null && Number.isNaN(Date.parse(reminderAt))) {
    return NextResponse.json({ error: 'Invalid reminder.' }, { status: 400 })
  }

  const store = await createScoutStore()
  const client = store.getSupabaseClient()

  try {
    // A recurring task is a template + today's materialized occurrence. The
    // unique recurrence key makes repeat creation a no-op.
    if (recurrence && recurrence !== 'NONE') {
      const template = await createTaskTemplate(client, auth, {
        name: templateName?.trim() || title.trim(),
        kind,
        title: title.trim(),
        description: description ?? null,
        priority,
        quantityTarget: quantityTarget ?? null,
        recurrence,
        assigneeRepIds: assignees,
        profileId: profileId ?? null,
        revenueIdentityId: revenueIdentityId ?? null,
        leadId: leadId ?? null,
      })
      const materialized = await materializeRecurringTasks(client, auth)
      return NextResponse.json({ tasks: [], template, materialized }, { status: 201 })
    }

    if (saveAsTemplate) {
      const template = await createTaskTemplate(client, auth, {
        name: templateName?.trim() || title.trim(),
        kind,
        title: title.trim(),
        description: description ?? null,
        priority,
        quantityTarget: quantityTarget ?? null,
        recurrence: 'NONE',
        assigneeRepIds: assignees,
        profileId: profileId ?? null,
        revenueIdentityId: revenueIdentityId ?? null,
        leadId: leadId ?? null,
      })
      const tasks = []
      for (const id of assignees) {
        tasks.push(await createAssignedTask(client, auth, {
          assigneeRepId: id,
          kind,
          title: title.trim(),
          description: description ?? null,
          priority,
          dueAt: dueAt ?? null,
          leadId: leadId ?? null,
          profileId: profileId ?? null,
          revenueIdentityId: revenueIdentityId ?? null,
          quantityTarget: quantityTarget ?? null,
          reminderAt: reminderAt ?? null,
        }))
      }
      return NextResponse.json({ tasks: tasks.map((row) => toUnifiedTaskFromAssigned(row)), template }, { status: 201 })
    }

    const tasks = []
    for (const id of assignees) {
      tasks.push(await createAssignedTask(client, auth, {
        assigneeRepId: id,
        kind,
        title: title.trim(),
        description: description ?? null,
        priority,
        dueAt: dueAt ?? null,
        leadId: leadId ?? null,
        profileId: profileId ?? null,
        revenueIdentityId: revenueIdentityId ?? null,
        quantityTarget: quantityTarget ?? null,
        reminderAt: reminderAt ?? null,
      }))
    }
    return NextResponse.json({ tasks: tasks.map((row) => toUnifiedTaskFromAssigned(row)) }, { status: 201 })
  } catch (err) {
    // The Neon adapter wraps Postgres failures as a plain `{ message }`, so the
    // native code is not always present. The open-review unique key is
    // duplicate-save prevention, not a server fault: report it as a conflict so
    // the drawer can show a recoverable error.
    const raw = typeof (err as { message?: unknown } | null)?.message === 'string'
      ? (err as { message: string }).message
      : ''
    if (/23505|duplicate key|assigned_tasks_open_review_key/i.test(raw)) {
      return NextResponse.json(
        { error: 'An open task with this title already exists for this person.', code: 'DUPLICATE_TASK' },
        { status: 409 },
      )
    }
    const message = err instanceof Error ? err.message : raw || 'Failed to create task'
    const status = /only managers|outside your team|not found|at least one|at most/i.test(message) ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
