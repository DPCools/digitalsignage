import type { PlayerConfig, PlaylistConfig, ScheduleConfig } from '@signflow/types';

function localTimeParts(now: Date, tz: string): { day: number; minutes: number } {
  try {
    const fmt = new Intl.DateTimeFormat('en', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
    const hours = parseInt(parts.hour === '24' ? '0' : parts.hour, 10);
    const minutes = hours * 60 + parseInt(parts.minute, 10);
    return { day, minutes };
  } catch {
    // Unknown timezone — fall back to UTC
    return {
      day: now.getUTCDay(),
      minutes: now.getUTCHours() * 60 + now.getUTCMinutes(),
    };
  }
}

function isScheduleActive(schedule: ScheduleConfig, now: Date, timezone: string): boolean {
  if (!schedule.isActive) return false;

  const startDate = new Date(schedule.startDate);
  if (now < startDate) return false;

  if (schedule.endDate) {
    const endDate = new Date(schedule.endDate);
    if (now > endDate) return false;
  }

  const { day, minutes } = localTimeParts(now, timezone);

  if (schedule.daysOfWeek.length > 0 && !schedule.daysOfWeek.includes(day)) {
    return false;
  }

  if (schedule.startTime || schedule.endTime) {
    if (schedule.startTime) {
      const [sh, sm] = schedule.startTime.split(':').map(Number);
      if (minutes < sh * 60 + sm) return false;
    }
    if (schedule.endTime) {
      const [eh, em] = schedule.endTime.split(':').map(Number);
      if (minutes >= eh * 60 + em) return false;
    }
  }

  return true;
}

function scheduleTargetsScreen(schedule: ScheduleConfig, screenId: string, groupId: string | null): boolean {
  // No targeting = broadcast to all screens
  if (schedule.screenIds.length === 0 && schedule.groupIds.length === 0) return true;
  if (schedule.screenIds.includes(screenId)) return true;
  if (groupId && schedule.groupIds.includes(groupId)) return true;
  return false;
}

export function resolveActivePlaylist(
  config: PlayerConfig,
  now: Date
): PlaylistConfig | null {
  const timezone = config.timezone ?? 'UTC';
  const playlistMap = new Map(config.playlists.map((p) => [p.id, p]));

  // Find active schedules targeting this screen/group, sorted by priority descending
  const activeSchedules = config.schedules
    .filter((s) => isScheduleActive(s, now, timezone) && scheduleTargetsScreen(s, config.screenId, config.groupId))
    .sort((a, b) => b.priority - a.priority);

  for (const schedule of activeSchedules) {
    const playlist = playlistMap.get(schedule.playlistId);
    if (playlist) return playlist;
  }

  // Fallback chain: group default → global default
  if (config.groupDefaultPlaylistId) {
    const groupDefault = playlistMap.get(config.groupDefaultPlaylistId);
    if (groupDefault) return groupDefault;
  }

  return config.playlists.find((p) => p.isDefault) ?? null;
}
