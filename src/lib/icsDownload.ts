import { downloadFile } from './downloadFile'

// The browser half of the .ics export (#426): apart from ics.ts, which the API
// also builds series calendars with (#608) and which must therefore not reach
// for `document`.
export const downloadIcs = (fileName: string, content: string): void =>
  downloadFile(fileName, content, 'text/calendar;charset=utf-8')
