/**
 * Copy a channel task template to another profile (V16).
 *
 * A template is a SHAPE, never a task: copying inserts one new `task_templates`
 * row and never touches `assigned_tasks`, so no generated work is duplicated.
 * The copy gets a fresh id, therefore a fresh recurrence identity — the
 * existing idempotency key `<templateId>:<businessDate>:<repId>` is unchanged
 * and cannot collide with the source template's already-generated occurrences.
 */
import type { AuthContext } from '@/lib/auth/organization'
import type { DbClient } from '@/lib/db/types'
import type { TaskTemplateRow } from '@/lib/tasks/assignment'

export async function copyTaskTemplate(
  client: DbClient,
  auth: AuthContext,
  templateId: string,
  targetProfileId: string,
): Promise<TaskTemplateRow> {
  if (!auth.isManager && !auth.isAdmin && !auth.isOwner) {
    throw new Error('Only managers and admins can manage templates')
  }
  const { data: template, error } = await client
    .from('task_templates')
    .select('*')
    .eq('id', templateId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (error || !template) throw new Error('Template not found')

  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('id')
    .eq('id', targetProfileId)
    .eq('organization_id', auth.orgId)
    .maybeSingle()
  if (profileError) throw profileError
  if (!profile) throw new Error('Profile not found')

  const source = template as TaskTemplateRow
  // The assignees travel with the shape; they must still belong to this org.
  const { data: repRows, error: repError } = await client
    .from('reps')
    .select('id')
    .eq('organization_id', auth.orgId)
    .in('id', source.assignee_rep_ids)
    .limit(200)
  if (repError) throw repError
  const known = new Set(((repRows ?? []) as Array<{ id: string }>).map((row) => row.id))
  if (source.assignee_rep_ids.some((repId) => !known.has(repId))) {
    throw new Error('Assignee not found in organization')
  }

  const { data, error: insertError } = await client
    .from('task_templates')
    .insert({
      organization_id: auth.orgId,
      name: source.name,
      kind: source.kind,
      title: source.title,
      description: source.description,
      priority: source.priority,
      quantity_target: source.quantity_target,
      recurrence: source.recurrence,
      assignee_rep_ids: source.assignee_rep_ids,
      // Placement follows the target profile; an identity/lead belongs to the
      // source profile and is never carried across.
      profile_id: targetProfileId,
      revenue_identity_id: null,
      lead_id: null,
      due_offset_days: source.due_offset_days,
      active: true,
      created_by_rep_id: auth.repId,
    })
    .select('*')
    .single()
  if (insertError) throw insertError
  return data as TaskTemplateRow
}
