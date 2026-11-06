export type MeetingEvent =
  | { act: 'getInfo' | 'success' | 'error' | 'endMeeting'; uuid: string }
  | { act: 'status'; status: boolean };

/** 与旧壳一致：字符串 ID，status 为 boolean。 */
export function meetingEvent(act: 'getInfo' | 'success' | 'error' | 'endMeeting', id: string | number): MeetingEvent;
export function meetingEvent(act: 'status', status: boolean): MeetingEvent;
export function meetingEvent(act: MeetingEvent['act'], value: string | number | boolean): MeetingEvent {
  if (act === 'status') return { act, status: value === true };
  return { act, uuid: String(value) };
}
