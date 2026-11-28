/**
 * Runtime re-assertion of live-test database isolation.
 *
 * The vitest config already asserts this before collection; this second gate
 * runs after workers start, so a mutated environment cannot slip past it.
 */
import { assertLiveTestIsolation, describeDatabaseTarget } from '@/lib/db/test-isolation'
import { provisionLiveFixtures } from './live-fixtures/provision'

export default async function setup(): Promise<void> {
  assertLiveTestIsolation()
  console.log(`[live-test-isolation] target: ${describeDatabaseTarget()}`)
  const fixtures = await provisionLiveFixtures()
  console.log(
    `[live-fixtures] ${fixtures.database}: ${fixtures.reps} reps, ${fixtures.profiles} profiles, ` +
      `${fixtures.identities} identities, ${fixtures.coverageSeats} seats, ${fixtures.plans} plans, ` +
      `${fixtures.leads} leads, ${fixtures.jobs} job, working_days=[${fixtures.workingDays.join(',')}]`,
  )
}
