import { redirect } from 'next/navigation'

/**
 * Compatibility: Team → Tasks moved to Work → /tasks. The task engine is one
 * surface; this route only redirects. The old ?scope=team param was never read.
 */
export default function TeamTasksRedirect() {
  redirect('/tasks')
}
