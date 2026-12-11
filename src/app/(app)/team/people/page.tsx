import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

/**
 * People now lives in the Team workspace (`/team`, People tab). This shim keeps
 * the old URL working for bookmarks and saved links.
 */
export default function TeamPeopleRedirect() {
  redirect('/team')
}
