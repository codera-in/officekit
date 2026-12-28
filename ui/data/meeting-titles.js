// The title of a meeting's notes. Pure: the app and tests/meeting-titles.test.mjs run this same code.
// A title is one of three kinds, kept with the notes as titleSource: 'calendar' (the calendar event's name),
// 'generated' (the summary's title, with the meeting's date) or 'date' (the meeting's date alone).
const OfficeKitMeetingTitles = (() => {
  // The meeting's own day, so notes made again later keep it. Today when the meeting has no usable date.
  const dateOf = r => {
    const d = new Date(r && r.when);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  };
  const dateLabel = r => dateOf(r).toLocaleDateString();
  const defaultTitle = r => `Meeting notes · ${dateLabel(r)}`;
  // The title the notes already carry, or the calendar event's name, or the date alone.
  const initial = (r, calendarTitle) => {
    if (r.title) return { title: r.title, titleSource: r.titleSource || 'date' };
    return calendarTitle
      ? { title: calendarTitle, titleSource: 'calendar' }
      : { title: defaultTitle(r), titleSource: 'date' };
  };
  // Notes made, or made again. A calendar title keeps its name, whether it was chosen now or saved with the notes
  // (the event may no longer be selected). Otherwise the summary's title with the meeting's date; without a summary
  // title, the date alone, so an earlier generated title is not left behind.
  const regenerated = (r, summaryTitle, calendarTitle) => {
    if (r.titleSource === 'calendar' && r.title) return { title: r.title, titleSource: 'calendar' };
    if (calendarTitle) return r.title ? { title: r.title, titleSource: r.titleSource || 'date' } : { title: calendarTitle, titleSource: 'calendar' };
    return summaryTitle
      ? { title: `${summaryTitle} · ${dateLabel(r)}`, titleSource: 'generated' }
      : { title: defaultTitle(r), titleSource: 'date' };
  };
  return Object.freeze({ dateOf, dateLabel, defaultTitle, initial, regenerated });
})();
