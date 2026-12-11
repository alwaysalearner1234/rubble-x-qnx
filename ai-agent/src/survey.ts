// SIMULATED stand-off survey used to seed the ranking before the robot has scanned a sector.
// Values come from a notional first pass at the sector edge: B2 shows three modalities, B3 shows sound
// and CO2 only (thermal is hidden by debris D-02), and the C2 decoy shows heat alone. Live readings replace these.
import type { SensorReadings } from '../../schemas/ts/index.ts'

type R = SensorReadings['readings']
const r = (thermal: number, acoustic: number, co2: number, lidar = 6, instability = 1): R => ({
  thermal: { value: thermal, unit: 'degC', status: 'ACTIVE', updatedAtMs: 0 },
  acoustic: { value: acoustic, unit: 'dB', status: 'ACTIVE', updatedAtMs: 0 },
  co2: { value: co2, unit: 'ppm', status: 'ACTIVE', updatedAtMs: 0 },
  lidar: { value: lidar, unit: 'm', status: 'ACTIVE', updatedAtMs: 0 },
  instability: { value: instability, unit: 'index', status: 'ACTIVE', updatedAtMs: 0 },
})

export const PRIOR_SURVEY: Record<string, R> = {
  A1: r(22, 33, 430),
  B2: r(31, 49, 1000, 3, 2),
  B3: r(22, 46, 800, 3, 1.5),
  C2: r(30, 32, 430),
}
