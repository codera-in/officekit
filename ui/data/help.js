// What the licence, update, support and crash screens show, mapped from the native answers the way 1.0.190 mapped them
// (legacy/index.html officekitLicenseDetailRows, officekitStripNotice, renderSupportReports, submitSupportTicket,
// checkSupportTicketUpdates, crashNoticeSend, officekitInstallSteps). No email or licence key ever passes through here.
(() => {
  const day = s => new Date(s * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const safe = n => Number.isSafeInteger(n) && n > 0;

  // License details: the rows, and the copy text that carries the full activation id.
  function licenceRows(status) {
    const checked = !safe(status.last_checked_epoch) ? 'Not yet' : (() => {
      const when = new Date(status.last_checked_epoch * 1000);
      const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return when.toDateString() === new Date(Date.now()).toDateString() ? `Today, ${time}` : `${day(status.last_checked_epoch)}, ${time}`;
    })();
    const overdue = status.check_overdue === true;
    const offline = Number.isSafeInteger(status.offline_until_epoch) ? `Until ${day(status.offline_until_epoch)}` : 'Until the next check';
    const id = typeof status.activation_id === 'string' ? status.activation_id : '';
    const devices = `${status.device_slots_used} of ${status.device_slots_allowed} used`;
    return {
      edition: 'Paid', devices, checked, offline, overdue,
      activation: id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id,
      copy: ['OfficeKit license', 'Status: Activated', 'Edition: Paid', `Devices: ${devices}`, `Last checked: ${checked}`,
        ...(overdue ? [`Works offline: ${offline}`] : []), `Activation ID: ${id}`].join('\n'),
    };
  }

  // The amber strip for an active licence in its last seven days; null otherwise.
  function overdueNotice(status) {
    if (!status || status.check_overdue !== true || !Number.isSafeInteger(status.offline_until_epoch)) return null;
    const since = safe(status.last_checked_epoch) ? `OfficeKit hasn’t been able to check your license since ${day(status.last_checked_epoch)}. ` : '';
    return { title: 'Connect to the internet within 7 days.', text: `${since}Pro tools pause on ${day(status.offline_until_epoch)} until it can.` };
  }

  // Help & feedback: the type select's label → the draft kind.
  const KINDS = { 'Report a bug': 'bug', 'Request a feature': 'feature', 'Leave a testimonial': 'testimonial' };
  function ticketDraft({ type, title, description, email, displayName, consent }) {
    const kind = KINDS[type] || 'bug', testimonial = kind === 'testimonial';
    return { kind, title, description, ...(email ? { email } : {}), ...(testimonial && displayName ? { displayName } : {}), publicationConsent: testimonial && consent === true };
  }
  function ticketError({ title, description, testimonial, consent, displayName }) {
    if (!title || !description) return 'Add a short title and describe your feedback before sending.';
    if (testimonial && consent && !displayName) return 'Add a display name before allowing publication.';
    return '';
  }

  // My reports: one row per report, newest first as the shell lists them.
  const REPORT_KINDS = { bug: 'Bug', feature: 'Feature', testimonial: 'Testimonial' };
  const reportDay = s => (Number.isFinite(s) && s > 0 ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  function reportRow(report) {
    const fixed = report.status === 'fixed', sent = reportDay(report.sentAt), leaves = reportDay(report.removeAfter);
    const ref = String(report.ticketId || '');
    const meta = [...(sent ? [REPORT_KINDS[report.kind] || 'Report', `sent ${sent}`] : ['Sent before this list existed']), ref, ...(leaves ? [`leaves this list on ${leaves}`] : [])].filter(Boolean).join(' · ');
    return { title: report.title || `Report ${ref}`, pill: fixed && report.fixedIn ? `Fixed in ${report.fixedIn}` : fixed ? 'Fixed' : 'Received', fixed, meta };
  }
  function fixedToast(fixed) {
    if (!Array.isArray(fixed) || !fixed.length) return '';
    const more = fixed.length > 1 ? ` (and ${fixed.length - 1} more)` : '';
    return `Your report ${fixed[0].ticketId} is fixed in OfficeKit ${fixed[0].fixedIn}${more}.`;
  }

  // OfficeKit closed unexpectedly: when, the facts shown, and the only thing sent.
  function crashWhen(ms) {
    if (!Number.isFinite(ms)) return '';
    const at = new Date(ms);
    return `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  }
  function crashView(notice) {
    const when = crashWhen(notice.closedAtMs);
    return {
      lead: `It quit${when ? ` on ${when}` : ''}${notice.restartEnabled ? ' and reopened by itself' : ''}. Your files were not changed.`,
      facts: [['OfficeKit', notice.version], ['macOS', notice.macos], ['Closed', when]].filter(([, v]) => v).map(([k, v]) => [k, String(v)]),
      draft: { kind: 'bug', title: 'OfficeKit closed unexpectedly', publicationConsent: false, description: [
        `OfficeKit${notice.version ? ` ${notice.version}` : ''} closed unexpectedly${when ? ` on ${when}` : ''}.`,
        notice.macos ? `macOS ${notice.macos}.` : '', 'Sent from the closed-unexpectedly notice.'].filter(Boolean).join('\n') },
    };
  }

  // Install and restart, step by step: the native side reports the step it is on; a failed step ends the list there.
  const INSTALL_STEPS = [['opening', 'Opening the update'], ['checking', 'Checking it is signed by OfficeKit'], ['copying', 'Copying the new version'], ['reopening', 'Closing and reopening OfficeKit']];
  function installSteps(current, note, failed) {
    const at = Math.max(0, INSTALL_STEPS.findIndex(([key]) => key === current));
    const steps = INSTALL_STEPS.map(([, label], i) => ({ label, state: i < at ? 'done' : i === at ? (failed ? 'failed' : 'now') : 'todo', note: i === at ? note || '' : '' }));
    return failed ? steps.slice(0, at + 1) : steps;
  }
  const megabytes = bytes => `${Math.max(1, Math.round(Number(bytes) / 1000000))} MB`;

  // The communications notice: shown only when active with a message; a link only to officekit.app over https.
  function commsNotice(data) {
    if (!data || data.active !== true || typeof data.message !== 'string' || !data.message.trim()) return null;
    let link = null;
    try {
      const u = new URL(data.action_link);
      if (u.protocol === 'https:' && (u.hostname === 'officekit.app' || u.hostname.endsWith('.officekit.app')) && typeof data.action_text === 'string' && data.action_text.trim()) link = { href: u.href, text: data.action_text.trim().slice(0, 80) };
    } catch (_) { /* no link */ }
    return { tone: data.banner_type === 'warning' ? 'warn' : '', message: data.message.trim().slice(0, 300), link };
  }

  window.OfficeKitHelp = Object.freeze({ licenceRows, overdueNotice, ticketDraft, ticketError, reportRow, fixedToast, crashView, installSteps, megabytes, commsNotice });
})();
