import '@testing-library/jest-dom/vitest'
import { DAFUNKER } from '@/lib/ffttClient'

// A refused request is asked again after a pause (#883), which no test about
// something else should wait for; ffttClient.spec.ts puts it back.
DAFUNKER.retryAfter = []
